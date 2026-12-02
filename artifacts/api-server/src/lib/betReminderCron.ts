import { db, betsTable, gamesTable } from "@workspace/db";
import { eq, and, sql } from "drizzle-orm";
import { broadcastToAll } from "./notify";
import { logger } from "./logger";

const TEN_MINUTES_MS = 10 * 60 * 1000;

function displayPlayerName(name?: string | null): string {
  if (!name) return "Player";
  return name.toLowerCase().replace(/(^|[\s\-''’])\S/g, (c) => c.toUpperCase());
}

async function broadcastUnmatchedBetReminders(): Promise<void> {
  const now = new Date();
  const rows = await db
    .select({
      betId: betsTable.id,
      userId: betsTable.userId,
      outcome: betsTable.outcome,
      stake: betsTable.stake,
      gameId: gamesTable.id,
      playerA: gamesTable.playerA,
      playerB: gamesTable.playerB,
      eventDate: gamesTable.eventDate,
      eventTime: gamesTable.eventTime,
      status: gamesTable.status,
    })
    .from(betsTable)
    .innerJoin(gamesTable, eq(betsTable.gameId, gamesTable.id))
    .where(and(eq(betsTable.status, "pending"), eq(gamesTable.status, "upcoming")));

  let sent = 0;
  for (const row of rows) {
    const eventStart = new Date(`${row.eventDate}T${row.eventTime || "00:00"}:00`);
    if (now >= eventStart) continue;
    const stake = parseFloat(row.stake as string);
    const picked = row.outcome === "player_a_wins" ? displayPlayerName(row.playerA) : displayPlayerName(row.playerB);
    const other = row.outcome === "player_a_wins" ? displayPlayerName(row.playerB) : displayPlayerName(row.playerA);
    broadcastToAll({
      type: "bet_activity",
      title: "Unmatched Prediction",
      message: `$${stake.toFixed(2)} is still waiting on ${picked} in ${displayPlayerName(row.playerA)} vs ${displayPlayerName(row.playerB)}. Back ${other} and match it!`,
      gameId: row.gameId,
      betId: row.betId,
      stake,
      href: `/games/${row.gameId}`,
      duration: 30000,
    }, row.userId);
    sent++;
  }
  if (sent > 0) logger.info({ sent }, "Broadcast unmatched bet reminders");
}

export function startBetReminderCron(): void {
  // Initial delay to avoid firing immediately on boot; then every 10 minutes.
  setTimeout(() => {
    broadcastUnmatchedBetReminders().catch((err) => logger.error({ err }, "bet reminder cron error"));
    setInterval(() => {
      broadcastUnmatchedBetReminders().catch((err) => logger.error({ err }, "bet reminder cron error"));
    }, TEN_MINUTES_MS);
  }, TEN_MINUTES_MS);
  logger.info("Bet reminder cron scheduled (every 10 minutes)");
}
