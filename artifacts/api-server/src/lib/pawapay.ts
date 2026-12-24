import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { logger } from "./logger";

export type PawapayEnvironment = "sandbox" | "production";

export interface PawapayConfig {
  apiToken: string;
  environment: PawapayEnvironment;
  currency: string;
  exchangeRate: number;
}

export function baseUrl(env: PawapayEnvironment): string {
  return env === "production"
    ? "https://api.pawapay.io"
    : "https://api.sandbox.pawapay.io";
}

export function getAppBaseUrl(): string {
  return (
    process.env.APP_BASE_URL ||
    (process.env.NODE_ENV === "production" ? "https://atasportslive.com" : "http://localhost:5000")
  ).replace(/\/+$/, "");
}

export async function getPawapayConfig(): Promise<PawapayConfig | null> {
  const rows = await db.execute(
    sql`SELECT key, value FROM settings WHERE key IN (
      'pawapay_api_token','pawapay_environment','pawapay_currency','pawapay_exchange_rate'
    )`
  );
  const map: Record<string, string> = {};
  for (const row of rows.rows as { key: string; value: string }[]) {
    map[row.key] = row.value;
  }

  const token = map["pawapay_api_token"] || process.env["PAWAPAY_API_TOKEN"] || "";
  if (!token) return null;

  return {
    apiToken: token,
    environment: (map["pawapay_environment"] as PawapayEnvironment) || "sandbox",
    currency: map["pawapay_currency"] || "UGX",
    exchangeRate: parseFloat(map["pawapay_exchange_rate"] || "3700"),
  };
}

/** Read the configured PawaPay environment even when the API token is missing. */
export async function getPawapayEnvironmentSetting(): Promise<PawapayEnvironment> {
  const rows = await db.execute(
    sql`SELECT value FROM settings WHERE key = 'pawapay_environment' LIMIT 1`
  );
  const value = (rows.rows as { value?: string }[])[0]?.value;
  return value === "production" ? "production" : "sandbox";
}

export function countryForCurrency(currency: string): string {
  const map: Record<string, string> = {
    UGX: "UGA",
    KES: "KEN",
    TZS: "TZA",
    ZMW: "ZMB",
    GHS: "GHA",
    RWF: "RWA",
    MWK: "MWI",
    CDF: "COD",
    XOF: "SEN",
  };
  return map[currency.toUpperCase()] || "UGA";
}

export function toLocalAmount(
  amountUsd: number,
  config: Pick<PawapayConfig, "exchangeRate">
): string {
  return (amountUsd * config.exchangeRate).toFixed(0);
}

export function toMsisdn(phone: string, defaultCountryCode = "256"): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0")) return defaultCountryCode + digits.slice(1);
  if (digits.startsWith(defaultCountryCode)) return digits;
  return defaultCountryCode + digits;
}

export function providerForMethod(payoutMethod: string): string {
  if (payoutMethod === "mtn_momo") return "MTN_MOMO_UGA";
  if (payoutMethod === "airtel_money") return "AIRTEL_OAPI_UGA";
  return "";
}

// ── Deposits ────────────────────────────────────────────────────────────────

export interface InitiateDepositInput {
  depositId: string;
  amount: number;
  phoneNumber: string;
  provider: string;
  clientReferenceId?: string;
}

export interface DepositInitResponse {
  depositId: string;
  status: "ACCEPTED" | "REJECTED" | "DUPLICATE_IGNORED";
  failureReason?: { failureCode: string; failureMessage: string };
  created?: string;
}

export async function initiateDeposit(
  config: PawapayConfig,
  input: InitiateDepositInput
): Promise<DepositInitResponse> {
  const localAmount = toLocalAmount(input.amount, config);
  const url = `${baseUrl(config.environment)}/v2/deposits`;
  const body = {
    depositId: input.depositId,
    payer: {
      type: "MMO",
      accountDetails: {
        phoneNumber: toMsisdn(input.phoneNumber),
        provider: input.provider,
      },
    },
    amount: localAmount,
    currency: config.currency,
    clientReferenceId: input.clientReferenceId || input.depositId,
    customerMessage: "ATA Platform deposit",
    metadata: [{ orderId: input.clientReferenceId || input.depositId }],
  };

  logger.info({ url, depositId: input.depositId, provider: input.provider }, "PawaPay initiateDeposit");

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiToken}`,
    },
    body: JSON.stringify(body),
  });

  const data = (await res.json()) as DepositInitResponse & { message?: string };
  if (!res.ok || (data.status !== "ACCEPTED" && data.status !== "DUPLICATE_IGNORED")) {
    logger.error({ data, status: res.status }, "PawaPay initiateDeposit failed");
    throw new Error(data.failureReason?.failureMessage || data.message || "PawaPay deposit initiation failed");
  }
  return data;
}

export interface DepositStatusData {
  depositId: string;
  status:
    | "ACCEPTED"
    | "ENQUEUED"
    | "PROCESSING"
    | "IN_RECONCILIATION"
    | "COMPLETED"
    | "FAILED"
    | "CANCELLED";
  amount: string;
  currency: string;
  failureReason?: { failureCode: string; failureMessage: string };
  providerTransactionId?: string;
  payer?: { type: string; accountDetails: { phoneNumber: string; provider: string } };
  metadata?: Record<string, string>;
}

export async function getDepositStatus(
  config: PawapayConfig,
  depositId: string
): Promise<DepositStatusData | null> {
  const url = `${baseUrl(config.environment)}/v2/deposits/${encodeURIComponent(depositId)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${config.apiToken}` },
  });
  if (res.status === 404) return null;
  const data = (await res.json()) as { status: string; data?: DepositStatusData };
  if (!res.ok) {
    logger.error({ data }, "PawaPay getDepositStatus failed");
    throw new Error("PawaPay status check failed");
  }
  if (data.status === "NOT_FOUND") return null;
  return data.data ?? null;
}

// ── Hosted Checkouts ────────────────────────────────────────────────────────

export interface InitiateCheckoutInput {
  checkoutId: string;
  amountUsd: number;
  returnUrl: string;
  clientReferenceId?: string;
}

export interface CheckoutRequestBody {
  checkoutId: string;
  returnUrl: string;
  returnMethod: "INSTANT";
  countries: string[];
  amounts: Array<{ country: string; currency: string; amount: string }>;
  clientReferenceId: string;
  reason: { en: string };
  metadata: Array<{ orderId: string }>;
}

type PawapayConfigForCheckout = Pick<PawapayConfig, "currency" | "exchangeRate">;

export function buildCheckoutRequestBody(
  config: PawapayConfigForCheckout,
  input: InitiateCheckoutInput
): CheckoutRequestBody {
  const country = countryForCurrency(config.currency);
  const localAmount = toLocalAmount(input.amountUsd, config);
  const clientReferenceId = input.clientReferenceId || input.checkoutId;
  return {
    checkoutId: input.checkoutId,
    returnUrl: input.returnUrl,
    returnMethod: "INSTANT",
    countries: [country],
    amounts: [{ country, currency: config.currency, amount: localAmount }],
    clientReferenceId,
    reason: { en: "ATA Sports Live wallet deposit" },
    metadata: [{ orderId: clientReferenceId }],
  };
}

export interface CheckoutInitResponse {
  checkoutId: string;
  status: "ACCEPTED" | "REJECTED" | "DUPLICATE_IGNORED";
  redirectUrl?: string;
  checkoutCode?: string;
  expiresAt?: string;
  created?: string;
  failureReason?: { failureCode?: string; failureMessage?: string };
}

export type CheckoutLifecycleStatus =
  | "WAITING_PAYMENT"
  | "PROCESSING"
  | "COMPLETED"
  | "FAILED"
  | "EXPIRED"
  | "CANCELLED";

export interface CheckoutDepositAttempt {
  depositId: string;
  status: "ACCEPTED" | "PROCESSING" | "COMPLETED" | "FAILED";
  amount?: string;
  currency?: string;
  country?: string;
  providerTransactionId?: string;
  failureReason?: { failureCode: string; failureMessage?: string };
  created?: string;
}

export interface CheckoutData {
  checkoutId: string;
  status: CheckoutLifecycleStatus;
  redirectUrl?: string;
  returnUrl?: string;
  checkoutCode?: string;
  depositStatus?: "PROCESSING" | "COMPLETED" | "FAILED";
  deposit?: CheckoutDepositAttempt;
  depositsHistory?: CheckoutDepositAttempt[];
  metadata?: Record<string, string>;
  created?: string;
}

export async function initiateCheckout(
  config: PawapayConfig,
  input: InitiateCheckoutInput
): Promise<CheckoutInitResponse> {
  const url = `${baseUrl(config.environment)}/v2/checkouts`;
  const body = buildCheckoutRequestBody(config, input);

  logger.info({ url, checkoutId: input.checkoutId, currency: config.currency, amount: body.amounts[0].amount }, "PawaPay initiateCheckout");

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiToken}`,
    },
    body: JSON.stringify(body),
  });

  const data = (await res.json()) as CheckoutInitResponse & { message?: string };
  if (!res.ok || (data.status !== "ACCEPTED" && data.status !== "DUPLICATE_IGNORED")) {
    logger.error({ data, status: res.status }, "PawaPay initiateCheckout failed");
    throw new Error(
      data.failureReason?.failureMessage ||
        data.failureReason?.failureCode ||
        data.message ||
        "PawaPay checkout initiation failed"
    );
  }

  // DUPLICATE_IGNORED responses omit redirectUrl/checkoutCode; fetch the existing checkout.
  if (!data.redirectUrl || !data.checkoutCode) {
    const existing = await getCheckoutStatus(config, input.checkoutId).catch(() => null);
    if (existing) {
      data.redirectUrl = existing.redirectUrl;
      data.checkoutCode = existing.checkoutCode;
    }
  }
  return data;
}

export async function getCheckoutStatus(
  config: PawapayConfig,
  checkoutId: string
): Promise<CheckoutData | null> {
  const url = `${baseUrl(config.environment)}/v2/checkouts/${encodeURIComponent(checkoutId)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${config.apiToken}` },
  });
  if (res.status === 404) return null;
  const data = (await res.json()) as { status?: string; data?: CheckoutData; message?: string };
  if (!res.ok) {
    logger.error({ data, status: res.status }, "PawaPay getCheckoutStatus failed");
    throw new Error("PawaPay checkout status check failed");
  }
  if (data.status === "NOT_FOUND" || !data.data) return null;
  return data.data;
}

// ── Payouts ─────────────────────────────────────────────────────────────────

export interface InitiatePayoutInput {
  payoutId: string;
  amount: number;
  phoneNumber: string;
  provider: string;
}

export interface PayoutInitResponse {
  payoutId: string;
  status: "ACCEPTED" | "REJECTED" | "DUPLICATE_IGNORED";
  failureReason?: { failureCode: string; failureMessage: string };
  created?: string;
}

export async function initiatePayout(
  config: PawapayConfig,
  input: InitiatePayoutInput
): Promise<PayoutInitResponse> {
  const localAmount = toLocalAmount(input.amount, config);
  const url = `${baseUrl(config.environment)}/v2/payouts`;
  const body: Record<string, unknown> = {
    payoutId: input.payoutId,
    amount: localAmount,
    currency: config.currency,
    recipient: {
      type: "MMO",
      accountDetails: {
        phoneNumber: toMsisdn(input.phoneNumber),
        provider: input.provider,
      },
    },
  };

  logger.info({ url, payoutId: input.payoutId, provider: input.provider }, "PawaPay initiatePayout");

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiToken}`,
    },
    body: JSON.stringify(body),
  });

  const data = (await res.json()) as PayoutInitResponse & { message?: string };
  if (!res.ok || (data.status !== "ACCEPTED" && data.status !== "DUPLICATE_IGNORED")) {
    logger.error({ data, status: res.status }, "PawaPay initiatePayout failed");
    throw new Error(data.failureReason?.failureMessage || data.message || "PawaPay payout initiation failed");
  }
  return data;
}

export interface PayoutStatusData {
  payoutId: string;
  status:
    | "ACCEPTED"
    | "ENQUEUED"
    | "PROCESSING"
    | "IN_RECONCILIATION"
    | "COMPLETED"
    | "FAILED"
    | "CANCELLED";
  amount: string;
  currency: string;
  failureReason?: { failureCode: string; failureMessage: string };
  providerTransactionId?: string;
}

export async function getPayoutStatus(
  config: PawapayConfig,
  payoutId: string
): Promise<PayoutStatusData | null> {
  const url = `${baseUrl(config.environment)}/v2/payouts/${encodeURIComponent(payoutId)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${config.apiToken}` },
  });
  if (res.status === 404) return null;
  const data = (await res.json()) as { status?: string; data?: PayoutStatusData; message?: string };
  if (!res.ok) {
    logger.error({ data, status: res.status }, "PawaPay getPayoutStatus failed");
    throw new Error("PawaPay payout status check failed");
  }
  if (data.status === "NOT_FOUND" || !data.data) return null;
  return data.data;
}
