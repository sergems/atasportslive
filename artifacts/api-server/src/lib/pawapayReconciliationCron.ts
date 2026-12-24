import { logger } from "./logger";
import {
  reconcilePawapayCheckoutTransactions,
  reconcilePawapayDirectDepositTransactions,
  reconcilePawapayPayoutTransactions,
} from "./pawapaySettlement";

const INTERVAL_MS = 2 * 60 * 1000;
const INITIAL_DELAY_MS = 30 * 1000;

export function startPawapayReconciliationCron(): void {
  let running = false;

  const tick = () => {
    if (running) {
      logger.warn("PawaPay reconciliation cron: previous run still in progress, skipping");
      return;
    }
    running = true;
    Promise.all([
      reconcilePawapayCheckoutTransactions(),
      reconcilePawapayDirectDepositTransactions(),
      reconcilePawapayPayoutTransactions(),
    ])
      .then(([checkouts, deposits, payouts]) => {
        const count = checkouts + deposits + payouts;
        if (count > 0) {
          logger.info(
            { checkouts, deposits, payouts },
            "PawaPay reconciliation processed pending transactions"
          );
        }
      })
      .catch((err) => logger.error({ err }, "PawaPay reconciliation run failed"))
      .finally(() => {
        running = false;
      });
  };

  setTimeout(tick, INITIAL_DELAY_MS);
  setInterval(tick, INTERVAL_MS);
  logger.info("PawaPay reconciliation cron started");
}
