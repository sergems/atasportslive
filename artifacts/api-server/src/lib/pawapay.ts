import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { logger } from "./logger";

export type PawapayEnvironment = "sandbox" | "production";

export interface PawapayConfig {
  apiToken: string;
  environment: PawapayEnvironment;
  /** Default currency (legacy/hosted checkout fallback). */
  currency: string;
  /** Default USD→currency rate for `currency`. */
  exchangeRate: number;
  /** USD→local-currency rates keyed by ISO currency (multi-country support). */
  currencyRates: Record<string, number>;
}

/** Built-in fallback USD rates used when a currency has no admin-configured rate. */
export const DEFAULT_CURRENCY_RATES: Record<string, number> = {
  UGX: 3700, KES: 130, TZS: 2600, RWF: 1350, ZMW: 26, GHS: 15, MZN: 64,
  CDF: 2800, MWK: 1700, XAF: 600, XOF: 600, ETB: 120, NGN: 1550, ZWL: 25,
};

/** ISO-3 country (provider suffix) → local currency charged by PawaPay. */
export const CURRENCY_BY_COUNTRY: Record<string, string> = {
  UGA: "UGX", KEN: "KES", TZA: "TZS", RWA: "RWF", ZMB: "ZMW", GHA: "GHS",
  MOZ: "MZN", COD: "CDF", MWI: "MWK", CMR: "XAF", SEN: "XOF", CIV: "XOF",
  BFA: "XOF", TGO: "XOF", BEN: "XOF", MLI: "XOF", ETH: "ETB", NGA: "NGN",
  ZWE: "ZWL", COG: "XAF", GAB: "XAF", SLE: "SLL", LSO: "LSL",
};

export function countryForProvider(provider: string): string {
  return String(provider || "").slice(-3).toUpperCase();
}

export function currencyForProvider(provider: string): string {
  return CURRENCY_BY_COUNTRY[countryForProvider(provider)] || "UGX";
}

/** Effective USD rate for a currency: admin override → default-currency rate → built-in default. */
export function exchangeRateForCurrency(
  config: Pick<PawapayConfig, "currency" | "exchangeRate" | "currencyRates">,
  currency: string
): number | null {
  const cur = currency.toUpperCase();
  const configured = config.currencyRates?.[cur];
  if (Number.isFinite(configured) && configured > 0) return configured;
  if (cur === config.currency.toUpperCase() && Number.isFinite(config.exchangeRate) && config.exchangeRate > 0) {
    return config.exchangeRate;
  }
  return DEFAULT_CURRENCY_RATES[cur] ?? null;
}

export interface ResolvedProviderCurrency {
  provider: string;
  country: string;
  currency: string;
  exchangeRate: number;
}

export function resolveCurrencyForProvider(
  config: Pick<PawapayConfig, "currency" | "exchangeRate" | "currencyRates">,
  provider: string
): ResolvedProviderCurrency | null {
  const currency = currencyForProvider(provider);
  const exchangeRate = exchangeRateForCurrency(config, currency);
  if (exchangeRate === null) return null;
  return { provider: String(provider), country: countryForProvider(provider), currency, exchangeRate };
}

export function parseCurrencyRates(raw: string | undefined | null): Record<string, number> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const rate = Number(v);
      if (Number.isFinite(rate) && rate > 0) out[k.toUpperCase()] = rate;
    }
    return out;
  } catch {
    return {};
  }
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
      'pawapay_api_token','pawapay_environment','pawapay_currency','pawapay_exchange_rate','pawapay_currency_rates'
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
    currency: (map["pawapay_currency"] || "UGX").toUpperCase(),
    exchangeRate: parseFloat(map["pawapay_exchange_rate"] || "3700"),
    currencyRates: parseCurrencyRates(map["pawapay_currency_rates"]),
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

const COUNTRY_BY_CURRENCY: Record<string, string> = {
  UGX: "UGA", KES: "KEN", TZS: "TZA", ZMW: "ZMB", GHS: "GHA", RWF: "RWA",
  MWK: "MWI", CDF: "COD", MZN: "MOZ", XAF: "CMR", XOF: "SEN", ETB: "ETH",
  NGN: "NGA", ZWL: "ZWE",
};

export function countryForCurrency(currency: string): string {
  return COUNTRY_BY_CURRENCY[currency.toUpperCase()] || "UGA";
}

export function toLocalAmount(
  amountUsd: number,
  config: Pick<PawapayConfig, "exchangeRate">,
  exchangeRate = config.exchangeRate
): string {
  return (amountUsd * exchangeRate).toFixed(0);
}

export function toLocalAmountForCurrency(
  amountUsd: number,
  exchangeRate: number
): string {
  return (amountUsd * exchangeRate).toFixed(0);
}

/** ISO-3 country code (as used in PawaPay provider names) → international dial code. */
const DIAL_CODES_BY_COUNTRY: Record<string, string> = {
  UGA: "256",
  KEN: "254",
  TZA: "255",
  RWA: "250",
  ZMB: "260",
  GHA: "233",
  MOZ: "258",
  COD: "243",
  MWI: "265",
  CMR: "237",
  SEN: "221",
  CIV: "225",
  BFA: "226",
  TGO: "228",
  BEN: "229",
  MLI: "223",
};

/** PawaPay provider names end with the ISO-3 country code (e.g. MTN_MOMO_UGA). */
export function countryCodeForProvider(provider: string): string {
  return DIAL_CODES_BY_COUNTRY[provider.slice(-3).toUpperCase()] || "256";
}

export function toMsisdn(phone: string, countryCode = "256"): string {
  let digits = phone.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith(countryCode)) {
    // Already has this country's code; still strip a trunk 0 if one was typed after it.
    return countryCode + digits.slice(countryCode.length).replace(/^0+/, "");
  }
  // Local format: drop leading trunk zeros before adding the country code.
  return countryCode + digits.replace(/^0+/, "");
}

export function providerForMethod(payoutMethod: string): string {
  if (payoutMethod === "mtn_momo") return "MTN_MOMO_UGA";
  if (payoutMethod === "airtel_money") return "AIRTEL_OAPI_UGA";
  return "";
}

/**
 * Provider for a saved payout method, inferring the country from the stored
 * account's international dial code when possible (e.g. a +254 saved number
 * with method mtn_momo → MTN_MOMO_KEN). Falls back to Uganda providers.
 */
export function providerForMethodAndAccount(payoutMethod: string, account?: string | null): string {
  if (payoutMethod !== "mtn_momo" && payoutMethod !== "airtel_money") return "";
  const digits = String(account || "").replace(/\D/g, "");
  const dialToCountry: Array<[string, string]> = [
    ["256", "UGA"], ["254", "KEN"], ["255", "TZA"], ["250", "RWA"],
    ["260", "ZMB"], ["233", "GHA"], ["258", "MOZ"], ["243", "COD"],
    ["265", "MWI"], ["237", "CMR"], ["221", "SEN"], ["225", "CIV"],
  ];
  const hit = dialToCountry.find(([dial]) => digits.startsWith(dial));
  const country = hit?.[1] || "UGA";
  if (country === "KEN" && payoutMethod === "mtn_momo") return "MPESA_KEN";
  if (payoutMethod === "mtn_momo") return `MTN_MOMO_${country}`;
  return country === "UGA" ? "AIRTEL_OAPI_UGA" : `AIRTEL_${country}`;
}

// ── Deposits ────────────────────────────────────────────────────────────────

export interface InitiateDepositInput {
  depositId: string;
  amount: number;
  phoneNumber: string;
  provider: string;
  clientReferenceId?: string;
  /** Provider-specific currency/rate; defaults to config currency or provider-resolved currency. */
  currency?: string;
  exchangeRate?: number;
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
  const resolved = resolveCurrencyForProvider(config, input.provider);
  const currency = (input.currency || resolved?.currency || config.currency).toUpperCase();
  const rate = input.exchangeRate ?? exchangeRateForCurrency(config, currency) ?? resolved?.exchangeRate ?? config.exchangeRate;
  const localAmount = toLocalAmount(input.amount, config, rate);
  const url = `${baseUrl(config.environment)}/v2/deposits`;
  const body = {
    depositId: input.depositId,
    payer: {
      type: "MMO",
      accountDetails: {
        phoneNumber: toMsisdn(input.phoneNumber, countryCodeForProvider(input.provider)),
        provider: input.provider,
      },
    },
    amount: localAmount,
    currency,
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
  currency?: string;
  exchangeRate?: number;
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
  const resolved = resolveCurrencyForProvider(config, input.provider);
  const currency = (input.currency || resolved?.currency || config.currency).toUpperCase();
  const rate = input.exchangeRate ?? exchangeRateForCurrency(config, currency) ?? resolved?.exchangeRate ?? config.exchangeRate;
  const localAmount = toLocalAmount(input.amount, config, rate);
  const url = `${baseUrl(config.environment)}/v2/payouts`;
  const body: Record<string, unknown> = {
    payoutId: input.payoutId,
    amount: localAmount,
    currency,
    recipient: {
      type: "MMO",
      accountDetails: {
        phoneNumber: toMsisdn(input.phoneNumber, countryCodeForProvider(input.provider)),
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
