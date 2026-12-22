import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import fs from "fs";
import path from "path";
import {
  db,
  tournamentsTable,
  tournamentRegistrationsTable,
  tournamentMatchesTable,
  tournamentChatsTable,
  tournamentChatMessagesTable,
  transactionsTable,
  walletsTable,
  usersTable,
  type Tournament,
  type TournamentRegistration,
  type TournamentMatch,
  type TournamentChat,
} from "@workspace/db";
import { eq, sql, desc, asc, and, or, inArray } from "drizzle-orm";
import { authMiddleware, optionalAuthMiddleware, requireRole, type AuthRequest } from "../middlewares/auth";
import { notify } from "../lib/notify";
import {
  runDraw,
  buildStandings,
  type DrawRegistration,
  type DrawMatch,
  type DrawTournament,
  type NextSlot,
} from "../lib/tournament-draw";

const router = Router();

type NotifyType = Parameters<typeof notify>[1];

const FORMATS = ["single", "double", "double_to_single", "round_robin", "group_knockout"] as const;
const STATUSES = ["draft", "open", "closed", "in_progress", "completed"] as const;
const PAYMENT_METHODS = ["wallet", "pesapal"] as const;
const ALL_PAYMENT_METHODS = ["wallet", "manual", "pawapay", "pesapal"] as const;

// Roles allowed to fully administer tournaments (create, edit, draw, score, delete, ...).
const TOURNAMENT_ADMIN_ROLES = ["admin", "content_editor"] as const;
// Roles with access to the tournament control room / chats. Managers only see matches they umpire.
const TOURNAMENT_MANAGER_ROLES: readonly string[] = [...TOURNAMENT_ADMIN_ROLES, "manager"];
const isTournamentAdmin = (role?: string) => (TOURNAMENT_ADMIN_ROLES as readonly string[]).includes(role ?? "");

// ── Serializers ───────────────────────────────────────────────────────────────

function parseJsonArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

const toTournament = (t: Tournament) => ({
  id: t.id,
  slug: t.slug,
  name: t.name,
  sport: t.sport,
  format: t.format,
  entryFee: parseFloat(t.entryFee as string),
  maxPlayers: t.maxPlayers,
  startDate: t.startDate,
  endDate: t.endDate,
  venue: t.venue,
  categories: t.categories,
  description: t.description,
  terms: t.terms,
  prize: parseFloat(t.prize as string),
  prizeBreakdown: parseJsonArray<{ place: number; label: string; amount: number | string }>((t as any).prizeBreakdown),
  raceTo: t.raceTo,
  tableCount: (t as any).tableCount ?? 1,
  defaultMatchMinutes: (t as any).defaultMatchMinutes ?? 30,
  roundDurations: parseJsonArray<{ round: number; label?: string; minutes: number }>((t as any).roundDurations),
  seedBy: t.seedBy,
  status: t.status,
  publicVisible: (t as any).publicVisible ?? true,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
});

const toRegistration = (
  r: TournamentRegistration,
  user?: { fullName: string | null; email: string | null; username: string | null } | null,
) => ({
  id: r.id,
  tournamentId: r.tournamentId,
  userId: r.userId,
  participantId: r.participantId,
  status: r.status,
  paymentMethod: r.paymentMethod,
  paymentReference: r.paymentReference,
  amount: parseFloat(r.amount as string),
  acceptedTerms: r.acceptedTerms,
  displayName: (r as any).displayName ?? null,
  category: (r as any).category ?? null,
  photoUrl: (r as any).photoUrl ?? null,
  seed: r.seed,
  groupLabel: r.groupLabel,
  name: (r as any).displayName || user?.fullName || user?.username || user?.email || `Player ${r.id}`,
  accountName: user?.fullName || user?.username || user?.email || `Player ${r.id}`,
  email: user?.email ?? null,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const toMatch = (m: TournamentMatch) => ({
  id: m.id,
  tournamentId: m.tournamentId,
  round: m.round,
  roundLabel: m.roundLabel,
  bracket: m.bracket,
  matchNumber: m.matchNumber,
  playerAId: m.playerAId,
  playerBId: m.playerBId,
  winnerId: m.winnerId,
  status: m.status,
  scoreA: m.scoreA,
  scoreB: m.scoreB,
  raceTo: m.raceTo,
  tableNo: m.tableNo,
  umpireId: m.umpireId,
  scheduledAt: m.scheduledAt,
  nextMatchId: m.nextMatchId,
  nextSlot: m.nextSlot,
  loserNextMatchId: m.loserNextMatchId,
  loserNextSlot: m.loserNextSlot,
  groupLabel: m.groupLabel,
  createdAt: m.createdAt,
  updatedAt: m.updatedAt,
});

const toChat = (c: TournamentChat) => ({
  id: c.id,
  tournamentId: c.tournamentId,
  matchId: c.matchId,
  groupLabel: c.groupLabel,
  name: c.name,
  createdAt: c.createdAt,
});

// ── Shared data helpers ───────────────────────────────────────────────────────

function parseId(value: string | string[]): number | null {
  const id = Number(Array.isArray(value) ? value[0] : value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Never let NaN/Infinity reach a numeric DB column. */
function finite(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function validDate(value: unknown): Date | null {
  if (value == null) return null;
  const d = new Date(value as string);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function findTournamentById(id: number): Promise<Tournament | null> {
  const [row] = await db.select().from(tournamentsTable).where(eq(tournamentsTable.id, id)).limit(1);
  return row ?? null;
}

async function findTournamentBySlug(slug: string): Promise<Tournament | null> {
  const [row] = await db.select().from(tournamentsTable).where(eq(tournamentsTable.slug, slug)).limit(1);
  return row ?? null;
}

async function findRegistration(id: number): Promise<TournamentRegistration | null> {
  const [row] = await db.select().from(tournamentRegistrationsTable).where(eq(tournamentRegistrationsTable.id, id)).limit(1);
  return row ?? null;
}

async function findMatch(id: number): Promise<TournamentMatch | null> {
  const [row] = await db.select().from(tournamentMatchesTable).where(eq(tournamentMatchesTable.id, id)).limit(1);
  return row ?? null;
}

async function findChat(id: number): Promise<TournamentChat | null> {
  const [row] = await db.select().from(tournamentChatsTable).where(eq(tournamentChatsTable.id, id)).limit(1);
  return row ?? null;
}

async function allRegistrations(tournamentId: number) {
  return db
    .select({ reg: tournamentRegistrationsTable, user: usersTable })
    .from(tournamentRegistrationsTable)
    .leftJoin(usersTable, eq(tournamentRegistrationsTable.userId, usersTable.id))
    .where(eq(tournamentRegistrationsTable.tournamentId, tournamentId))
    .orderBy(asc(tournamentRegistrationsTable.id));
}

async function paidDrawRegistrations(tournament: Tournament): Promise<DrawRegistration[]> {
  const rows = await db
    .select({ reg: tournamentRegistrationsTable, user: usersTable })
    .from(tournamentRegistrationsTable)
    .leftJoin(usersTable, eq(tournamentRegistrationsTable.userId, usersTable.id))
    .where(
      and(
        eq(tournamentRegistrationsTable.tournamentId, tournament.id),
        inArray(tournamentRegistrationsTable.status, ["paid", "checked_in"]),
      ),
    )
    .orderBy(asc(tournamentRegistrationsTable.seed), asc(tournamentRegistrationsTable.id));
  return rows.map(({ reg, user }) => ({
    id: reg.id,
    userId: reg.userId,
    name: (reg as any).displayName || user?.fullName || user?.username || user?.email || `Player ${reg.id}`,
    participantId: reg.participantId,
    seed: reg.seed,
    groupLabel: reg.groupLabel,
  }));
}

function toDrawTournament(t: Tournament): DrawTournament {
  return {
    id: t.id,
    name: t.name,
    format: t.format,
    seedBy: t.seedBy,
    raceTo: t.raceTo,
    maxPlayers: t.maxPlayers,
    startDate: t.startDate,
    tableCount: (t as any).tableCount ?? 1,
    defaultMatchMinutes: (t as any).defaultMatchMinutes ?? 30,
    roundDurations: parseJsonArray<{ round: number; label?: string; minutes: number }>((t as any).roundDurations),
  } as any;
}

async function systemMessage(chatId: number, message: string): Promise<void> {
  await db.insert(tournamentChatMessagesTable).values({ chatId, userId: null, message });
}

async function chatForMatch(tournamentId: number, matchId: number): Promise<TournamentChat | null> {
  const [chat] = await db
    .select()
    .from(tournamentChatsTable)
    .where(and(eq(tournamentChatsTable.tournamentId, tournamentId), eq(tournamentChatsTable.matchId, matchId)))
    .limit(1);
  return chat ?? null;
}

/** Generate a globally unique, per-year participant id: ATA-2026-0001. */
async function nextParticipantId(): Promise<string> {
  const year = new Date().getUTCFullYear();
  const prefix = `ATA-${year}-`;
  const rows = await db
    .select({ participantId: tournamentRegistrationsTable.participantId })
    .from(tournamentRegistrationsTable)
    .where(sql`${tournamentRegistrationsTable.participantId} LIKE ${`${prefix}%`}`);
  let max = 0;
  for (const row of rows) {
    if (!row.participantId) continue;
    const suffix = row.participantId.slice(prefix.length);
    const n = Number.parseInt(suffix, 10);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return `${prefix}${String(max + 1).padStart(4, "0")}`;
}

async function userById(id: number) {
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, id)).limit(1);
  return user ?? null;
}

function displayName(user: { fullName: string | null; username: string | null; email: string } | null, fallbackId: number, regDisplayName?: string | null): string {
  return regDisplayName || user?.fullName || user?.username || user?.email || `Player ${fallbackId}`;
}

/** Admins and content editors may manage every match; managers only matches umpired by them. */
function canManageMatch(req: AuthRequest, match: TournamentMatch): boolean {
  if (isTournamentAdmin(req.userRole)) return true;
  return req.userRole === "manager" && match.umpireId === req.userId;
}

// ── Bracket advancement ───────────────────────────────────────────────────────

async function placeInSlot(matchId: number, slot: NextSlot | null, registrationId: number): Promise<void> {
  if (!slot) return;
  await db
    .update(tournamentMatchesTable)
    .set(slot === "a" ? { playerAId: registrationId } : { playerBId: registrationId })
    .where(eq(tournamentMatchesTable.id, matchId));
}

/**
 * Confirm a winner, wire winner/loser into their next matches, write chat
 * system messages, notify players and (if this was the decider) complete the
 * tournament.
 */
async function advance(
  tournament: Tournament,
  match: TournamentMatch,
  winnerId: number,
  loserId: number | null,
  options: { walkover?: boolean; quiet?: boolean } = {},
): Promise<TournamentMatch> {
  await db
    .update(tournamentMatchesTable)
    .set({ status: options.walkover ? "walkover" : "completed", winnerId })
    .where(eq(tournamentMatchesTable.id, match.id));

  let nextMatch: TournamentMatch | null = null;
  if (match.nextMatchId) {
    await placeInSlot(match.nextMatchId, match.nextSlot, winnerId);
    nextMatch = await findMatch(match.nextMatchId);
  }
  if (match.loserNextMatchId && loserId != null) {
    await placeInSlot(match.loserNextMatchId, match.loserNextSlot, loserId);
  }

  const oldChat = await chatForMatch(tournament.id, match.id);
  if (oldChat && loserId != null && !options.quiet) {
    const message = match.loserNextMatchId
      ? `You have dropped to the losers bracket in ${tournament.name}. Fight back!`
      : `You have been eliminated from ${tournament.name}. Better luck next time.`;
    await systemMessage(oldChat.id, message);
  }
  if (nextMatch && !options.quiet) {
    const nextChat = await chatForMatch(tournament.id, nextMatch.id);
    if (nextChat) {
      await systemMessage(
        nextChat.id,
        `Congratulations, you are drawn to ${nextMatch.roundLabel} - Match ${nextMatch.matchNumber}.`,
      );
    }
  }

  if (!options.quiet) {
    const winner = await findRegistration(winnerId);
    if (winner) {
      await notify(
        winner.userId,
        "match_result",
        "Match Won",
        `You won ${match.roundLabel} - Match ${match.matchNumber} in ${tournament.name}.`,
      );
      if (nextMatch) {
        await notify(
          winner.userId,
          "near_match",
          "Next Match",
          `You are drawn to ${nextMatch.roundLabel} - Match ${nextMatch.matchNumber} in ${tournament.name}.`,
        );
      }
    }
    if (loserId != null) {
      const loser = await findRegistration(loserId);
      if (loser) {
        await notify(
          loser.userId,
          "match_result",
          "Match Lost",
          `You lost ${match.roundLabel} - Match ${match.matchNumber} in ${tournament.name}.`,
        );
      }
    }
  }

  await maybeSeedGroupKnockout(tournament);
  await maybeCompleteTournament(tournament);

  return (await findMatch(match.id)) ?? match;
}

/** Fill TBD knockout slots from group standings once all group games resolve. */
async function maybeSeedGroupKnockout(tournament: Tournament): Promise<void> {
  if (tournament.format !== "group_knockout") return;
  const matches = await db
    .select()
    .from(tournamentMatchesTable)
    .where(eq(tournamentMatchesTable.tournamentId, tournament.id));
  const groupMatches = matches.filter((m) => m.bracket === "group" && m.groupLabel);
  const koMatches = matches.filter((m) => m.bracket === "winners");
  if (groupMatches.length === 0 || koMatches.length === 0) return;
  if (groupMatches.some((m) => !["completed", "walkover"].includes(m.status))) return;

  const firstRound = Math.min(...koMatches.map((m) => m.round));
  const firstKo = koMatches
    .filter((m) => m.round === firstRound)
    .sort((a, b) => a.matchNumber - b.matchNumber);
  if (firstKo.length === 0 || firstKo.every((m) => m.playerAId != null)) return;

  const regs = await allRegistrations(tournament.id);
  const standingsInput = regs.map(({ reg, user }) => ({
    id: reg.id,
    participantId: reg.participantId,
    name: displayName(user, reg.userId, (reg as any).displayName),
    status: reg.status,
  }));
  const standings = buildStandings(standingsInput, groupMatches);
  const labels = [...new Set(groupMatches.map((m) => m.groupLabel as string))].sort();
  const winners: number[] = [];
  const runnersUp: number[] = [];
  for (const label of labels) {
    const groupRegIds = new Set(
      regs.filter(({ reg }) => reg.groupLabel === label).map(({ reg }) => reg.id),
    );
    const top = standings.filter((s) => groupRegIds.has(s.registrationId)).slice(0, 2);
    if (top[0]) winners.push(top[0].registrationId);
    if (top[1]) runnersUp.push(top[1].registrationId);
  }
  // Winners first, then runners-up; pairing first vs last keeps group winners
  // apart from their own group's runner-up in the opening round.
  const qualifiers = [...winners, ...runnersUp];

  for (let i = 0; i < firstKo.length; i++) {
    const a = qualifiers[i] ?? null;
    const b = qualifiers[qualifiers.length - 1 - i] ?? null;
    if (a != null && a === b) continue;
    if (a == null && b == null) continue;
    await db
      .update(tournamentMatchesTable)
      .set({ playerAId: a, playerBId: b })
      .where(eq(tournamentMatchesTable.id, firstKo[i].id));
    const chat = await chatForMatch(tournament.id, firstKo[i].id);
    if (chat) {
      await systemMessage(chat.id, `Qualified! You are drawn to ${firstKo[i].roundLabel} - Match ${firstKo[i].matchNumber}.`);
    }
    for (const regId of [a, b]) {
      if (regId == null) continue;
      const reg = await findRegistration(regId);
      if (reg) {
        await notify(
          reg.userId,
          "near_match",
          "Qualified for Knockouts",
          `You qualified for ${firstKo[i].roundLabel} - Match ${firstKo[i].matchNumber} in ${tournament.name}.`,
        );
      }
    }
  }
}

async function maybeCompleteTournament(tournament: Tournament): Promise<void> {
  if (tournament.status === "completed") return;
  const matches = await db
    .select()
    .from(tournamentMatchesTable)
    .where(eq(tournamentMatchesTable.tournamentId, tournament.id));
  if (matches.length === 0 || matches.some((m) => !["completed", "walkover"].includes(m.status))) return;

  const regs = await allRegistrations(tournament.id);
  const standingsInput = regs.map(({ reg, user }) => ({
    id: reg.id,
    participantId: reg.participantId,
    name: displayName(user, reg.userId, (reg as any).displayName),
    status: reg.status,
  }));
  const standings = buildStandings(standingsInput, matches);
  const champion = standings[0];

  await db.update(tournamentsTable).set({ status: "completed" }).where(eq(tournamentsTable.id, tournament.id));
  for (const { reg } of regs) {
    if (reg.status === "disqualified") continue;
    const status = champion && reg.id === champion.registrationId ? "winner" : "eliminated";
    await db.update(tournamentRegistrationsTable).set({ status }).where(eq(tournamentRegistrationsTable.id, reg.id));
  }
  const winnerName = champion?.name ?? "TBD";
  for (const { reg } of regs) {
    await notify(
      reg.userId,
      "general",
      "Tournament Completed",
      `${tournament.name} has completed. Winner: ${winnerName}.`,
    );
  }
}

const canManageTournaments = (req: AuthRequest) => TOURNAMENT_MANAGER_ROLES.includes(req.userRole ?? "");

const isPubliclyVisible = (tournament: Tournament) => tournament.status !== "draft" && (tournament as any).publicVisible !== false;

const assertTournamentVisible = (req: AuthRequest, res: any, tournament: Tournament | null): tournament is Tournament => {
  if (!tournament) {
    res.status(404).json({ error: "Tournament not found" });
    return false;
  }
  if (!isPubliclyVisible(tournament) && !canManageTournaments(req)) {
    res.status(404).json({ error: "Tournament not found" });
    return false;
  }
  return true;
};

// ── Public reads ──────────────────────────────────────────────────────────────

router.get("/", optionalAuthMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const rows = await db.select().from(tournamentsTable).orderBy(desc(tournamentsTable.createdAt));
  const visible = canManageTournaments(req) ? rows : rows.filter((t) => isPubliclyVisible(t));
  const tournaments = await Promise.all(
    visible.map(async (t) => {
      const [{ players }] = await db
        .select({ players: sql<number>`count(*)` })
        .from(tournamentRegistrationsTable)
        .where(eq(tournamentRegistrationsTable.tournamentId, t.id));
      const [{ paidPlayers }] = await db
        .select({ paidPlayers: sql<number>`count(*)` })
        .from(tournamentRegistrationsTable)
        .where(and(eq(tournamentRegistrationsTable.tournamentId, t.id), inArray(tournamentRegistrationsTable.status, ["paid", "checked_in", "winner"])));
      const [{ matches }] = await db
        .select({ matches: sql<number>`count(*)` })
        .from(tournamentMatchesTable)
        .where(eq(tournamentMatchesTable.tournamentId, t.id));
      return { ...toTournament(t), players: Number(players), paidPlayers: Number(paidPlayers), matches: Number(matches) };
    }),
  );
  res.json({ tournaments });
});

router.get("/:id/bracket", optionalAuthMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid tournament id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!assertTournamentVisible(req, res, tournament)) return;
  const matches = await db
    .select()
    .from(tournamentMatchesTable)
    .where(eq(tournamentMatchesTable.tournamentId, id))
    .orderBy(asc(tournamentMatchesTable.round), asc(tournamentMatchesTable.bracket), asc(tournamentMatchesTable.matchNumber));
  const groups = new Map<string, { round: number; label: string; bracket: string; matches: ReturnType<typeof toMatch>[] }>();
  for (const m of matches) {
    const key = `${m.bracket}:${m.round}:${m.roundLabel}`;
    if (!groups.has(key)) groups.set(key, { round: m.round, label: m.roundLabel, bracket: m.bracket, matches: [] });
    groups.get(key)!.matches.push(toMatch(m));
  }
  const rounds = [...groups.values()].sort((a, b) => a.round - b.round || a.bracket.localeCompare(b.bracket));
  res.json({ rounds });
});

router.get("/:id/scores", optionalAuthMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid tournament id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!assertTournamentVisible(req, res, tournament)) return;
  const rows = await db
    .select()
    .from(tournamentMatchesTable)
    .where(
      and(
        eq(tournamentMatchesTable.tournamentId, id),
        inArray(tournamentMatchesTable.status, ["live", "completed", "walkover"]),
      ),
    )
    .orderBy(desc(tournamentMatchesTable.updatedAt))
    .limit(100);
  res.json({ matches: rows.map(toMatch) });
});

router.get("/:id/leaderboard", optionalAuthMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid tournament id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!assertTournamentVisible(req, res, tournament)) return;
  const regs = await allRegistrations(id);
  const matches = await db
    .select()
    .from(tournamentMatchesTable)
    .where(eq(tournamentMatchesTable.tournamentId, id));
  const standings = buildStandings(
    regs.map(({ reg, user }) => ({
      id: reg.id,
      participantId: reg.participantId,
      name: displayName(user, reg.userId, (reg as any).displayName),
      photoUrl: (reg as any).photoUrl ?? null,
      status: reg.status,
    })),
    matches,
  );
  res.json({ standings });
});

// ── Authenticated player endpoints ───────────────────────────────────────────

router.get("/my", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const rows = await db
    .select({ reg: tournamentRegistrationsTable, tournament: tournamentsTable })
    .from(tournamentRegistrationsTable)
    .innerJoin(tournamentsTable, eq(tournamentRegistrationsTable.tournamentId, tournamentsTable.id))
    .where(eq(tournamentRegistrationsTable.userId, req.userId!))
    .orderBy(desc(tournamentRegistrationsTable.createdAt));
  res.json({
    registrations: rows.map(({ reg, tournament }) => ({
      ...toRegistration(reg),
      tournament: toTournament(tournament),
    })),
  });
});

router.get("/:id/my", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid tournament id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!tournament) {
    res.status(404).json({ error: "Tournament not found" });
    return;
  }
  const [reg] = await db
    .select()
    .from(tournamentRegistrationsTable)
    .where(
      and(
        eq(tournamentRegistrationsTable.tournamentId, id),
        eq(tournamentRegistrationsTable.userId, req.userId!),
      ),
    )
    .limit(1);
  if (!reg) {
    res.status(404).json({ error: "Not registered for this tournament" });
    return;
  }

  const matches = await db
    .select()
    .from(tournamentMatchesTable)
    .where(
      and(
        eq(tournamentMatchesTable.tournamentId, id),
        or(eq(tournamentMatchesTable.playerAId, reg.id), eq(tournamentMatchesTable.playerBId, reg.id)),
      ),
    )
    .orderBy(asc(tournamentMatchesTable.round), asc(tournamentMatchesTable.matchNumber));
  const nextMatch =
    matches.find((m) => ["pending", "live"].includes(m.status)) ?? null;
  const results = matches.filter((m) => ["completed", "walkover"].includes(m.status));

  let chat: TournamentChat | null = null;
  if (nextMatch) chat = await chatForMatch(id, nextMatch.id);
  if (!chat && reg.groupLabel) {
    const [groupChat] = await db
      .select()
      .from(tournamentChatsTable)
      .where(
        and(
          eq(tournamentChatsTable.tournamentId, id),
          eq(tournamentChatsTable.groupLabel, reg.groupLabel),
          sql`${tournamentChatsTable.matchId} IS NULL`,
        ),
      )
      .limit(1);
    chat = groupChat ?? null;
  }
  if (!chat) {
    const [firstChat] = await db
      .select()
      .from(tournamentChatsTable)
      .where(eq(tournamentChatsTable.tournamentId, id))
      .limit(1);
    chat = firstChat ?? null;
  }

  res.json({
    registration: toRegistration(reg),
    nextMatch: nextMatch ? toMatch(nextMatch) : null,
    chat: chat ? toChat(chat) : null,
    results: results.map(toMatch),
    prize: parseFloat(tournament.prize as string),
  });
});

router.post("/:id/register", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid tournament id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!tournament) {
    res.status(404).json({ error: "Tournament not found" });
    return;
  }
  if (tournament.status !== "open") {
    res.status(400).json({ error: "Tournament is not open for registration" });
    return;
  }
  if (req.body?.acceptTerms !== true) {
    res.status(400).json({ error: "You must accept the terms and conditions" });
    return;
  }
  const displayNameRaw = typeof req.body?.displayName === "string" ? req.body.displayName.trim() : "";
  if (displayNameRaw.length < 2 || displayNameRaw.length > 60) {
    res.status(400).json({ error: "Tournament nickname must be 2-60 characters" });
    return;
  }
  const allowedCategories = String(tournament.categories ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  const categoryRaw = typeof req.body?.category === "string" ? req.body.category.trim() : "";
  if (allowedCategories.length > 0 && !allowedCategories.includes(categoryRaw)) {
    res.status(400).json({ error: "Please select a valid tournament category" });
    return;
  }
  const photoUrl = typeof req.body?.photoUrl === "string" && req.body.photoUrl.trim() ? req.body.photoUrl.trim() : null;
  if (photoUrl && !/^\/uploads\/[A-Za-z0-9._-]+$/.test(photoUrl) && !/^https?:\/\//.test(photoUrl)) {
    res.status(400).json({ error: "Invalid photo URL" });
    return;
  }

  const [existing] = await db
    .select()
    .from(tournamentRegistrationsTable)
    .where(
      and(
        eq(tournamentRegistrationsTable.tournamentId, id),
        eq(tournamentRegistrationsTable.userId, req.userId!),
      ),
    )
    .limit(1);
  if (existing) {
    res.status(409).json({ error: "Already registered for this tournament", registration: toRegistration(existing) });
    return;
  }

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)` })
    .from(tournamentRegistrationsTable)
    .where(eq(tournamentRegistrationsTable.tournamentId, id));
  if (Number(count) >= tournament.maxPlayers) {
    res.status(409).json({ error: "Tournament is full" });
    return;
  }

  const [registration] = await db
    .insert(tournamentRegistrationsTable)
    .values({
      tournamentId: id,
      userId: req.userId!,
      status: "pending",
      amount: tournament.entryFee,
      acceptedTerms: true,
      displayName: displayNameRaw,
      category: categoryRaw || null,
      photoUrl,
    } as any)
    .returning();

  await notify(
    req.userId!,
    "general",
    "Registration Received",
    `Your registration for ${tournament.name} was received. Complete payment to secure your spot.`,
  );
  res.status(201).json({ registration: toRegistration(registration) });
});

router.post("/:id/pay", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid tournament id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!tournament) {
    res.status(404).json({ error: "Tournament not found" });
    return;
  }
  const { method } = req.body ?? {};
  if (!PAYMENT_METHODS.includes(method)) {
    res.status(400).json({ error: "Invalid payment method. Use wallet or pesapal." });
    return;
  }
  const [reg] = await db
    .select()
    .from(tournamentRegistrationsTable)
    .where(
      and(
        eq(tournamentRegistrationsTable.tournamentId, id),
        eq(tournamentRegistrationsTable.userId, req.userId!),
      ),
    )
    .limit(1);
  if (!reg) {
    res.status(404).json({ error: "Registration not found" });
    return;
  }
  if (["paid", "checked_in", "winner"].includes(reg.status as string)) {
    res.status(400).json({ error: "Registration is already paid" });
    return;
  }
  if (reg.status !== "pending") {
    res.status(400).json({ error: "Registration is not awaiting payment" });
    return;
  }

  const amount = parseFloat(tournament.entryFee as string);

  if (method === "wallet") {
    const [wallet] = await db.select().from(walletsTable).where(eq(walletsTable.userId, req.userId!)).limit(1);
    if (!wallet || parseFloat(wallet.availableBalance as string) < amount) {
      res.status(400).json({ error: "Insufficient wallet balance" });
      return;
    }

    const participantId = reg.participantId || await nextParticipantId();
    let txId = "";
    await db.transaction(async (dbTx) => {
      await dbTx
        .update(walletsTable)
        .set({
          balance: sql`balance - ${amount}`,
          availableBalance: sql`available_balance - ${amount}`,
          withdrawableBalance: sql`GREATEST(withdrawable_balance - ${amount}, 0)`,
        })
        .where(eq(walletsTable.userId, req.userId!));

      const txTransactionId = `ENT-${uuidv4().split("-")[0].toUpperCase()}`;
      await dbTx.insert(transactionsTable).values({
        transactionId: txTransactionId,
        userId: req.userId!,
        type: "bet_stake",
        amount: amount.toFixed(2),
        status: "completed",
        paymentMethod: "internal",
        description: `Tournament entry fee - ${tournament.name}`,
      });
      txId = txTransactionId;
      await dbTx
        .update(tournamentRegistrationsTable)
        .set({ status: "paid", paymentMethod: "wallet", paymentReference: txTransactionId, participantId } as any)
        .where(eq(tournamentRegistrationsTable.id, reg.id));
    });

    await notify(req.userId!, "general", "Payment Successful", `Your entry for ${tournament.name} is confirmed. Participant ID: ${participantId}.`);
    const [updated] = await db.select().from(tournamentRegistrationsTable).where(eq(tournamentRegistrationsTable.id, reg.id)).limit(1);
    res.status(201).json({ registration: toRegistration(updated), transactionId: txId });
    return;
  }

  // Pesapal payments stay pending until an admin confirms/approves them.
  await db
    .update(tournamentRegistrationsTable)
    .set({ paymentMethod: "pesapal", paymentReference: null } as any)
    .where(eq(tournamentRegistrationsTable.id, reg.id));
  await notify(
    req.userId!,
    "general",
    "Payment Submitted",
    `Your Pesapal payment for ${tournament.name} was submitted and is awaiting confirmation.`,
  );
  const [updated] = await db.select().from(tournamentRegistrationsTable).where(eq(tournamentRegistrationsTable.id, reg.id)).limit(1);
  res.status(201).json({ registration: toRegistration(updated), pendingApproval: true });
});

async function assertChatAccess(req: AuthRequest, tournamentId: number): Promise<boolean> {
  if (TOURNAMENT_MANAGER_ROLES.includes(req.userRole ?? "")) return true;
  const [reg] = await db
    .select()
    .from(tournamentRegistrationsTable)
    .where(
      and(
        eq(tournamentRegistrationsTable.tournamentId, tournamentId),
        eq(tournamentRegistrationsTable.userId, req.userId!),
      ),
    )
    .limit(1);
  return !!reg;
}

router.get("/:id/chat/:chatId", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  const chatId = parseId(req.params.chatId);
  if (id == null || chatId == null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const chat = await findChat(chatId);
  if (!chat || chat.tournamentId !== id) {
    res.status(404).json({ error: "Chat not found" });
    return;
  }
  if (!(await assertChatAccess(req, id))) {
    res.status(403).json({ error: "You are not a participant of this tournament" });
    return;
  }
  const messages = await db
    .select()
    .from(tournamentChatMessagesTable)
    .where(eq(tournamentChatMessagesTable.chatId, chatId))
    .orderBy(asc(tournamentChatMessagesTable.createdAt))
    .limit(500);
  res.json({ chat: toChat(chat), messages });
});

router.post("/:id/chat/:chatId/message", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  const chatId = parseId(req.params.chatId);
  if (id == null || chatId == null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const chat = await findChat(chatId);
  if (!chat || chat.tournamentId !== id) {
    res.status(404).json({ error: "Chat not found" });
    return;
  }
  if (!(await assertChatAccess(req, id))) {
    res.status(403).json({ error: "You are not a participant of this tournament" });
    return;
  }
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!message) {
    res.status(400).json({ error: "Message is required" });
    return;
  }
  const [inserted] = await db
    .insert(tournamentChatMessagesTable)
    .values({ chatId, userId: req.userId!, message: message.slice(0, 2000) })
    .returning();
  res.status(201).json({ message: inserted });
});

// ── Admin/manager endpoints ──────────────────────────────────────────────────

function normalizePrizeBreakdown(value: unknown): { place: number; label: string; amount: number }[] {
  const rows = parseJsonArray<any>(value);
  return rows
    .map((r, i) => {
      const place = Math.max(1, Math.floor(finite(r?.place ?? i + 1, i + 1)));
      const amount = Math.max(0, finite(r?.amount, 0));
      const label = typeof r?.label === "string" && r.label.trim() ? r.label.trim() : `#${place}`;
      return { place, label, amount };
    })
    .filter((r) => r.place >= 1 && r.place <= 16)
    .sort((a, b) => a.place - b.place);
}

function normalizeRoundDurations(value: unknown): { round: number; label?: string; minutes: number }[] {
  const rows = parseJsonArray<any>(value);
  return rows
    .map((r, i) => ({
      round: Math.max(1, Math.floor(finite(r?.round ?? i + 1, i + 1))),
      label: typeof r?.label === "string" && r.label.trim() ? r.label.trim() : undefined,
      minutes: Math.max(1, Math.floor(finite(r?.minutes, 30))),
    }))
    .filter((r) => Number.isFinite(r.round) && Number.isFinite(r.minutes))
    .sort((a, b) => a.round - b.round);
}

router.post("/", authMiddleware, requireRole(...TOURNAMENT_ADMIN_ROLES), async (req: AuthRequest, res): Promise<void> => {
  const body = req.body ?? {};
  if (!body.name || typeof body.name !== "string" || !body.name.trim()) {
    res.status(400).json({ error: "Tournament name is required" });
    return;
  }
  const format = FORMATS.includes(body.format) ? body.format : "single";
  const startDate = validDate(body.startDate);
  const endDate = validDate(body.endDate);
  if (!startDate || !endDate) {
    res.status(400).json({ error: "Valid startDate and endDate are required" });
    return;
  }
  const slugBase = (body.slug || body.name)
    .toString()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80) || "tournament";
  const slug = `${slugBase}-${Date.now().toString(36)}`;
  const prizeBreakdown = normalizePrizeBreakdown(body.prizeBreakdown);
  const roundDurations = normalizeRoundDurations(body.roundDurations);
  const totalPrize = prizeBreakdown.length > 0 ? prizeBreakdown.reduce((s, r) => s + r.amount, 0) : finite(body.prize, 0);

  const [tournament] = await db
    .insert(tournamentsTable)
    .values({
      slug,
      name: body.name.trim(),
      sport: typeof body.sport === "string" && body.sport.trim() ? body.sport.trim() : "pool",
      format,
      entryFee: finite(body.entryFee, 0).toFixed(2),
      maxPlayers: Math.max(2, Math.floor(finite(body.maxPlayers, 16))),
      startDate,
      endDate,
      venue: body.venue ?? null,
      categories: Array.isArray(body.categories) ? body.categories.join(",") : body.categories ?? null,
      description: body.description ?? null,
      terms: body.terms ?? null,
      prize: totalPrize.toFixed(2),
      prizeBreakdown: prizeBreakdown.length > 0 ? JSON.stringify(prizeBreakdown) : null,
      raceTo: body.raceTo != null ? Math.max(1, Math.floor(finite(body.raceTo, 1))) : null,
      tableCount: Math.max(1, Math.floor(finite(body.tableCount, 1))),
      defaultMatchMinutes: Math.max(5, Math.floor(finite(body.defaultMatchMinutes, 30))),
      roundDurations: roundDurations.length > 0 ? JSON.stringify(roundDurations) : null,
      seedBy: body.seedBy === "ranking" ? "ranking" : "random",
      status: STATUSES.includes(body.status) ? body.status : "draft",
      publicVisible: body.publicVisible !== false,
    } as any)
    .returning();
  res.status(201).json({ tournament: toTournament(tournament) });
});

router.patch("/:id", authMiddleware, requireRole(...TOURNAMENT_ADMIN_ROLES), async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid tournament id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!tournament) {
    res.status(404).json({ error: "Tournament not found" });
    return;
  }
  const body = req.body ?? {};
  const patch: Partial<typeof tournamentsTable.$inferInsert> = {};
  if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim();
  if (typeof body.sport === "string" && body.sport.trim()) patch.sport = body.sport.trim();
  if (FORMATS.includes(body.format)) patch.format = body.format;
  if (body.entryFee != null) patch.entryFee = finite(body.entryFee, 0).toFixed(2);
  if (body.maxPlayers != null) patch.maxPlayers = Math.max(2, Math.floor(finite(body.maxPlayers, 16)));
  if (body.startDate != null) {
    const d = validDate(body.startDate);
    if (d) patch.startDate = d;
  }
  if (body.endDate != null) {
    const d = validDate(body.endDate);
    if (d) patch.endDate = d;
  }
  if ("venue" in body) patch.venue = body.venue ?? null;
  if ("categories" in body) patch.categories = Array.isArray(body.categories) ? body.categories.join(",") : body.categories ?? null;
  if ("description" in body) patch.description = body.description ?? null;
  if ("terms" in body) patch.terms = body.terms ?? null;
  if ("prizeBreakdown" in body) {
    const prizeBreakdown = normalizePrizeBreakdown(body.prizeBreakdown);
    (patch as any).prizeBreakdown = prizeBreakdown.length > 0 ? JSON.stringify(prizeBreakdown) : null;
    patch.prize = (prizeBreakdown.length > 0 ? prizeBreakdown.reduce((s, r) => s + r.amount, 0) : finite(body.prize, 0)).toFixed(2);
  } else if (body.prize != null) {
    patch.prize = finite(body.prize, 0).toFixed(2);
  }
  if ("raceTo" in body) patch.raceTo = body.raceTo == null ? null : Math.max(1, Math.floor(finite(body.raceTo, 1)));
  if (body.tableCount != null) (patch as any).tableCount = Math.max(1, Math.floor(finite(body.tableCount, 1)));
  if (body.defaultMatchMinutes != null) (patch as any).defaultMatchMinutes = Math.max(5, Math.floor(finite(body.defaultMatchMinutes, 30)));
  if ("roundDurations" in body) {
    const roundDurations = normalizeRoundDurations(body.roundDurations);
    (patch as any).roundDurations = roundDurations.length > 0 ? JSON.stringify(roundDurations) : null;
  }
  if (body.seedBy === "ranking" || body.seedBy === "random") patch.seedBy = body.seedBy;
  if (STATUSES.includes(body.status)) patch.status = body.status;
  if ("publicVisible" in body) (patch as any).publicVisible = body.publicVisible !== false;

  if (Object.keys(patch).length === 0) {
    res.json({ tournament: toTournament(tournament) });
    return;
  }
  const [updated] = await db
    .update(tournamentsTable)
    .set(patch)
    .where(eq(tournamentsTable.id, id))
    .returning();
  res.json({ tournament: toTournament(updated) });
});

router.post("/:id/status", authMiddleware, requireRole(...TOURNAMENT_ADMIN_ROLES), async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid tournament id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!tournament) {
    res.status(404).json({ error: "Tournament not found" });
    return;
  }
  const status = req.body?.status;
  if (!STATUSES.includes(status)) {
    res.status(400).json({ error: "Invalid status" });
    return;
  }
  const [updated] = await db
    .update(tournamentsTable)
    .set({ status })
    .where(eq(tournamentsTable.id, id))
    .returning();

  if (status === "open" || status === "in_progress" || status === "completed") {
    const regs = await allRegistrations(id);
    for (const { reg } of regs) {
      await notify(reg.userId, "general" as NotifyType, `Tournament ${status.replace("_", " ")}`, `${tournament.name} is now ${status.replace("_", " ")}.`);
    }
  }
  res.json({ tournament: toTournament(updated) });
});

router.post("/:id/draw", authMiddleware, requireRole(...TOURNAMENT_ADMIN_ROLES), async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid tournament id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!tournament) {
    res.status(404).json({ error: "Tournament not found" });
    return;
  }
  const force = req.body?.force === true;
  const existing = await db
    .select({ id: tournamentMatchesTable.id })
    .from(tournamentMatchesTable)
    .where(eq(tournamentMatchesTable.tournamentId, id))
    .limit(1);
  if (existing.length > 0 && !force) {
    res.status(409).json({ error: "Draw already exists. Use force: true to redraw." });
    return;
  }

  if (force) {
    const chats = await db.select({ id: tournamentChatsTable.id }).from(tournamentChatsTable).where(eq(tournamentChatsTable.tournamentId, id));
    for (const chat of chats) {
      await db.delete(tournamentChatMessagesTable).where(eq(tournamentChatMessagesTable.chatId, chat.id));
    }
    await db.delete(tournamentChatsTable).where(eq(tournamentChatsTable.tournamentId, id));
    await db.delete(tournamentMatchesTable).where(eq(tournamentMatchesTable.tournamentId, id));
    await db
      .update(tournamentRegistrationsTable)
      .set({ seed: null, groupLabel: null, status: "paid" })
      .where(
        and(
          eq(tournamentRegistrationsTable.tournamentId, id),
          inArray(tournamentRegistrationsTable.status, ["eliminated", "winner", "checked_in"]),
        ),
      );
  }

  const players = await paidDrawRegistrations(tournament);
  if (players.length < 2) {
    res.status(400).json({ error: "At least two paid players are required for a draw" });
    return;
  }

  let result;
  try {
    result = runDraw(toDrawTournament(tournament), players, { force });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Draw failed" });
    return;
  }

  const { scheduleMatches } = await import("../lib/tournament-draw");
  const schedule = scheduleMatches(result.matches, {
    startDate: tournament.startDate,
    tableCount: (tournament as any).tableCount ?? 1,
    defaultMatchMinutes: (tournament as any).defaultMatchMinutes ?? 30,
    roundDurations: parseJsonArray<any>((tournament as any).roundDurations),
  });

  // Persist the exact order the engine used so the bracket is reproducible in the UI.
  for (let i = 0; i < result.seededOrder.length; i++) {
    await db
      .update(tournamentRegistrationsTable)
      .set({ seed: i + 1 })
      .where(eq(tournamentRegistrationsTable.id, result.seededOrder[i]));
  }

  const keyToId = new Map<string, number>();
  let insertedMatches: TournamentMatch[] = [];
  for (const descriptor of result.matches) {
    const slot = schedule.get(descriptor.key);
    const [row] = await db
      .insert(tournamentMatchesTable)
      .values({
        tournamentId: id,
        round: descriptor.round,
        roundLabel: descriptor.roundLabel,
        bracket: descriptor.bracket,
        matchNumber: descriptor.matchNumber,
        playerAId: descriptor.playerAId,
        playerBId: descriptor.playerBId,
        raceTo: descriptor.raceTo,
        groupLabel: descriptor.groupLabel,
        tableNo: slot?.tableNo ?? null,
        scheduledAt: slot?.scheduledAt ?? null,
      } as any)
      .returning();
    keyToId.set(descriptor.key, row.id);
    insertedMatches.push(row);
  }

  for (const descriptor of result.matches) {
    const rowId = keyToId.get(descriptor.key);
    if (rowId == null) continue;
    const nextMatchId = descriptor.nextKey ? keyToId.get(descriptor.nextKey) ?? null : null;
    const loserNextMatchId = descriptor.loserNextKey ? keyToId.get(descriptor.loserNextKey) ?? null : null;
    if (nextMatchId || loserNextMatchId) {
      const [updated] = await db
        .update(tournamentMatchesTable)
        .set({
          nextMatchId,
          nextSlot: descriptor.nextSlot,
          loserNextMatchId,
          loserNextSlot: descriptor.loserNextSlot,
        })
        .where(eq(tournamentMatchesTable.id, rowId))
        .returning();
      insertedMatches = insertedMatches.map((m) => (m.id === rowId ? updated : m));
    }
  }

  const chatKeyToId = new Map<string, number>();
  let insertedChats: TournamentChat[] = [];
  for (const chat of result.chats) {
    const [row] = await db
      .insert(tournamentChatsTable)
      .values({
        tournamentId: id,
        matchId: chat.matchKey ? keyToId.get(chat.matchKey) ?? null : null,
        groupLabel: chat.groupLabel,
        name: chat.name,
      })
      .returning();
    chatKeyToId.set(chat.key, row.id);
    insertedChats.push(row);
  }
  if (result.systemMessages.length > 0) {
    const chatKeyByMatchKey = new Map(result.chats.filter((c) => c.matchKey).map((c) => [c.matchKey as string, c.key]));
    await db.insert(tournamentChatMessagesTable).values(
      result.systemMessages
        .map((msg) => {
          let message = msg.message;
          for (const [matchKey, chatKey] of chatKeyByMatchKey.entries()) {
            if (chatKey !== msg.chatKey) continue;
            const slot = schedule.get(matchKey);
            if (slot) {
              const when = slot.scheduledAt.toLocaleString("en-UG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
              message = message.replace("Table: TBD • Time: TBD", `Table: ${slot.tableNo} • Time: ${when}`);
            }
          }
          return { chatId: chatKeyToId.get(msg.chatKey), message };
        })
        .filter((msg): msg is { chatId: number; message: string } => msg.chatId != null),
    );
  }

  // BYEs advance automatically without a notification ("draw published" covers it).
  for (const descriptor of result.matches) {
    if (descriptor.walkoverWinnerId == null) continue;
    const rowId = keyToId.get(descriptor.key);
    if (rowId == null) continue;
    await db
      .update(tournamentMatchesTable)
      .set({ status: "walkover", winnerId: descriptor.walkoverWinnerId })
      .where(eq(tournamentMatchesTable.id, rowId));
    if (descriptor.nextKey) {
      const targetId = keyToId.get(descriptor.nextKey);
      if (targetId) await placeInSlot(targetId, descriptor.nextSlot, descriptor.walkoverWinnerId);
      const nextChat = await chatForMatch(id, targetId ?? -1);
      if (nextChat) {
        const nextMatch = await findMatch(targetId!);
        if (nextMatch) {
          await systemMessage(
            nextChat.id,
            `Congratulations, you are drawn to ${nextMatch.roundLabel} - Match ${nextMatch.matchNumber}.`,
          );
        }
      }
    }
    insertedMatches = insertedMatches.map((m) =>
      m.id === rowId ? { ...m, status: "walkover" as const, winnerId: descriptor.walkoverWinnerId } : m,
    );
  }

  await db.update(tournamentsTable).set({ status: "in_progress" }).where(eq(tournamentsTable.id, id));
  for (const player of players) {
    await notify(player.userId, "general", "Draw Published", `The draw for ${tournament.name} is live. Check your bracket and chat.`);
  }

  const rounds = new Map<string, { round: number; label: string; bracket: string; matches: ReturnType<typeof toMatch>[] }>();
  for (const m of insertedMatches) {
    const key = `${m.bracket}:${m.round}:${m.roundLabel}`;
    if (!rounds.has(key)) rounds.set(key, { round: m.round, label: m.roundLabel, bracket: m.bracket, matches: [] });
    rounds.get(key)!.matches.push(toMatch(m));
  }

  res.status(201).json({
    matches: insertedMatches.map(toMatch),
    chats: insertedChats.map(toChat),
    rounds: [...rounds.values()].sort((a, b) => a.round - b.round),
  });
});

router.get("/:id/admin", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid tournament id" });
    return;
  }
  if (!TOURNAMENT_MANAGER_ROLES.includes(req.userRole ?? "")) {
    res.status(403).json({ error: "Insufficient permissions" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!tournament) {
    res.status(404).json({ error: "Tournament not found" });
    return;
  }
  const registrations = await allRegistrations(id);
  const matchRows = await db
    .select()
    .from(tournamentMatchesTable)
    .where(eq(tournamentMatchesTable.tournamentId, id))
    .orderBy(asc(tournamentMatchesTable.round), asc(tournamentMatchesTable.matchNumber));
  const chats = await db
    .select()
    .from(tournamentChatsTable)
    .where(eq(tournamentChatsTable.tournamentId, id))
    .orderBy(asc(tournamentChatsTable.id));
  const matches = req.userRole === "manager" ? matchRows.filter((m) => m.umpireId === req.userId) : matchRows;

  res.json({
    registrations: registrations.map(({ reg, user }) => toRegistration(reg, user)),
    matches: matches.map(toMatch),
    chats: chats.map(toChat),
    pendingPayments: registrations
      .filter(({ reg }) => reg.status === "pending")
      .map(({ reg, user }) => toRegistration(reg, user)),
  });
});

router.post("/:id/approve/:regId", authMiddleware, requireRole(...TOURNAMENT_ADMIN_ROLES), async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  const regId = parseId(req.params.regId);
  if (id == null || regId == null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!tournament) {
    res.status(404).json({ error: "Tournament not found" });
    return;
  }
  const reg = await findRegistration(regId);
  if (!reg || reg.tournamentId !== id) {
    res.status(404).json({ error: "Registration not found" });
    return;
  }
  if (reg.status !== "pending") {
    res.status(400).json({ error: "Registration is not pending" });
    return;
  }
  const participantId = await nextParticipantId();
  const [updated] = await db
    .update(tournamentRegistrationsTable)
    .set({ status: "paid", participantId })
    .where(eq(tournamentRegistrationsTable.id, regId))
    .returning();
  await notify(
    reg.userId,
    "general",
    "Payment Approved",
    `Your payment for ${tournament.name} was approved. Participant ID: ${participantId}.`,
  );
  res.json({ registration: toRegistration(updated) });
});

router.post("/:id/matches/:matchId/assign", authMiddleware, requireRole(...TOURNAMENT_ADMIN_ROLES), async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  const matchId = parseId(req.params.matchId);
  if (id == null || matchId == null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const match = await findMatch(matchId);
  if (!match || match.tournamentId !== id) {
    res.status(404).json({ error: "Match not found" });
    return;
  }
  const body = req.body ?? {};
  const patch: Partial<typeof tournamentMatchesTable.$inferInsert> = {};
  if ("tableNo" in body) patch.tableNo = body.tableNo == null ? null : String(body.tableNo);
  if ("umpireId" in body) patch.umpireId = body.umpireId == null ? null : Number(body.umpireId);
  if ("scheduledAt" in body) {
    const d = validDate(body.scheduledAt);
    patch.scheduledAt = body.scheduledAt == null ? null : d;
  }
  if (Object.keys(patch).length === 0) {
    res.json({ match: toMatch(match) });
    return;
  }
  const [updated] = await db
    .update(tournamentMatchesTable)
    .set(patch)
    .where(eq(tournamentMatchesTable.id, matchId))
    .returning();

  if (updated.scheduledAt || updated.umpireId) {
    const tournament = await findTournamentById(id);
    for (const regId of [updated.playerAId, updated.playerBId]) {
      if (regId == null) continue;
      const reg = await findRegistration(regId);
      if (!reg) continue;
      await notify(
        reg.userId,
        "near_match",
        "Match Assigned",
        `Match ${updated.matchNumber} (${updated.roundLabel}) in ${tournament?.name ?? "your tournament"} was assigned${updated.scheduledAt ? ` for ${updated.scheduledAt.toISOString()}` : ""}${updated.umpireId ? " with an umpire" : ""}.`,
      );
    }
  }
  res.json({ match: toMatch(updated) });
});

router.post("/:id/matches/:matchId/score", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  const matchId = parseId(req.params.matchId);
  if (id == null || matchId == null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const match = await findMatch(matchId);
  if (!match || match.tournamentId !== id) {
    res.status(404).json({ error: "Match not found" });
    return;
  }
  if (!canManageMatch(req, match)) {
    res.status(403).json({ error: "You are not assigned to this match" });
    return;
  }
  if (["completed", "walkover"].includes(match.status)) {
    res.status(400).json({ error: "Match already resolved" });
    return;
  }
  const scoreA = Number(req.body?.scoreA);
  const scoreB = Number(req.body?.scoreB);
  if (!Number.isInteger(scoreA) || !Number.isInteger(scoreB) || scoreA < 0 || scoreB < 0) {
    res.status(400).json({ error: "scoreA and scoreB must be non-negative integers" });
    return;
  }
  const [updated] = await db
    .update(tournamentMatchesTable)
    .set({ scoreA, scoreB, status: "live" })
    .where(eq(tournamentMatchesTable.id, matchId))
    .returning();

  const tournament = await findTournamentById(id);
  const message = `Score updated: ${scoreA} - ${scoreB} in ${match.roundLabel} - Match ${match.matchNumber}.`;
  for (const regId of [match.playerAId, match.playerBId]) {
    if (regId == null) continue;
    const reg = await findRegistration(regId);
    if (reg) await notify(reg.userId, "match_result", "Score Updated", `${tournament?.name ?? "Tournament"}: ${message}`);
  }
  res.json({ match: toMatch(updated) });
});

router.post("/:id/matches/:matchId/confirm", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  const matchId = parseId(req.params.matchId);
  if (id == null || matchId == null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!tournament) {
    res.status(404).json({ error: "Tournament not found" });
    return;
  }
  const match = await findMatch(matchId);
  if (!match || match.tournamentId !== id) {
    res.status(404).json({ error: "Match not found" });
    return;
  }
  if (!canManageMatch(req, match)) {
    res.status(403).json({ error: "You are not assigned to this match" });
    return;
  }
  if (match.winnerId != null) {
    res.status(400).json({ error: "Match already confirmed" });
    return;
  }
  if (match.playerAId == null || match.playerBId == null) {
    res.status(400).json({ error: "Match does not have two players yet" });
    return;
  }
  if (match.scoreA == null || match.scoreB == null || match.scoreA === match.scoreB) {
    res.status(400).json({ error: "Scores must be set and cannot be tied" });
    return;
  }
  const winnerId = match.scoreA > match.scoreB ? match.playerAId : match.playerBId;
  const loserId = match.scoreA > match.scoreB ? match.playerBId : match.playerAId;
  const advanced = await advance(tournament, match, winnerId, loserId);
  res.json({ match: toMatch(advanced) });
});

router.post("/:id/matches/:matchId/walkover", authMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  const matchId = parseId(req.params.matchId);
  if (id == null || matchId == null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!tournament) {
    res.status(404).json({ error: "Tournament not found" });
    return;
  }
  const match = await findMatch(matchId);
  if (!match || match.tournamentId !== id) {
    res.status(404).json({ error: "Match not found" });
    return;
  }
  if (!canManageMatch(req, match)) {
    res.status(403).json({ error: "You are not assigned to this match" });
    return;
  }
  if (match.winnerId != null) {
    res.status(400).json({ error: "Match already resolved" });
    return;
  }
  const winnerRegistrationId = Number(req.body?.winnerRegistrationId);
  if (winnerRegistrationId !== match.playerAId && winnerRegistrationId !== match.playerBId) {
    res.status(400).json({ error: "Winner must be one of the two players in this match" });
    return;
  }
  const loserId = winnerRegistrationId === match.playerAId ? match.playerBId : match.playerAId;
  const advanced = await advance(tournament, match, winnerRegistrationId, loserId, { walkover: true });
  res.json({ match: toMatch(advanced) });
});

router.post("/:id/players/:regId/disqualify", authMiddleware, requireRole(...TOURNAMENT_ADMIN_ROLES), async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  const regId = parseId(req.params.regId);
  if (id == null || regId == null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!tournament) {
    res.status(404).json({ error: "Tournament not found" });
    return;
  }
  const reg = await findRegistration(regId);
  if (!reg || reg.tournamentId !== id) {
    res.status(404).json({ error: "Registration not found" });
    return;
  }
  if (reg.status === "disqualified") {
    res.status(400).json({ error: "Player already disqualified" });
    return;
  }
  await db.update(tournamentRegistrationsTable).set({ status: "disqualified" }).where(eq(tournamentRegistrationsTable.id, regId));

  const matches = await db
    .select()
    .from(tournamentMatchesTable)
    .where(
      and(
        eq(tournamentMatchesTable.tournamentId, id),
        inArray(tournamentMatchesTable.status, ["pending", "live"]),
        or(eq(tournamentMatchesTable.playerAId, regId), eq(tournamentMatchesTable.playerBId, regId)),
      ),
    );
  for (const match of matches) {
    const opponentId = match.playerAId === regId ? match.playerBId : match.playerAId;
    if (opponentId == null) continue;
    await advance(tournament, match, opponentId, regId, { walkover: true, quiet: true });
  }
  await notify(reg.userId, "general", "Disqualified", `You were disqualified from ${tournament.name}. Contact an admin if you believe this is an error.`);
  res.json({ registration: toRegistration((await findRegistration(regId))!) });
});

router.post("/:id/broadcast", authMiddleware, requireRole(...TOURNAMENT_ADMIN_ROLES), async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid tournament id" });
    return;
  }
  const tournament = await findTournamentById(id);
  if (!tournament) {
    res.status(404).json({ error: "Tournament not found" });
    return;
  }
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!message) {
    res.status(400).json({ error: "Message is required" });
    return;
  }
  const chats = await db.select().from(tournamentChatsTable).where(eq(tournamentChatsTable.tournamentId, id));
  if (chats.length > 0) {
    await db.insert(tournamentChatMessagesTable).values(
      chats.map((chat) => ({ chatId: chat.id, userId: null, message: `📢 ${message}` })),
    );
  }
  const regs = await allRegistrations(id);
  for (const { reg } of regs) {
    await notify(reg.userId, "general", `📢 ${tournament.name}`, message);
  }
  res.json({ sent: chats.length, notified: regs.length });
});

// Registered last: `/:slug` would otherwise shadow `/my` and other single-segment routes.
router.post("/:id/visibility", authMiddleware, requireRole(...TOURNAMENT_ADMIN_ROLES), async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (id == null) return void res.status(400).json({ error: "Invalid tournament id" });
  const tournament = await findTournamentById(id);
  if (!tournament) return void res.status(404).json({ error: "Tournament not found" });
  const publicVisible = req.body?.publicVisible !== false;
  const [updated] = await db.update(tournamentsTable).set({ publicVisible } as any).where(eq(tournamentsTable.id, id)).returning();
  res.json({ tournament: toTournament(updated) });
});

router.delete("/:id", authMiddleware, requireRole(...TOURNAMENT_ADMIN_ROLES), async (req: AuthRequest, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (id == null) return void res.status(400).json({ error: "Invalid tournament id" });
  const tournament = await findTournamentById(id);
  if (!tournament) return void res.status(404).json({ error: "Tournament not found" });

  const chats = await db.select({ id: tournamentChatsTable.id }).from(tournamentChatsTable).where(eq(tournamentChatsTable.tournamentId, id));
  for (const chat of chats) {
    await db.delete(tournamentChatMessagesTable).where(eq(tournamentChatMessagesTable.chatId, chat.id));
  }
  await db.delete(tournamentChatsTable).where(eq(tournamentChatsTable.tournamentId, id));
  await db.delete(tournamentMatchesTable).where(eq(tournamentMatchesTable.tournamentId, id));

  const regs = await db.select({ photoUrl: (tournamentRegistrationsTable as any).photoUrl }).from(tournamentRegistrationsTable).where(eq(tournamentRegistrationsTable.tournamentId, id));
  for (const reg of regs) {
    const photoUrl = (reg as any).photoUrl;
    if (typeof photoUrl === "string" && photoUrl.startsWith("/uploads/")) {
      const file = path.join(process.cwd(), "uploads", path.basename(photoUrl));
      try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch {}
    }
  }
  await db.delete(tournamentRegistrationsTable).where(eq(tournamentRegistrationsTable.tournamentId, id));
  await db.delete(tournamentsTable).where(eq(tournamentsTable.id, id));
  res.json({ ok: true });
});

router.get("/:slug", optionalAuthMiddleware, async (req: AuthRequest, res): Promise<void> => {
  const tournament = await findTournamentBySlug(String(req.params.slug));
  if (!assertTournamentVisible(req, res, tournament)) return;

  const [{ players }] = await db
    .select({ players: sql<number>`count(*)` })
    .from(tournamentRegistrationsTable)
    .where(eq(tournamentRegistrationsTable.tournamentId, tournament.id));
  const [{ matches }] = await db
    .select({ matches: sql<number>`count(*)` })
    .from(tournamentMatchesTable)
    .where(eq(tournamentMatchesTable.tournamentId, tournament.id));
  const [{ live }] = await db
    .select({ live: sql<number>`count(*)` })
    .from(tournamentMatchesTable)
    .where(
      and(eq(tournamentMatchesTable.tournamentId, tournament.id), eq(tournamentMatchesTable.status, "live")),
    );

  let registration: ReturnType<typeof toRegistration> | undefined;
  if (req.userId) {
    const [reg] = await db
      .select()
      .from(tournamentRegistrationsTable)
      .where(
        and(
          eq(tournamentRegistrationsTable.tournamentId, tournament.id),
          eq(tournamentRegistrationsTable.userId, req.userId),
        ),
      )
      .limit(1);
    if (reg) registration = toRegistration(reg);
  }

  res.json({
    tournament: toTournament(tournament),
    ...(registration ? { registration } : {}),
    stats: { players: Number(players), matches: Number(matches), live: Number(live) },
  });
});

export default router;
