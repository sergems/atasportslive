import {
  db,
  transactionsTable,
  walletsTable,
  promotionTermsAcceptanceTable,
} from "@workspace/db";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { notify } from "./notify";
import { logger } from "./logger";
import { creditBonus, findMatchingAutoPromo } from "../routes/promotions";
import {
  getCheckoutStatus,
  getDepositStatus,
  getPayoutStatus,
  getPawapayConfig,
  type CheckoutData,
} from "./pawapay";

type TransactionStatus = typeof transactionsTable.$inferSelect["status"];

export type CheckoutSettlementResult = "completed" | "failed" | "ignored";

export interface LocalAmountExpectation {
  localAmount?: string;
  currency?: string;
}

export interface DepositSettlementOptions {
  /** Provider-reported local amount to validate against our stored expected amount. */
  localAmount?: string;
  /** Provider-reported local currency to validate against our stored expected currency. */
  currency?: string;
  gatewayLabel?: string;
}

export interface PayoutSettlementOptions {
  localAmount?: string;
  currency?: string;
}

/**
 * Compare the provider's reported currency/amount with what we expected to
 * receive. Missing information on either side is not treated as a mismatch.
 */
export function verifyProviderAmount(
  expected: LocalAmountExpectation,
  provided: LocalAmountExpectation
): boolean {
  if (
    expected.currency &&
    provided.currency &&
    expected.currency.toUpperCase() !== provided.currency.toUpperCase()
  ) {
    return false;
  }
  if (expected.localAmount && provided.localAmount) {
    const a = Number(expected.localAmount);
    const b = Number(provided.localAmount);
    if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a - b) > 0.000001) {
      return false;
    }
  }
  return true;
}

export function parseTxMetadata(metadata: string | null | undefined): Record<string, any> {
  if (!metadata) return {};
  try {
    const parsed = JSON.parse(metadata);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, any>) : {};
  } catch {
    return {};
  }
}

/** Find the completed deposit attempt for a checkout, if any. */
export function getCompletedCheckoutAttempt(checkout: CheckoutData) {
  if (checkout.deposit?.status === "COMPLETED") return checkout.deposit;
  return checkout.depositsHistory?.find((attempt) => attempt.status === "COMPLETED");
}

/**
 * Expected local amount/currency are read from the metadata stored when the
 * transaction was created. Legacy transactions without this metadata skip the
 * local-amount comparison rather than guessing from today's exchange rate.
 */
function expectedLocalFor(
  tx: typeof transactionsTable.$inferSelect
): LocalAmountExpectation {
  const meta = parseTxMetadata(tx.metadata);
  const currency = typeof meta.currency === "string" ? meta.currency : undefined;
  let localAmount: string | undefined;
  if (typeof meta.localAmount === "string" || typeof meta.localAmount === "number") {
    localAmount = String(meta.localAmount);
  }
  return { currency, localAmount };
}

async function notifyDepositConfirmation(
  userId: number,
  amount: number,
  gatewayLabel: string
): Promise<void> {
  try {
    void gatewayLabel; // Never name the gateway to users; deposits are credited "via finance".
    await notify(
      userId,
      "deposit_received",
      "Deposit Confirmed",
      `$${amount.toFixed(2)} credited to your wallet via finance.`
    );

    const matchingPromo = await findMatchingAutoPromo(amount);
    if (!matchingPromo) return;
    const alreadyAccepted = await db
      .select()
      .from(promotionTermsAcceptanceTable)
      .where(
        and(
          eq(promotionTermsAcceptanceTable.userId, userId),
          eq(promotionTermsAcceptanceTable.promotionId, matchingPromo.id)
        )
      )
      .limit(1);
    if (!alreadyAccepted.length) {
      await notify(
        userId,
        "deposit_received",
        "🎁 Bonus Waiting!",
        `You qualify for a bonus from "${matchingPromo.name}"! Go to your Wallet to claim it.`
      );
    } else {
      await creditBonus(userId, matchingPromo, amount);
    }
  } catch (err) {
    logger.error({ err, userId, amount }, "PawaPay deposit post-settlement notification failed");
  }
}

/**
 * Atomically mark a pending PawaPay deposit as completed and credit the wallet.
 * Idempotent: concurrent/repeated calls credit at most once.
 */
export async function settlePawapayDeposit(
  transactionId: string,
  options: DepositSettlementOptions = {}
): Promise<CheckoutSettlementResult> {
  const [tx] = await db
    .select()
    .from(transactionsTable)
    .where(eq(transactionsTable.transactionId, transactionId))
    .limit(1);

  if (!tx || tx.type !== "deposit" || tx.paymentMethod !== "pawapay") {
    return "ignored";
  }
  if (tx.status === "completed") return "completed";
  if (tx.status !== "pending") return "ignored";

  const expected = expectedLocalFor(tx);
  if (
    !verifyProviderAmount(expected, {
      localAmount: options.localAmount,
      currency: options.currency,
    })
  ) {
    logger.error(
      {
        transactionId,
        expected,
        reported: { localAmount: options.localAmount, currency: options.currency },
      },
      "PawaPay deposit amount/currency mismatch — refusing to credit wallet"
    );
    return "ignored";
  }

  const updated = await db.transaction(async (dbTx) => {
    const [row] = await dbTx
      .update(transactionsTable)
      .set({ status: "completed" })
      .where(
        and(
          eq(transactionsTable.id, tx.id),
          eq(transactionsTable.status, "pending")
        )
      )
      .returning();
    if (!row) return null;

    const amt = parseFloat(row.amount as string);
    await dbTx
      .update(walletsTable)
      .set({
        balance: sql`balance + ${amt}`,
        availableBalance: sql`available_balance + ${amt}`,
        withdrawableBalance: sql`withdrawable_balance + ${amt}`,
      })
      .where(eq(walletsTable.userId, row.userId));
    return row;
  });

  if (!updated) {
    const [fresh] = await db
      .select({ status: transactionsTable.status })
      .from(transactionsTable)
      .where(eq(transactionsTable.id, tx.id))
      .limit(1);
    if (fresh?.status === "completed") return "completed";
    if (fresh?.status === "failed" || fresh?.status === "rejected") return "failed";
    return "ignored";
  }

  const amt = parseFloat(updated.amount as string);
  logger.info({ transactionId, amount: amt }, "PawaPay deposit settled");
  await notifyDepositConfirmation(updated.userId, amt, options.gatewayLabel || "finance");
  return "completed";
}

/** Atomically fail a pending transaction, only if it is still in one of the expected statuses. */
export async function failPawapayTransaction(
  transactionId: string,
  expectedStatuses: TransactionStatus[] = ["pending"]
): Promise<CheckoutSettlementResult> {
  const [updated] = await db
    .update(transactionsTable)
    .set({ status: "failed" })
    .where(
      and(
        eq(transactionsTable.transactionId, transactionId),
        inArray(transactionsTable.status, expectedStatuses)
      )
    )
    .returning({ id: transactionsTable.id });
  return updated ? "failed" : "ignored";
}

/**
 * Settle a PawaPay hosted checkout result.
 * A completed deposit attempt (or COMPLETED checkout status) credits the wallet.
 * Terminal failure statuses mark the transaction failed.
 */
export async function settlePawapayCheckout(
  checkout: CheckoutData
): Promise<CheckoutSettlementResult> {
  const completedAttempt = getCompletedCheckoutAttempt(checkout);
  if (checkout.status === "COMPLETED" || completedAttempt) {
    return settlePawapayDeposit(checkout.checkoutId, {
      localAmount: completedAttempt?.amount,
      currency: completedAttempt?.currency,
      gatewayLabel: "finance",
    });
  }
  if (
    checkout.status === "FAILED" ||
    checkout.status === "EXPIRED" ||
    checkout.status === "CANCELLED"
  ) {
    return failPawapayTransaction(checkout.checkoutId, ["pending"]);
  }
  return "ignored";
}

/**
 * Settle a PawaPay payout (withdrawal) result.
 * COMPLETED finalizes the withdrawal; FAILED/CANCELLED returns funds to the wallet.
 * Both transitions are atomic and idempotent.
 */
export async function settlePawapayPayout(
  payoutId: string,
  status: "COMPLETED" | "FAILED" | "CANCELLED",
  options: PayoutSettlementOptions = {}
): Promise<CheckoutSettlementResult> {
  const [tx] = await db
    .select()
    .from(transactionsTable)
    .where(eq(transactionsTable.transactionId, payoutId))
    .limit(1);

  if (!tx || tx.type !== "withdrawal" || tx.paymentMethod !== "pawapay") {
    return "ignored";
  }

  const amt = parseFloat(tx.amount as string);

  if (status === "COMPLETED") {
    if (tx.status === "completed") return "completed";
    if (tx.status !== "approved") return "ignored";

    const expected = expectedLocalFor(tx);
    if (
      !verifyProviderAmount(expected, {
        localAmount: options.localAmount,
        currency: options.currency,
      })
    ) {
      logger.error(
        {
          payoutId,
          expected,
          reported: { localAmount: options.localAmount, currency: options.currency },
        },
        "PawaPay payout amount/currency mismatch — refusing to finalize payout"
      );
      return "ignored";
    }

    const updated = await db.transaction(async (dbTx) => {
      const [row] = await dbTx
        .update(transactionsTable)
        .set({ status: "completed" })
        .where(
          and(
            eq(transactionsTable.id, tx.id),
            eq(transactionsTable.status, "approved")
          )
        )
        .returning();
      if (!row) return null;
      await dbTx
        .update(walletsTable)
        .set({
          balance: sql`balance - ${amt}`,
          pendingBalance: sql`GREATEST(pending_balance - ${amt}, 0)`,
        })
        .where(eq(walletsTable.userId, row.userId));
      return row;
    });

    if (!updated) {
      const [fresh] = await db
        .select({ status: transactionsTable.status })
        .from(transactionsTable)
        .where(eq(transactionsTable.id, tx.id))
        .limit(1);
      return fresh?.status === "completed" ? "completed" : "ignored";
    }

    logger.info({ payoutId, amount: amt }, "PawaPay payout completed");
    try {
      await notify(
        updated.userId,
        "withdrawal_approved",
        "Withdrawal Sent",
        `$${amt.toFixed(2)} has been sent to your mobile money account.`
      );
    } catch (err) {
      logger.error({ err, payoutId }, "PawaPay payout notification failed");
    }
    return "completed";
  }

  // FAILED or CANCELLED → refund locked funds back to the wallet.
  if (tx.status === "rejected" || tx.status === "failed") {
    return "failed";
  }
  if (tx.status !== "approved" && tx.status !== "pending") return "ignored";

  const refunded = await db.transaction(async (dbTx) => {
    const [row] = await dbTx
      .update(transactionsTable)
      .set({ status: "rejected" })
      .where(
        and(
          eq(transactionsTable.id, tx.id),
          inArray(transactionsTable.status, ["approved", "pending"])
        )
      )
      .returning();
    if (!row) return null;
    await dbTx
      .update(walletsTable)
      .set({
        withdrawableBalance: sql`withdrawable_balance + ${amt}`,
        availableBalance: sql`available_balance + ${amt}`,
        pendingBalance: sql`GREATEST(pending_balance - ${amt}, 0)`,
      })
      .where(eq(walletsTable.userId, row.userId));
    return row;
  });

  if (!refunded) return "ignored";

  logger.warn({ payoutId, status }, "PawaPay payout failed — funds returned to wallet");
  try {
    await notify(
      refunded.userId,
      "withdrawal_rejected",
      "Withdrawal Failed",
      `Your withdrawal of $${amt.toFixed(2)} via finance failed. Funds returned to wallet.`
    );
  } catch (err) {
    logger.error({ err, payoutId }, "PawaPay payout failure notification failed");
  }
  return "failed";
}

/**
 * Reconcile pending direct (mobile-money push) deposits with PawaPay.
 * Called periodically by the reconciliation cron and safe to run concurrently
 * with callbacks (settlement is idempotent).
 */
export async function reconcilePawapayDirectDepositTransactions(): Promise<number> {
  const config = await getPawapayConfig();
  if (!config) return 0;

  const cutoff = new Date(Date.now() - 2 * 60 * 1000);
  const pending = await db
    .select({ transactionId: transactionsTable.transactionId })
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.paymentMethod, "pawapay"),
        eq(transactionsTable.type, "deposit"),
        eq(transactionsTable.status, "pending"),
        lt(transactionsTable.createdAt, cutoff),
        sql`coalesce(${transactionsTable.metadata}, '{}')::jsonb->>'flow' IS DISTINCT FROM 'checkout'`
      )
    )
    .orderBy(transactionsTable.createdAt)
    .limit(50);

  let processed = 0;
  for (const row of pending) {
    try {
      const deposit = await getDepositStatus(config, row.transactionId);
      if (!deposit) {
        logger.warn({ depositId: row.transactionId }, "PawaPay reconciliation: direct deposit not found");
        continue;
      }
      let result: CheckoutSettlementResult = "ignored";
      if (deposit.status === "COMPLETED") {
        result = await settlePawapayDeposit(row.transactionId, {
          localAmount: deposit.amount,
          currency: deposit.currency,
          gatewayLabel: "finance",
        });
      } else if (deposit.status === "FAILED" || deposit.status === "CANCELLED") {
        result = await failPawapayTransaction(row.transactionId, ["pending"]);
      }
      if (result !== "ignored") processed++;
    } catch (err) {
      logger.error({ err, depositId: row.transactionId }, "PawaPay reconciliation failed for direct deposit");
    }
  }
  return processed;
}

/**
 * Reconcile pending hosted-checkout deposits with PawaPay.
 * Called periodically by the reconciliation cron and safe to run concurrently
 * with callbacks (settlement is idempotent).
 */
export async function reconcilePawapayCheckoutTransactions(): Promise<number> {
  const config = await getPawapayConfig();
  if (!config) return 0;

  const cutoff = new Date(Date.now() - 2 * 60 * 1000);
  const pending = await db
    .select({ transactionId: transactionsTable.transactionId })
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.paymentMethod, "pawapay"),
        eq(transactionsTable.type, "deposit"),
        eq(transactionsTable.status, "pending"),
        lt(transactionsTable.createdAt, cutoff),
        sql`coalesce(${transactionsTable.metadata}, '{}')::jsonb->>'flow' = 'checkout'`
      )
    )
    .orderBy(transactionsTable.createdAt)
    .limit(50);

  let processed = 0;
  for (const row of pending) {
    try {
      const checkout = await getCheckoutStatus(config, row.transactionId);
      if (!checkout) {
        logger.warn({ checkoutId: row.transactionId }, "PawaPay reconciliation: checkout not found");
        continue;
      }
      const result = await settlePawapayCheckout(checkout);
      if (result !== "ignored") processed++;
    } catch (err) {
      logger.error({ err, checkoutId: row.transactionId }, "PawaPay reconciliation failed for checkout");
    }
  }
  return processed;
}

/**
 * Reconcile approved PawaPay payouts that may have missed a callback.
 * Called periodically by the reconciliation cron and safe to run concurrently
 * with callbacks (settlement is idempotent).
 */
export async function reconcilePawapayPayoutTransactions(): Promise<number> {
  const config = await getPawapayConfig();
  if (!config) return 0;

  const cutoff = new Date(Date.now() - 2 * 60 * 1000);
  const pending = await db
    .select({ transactionId: transactionsTable.transactionId })
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.paymentMethod, "pawapay"),
        eq(transactionsTable.type, "withdrawal"),
        eq(transactionsTable.status, "approved"),
        lt(transactionsTable.createdAt, cutoff)
      )
    )
    .orderBy(transactionsTable.createdAt)
    .limit(50);

  let processed = 0;
  for (const row of pending) {
    try {
      const payout = await getPayoutStatus(config, row.transactionId);
      if (!payout) {
        logger.warn({ payoutId: row.transactionId }, "PawaPay reconciliation: payout not found");
        continue;
      }
      let result: CheckoutSettlementResult = "ignored";
      if (payout.status === "COMPLETED") {
        result = await settlePawapayPayout(row.transactionId, "COMPLETED", {
          localAmount: payout.amount,
          currency: payout.currency,
        });
      } else if (payout.status === "FAILED" || payout.status === "CANCELLED") {
        result = await settlePawapayPayout(row.transactionId, payout.status);
      }
      if (result !== "ignored") processed++;
    } catch (err) {
      logger.error({ err, payoutId: row.transactionId }, "PawaPay reconciliation failed for payout");
    }
  }
  return processed;
}
