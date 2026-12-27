import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import { db, walletsTable, transactionsTable, usersTable, vouchersTable, promotionsTable, bonusTransactionsTable, promotionTermsAcceptanceTable } from "@workspace/db";
import { eq, sql, desc, and, lte, gte, or, isNull } from "drizzle-orm";
import { creditBonus, findMatchingAutoPromo } from "./promotions";
import { authMiddleware, requireRole, type AuthRequest } from "../middlewares/auth";
import { notify } from "../lib/notify";
import { sendMail, templates } from "../lib/mailer";
import { logger } from "../lib/logger";
import {
  getPesapalConfig,
  getAccessToken,
  ensureIPN,
  submitOrder,
  getTransactionStatus,
} from "../lib/pesapal";
import {
  getPawapayConfig,
  getPawapayEnvironmentSetting,
  getAppBaseUrl,
  countryForCurrency,
  countryCodeForProvider,
  toLocalAmount,
  toMsisdn,
  initiateDeposit as pawapayInitiateDeposit,
  initiateCheckout as pawapayInitiateCheckout,
  getCheckoutStatus as pawapayGetCheckoutStatus,
  getDepositStatus as pawapayGetDepositStatus,
  getPayoutStatus as pawapayGetPayoutStatus,
  initiatePayout as pawapayInitiatePayout,
  providerForMethod,
  providerForMethodAndAccount,
  resolveCurrencyForProvider,
  currencyForProvider,
  DEFAULT_CURRENCY_RATES,
} from "../lib/pawapay";
import { verifyPawapayCallbackRequest } from "../lib/pawapayCallbacks";
import {
  failPawapayTransaction,
  parseTxMetadata,
  settlePawapayCheckout,
  settlePawapayDeposit,
  settlePawapayPayout,
} from "../lib/pawapaySettlement";

const router = Router();

/** Read a single setting value from the DB. Returns null if not found. */
async function getSetting(key: string): Promise<string | null> {
  const rows = await db.execute(sql`SELECT value FROM settings WHERE key = ${key} LIMIT 1`);
  const row = (rows.rows as { value: string }[])[0];
  return row?.value ?? null;
}

/**
 * Authenticate a PawaPay callback. PawaPay signs callbacks with RFC-9421 HTTP
 * Message Signatures (`sig-pp`, ECDSA P-256) when signing is enabled; any
 * callback that carries signature headers must verify. Unsigned callbacks are
 * allowed through only because handlers always confirm the authoritative
 * status via PawaPay's API before touching any wallet balance.
 */
async function authorizePawapayCallback(
  req: any,
  res: any,
  kind: "deposit" | "payout" | "refund" | "checkout"
): Promise<boolean> {
  const environment = await getPawapayEnvironmentSetting();
  const valid = await verifyPawapayCallbackRequest(
    {
      method: req.method,
      headers: req.headers,
      rawBody: (req as any).rawBody,
    },
    kind,
    environment
  );
  if (!valid) {
    logger.warn({ ip: req.ip, path: req.path }, "PawaPay callback rejected: invalid signature");
    res.status(401).json({ error: "Invalid callback signature" });
    return false;
  }
  return true;
}

/**
 * Returns true if the gateway is enabled (default: true if key not set).
 * Set `pesapal_enabled` or `pawapay_enabled` to 'false' to disable.
 */
async function isGatewayEnabled(gateway: "pesapal" | "pawapay"): Promise<boolean> {
  const val = await getSetting(`${gateway}_enabled`);
  return val !== "false";
}

const toWalletResponse = (w: typeof walletsTable.$inferSelect) => ({
  id: w.id,
  userId: w.userId,
  balance: parseFloat(w.balance as string),
  availableBalance: parseFloat(w.availableBalance as string),
  pendingBalance: parseFloat(w.pendingBalance as string),
  withdrawableBalance: parseFloat(w.withdrawableBalance as string),
  bonusBalance: parseFloat((w.bonusBalance as string) || "0"),
  currency: w.currency,
});

const toTxResponse = (t: typeof transactionsTable.$inferSelect, userFullName?: string) => ({
  id: t.id,
  transactionId: t.transactionId,
  userId: t.userId,
  userFullName: userFullName || null,
  type: t.type,
  amount: parseFloat(t.amount as string),
  status: t.status,
  paymentMethod: t.paymentMethod,
  reference: t.reference,
  description: t.description,
  createdAt: t.createdAt,
});

router.get("/", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const [wallet] = await db.select().from(walletsTable).where(eq(walletsTable.userId, req.userId!)).limit(1);
  if (!wallet) {
    res.status(404).json({ error: "Wallet not found" });
    return;
  }
  res.json(toWalletResponse(wallet));
});

router.post("/deposit", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const { amount, paymentMethod, reference } = req.body;
  if (!amount || amount <= 0) {
    res.status(400).json({ error: "Invalid amount" });
    return;
  }
  const validMethods = ["mtn_momo", "airtel_money", "btc_binance"];
  if (!validMethods.includes(paymentMethod)) {
    res.status(400).json({ error: "Invalid payment method" });
    return;
  }
  const [tx] = await db
    .insert(transactionsTable)
    .values({
      transactionId: `DEP-${uuidv4().split("-")[0].toUpperCase()}`,
      userId: req.userId!,
      type: "deposit",
      amount: amount.toString(),
      status: "pending",
      paymentMethod,
      reference: reference || null,
      description: `Deposit via ${paymentMethod}`,
    })
    .returning();

  // For demo: auto-confirm deposit
  await db.update(transactionsTable).set({ status: "completed" }).where(eq(transactionsTable.id, tx.id));
  await db.update(walletsTable).set({
    balance: sql`balance + ${amount}`,
    availableBalance: sql`available_balance + ${amount}`,
    withdrawableBalance: sql`withdrawable_balance + ${amount}`,
  }).where(eq(walletsTable.userId, req.userId!));

  await notify(req.userId!, "deposit_received", "Deposit Confirmed", `$${amount} has been added to your wallet.`);

  // Check for matching automatic promotions — return as pendingBonus (user must accept terms)
  const matchingPromo = await findMatchingAutoPromo(amount);
  let pendingBonus = null;
  if (matchingPromo) {
    const alreadyAccepted = await db.select().from(promotionTermsAcceptanceTable).where(
      and(eq(promotionTermsAcceptanceTable.userId, req.userId!), eq(promotionTermsAcceptanceTable.promotionId, matchingPromo.id))
    ).limit(1);

    if (!alreadyAccepted.length) {
      const pct = matchingPromo.percentage ? parseFloat(matchingPromo.percentage as string) : null;
      const fixed = matchingPromo.fixedAmount ? parseFloat(matchingPromo.fixedAmount as string) : null;
      let est = pct ? (amount * pct) / 100 : (fixed || 0);
      if (matchingPromo.maxBonus) est = Math.min(est, parseFloat(matchingPromo.maxBonus as string));
      pendingBonus = {
        promotionId: matchingPromo.id,
        name: matchingPromo.name,
        estimatedBonus: Math.round(est * 100) / 100,
        termsConditions: matchingPromo.termsConditions,
        depositTransactionId: tx.transactionId,
      };
    }
  }

  const updatedTx = await db.select().from(transactionsTable).where(eq(transactionsTable.id, tx.id)).limit(1);
  res.status(201).json({ ...toTxResponse(updatedTx[0]), pendingBonus });
});

router.get("/payout-method", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const rows = await db.execute(
    sql`SELECT payout_method, payout_account, payout_method_set_at FROM users WHERE id = ${req.userId}`
  );
  const r = (rows.rows?.[0] as any) ?? null;
  res.json({
    payoutMethod: r?.payout_method ?? null,
    payoutAccount: r?.payout_account ?? null,
    payoutMethodSetAt: r?.payout_method_set_at ?? null,
  });
});

router.post("/payout-method", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const { payoutMethod, payoutAccount } = req.body;
  const validMethods = ["mtn_momo", "airtel_money", "btc_binance"];
  if (!validMethods.includes(payoutMethod)) {
    res.status(400).json({ error: "Invalid payout method" });
    return;
  }
  if (!payoutAccount || typeof payoutAccount !== "string" || !payoutAccount.trim()) {
    res.status(400).json({ error: "Payout account details are required" });
    return;
  }

  // Check if already set
  const existing = await db.execute(
    sql`SELECT payout_method_set_at FROM users WHERE id = ${req.userId}`
  );
  const row = (existing.rows?.[0] as any) ?? null;
  if (row?.payout_method_set_at) {
    res.status(400).json({ error: "Payout method already set. Contact admin to change it." });
    return;
  }

  await db.execute(
    sql`UPDATE users SET payout_method = ${payoutMethod}, payout_account = ${payoutAccount.trim()}, payout_method_set_at = NOW() WHERE id = ${req.userId}`
  );
  res.json({ ok: true, payoutMethod, payoutAccount: payoutAccount.trim() });
});

router.post("/withdraw", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const { amount } = req.body;
  if (!amount || Number(amount) <= 0) {
    res.status(400).json({ error: "Invalid amount" });
    return;
  }

  // Must have completed FICA verification first
  const userRows = await db.execute(
    sql`SELECT payout_method, payout_account, payout_method_set_at, fica_completed FROM users WHERE id = ${req.userId}`
  );
  const userRow = (userRows.rows?.[0] as any) ?? null;
  if (!userRow?.fica_completed) {
    res.status(403).json({ error: "Identity verification (FICA) must be completed before withdrawing." });
    return;
  }

  // Must have a verified payout method
  if (!userRow?.payout_method || !userRow?.payout_account) {
    res.status(400).json({ error: "You must set a payout method before withdrawing." });
    return;
  }

  const [wallet] = await db.select().from(walletsTable).where(eq(walletsTable.userId, req.userId!)).limit(1);
  if (!wallet || parseFloat(wallet.withdrawableBalance as string) < Number(amount)) {
    res.status(400).json({ error: "Insufficient withdrawable balance" });
    return;
  }

  // Determine if PawaPay mobile-money payout can be used (mobile money methods only).
  // Payouts are queued for manager/admin approval before being sent to PawaPay.
  const isMobileMoney = ["mtn_momo", "airtel_money"].includes(userRow.payout_method);
  const pawapayGatewayEnabled = isMobileMoney ? await isGatewayEnabled("pawapay") : false;
  const pawapayConfig = (isMobileMoney && pawapayGatewayEnabled) ? await getPawapayConfig() : null;
  const usePawapay = !!(pawapayConfig && isMobileMoney);

  if (usePawapay && pawapayConfig) {
    const payoutId = uuidv4();
    const provider = providerForMethodAndAccount(userRow.payout_method, userRow.payout_account) || providerForMethod(userRow.payout_method);
    const resolved = resolveCurrencyForProvider(pawapayConfig, provider);
    if (!resolved) {
      res.status(503).json({ error: "Mobile money exchange rate is not configured. Please contact support." });
      return;
    }
    const msisdn = toMsisdn(String(userRow.payout_account), countryCodeForProvider(provider));
    if (!msisdn || msisdn.length < 9 || msisdn.length > 15) {
      res.status(400).json({ error: "Saved payout number is invalid. Please contact support to update it." });
      return;
    }
    const localAmount = toLocalAmount(Number(amount), pawapayConfig, resolved.exchangeRate);
    const [tx] = await db.transaction(async (dbTx: any) => {
      await dbTx.update(walletsTable).set({
        withdrawableBalance: sql`withdrawable_balance - ${Number(amount)}`,
        availableBalance: sql`available_balance - ${Number(amount)}`,
        pendingBalance: sql`pending_balance + ${Number(amount)}`,
      }).where(eq(walletsTable.userId, req.userId!));
      return dbTx.insert(transactionsTable).values({
        transactionId: payoutId,
        userId: req.userId!,
        type: "withdrawal",
        amount: Number(amount).toFixed(2),
        status: "pending",
        paymentMethod: "pawapay",
        reference: msisdn,
        description: `Withdrawal via finance to ${userRow.payout_method.replace(/_/g, " ")} ${msisdn} (pending approval)`,
        metadata: JSON.stringify({
          provider,
          phoneNumber: msisdn,
          currency: resolved.currency,
          localAmount,
          exchangeRate: resolved.exchangeRate,
          country: resolved.country,
          requestedVia: "wallet_withdraw",
        }),
      }).returning();
    });
    res.status(201).json(toTxResponse(tx));
    return;
  }

  // Standard flow: pending for admin approval — lock funds + create tx atomically
  const [tx] = await db.transaction(async (dbTx: any) => {
    await dbTx.update(walletsTable).set({
      withdrawableBalance: sql`withdrawable_balance - ${Number(amount)}`,
      availableBalance: sql`available_balance - ${Number(amount)}`,
      pendingBalance: sql`pending_balance + ${Number(amount)}`,
    }).where(eq(walletsTable.userId, req.userId!));
    return dbTx.insert(transactionsTable).values({
      transactionId: `WIT-${uuidv4().split("-")[0].toUpperCase()}`,
      userId: req.userId!,
      type: "withdrawal",
      amount: Number(amount).toFixed(2),
      status: "pending",
      paymentMethod: userRow.payout_method as any,
      reference: userRow.payout_account,
      description: `Withdrawal via ${userRow.payout_method} to ${userRow.payout_account}`,
    }).returning();
  });
  res.status(201).json(toTxResponse(tx));
});

router.get("/transactions", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const page = Number(req.query.page) || 1;
  const limit = Number(req.query.limit) || 20;
  const offset = (page - 1) * limit;
  const typeFilter = req.query.type as string | undefined;
  const statusFilter = req.query.status as string | undefined;

  const baseWhere = eq(transactionsTable.userId, req.userId!);
  const filters = [baseWhere];
  if (typeFilter) filters.push(eq(transactionsTable.type, typeFilter as any));
  if (statusFilter) filters.push(eq(transactionsTable.status, statusFilter as any));
  const where = filters.length > 1 ? and(...filters) : baseWhere;

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)` })
    .from(transactionsTable)
    .where(where);

  const txs = await db
    .select()
    .from(transactionsTable)
    .where(where)
    .orderBy(desc(transactionsTable.createdAt))
    .limit(limit)
    .offset(offset);

  res.json({ transactions: txs.map((t: any) => toTxResponse(t)), total: Number(count), page, limit });
});

router.patch("/admin/approve-withdrawal/:id", authMiddleware, requireRole("admin", "manager"), async (req: AuthRequest, res): Promise<void> => {
  const id = Number(req.params.id);
  const [tx] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
  if (!tx || tx.type !== "withdrawal" || tx.status !== "pending") {
    res.status(400).json({ error: "Invalid withdrawal" });
    return;
  }

  // PawaPay withdrawals are sent to PawaPay only after manager/admin approval.
  const meta = parseTxMetadata(tx.metadata);
  const isPawapayWithdrawal = tx.paymentMethod === "pawapay";
  if (isPawapayWithdrawal) {
    if (!(await isGatewayEnabled("pawapay"))) {
      res.status(503).json({ error: "PawaPay is currently disabled. Enable it or reject this withdrawal." });
      return;
    }
    const config = await getPawapayConfig();
    if (!config) { res.status(503).json({ error: "PawaPay is not configured. Contact admin." }); return; }
    const provider = String(meta.provider || providerForMethodAndAccount(String(meta.payoutMethod || ""), String(meta.phoneNumber || tx.reference || "")) || providerForMethod(String(meta.payoutMethod || "")) || "");
    const phoneNumber = String(meta.phoneNumber || tx.reference || "");
    const msisdn = toMsisdn(phoneNumber, countryCodeForProvider(provider));
    if (!provider || !msisdn || msisdn.length < 9 || msisdn.length > 15) {
      res.status(400).json({ error: "Withdrawal is missing a valid PawaPay provider/phone number." });
      return;
    }
    // Use the currency/rate stored at request time so the payout amount matches
    // the expected amount verified at settlement; fall back to provider resolution.
    const resolved = resolveCurrencyForProvider(config, provider);
    const payoutCurrency = String(meta.currency || resolved?.currency || config.currency).toUpperCase();
    const payoutRate = Number(meta.exchangeRate) > 0 ? Number(meta.exchangeRate) : resolved?.exchangeRate;
    if (!Number.isFinite(payoutRate) || (payoutRate as number) <= 0) {
      res.status(503).json({ error: `PawaPay exchange rate for ${payoutCurrency} is not configured. Contact admin.` });
      return;
    }

    // Mark approved first (funds already locked). Then dispatch to PawaPay.
    await db.update(transactionsTable).set({ status: "approved" }).where(eq(transactionsTable.id, id));
    try {
      await pawapayInitiatePayout(config, {
        payoutId: tx.transactionId,
        amount: Number(tx.amount),
        phoneNumber: msisdn,
        provider,
        currency: payoutCurrency,
        exchangeRate: payoutRate,
      });
    } catch (err: any) {
      await db.update(transactionsTable).set({ status: "pending" }).where(eq(transactionsTable.id, id));
      req.log.error({ err, withdrawalId: id, transactionId: tx.transactionId }, "PawaPay payout dispatch failed on approval");
      const msg = String(err?.message || "Payout gateway error. Please try again.");
      const hint = /authentication/i.test(msg)
        ? " Check the PawaPay API token in Admin Settings (it must match the selected sandbox/production environment)."
        : "";
      res.status(502).json({ error: `${msg}${hint}` });
      return;
    }

    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, tx.userId)).limit(1);
    await notify(tx.userId, "withdrawal_approved", "Withdrawal Approved", `Your withdrawal of $${tx.amount} was approved and sent for processing by finance.`);
    if (user?.email) {
      sendMail({
        to: user.email,
        subject: "Withdrawal Approved - ATA Sports Live",
        html: templates.withdrawalApprovedUser({
          name: user.fullName ?? user.email,
          amount: parseFloat(tx.amount as string),
          method: "Mobile Money via finance",
          account: tx.reference ?? "",
        }),
      }).catch((err) => logger.warn({ err }, "email send failed"));
    }

    const [updated] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
    res.json(toTxResponse(updated));
    return;
  }

  // Manual (non-PawaPay) withdrawal: move to approved for finance processing.
  await db.update(transactionsTable).set({ status: "approved" }).where(eq(transactionsTable.id, id));
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, tx.userId)).limit(1);
  await notify(tx.userId, "withdrawal_approved", "Withdrawal Approved", `Your withdrawal of $${tx.amount} has been approved and is being processed by our finance team.`);

  // Email user
  if (user?.email) {
    sendMail({
      to: user.email,
      subject: "Withdrawal Approved - ATA Sports Live",
      html: templates.withdrawalApprovedUser({
        name: user.fullName ?? user.email,
        amount: parseFloat(tx.amount as string),
        method: tx.paymentMethod?.replace(/_/g, " ") ?? "",
        account: tx.reference ?? "",
      }),
    }).catch((err) => logger.warn({ err }, "email send failed"));
  }

  // Email all manager and finance-role users
  const financeUsers = await db.select().from(usersTable).where(
    sql`role IN ('manager', 'finance')`
  );
  const approvedList = await db.select().from(transactionsTable).where(
    eq(transactionsTable.status, "approved")
  );
  const approvedCount = approvedList.filter((t: any) => t.type === "withdrawal").length;
  const approvedValue = approvedList.filter((t: any) => t.type === "withdrawal")
    .reduce((s: number, t: any) => s + parseFloat(t.amount as string), 0);

  for (const fu of financeUsers) {
    // In-app handoff so finance sees the queued payment even without email.
    await notify(fu.id, "general", "New withdrawal to pay",
      `$${parseFloat(tx.amount as string).toFixed(2)} via ${tx.paymentMethod?.replace(/_/g, " ") ?? "wallet"} for ${user?.fullName ?? `User #${tx.userId}`}. ${approvedCount} approved withdrawal(s) waiting.`);
    if (fu.email) {
      sendMail({
        to: fu.email,
        subject: `New Withdrawal to Pay - $${parseFloat(tx.amount as string).toFixed(2)} via ${tx.paymentMethod ?? ""}`,
        html: templates.withdrawalFinanceAlert({
          count: approvedCount,
          totalValue: approvedValue,
          userName: user?.fullName ?? `User #${tx.userId}`,
          amount: parseFloat(tx.amount as string),
          method: tx.paymentMethod?.replace(/_/g, " ") ?? "",
          account: tx.reference ?? "",
        }),
      }).catch((err) => logger.warn({ err }, "email send failed"));
    }
  }

  const [updated] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
  res.json(toTxResponse(updated));
});

// Finance: mark approved withdrawal as paid (actual payment confirmed)
router.patch("/finance/mark-paid/:id", authMiddleware, requireRole("admin", "finance"), async (req: AuthRequest, res): Promise<void> => {
  const id = Number(req.params.id);
  const [tx] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
  if (!tx || tx.type !== "withdrawal" || tx.status !== "approved") {
    res.status(400).json({ error: "Invalid or not yet approved withdrawal" });
    return;
  }
  // Atomic: status update + balance deduction together to prevent partial state
  await db.transaction(async (dbTx: any) => {
    await dbTx.update(transactionsTable).set({ status: "completed" }).where(eq(transactionsTable.id, id));
    await dbTx.update(walletsTable).set({
      balance: sql`balance - ${parseFloat(tx.amount as string)}`,
      pendingBalance: sql`pending_balance - ${parseFloat(tx.amount as string)}`,
    }).where(eq(walletsTable.userId, tx.userId));
  });
  const [paidUser] = await db.select().from(usersTable).where(eq(usersTable.id, tx.userId)).limit(1);
  const paidMethodLabel = tx.paymentMethod === "pawapay" ? "mobile money" : (tx.paymentMethod?.replace(/_/g, " ") ?? "");
  await notify(tx.userId, "withdrawal_approved", "Payment Sent", `Your withdrawal of $${tx.amount} has been paid by finance. Please check your ${paidMethodLabel} account.`);

  // Email user
  if (paidUser?.email) {
    sendMail({
      to: paidUser.email,
      subject: "Payment Sent – ATA Sports Live",
      html: templates.withdrawalPaidUser({
        name: paidUser.fullName ?? paidUser.email,
        amount: parseFloat(tx.amount as string),
        method: tx.paymentMethod === "pawapay" ? "Mobile Money via finance" : (tx.paymentMethod?.replace(/_/g, " ") ?? ""),
        account: tx.reference ?? "",
      }),
    }).catch((err) => logger.warn({ err }, "email send failed"));
  }

  const [updated] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
  res.json(toTxResponse(updated));
});

router.patch("/admin/reject-withdrawal/:id", authMiddleware, requireRole("admin", "manager"), async (req: AuthRequest, res): Promise<void> => {
  const id = Number(req.params.id);
  const { note } = req.body as { note?: string };
  const [tx] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
  if (!tx || tx.type !== "withdrawal" || !["pending", "approved"].includes(tx.status)) {
    res.status(400).json({ error: "Invalid withdrawal" });
    return;
  }
  // Atomic: status update + fund return together to prevent partial state
  await db.transaction(async (dbTx: any) => {
    await dbTx.update(transactionsTable).set({ status: "rejected" }).where(eq(transactionsTable.id, id));
    await dbTx.update(walletsTable).set({
      withdrawableBalance: sql`withdrawable_balance + ${parseFloat(tx.amount as string)}`,
      availableBalance: sql`available_balance + ${parseFloat(tx.amount as string)}`,
      pendingBalance: sql`pending_balance - ${parseFloat(tx.amount as string)}`,
    }).where(eq(walletsTable.userId, tx.userId));
  });

  const reason = note?.trim() ? ` Reason: ${note.trim()}` : "";
  await notify(tx.userId, "withdrawal_rejected", "Withdrawal Rejected", `Your withdrawal of $${tx.amount} has been rejected.${reason}`);
  const [rejUser] = await db.select().from(usersTable).where(eq(usersTable.id, tx.userId)).limit(1);
  if (rejUser?.email) {
    sendMail({
      to: rejUser.email,
      subject: "Withdrawal Request Rejected – ATA Sports Live",
      html: templates.withdrawalRejectedUser({
        name: rejUser.fullName ?? rejUser.email,
        amount: parseFloat(tx.amount as string),
        note: note?.trim(),
      }),
    }).catch((err) => logger.warn({ err }, "email send failed"));
  }
  // If it had already reached finance, tell them to drop it from the queue.
  if (tx.status === "approved") {
    const financeUsers = await db.select().from(usersTable).where(sql`role IN ('manager', 'finance')`);
    for (const fu of financeUsers) {
      await notify(fu.id, "general", "Payment cancelled by admin",
        `Withdrawal #${tx.id} ($${parseFloat(tx.amount as string).toFixed(2)}) was recalled from the finance queue.`);
    }
  }

  const [updated] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
  res.json(toTxResponse(updated));
});

router.patch("/admin/deposit/:id/confirm", authMiddleware, requireRole("admin"), async (req: AuthRequest, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid id" }); return; }

  // Atomic: claim the transaction AND credit the wallet in one shot so a failure
  // between the two cannot leave a "completed" tx with no wallet credit.
  let claimed: typeof transactionsTable.$inferSelect | undefined;
  try {
    await db.transaction(async (dbTx: any) => {
      const [result] = await dbTx
        .update(transactionsTable)
        .set({ status: "completed" })
        .where(and(eq(transactionsTable.id, id), eq(transactionsTable.status, "pending"), eq(transactionsTable.type, "deposit")))
        .returning();
      if (!result) return; // not found / wrong state — handled below

      const amt = parseFloat(result.amount as string);
      await dbTx.update(walletsTable).set({
        balance: sql`balance + ${amt}`,
        availableBalance: sql`available_balance + ${amt}`,
        withdrawableBalance: sql`withdrawable_balance + ${amt}`,
      }).where(eq(walletsTable.userId, result.userId));

      claimed = result;
    });
  } catch (err) {
    logger.error({ err, id }, "deposit confirm transaction failed");
    res.status(500).json({ error: "Failed to confirm deposit" });
    return;
  }

  if (!claimed) {
    // Either not found, wrong type, or already processed by another path
    const [existing] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
    if (!existing) { res.status(404).json({ error: "Transaction not found" }); return; }
    if (existing.status === "completed") { res.json({ alreadyCompleted: true, transaction: toTxResponse(existing) }); return; }
    res.status(400).json({ error: "Must be a pending deposit" }); return;
  }

  const amt = parseFloat(claimed.amount as string);
  await notify(claimed.userId, "deposit_received", "Deposit Confirmed", `${amt.toFixed(2)} has been added to your wallet.`);

  const [updated] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
  res.json(toTxResponse(updated));
});

// Admin: fail a pending deposit (no wallet changes — balance was never credited)
router.patch("/admin/deposit/:id/fail", authMiddleware, requireRole("admin"), async (req: AuthRequest, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid id" }); return; }
  const [tx] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
  if (!tx || tx.type !== "deposit" || tx.status !== "pending") {
    res.status(400).json({ error: "Must be a pending deposit" }); return;
  }
  await db.update(transactionsTable).set({ status: "failed" }).where(eq(transactionsTable.id, id));
  await notify(tx.userId, "deposit_received", "Deposit Failed",
    `Your deposit of ${parseFloat(tx.amount as string).toFixed(2)} could not be verified and has been marked failed. Contact support if you believe this is an error.`);
  const [updated] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
  res.json(toTxResponse(updated));
});

// Admin: re-query Pesapal for a stuck pending deposit and auto-confirm if paid
router.post("/admin/deposit/:id/recheck", authMiddleware, requireRole("admin"), async (req: AuthRequest, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid id" }); return; }
  const [tx] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
  if (!tx || tx.type !== "deposit" || tx.status !== "pending") {
    res.status(400).json({ error: "Must be a pending deposit" }); return;
  }

  // orderTrackingId is stored in reference (after initiation) or inside metadata JSON
  let orderTrackingId: string | null = tx.reference ?? null;
  if (!orderTrackingId && tx.metadata) {
    try { orderTrackingId = (JSON.parse(tx.metadata as string) as any)?.orderTrackingId ?? null; } catch { /* ignore */ }
  }
  if (!orderTrackingId) {
    res.status(400).json({ error: "No gateway reference on this transaction — use manual Confirm instead" }); return;
  }

  const confirmed = await confirmPesapalPayment(orderTrackingId, tx.transactionId);
  const [updated] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
  res.json({ confirmed, transaction: toTxResponse(updated) });
});

router.post("/redeem-voucher", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const { code } = req.body;
  if (!code || typeof code !== "string") {
    res.status(400).json({ error: "Voucher code is required" });
    return;
  }
  const normalized = code.replace(/[-\s]/g, "").toUpperCase().trim();

  // Look up the voucher first (to get its amount and give a meaningful 404)
  const [voucher] = await db.select().from(vouchersTable).where(eq(vouchersTable.code, normalized)).limit(1);
  if (!voucher) { res.status(404).json({ error: "Invalid voucher code" }); return; }

  const amount = parseFloat(voucher.amount as string);

  // Fully atomic: claim voucher, credit wallet, and insert audit record in one transaction.
  // If any step fails the whole thing rolls back — no dangling claimed-but-uncredited state.
  const inserted = await db.transaction(async (dbTx: any) => {
    // Step 1: claim — WHERE is_redeemed = false prevents double-redeem under concurrency.
    const [claimed] = await dbTx
      .update(vouchersTable)
      .set({ isRedeemed: true, redeemedBy: req.userId!, redeemedAt: new Date() })
      .where(and(eq(vouchersTable.id, voucher.id), eq(vouchersTable.isRedeemed, false)))
      .returning();
    if (!claimed) return null; // already redeemed — signal to abort response below

    // Step 2: credit the BONUS wallet only. Vouchers are treated as bonus
    // deposits — streaming only, not withdrawable and not usable for predictions.
    const [currentWallet] = await dbTx.select().from(walletsTable).where(eq(walletsTable.userId, req.userId!)).limit(1);
    const balanceBefore = Number(currentWallet?.bonusBalance ?? 0);
    const balanceAfter = balanceBefore + amount;
    await dbTx.update(walletsTable).set({
      bonusBalance: sql`bonus_balance + ${amount}`,
    }).where(eq(walletsTable.userId, req.userId!));

    // Step 3: audit record (cash transaction ledger + bonus ledger)
    const [tx] = await dbTx.insert(transactionsTable).values({
      transactionId: `VCH-${voucher.code}`,
      userId: req.userId!,
      type: "bonus_deposit",
      amount: String(amount),
      status: "completed",
      paymentMethod: "internal",
      description: `Voucher ${voucher.code} redeemed to Bonus Wallet`,
    }).returning();

    await dbTx.insert(bonusTransactionsTable).values({
      userId: req.userId!,
      type: "earned",
      amount: String(amount),
      balanceBefore: String(balanceBefore),
      balanceAfter: String(balanceAfter),
      reference: `VCH-${voucher.code}`,
      description: `Voucher ${voucher.code} redeemed`,
    });

    return tx;
  });

  if (!inserted) {
    res.status(400).json({ error: "This voucher has already been redeemed" });
    return;
  }

  await notify(req.userId!, "deposit_received", "Voucher Redeemed", `${amount.toFixed(2)} has been added to your Bonus Wallet (streaming only).`);
  res.json({ success: true, amount, transaction: toTxResponse(inserted) });
});

router.get("/admin/wallets", authMiddleware, requireRole("admin"), async (req: AuthRequest, res): Promise<void> => {
  const page = Number(req.query.page) || 1;
  const limit = Number(req.query.limit) || 20;
  const offset = (page - 1) * limit;

  const [{ count }] = await db.select({ count: sql<number>`count(*)` }).from(walletsTable);
  const wallets = await db.select().from(walletsTable).limit(limit).offset(offset);
  res.json({ wallets: wallets.map(toWalletResponse), total: Number(count), page, limit });
});

// ── PAWAPAY ──────────────────────────────────────────────────────────────────

router.post("/pawapay/deposit", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const { amount, phoneNumber, provider } = req.body;
  const amountUsd = Number(amount);
  if (!Number.isFinite(amountUsd) || amountUsd < 1) {
    res.status(400).json({ error: "Minimum deposit amount is $1.00" });
    return;
  }
  if (!phoneNumber || !provider) { res.status(400).json({ error: "phoneNumber and provider are required" }); return; }
  const roundedUsd = Math.round(amountUsd * 100) / 100;
  const msisdn = toMsisdn(String(phoneNumber), countryCodeForProvider(String(provider)));
  if (!msisdn || msisdn.length < 9 || msisdn.length > 15) {
    res.status(400).json({ error: "Enter a valid mobile money number" });
    return;
  }

  if (!(await isGatewayEnabled("pawapay"))) {
    res.status(503).json({ error: "Mobile money payments are temporarily unavailable. Please try another payment method or contact support." });
    return;
  }

  const config = await getPawapayConfig();
  if (!config) { res.status(503).json({ error: "Mobile money payments are not available right now. Please try another payment method or contact support." }); return; }
  const resolved = resolveCurrencyForProvider(config, String(provider));
  if (!resolved || !Number.isFinite(resolved.exchangeRate) || resolved.exchangeRate <= 0) {
    res.status(503).json({ error: `Mobile money payments in ${currencyForProvider(String(provider))} are not available right now. Please contact support.` });
    return;
  }

  const depositId = uuidv4();
  const localAmount = toLocalAmount(roundedUsd, config, resolved.exchangeRate);
  const [tx] = await db.insert(transactionsTable).values({
    transactionId: depositId,
    userId: req.userId!,
    type: "deposit",
    amount: roundedUsd.toFixed(2),
    status: "pending",
    paymentMethod: "pawapay",
    description: `Finance deposit (${resolved.currency} ${localAmount}) to ${msisdn}`,
    metadata: JSON.stringify({
      depositId,
      flow: "direct",
      provider,
      phoneNumber: msisdn,
      currency: resolved.currency,
      localAmount,
      exchangeRate: resolved.exchangeRate,
      country: resolved.country,
    }),
  }).returning();

  try {
    const result = await pawapayInitiateDeposit(config, {
      depositId,
      amount: roundedUsd,
      phoneNumber: msisdn,
      provider,
      clientReferenceId: tx.transactionId,
      currency: resolved.currency,
      exchangeRate: resolved.exchangeRate,
    });

    res.status(201).json({
      depositId,
      status: result.status,
      amount: roundedUsd,
      localAmount,
      currency: resolved.currency,
      phoneNumber: msisdn,
    });
  } catch (err: any) {
    await failPawapayTransaction(depositId, ["pending"]);
    req.log.error({ err }, "PawaPay deposit initiation error");
    const msg = String(err?.message || "Payment gateway error");
    // Do not expose gateway/token details to end users.
    const userMsg = /authentication|api token/i.test(msg)
      ? "Finance could not start this payment. Please try again later or contact support."
      : msg.replace(/PawaPay/gi, "finance");
    res.status(502).json({ error: userMsg });
  }
});

router.get("/pawapay/deposit/status", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const { depositId } = req.query;
  if (!depositId) { res.status(400).json({ error: "depositId required" }); return; }
  const [tx] = await db.select().from(transactionsTable)
    .where(and(eq(transactionsTable.transactionId, depositId as string), eq(transactionsTable.userId, req.userId!)))
    .limit(1);
  if (!tx) { res.status(404).json({ error: "Transaction not found" }); return; }

  let current = tx;
  if (tx.status === "pending") {
    const config = await getPawapayConfig();
    if (config) {
      try {
        // Round-trip with PawaPay so a delayed/missed callback doesn't leave the UI stuck.
        const data = await pawapayGetDepositStatus(config, depositId as string);
        if (data) {
          if (data.status === "COMPLETED") {
            await settlePawapayDeposit(depositId as string, {
              localAmount: data.amount,
              currency: data.currency,
              gatewayLabel: "finance",
            });
          } else if (data.status === "FAILED" || data.status === "CANCELLED") {
            await failPawapayTransaction(depositId as string, ["pending"]);
          }
        }
      } catch (err) {
        logger.error({ err, depositId }, "PawaPay deposit status refresh failed");
      }
      const [fresh] = await db.select().from(transactionsTable)
        .where(eq(transactionsTable.id, tx.id)).limit(1);
      if (fresh) current = fresh;
    }
  }

  res.json({
    status: current.status,
    amount: parseFloat(current.amount as string),
    depositId,
  });
});

router.post("/pawapay/checkout", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const amountUsd = Number(req.body?.amount);
  if (!Number.isFinite(amountUsd) || amountUsd < 1) {
    res.status(400).json({ error: "Minimum deposit amount is $1.00" });
    return;
  }
  const roundedUsd = Math.round(amountUsd * 100) / 100;

  if (!(await isGatewayEnabled("pawapay"))) {
    res.status(503).json({ error: "Mobile money payments are temporarily unavailable. Please try another payment method or contact support." });
    return;
  }

  const config = await getPawapayConfig();
  if (!config) { res.status(503).json({ error: "Mobile money payments are not available right now. Please try another payment method or contact support." }); return; }
  if (!Number.isFinite(config.exchangeRate) || config.exchangeRate <= 0) {
    res.status(503).json({ error: "Mobile money exchange rate is not configured. Please contact support." });
    return;
  }

  const checkoutId = uuidv4();
  const localAmount = toLocalAmount(roundedUsd, config);
  const country = countryForCurrency(config.currency);
  const returnUrl = `${getAppBaseUrl()}/wallet?payment=pending&gateway=pawapay&ref=${checkoutId}`;

  const [tx] = await db.insert(transactionsTable).values({
    transactionId: checkoutId,
    userId: req.userId!,
    type: "deposit",
    amount: roundedUsd.toFixed(2),
    status: "pending",
    paymentMethod: "pawapay",
    description: `Finance checkout (${config.currency} ${localAmount})`,
    metadata: JSON.stringify({
      flow: "checkout",
      checkoutId,
      provider: "pawapay_checkout",
      currency: config.currency,
      localAmount,
      exchangeRate: config.exchangeRate,
      country,
    }),
  }).returning();

  try {
    const result = await pawapayInitiateCheckout(config, {
      checkoutId,
      amountUsd: roundedUsd,
      returnUrl,
      clientReferenceId: checkoutId,
    });
    if (!result.redirectUrl) {
      throw new Error("PawaPay did not return a checkout redirect URL");
    }

    await db.update(transactionsTable).set({
      reference: result.checkoutCode ?? null,
      metadata: JSON.stringify({
        flow: "checkout",
        checkoutId,
        provider: "pawapay_checkout",
        currency: config.currency,
        localAmount,
        exchangeRate: config.exchangeRate,
        country,
        checkoutCode: result.checkoutCode ?? null,
      }),
    }).where(eq(transactionsTable.id, tx.id));

    res.status(201).json({
      checkoutId,
      transactionId: checkoutId,
      status: result.status,
      redirectUrl: result.redirectUrl,
      checkoutCode: result.checkoutCode ?? null,
      amount: roundedUsd,
      localAmount,
      currency: config.currency,
    });
  } catch (err: any) {
    await failPawapayTransaction(checkoutId, ["pending"]);
    req.log.error({ err, checkoutId }, "PawaPay checkout initiation error");
    res.status(502).json({ error: err.message || "Payment gateway error" });
  }
});

router.get("/pawapay/checkout/status", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const ref = typeof req.query.ref === "string" ? req.query.ref : "";
  if (!ref) { res.status(400).json({ error: "ref required" }); return; }

  const [tx] = await db.select().from(transactionsTable)
    .where(and(eq(transactionsTable.transactionId, ref), eq(transactionsTable.userId, req.userId!)))
    .limit(1);
  if (
    !tx ||
    tx.type !== "deposit" ||
    tx.paymentMethod !== "pawapay" ||
    parseTxMetadata(tx.metadata).flow !== "checkout"
  ) {
    res.status(404).json({ error: "Transaction not found" });
    return;
  }

  let current = tx;
  if (tx.status === "pending") {
    const config = await getPawapayConfig();
    if (config) {
      try {
        const checkout = await pawapayGetCheckoutStatus(config, ref);
        if (checkout) {
          await settlePawapayCheckout(checkout);
        }
      } catch (err) {
        logger.error({ err, ref }, "PawaPay checkout status refresh failed");
      }
      const [fresh] = await db.select().from(transactionsTable)
        .where(eq(transactionsTable.id, tx.id)).limit(1);
      if (fresh) current = fresh;
    }
  }

  res.json({
    status: current.status,
    amount: parseFloat(current.amount as string),
    checkoutCode: current.reference,
  });
});

router.post("/pawapay/callback/deposit", async (req, res): Promise<void> => {
  if (!(await authorizePawapayCallback(req, res, "deposit"))) return;
  const { depositId } = (req.body ?? {}) as { depositId?: string };
  if (!depositId) { res.status(200).json({ ok: true, ignored: true }); return; }

  const [tx] = await db.select().from(transactionsTable)
    .where(eq(transactionsTable.transactionId, depositId)).limit(1);
  if (!tx || tx.type !== "deposit" || tx.paymentMethod !== "pawapay") {
    res.status(200).json({ ok: true, ignored: true });
    return;
  }
  if (tx.status !== "pending") {
    res.status(200).json({ ok: true, status: tx.status, ignored: true });
    return;
  }

  const config = await getPawapayConfig();
  if (!config) { res.status(503).json({ error: "PawaPay is not configured" }); return; }

  try {
    // Round-trip to PawaPay before crediting so forged/unsigned callbacks cannot mint balance.
    const data = await pawapayGetDepositStatus(config, depositId);
    if (!data) {
      logger.warn({ depositId }, "PawaPay deposit callback: deposit not found at provider");
      res.status(200).json({ ok: true, status: "NOT_FOUND", ignored: true });
      return;
    }

    let result: string = "ignored";
    if (data.status === "COMPLETED") {
      result = await settlePawapayDeposit(depositId, {
        localAmount: data.amount,
        currency: data.currency,
        gatewayLabel: "finance",
      });
    } else if (data.status === "FAILED" || data.status === "CANCELLED") {
      result = await failPawapayTransaction(depositId, ["pending"]);
    }
    logger.info({ depositId, providerStatus: data.status, result }, "PawaPay deposit callback processed");
    res.status(200).json({ ok: true, status: data.status, result });
  } catch (err) {
    logger.error({ err, depositId }, "PawaPay deposit callback failed");
    res.status(500).json({ error: "Callback processing failed" });
  }
});

router.post("/pawapay/callback/payout", async (req, res): Promise<void> => {
  if (!(await authorizePawapayCallback(req, res, "payout"))) return;
  const { payoutId } = (req.body ?? {}) as { payoutId?: string };
  if (!payoutId) { res.status(200).json({ ok: true, ignored: true }); return; }

  const [tx] = await db.select().from(transactionsTable)
    .where(eq(transactionsTable.transactionId, payoutId)).limit(1);
  if (!tx || tx.type !== "withdrawal" || tx.paymentMethod !== "pawapay") {
    res.status(200).json({ ok: true, ignored: true });
    return;
  }
  if (tx.status !== "approved" && tx.status !== "pending") {
    res.status(200).json({ ok: true, status: tx.status, ignored: true });
    return;
  }

  const config = await getPawapayConfig();
  if (!config) { res.status(503).json({ error: "PawaPay is not configured" }); return; }

  try {
    const data = await pawapayGetPayoutStatus(config, payoutId);
    if (!data) {
      logger.warn({ payoutId }, "PawaPay payout callback: payout not found at provider");
      res.status(200).json({ ok: true, status: "NOT_FOUND", ignored: true });
      return;
    }

    let result: string = "ignored";
    if (data.status === "COMPLETED") {
      result = await settlePawapayPayout(payoutId, "COMPLETED", {
        localAmount: data.amount,
        currency: data.currency,
      });
    } else if (data.status === "FAILED" || data.status === "CANCELLED") {
      result = await settlePawapayPayout(payoutId, data.status);
    }
    logger.info({ payoutId, providerStatus: data.status, result }, "PawaPay payout callback processed");
    res.status(200).json({ ok: true, status: data.status, result });
  } catch (err) {
    logger.error({ err, payoutId }, "PawaPay payout callback failed");
    res.status(500).json({ error: "Callback processing failed" });
  }
});

router.post("/pawapay/callback/refund", async (req, res): Promise<void> => {
  if (!(await authorizePawapayCallback(req, res, "refund"))) return;
  const { refundId, status, amount, currency, depositId } = (req.body ?? {}) as {
    refundId?: string;
    status?: string;
    amount?: string | number;
    currency?: string;
    depositId?: string;
  };
  // Refund initiation is not implemented yet; acknowledge and audit only.
  logger.info(
    { refundId, depositId, status, amount, currency },
    "PawaPay refund callback received (audit only)"
  );
  res.status(200).json({ ok: true });
});

router.post("/pawapay/callback/checkout", async (req, res): Promise<void> => {
  if (!(await authorizePawapayCallback(req, res, "checkout"))) return;
  const { checkoutId } = (req.body ?? {}) as { checkoutId?: string };
  if (!checkoutId) { res.status(200).json({ ok: true, ignored: true }); return; }

  const [tx] = await db.select().from(transactionsTable)
    .where(eq(transactionsTable.transactionId, checkoutId)).limit(1);
  if (
    !tx ||
    tx.type !== "deposit" ||
    tx.paymentMethod !== "pawapay" ||
    parseTxMetadata(tx.metadata).flow !== "checkout"
  ) {
    res.status(200).json({ ok: true, ignored: true });
    return;
  }
  if (tx.status !== "pending") {
    res.status(200).json({ ok: true, status: tx.status, ignored: true });
    return;
  }

  const config = await getPawapayConfig();
  if (!config) { res.status(503).json({ error: "PawaPay is not configured" }); return; }

  try {
    const checkout = await pawapayGetCheckoutStatus(config, checkoutId);
    if (!checkout) {
      logger.warn({ checkoutId }, "PawaPay checkout callback: checkout not found at provider");
      res.status(200).json({ ok: true, status: "NOT_FOUND", ignored: true });
      return;
    }
    const result = await settlePawapayCheckout(checkout);
    logger.info({ checkoutId, providerStatus: checkout.status, result }, "PawaPay checkout callback processed");
    res.status(200).json({ ok: true, status: checkout.status, result });
  } catch (err) {
    logger.error({ err, checkoutId }, "PawaPay checkout callback failed");
    res.status(500).json({ error: "Callback processing failed" });
  }
});

router.post("/pawapay/withdraw", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const { amount, phoneNumber, provider } = req.body;
  const amountNum = Number(amount);
  if (!amount || !Number.isFinite(amountNum) || amountNum <= 0) { res.status(400).json({ error: "Invalid amount" }); return; }
  if (!phoneNumber || !provider) { res.status(400).json({ error: "phoneNumber and provider are required" }); return; }

  if (!(await isGatewayEnabled("pawapay"))) {
    res.status(503).json({ error: "Mobile money payments are temporarily unavailable. Please try another payment method or contact support." });
    return;
  }

  const config = await getPawapayConfig();
  if (!config) { res.status(503).json({ error: "Mobile money payments are not available right now. Please try another payment method or contact support." }); return; }
  const resolved = resolveCurrencyForProvider(config, String(provider));
  if (!resolved || !Number.isFinite(resolved.exchangeRate) || resolved.exchangeRate <= 0) {
    res.status(503).json({ error: `Mobile money payments in ${currencyForProvider(String(provider))} are not available right now. Please contact support.` });
    return;
  }

  const msisdn = toMsisdn(String(phoneNumber), countryCodeForProvider(String(provider)));
  if (!msisdn || msisdn.length < 9 || msisdn.length > 15) {
    res.status(400).json({ error: "Enter a valid mobile money number" });
    return;
  }

  const [wallet] = await db.select().from(walletsTable).where(eq(walletsTable.userId, req.userId!)).limit(1);
  if (!wallet || parseFloat(wallet.withdrawableBalance as string) < amountNum) {
    res.status(400).json({ error: "Insufficient withdrawable balance" });
    return;
  }

  // Queue for manager/admin approval before sending to PawaPay.
  const payoutId = uuidv4();
  const localAmount = toLocalAmount(amountNum, config, resolved.exchangeRate);
  const [tx] = await db.transaction(async (dbTx: any) => {
    await dbTx.update(walletsTable).set({
      withdrawableBalance: sql`withdrawable_balance - ${amountNum}`,
      availableBalance: sql`available_balance - ${amountNum}`,
      pendingBalance: sql`pending_balance + ${amountNum}`,
    }).where(eq(walletsTable.userId, req.userId!));
    return dbTx.insert(transactionsTable).values({
      transactionId: payoutId,
      userId: req.userId!,
      type: "withdrawal",
      amount: amountNum.toFixed(2),
      status: "pending",
      paymentMethod: "pawapay",
      reference: msisdn,
      description: `Withdrawal via finance (${provider}) to ${msisdn} (pending approval)`,
      metadata: JSON.stringify({
        provider,
        phoneNumber: msisdn,
        currency: resolved.currency,
        localAmount,
        exchangeRate: resolved.exchangeRate,
        country: resolved.country,
        requestedVia: "pawapay_withdraw",
      }),
    }).returning();
  });

  res.status(201).json(toTxResponse(tx));
});

router.get("/pawapay/status", async (_req, res): Promise<void> => {
  const config = await getPawapayConfig();
  res.json({
    configured: !!config,
    environment: config?.environment ?? null,
    currency: config?.currency ?? null,
    currencies: config ? Object.keys(config.currencyRates).length ? config.currencyRates : undefined : undefined,
  });
});

router.get("/gateway-status", async (_req, res): Promise<void> => {
  const [pawapayConfig, pesapalEnabled, pawapayEnabled] = await Promise.all([
    getPawapayConfig(),
    isGatewayEnabled("pesapal"),
    isGatewayEnabled("pawapay"),
  ]);
  res.json({
    pesapalEnabled,
    pawapayEnabled,
    pawapayConfigured: !!pawapayConfig,
    pawapayCurrency: pawapayConfig?.currency ?? null,
    // Effective USD→local rates (admin overrides merged over built-in defaults).
    pawapayCurrencyRates: pawapayConfig
      ? { ...DEFAULT_CURRENCY_RATES, [pawapayConfig.currency]: pawapayConfig.exchangeRate, ...pawapayConfig.currencyRates }
      : {},
  });
});

// ── PESAPAL ──────────────────────────────────────────────────────────────────

router.post("/pesapal/initiate", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const { amount } = req.body;
  if (!amount || Number(amount) <= 0) {
    res.status(400).json({ error: "Invalid amount" });
    return;
  }

  if (!(await isGatewayEnabled("pesapal"))) {
    res.status(503).json({ error: "Pesapal is temporarily unavailable. Please try another payment method or contact support." });
    return;
  }

  const config = await getPesapalConfig();
  if (!config) {
    res.status(503).json({ error: "Pesapal payment gateway is not configured. Contact admin." });
    return;
  }

  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
  if (!user) { res.status(404).json({ error: "User not found" }); return; }

  const merchantRef = `DEP-${uuidv4().split("-")[0].toUpperCase()}`;

  const [tx] = await db
    .insert(transactionsTable)
    .values({
      transactionId: merchantRef,
      userId: req.userId!,
      type: "deposit",
      amount: Number(amount).toFixed(2),
      status: "pending",
      paymentMethod: "pesapal",
      description: `Pesapal deposit of ${config.currency} ${amount}`,
    })
    .returning();

  try {
    const token = await getAccessToken(config);
    const host = `${req.protocol}://${req.get("host")}`;
    const ipnUrl = `${host}/api/wallet/pesapal/ipn`;
    const callbackUrl = `${host}/api/wallet/pesapal/callback`;
    const ipnId = await ensureIPN(config, token, ipnUrl);

    const order = await submitOrder(config, token, {
      merchantRef,
      amount: Number(amount),
      currency: config.currency,
      callbackUrl,
      notificationId: ipnId,
      firstName: user.fullName?.split(" ")[0] || "",
      lastName: user.fullName?.split(" ").slice(1).join(" ") || "",
      email: user.email,
      phone: user.phone || "",
    });

    await db
      .update(transactionsTable)
      .set({ reference: order.orderTrackingId, metadata: JSON.stringify({ orderTrackingId: order.orderTrackingId }) })
      .where(eq(transactionsTable.id, tx.id));

    res.status(201).json({ redirectUrl: order.redirectUrl, transactionId: merchantRef, orderTrackingId: order.orderTrackingId });
  } catch (err: any) {
    await db.update(transactionsTable).set({ status: "failed" }).where(eq(transactionsTable.id, tx.id));
    req.log.error({ err }, "Pesapal initiate error");
    res.status(502).json({ error: err.message || "Payment gateway error" });
  }
});

async function confirmPesapalPayment(orderTrackingId: string, merchantRef: string): Promise<boolean> {
  const config = await getPesapalConfig();
  if (!config) return false;

  try {
    const token = await getAccessToken(config);
    const status = await getTransactionStatus(config, token, orderTrackingId);

    if (status.statusCode === 2 || status.statusCode === 3) {
      // Payment failed/reversed — mark failed only if still pending (idempotent)
      await db
        .update(transactionsTable)
        .set({ status: "failed" })
        .where(and(eq(transactionsTable.transactionId, merchantRef), eq(transactionsTable.status, "pending")));
      return false;
    }

    if (status.statusCode !== 1) {
      // Still processing or unknown — leave as pending
      return false;
    }

    // Atomically claim the pending→completed transition.
    // If callback and IPN fire concurrently, only one UPDATE will match
    // (the other finds status already 'completed') — preventing double-credit.
    const [updated] = await db
      .update(transactionsTable)
      .set({ status: "completed", reference: orderTrackingId })
      .where(and(eq(transactionsTable.transactionId, merchantRef), eq(transactionsTable.status, "pending")))
      .returning();

    if (!updated) {
      // Another concurrent call already completed this transaction
      return true;
    }

    const amt = parseFloat(updated.amount as string);
    await db.update(walletsTable).set({
      balance: sql`balance + ${amt}`,
      availableBalance: sql`available_balance + ${amt}`,
      withdrawableBalance: sql`withdrawable_balance + ${amt}`,
    }).where(eq(walletsTable.userId, updated.userId));

    await notify(updated.userId, "deposit_received", "Deposit Confirmed", `${amt.toFixed(2)} has been added to your wallet via Pesapal.`);

    // Check for matching automatic promotions
    const matchingPromo = await findMatchingAutoPromo(amt);
    if (matchingPromo) {
      const alreadyAccepted = await db.select().from(promotionTermsAcceptanceTable).where(
        and(eq(promotionTermsAcceptanceTable.userId, updated.userId), eq(promotionTermsAcceptanceTable.promotionId, matchingPromo.id))
      ).limit(1);
      if (!alreadyAccepted.length) {
        await notify(updated.userId, "deposit_received", "🎁 Bonus Waiting!",
          `You qualify for a bonus from "${matchingPromo.name}"! Go to your Wallet to claim it.`);
      } else {
        await creditBonus(updated.userId, matchingPromo, amt);
      }
    }

    logger.info({ merchantRef, orderTrackingId }, "Pesapal deposit confirmed");
    return true;
  } catch (err) {
    logger.error({ err, orderTrackingId }, "Pesapal confirmation error");
    return false;
  }
}

router.get("/pesapal/callback", async (req, res): Promise<void> => {
  const orderTrackingId = req.query["OrderTrackingId"] as string;
  const merchantRef = req.query["OrderMerchantReference"] as string;

  if (!orderTrackingId || !merchantRef) {
    res.redirect("/?payment=error");
    return;
  }

  const success = await confirmPesapalPayment(orderTrackingId, merchantRef);
  res.redirect(`/wallet?payment=${success ? "success" : "pending"}&ref=${merchantRef}`);
});

router.get("/pesapal/ipn", async (req, res): Promise<void> => {
  const orderTrackingId = req.query["orderTrackingId"] as string;
  const merchantRef = req.query["orderMerchantReference"] as string;

  if (orderTrackingId && merchantRef) {
    await confirmPesapalPayment(orderTrackingId, merchantRef).catch((err) =>
      logger.error({ err }, "IPN confirmation error")
    );
  }

  res.json({ orderNotificationType: "IPNCHANGE", orderTrackingId, orderMerchantReference: merchantRef, status: 200 });
});

router.get("/pesapal/status", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const { ref } = req.query;
  if (!ref) { res.status(400).json({ error: "ref required" }); return; }

  const [tx] = await db
    .select()
    .from(transactionsTable)
    .where(eq(transactionsTable.transactionId, ref as string))
    .limit(1);

  if (!tx || tx.userId !== req.userId) {
    res.status(404).json({ error: "Transaction not found" });
    return;
  }
  res.json({ status: tx.status, amount: parseFloat(tx.amount as string) });
});

router.post("/admin/adjust", authMiddleware, requireRole("admin"), async (req: AuthRequest, res): Promise<void> => {
  const { userId, amount, type, description } = req.body;
  if (!userId || !amount || !type) {
    res.status(400).json({ error: "userId, amount, type required" });
    return;
  }
  if (!["credit", "debit"].includes(type)) {
    res.status(400).json({ error: "type must be 'credit' or 'debit'" });
    return;
  }
  const amt = parseFloat(String(amount));
  if (isNaN(amt) || amt <= 0) {
    res.status(400).json({ error: "amount must be a positive number" });
    return;
  }

  const [wallet] = await db.select().from(walletsTable).where(eq(walletsTable.userId, Number(userId))).limit(1);
  if (!wallet) {
    res.status(404).json({ error: "Wallet not found" });
    return;
  }

  if (type === "debit") {
    const available = parseFloat(wallet.availableBalance as string);
    if (available < amt) {
      res.status(400).json({ error: `Insufficient balance. Available: $${available.toFixed(2)}` });
      return;
    }
    await db.update(walletsTable).set({
      balance: sql`balance - ${amt}`,
      availableBalance: sql`available_balance - ${amt}`,
      withdrawableBalance: sql`GREATEST(withdrawable_balance - ${amt}, 0)`,
    }).where(eq(walletsTable.userId, Number(userId)));
  } else {
    await db.update(walletsTable).set({
      balance: sql`balance + ${amt}`,
      availableBalance: sql`available_balance + ${amt}`,
      withdrawableBalance: sql`withdrawable_balance + ${amt}`,
    }).where(eq(walletsTable.userId, Number(userId)));
  }

  await db.insert(transactionsTable).values({
    transactionId: `ADJ-${uuidv4().split("-")[0].toUpperCase()}`,
    userId: Number(userId),
    type: type === "credit" ? "deposit" : "withdrawal",
    amount: amt.toString(),
    status: "completed",
    paymentMethod: "internal",
    description: description || `Admin manual ${type}`,
  });

  await notify(Number(userId), type === "credit" ? "deposit_received" : "withdrawal_approved",
    type === "credit" ? "Wallet Credited" : "Wallet Debited",
    `Your wallet has been ${type === "credit" ? "credited" : "debited"} $${amt.toFixed(2)} by admin.`
  );

  const [updated] = await db.select().from(walletsTable).where(eq(walletsTable.userId, Number(userId))).limit(1);
  res.json({ wallet: toWalletResponse(updated) });
});

export default router;
