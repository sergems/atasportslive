/**
 * Pure draw engine for tournaments.
 *
 * It knows nothing about the database: it takes a tournament + its paid
 * registrations and returns descriptors that the route layer inserts. Matches
 * carry stable `key`s so winner/loser destinations can be wired to real
 * database ids after insertion (`nextKey` / `loserNextKey` → `nextMatchId` /
 * `loserNextMatchId`).
 */

export type TournamentFormat = "single" | "double" | "double_to_single" | "round_robin" | "group_knockout";
export type MatchBracket = "winners" | "losers" | "group" | "final";
export type NextSlot = "a" | "b";

export interface DrawRegistration {
  id: number;
  userId: number;
  name: string;
  participantId: string | null;
  seed: number | null;
  groupLabel: string | null;
}

export interface DrawRoundDuration {
  round: number;
  label?: string;
  minutes: number;
}

export interface DrawTournament {
  id: number;
  name: string;
  format: TournamentFormat;
  seedBy: "random" | "ranking";
  raceTo: number | null;
  maxPlayers: number;
  startDate?: Date | string | null;
  tableCount?: number | null;
  defaultMatchMinutes?: number | null;
  roundDurations?: DrawRoundDuration[] | null;
}

export interface DrawMatch {
  /** Stable local identifier used to wire nextMatchId after insertion. */
  key: string;
  tournamentId: number;
  round: number;
  roundLabel: string;
  bracket: MatchBracket;
  matchNumber: number;
  playerAId: number | null;
  playerBId: number | null;
  raceTo: number | null;
  groupLabel: string | null;
  nextKey: string | null;
  nextSlot: NextSlot | null;
  loserNextKey: string | null;
  loserNextSlot: NextSlot | null;
  /** A bye: this player advances without playing. */
  walkoverWinnerId: number | null;
}

export interface DrawChat {
  key: string;
  matchKey: string | null;
  groupLabel: string | null;
  name: string;
  playerAId: number | null;
  playerBId: number | null;
  roundLabel: string;
}

export interface DrawSystemMessage {
  chatKey: string;
  message: string;
}

export interface DrawResult {
  matches: DrawMatch[];
  chats: DrawChat[];
  systemMessages: DrawSystemMessage[];
  /** Registration ids in the exact order used by the engine (persist as seeds). */
  seededOrder: number[];
}

export interface DrawOptions {
  force?: boolean;
}

// Generic shapes used by the standings helper (works with DB rows or descriptors).
export interface StandingMatch {
  playerAId: number | null;
  playerBId: number | null;
  winnerId: number | null;
  scoreA: number | null;
  scoreB: number | null;
  status: string;
  groupLabel?: string | null;
}

export interface Standing {
  registrationId: number;
  participantId: string | null;
  name: string;
  photoUrl?: string | null;
  wins: number;
  losses: number;
  framesFor: number;
  framesAgainst: number;
  points: number;
  status: string;
  playoff: boolean;
}

// ── Small helpers ─────────────────────────────────────────────────────────────

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Ranking tournaments respect stored seeds (falling back to signup order); everything else is shuffled. */
function orderRegistrations(tournament: DrawTournament, registrations: DrawRegistration[]): DrawRegistration[] {
  if (tournament.seedBy === "ranking") {
    return [...registrations].sort((a, b) => (a.seed ?? a.id) - (b.seed ?? b.id));
  }
  return shuffle(registrations);
}

function nextPowerOfTwo(n: number): number {
  let size = 1;
  while (size < n) size *= 2;
  return size;
}

function log2(n: number): number {
  return Math.round(Math.log(n) / Math.log(2));
}

function groupLabelAt(index: number): string {
  // A, B, ... Z, AA, AB, ...
  let label = "";
  let n = index;
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
}

/** Human label for a knockout round based on the number of matches in it. */
function knockoutRoundLabel(matchCount: number, fallbackRound: number): string {
  if (matchCount === 1) return "Final";
  if (matchCount === 2) return "Semi Final";
  if (matchCount === 4) return "Quarter Final";
  if (matchCount === 8) return "Round of 16";
  if (matchCount === 16) return "Round of 32";
  return `Round ${fallbackRound}`;
}

function makeMatch(
  tournament: DrawTournament,
  key: string,
  round: number,
  roundLabel: string,
  bracket: MatchBracket,
  matchNumber: number,
  groupLabel: string | null = null,
): DrawMatch {
  return {
    key,
    tournamentId: tournament.id,
    round,
    roundLabel,
    bracket,
    matchNumber,
    playerAId: null,
    playerBId: null,
    raceTo: tournament.raceTo,
    groupLabel,
    nextKey: null,
    nextSlot: null,
    loserNextKey: null,
    loserNextSlot: null,
    walkoverWinnerId: null,
  };
}

function nameOf(registrations: DrawRegistration[], id: number | null): string {
  if (id == null) return "TBD";
  return registrations.find((r) => r.id === id)?.name ?? "TBD";
}

function participantOf(registrations: DrawRegistration[], id: number | null): string {
  if (id == null) return "TBD";
  return registrations.find((r) => r.id === id)?.participantId ?? "TBD";
}

// ── Chat construction ─────────────────────────────────────────────────────────

function buildChats(
  tournament: DrawTournament,
  registrations: DrawRegistration[],
  matches: DrawMatch[],
  groupLabels: string[],
): { chats: DrawChat[]; systemMessages: DrawSystemMessage[] } {
  const chats: DrawChat[] = [];
  const systemMessages: DrawSystemMessage[] = [];

  for (const match of matches) {
    const nameA = nameOf(registrations, match.playerAId);
    const nameB = nameOf(registrations, match.playerBId);
    const chatKey = `match:${match.key}`;
    chats.push({
      key: chatKey,
      matchKey: match.key,
      groupLabel: match.groupLabel,
      name: `Match ${match.matchNumber} - ${nameA} vs ${nameB} - ${match.roundLabel}`,
      playerAId: match.playerAId,
      playerBId: match.playerBId,
      roundLabel: match.roundLabel,
    });

    const idA = participantOf(registrations, match.playerAId);
    const idB = participantOf(registrations, match.playerBId);
    const byeNote = match.walkoverWinnerId != null ? " (BYE – automatic advance)" : "";
    systemMessages.push({
      chatKey,
      message:
        `Match ${match.matchNumber} • ${match.roundLabel}${match.groupLabel ? ` • Group ${match.groupLabel}` : ""}\n` +
        `${nameA} (${idA}) vs ${nameB} (${idB})${byeNote}\n` +
        `Format: ${tournament.format.replace(/_/g, " ")} • Race to: ${tournament.raceTo ?? "N/A"} • Table: TBD • Time: TBD`,
    });
  }

  // Group chats for the round-robin / group stage.
  for (const label of groupLabels) {
    const chatKey = `group:${label}`;
    chats.push({
      key: chatKey,
      matchKey: null,
      groupLabel: label,
      name: `Group ${label} - ${tournament.name}`,
      playerAId: null,
      playerBId: null,
      roundLabel: `Group ${label}`,
    });
    systemMessages.push({
      chatKey,
      message:
        `Group ${label} • ${tournament.name}\n` +
        `Format: ${tournament.format.replace(/_/g, " ")} • Race to: ${tournament.raceTo ?? "N/A"}\n` +
        `Participants: ${registrations
          .filter((r) => r.groupLabel === label)
          .map((r) => `${r.name} (${r.participantId ?? "TBD"})`)
          .join(", ") || "TBD"}`,
    });
  }

  return { chats, systemMessages };
}

// ── Single elimination ────────────────────────────────────────────────────────

interface EliminationResult {
  rounds: DrawMatch[][];
  all: DrawMatch[];
  finalMatch: DrawMatch;
}

function buildSingleElimination(tournament: DrawTournament, ordered: DrawRegistration[]): EliminationResult {
  const size = Math.max(2, nextPowerOfTwo(ordered.length));
  const totalRounds = log2(size);
  const byeCount = size - ordered.length;
  const firstRoundMatches = size / 2;

  const round1: DrawMatch[] = [];
  for (let i = 0; i < firstRoundMatches; i++) {
    round1.push(
      makeMatch(tournament, `W-1-${i + 1}`, 1, knockoutRoundLabel(firstRoundMatches, 1), "winners", i + 1),
    );
  }

  const byePlayers = ordered.slice(0, byeCount);
  for (let i = 0; i < byePlayers.length; i++) {
    round1[i].playerAId = byePlayers[i].id;
    round1[i].playerBId = null;
    round1[i].walkoverWinnerId = byePlayers[i].id;
  }

  // Seed-vs-lowest pairing, avoiding an immediate repeat where possible.
  const rest = ordered.slice(byeCount);
  const pairCount = rest.length / 2;
  for (let i = 0; i < pairCount; i++) {
    const target = round1[byeCount + i];
    target.playerAId = rest[i].id;
    target.playerBId = rest[rest.length - 1 - i].id;
  }

  const rounds: DrawMatch[][] = [round1];
  let previous = round1;
  let round = 2;
  while (previous.length > 1) {
    const count = previous.length / 2;
    const current: DrawMatch[] = [];
    for (let i = 0; i < count; i++) {
      current.push(
        makeMatch(tournament, `W-${round}-${i + 1}`, round, knockoutRoundLabel(count, round), "winners", i + 1),
      );
    }
    for (let i = 0; i < previous.length; i++) {
      previous[i].nextKey = current[Math.floor(i / 2)].key;
      previous[i].nextSlot = i % 2 === 0 ? "a" : "b";
    }
    rounds.push(current);
    previous = current;
    round++;
  }

  return {
    rounds,
    all: rounds.flat(),
    finalMatch: rounds[rounds.length - 1][0],
  };
}

// ── Double elimination ────────────────────────────────────────────────────────

function buildDoubleElimination(
  tournament: DrawTournament,
  registrations: DrawRegistration[],
  /** Number of loser "stages" to build. Full double = k-1; double-to-single = k-2. */
  loserStages: number,
): DrawMatch[] {
  const winners = buildSingleElimination(tournament, registrations);
  const size = Math.max(2, nextPowerOfTwo(registrations.length));
  const k = log2(size);

  const gf = makeMatch(tournament, "GF", 2 * k, "Grand Final", "final", 1);
  // Winners-bracket champion takes slot A of the grand final.
  winners.finalMatch.nextKey = gf.key;
  winners.finalMatch.nextSlot = "a";

  const loserRounds: DrawMatch[][] = [];
  for (let j = 1; j <= Math.min(k - 1, loserStages); j++) {
    const oddLabel = `Losers Round ${2 * j - 1}`;
    const evenLabel = `Losers Round ${2 * j}`;
    const count = size / 2 ** (j + 1);
    const odd: DrawMatch[] = [];
    const even: DrawMatch[] = [];
    for (let i = 0; i < count; i++) {
      odd.push(makeMatch(tournament, `L-${2 * j - 1}-${i + 1}`, 2 * j - 1, oddLabel, "losers", i + 1));
      even.push(makeMatch(tournament, `L-${2 * j}-${i + 1}`, 2 * j, evenLabel, "losers", i + 1));
    }

    if (j === 1) {
      // Losers of WR1 pair up in L1 (two per match).
      for (let m = 0; m < winners.rounds[0].length; m++) {
        winners.rounds[0][m].loserNextKey = odd[Math.floor(m / 2)].key;
        winners.rounds[0][m].loserNextSlot = m % 2 === 0 ? "a" : "b";
      }
    } else {
      // Winners of the previous even loser round pair up here.
      const previousEven = loserRounds[loserRounds.length - 1];
      for (let m = 0; m < previousEven.length; m++) {
        previousEven[m].nextKey = odd[Math.floor(m / 2)].key;
        previousEven[m].nextSlot = m % 2 === 0 ? "a" : "b";
      }
    }

    // Winners of the odd round take slot A of the even round.
    for (let m = 0; m < odd.length; m++) {
      odd[m].nextKey = even[m].key;
      odd[m].nextSlot = "a";
    }
    // Losers of WR(j+1) drop into slot B of the even round.
    for (let m = 0; m < winners.rounds[j].length; m++) {
      winners.rounds[j][m].loserNextKey = even[m].key;
      winners.rounds[j][m].loserNextSlot = "b";
    }

    loserRounds.push(odd, even);
  }

  // The last loser bracket survivor meets the winners champion in the GF.
  if (loserRounds.length > 0) {
    const last = loserRounds[loserRounds.length - 1];
    last[0].nextKey = gf.key;
    last[0].nextSlot = "b";
  }

  return [...winners.all, ...loserRounds.flat(), gf];
}

// ── Round robin ───────────────────────────────────────────────────────────────

function buildRoundRobin(tournament: DrawTournament, ordered: DrawRegistration[], groupLabel: string | null): DrawMatch[] {
  const matches: DrawMatch[] = [];
  let matchNumber = 1;
  for (let i = 0; i < ordered.length; i++) {
    for (let j = i + 1; j < ordered.length; j++) {
      matches.push(
        makeMatch(
          tournament,
          `${groupLabel ? `G-${groupLabel}` : "RR"}-${i + 1}-${j + 1}`,
          1,
          groupLabel ? `Group ${groupLabel} - Round Robin` : "Round Robin",
          "group",
          matchNumber++,
          groupLabel,
        ),
      );
      matches[matches.length - 1].playerAId = ordered[i].id;
      matches[matches.length - 1].playerBId = ordered[j].id;
    }
  }
  return matches;
}

// ── Group + knockout ──────────────────────────────────────────────────────────

/** Split an already-ordered field into groups of four (or as close as possible). */
export function assignGroups(
  registrations: DrawRegistration[],
): { labeled: DrawRegistration[]; labels: string[] } {
  const ordered = registrations;
  const groupCount = Math.max(1, Math.ceil(ordered.length / 4));
  const labels = Array.from({ length: groupCount }, (_, i) => groupLabelAt(i));
  const labeled = ordered.map((r, i) => ({ ...r, groupLabel: labels[i % groupCount] }));
  return { labeled, labels };
}

// ── Main entry point ──────────────────────────────────────────────────────────

export function runDraw(
  tournament: DrawTournament,
  registrations: DrawRegistration[],
  _options: DrawOptions = {},
): DrawResult {
  if (registrations.length < 2) {
    throw new Error("At least two paid players are required for a draw");
  }

  // Order once so persisted seeds match the actual bracket positions.
  const ordered = orderRegistrations(tournament, registrations);
  let matches: DrawMatch[] = [];
  let groupLabels: string[] = [];

  switch (tournament.format) {
    case "single":
      matches = buildSingleElimination(tournament, ordered).all;
      break;

    case "double":
      matches = buildDoubleElimination(tournament, ordered, log2(Math.max(2, nextPowerOfTwo(ordered.length))) - 1);
      break;

    case "double_to_single":
      // Double elimination through the quarter-final stage, then a single
      // decider. The losers bracket stops one stage earlier than full double.
      matches = buildDoubleElimination(tournament, ordered, Math.max(1, log2(Math.max(2, nextPowerOfTwo(ordered.length))) - 2));
      break;

    case "round_robin":
      matches = buildRoundRobin(tournament, ordered, null);
      groupLabels = ["A"];
      break;

    case "group_knockout": {
      const { labeled, labels } = assignGroups(ordered);
      groupLabels = labels;
      const groupMatches = labels.flatMap((label) =>
        buildRoundRobin(tournament, labeled.filter((r) => r.groupLabel === label), label),
      );
      // Top two from each group qualify; knockout slots are filled dynamically
      // once all group matches resolve, so the KO bracket starts with TBD slots.
      const qualifiers = labels.length * 2;
      const koSize = Math.max(2, nextPowerOfTwo(qualifiers));
      const groupMaxRound = Math.max(1, ...groupMatches.map((m) => m.round));
      // Build the KO bracket with empty slots; the route fills the first round
      // from group standings once every group match has resolved.
      const koMatches: DrawMatch[] = [];
      let previous: DrawMatch[] = [];
      let round = 1;
      let count = koSize / 2;
      while (count >= 1) {
        const current: DrawMatch[] = [];
        for (let i = 0; i < count; i++) {
          current.push(
            makeMatch(tournament, `K-${round}-${i + 1}`, groupMaxRound + round, knockoutRoundLabel(count, round), "winners", i + 1),
          );
        }
        for (let i = 0; i < previous.length; i++) {
          previous[i].nextKey = current[Math.floor(i / 2)].key;
          previous[i].nextSlot = i % 2 === 0 ? "a" : "b";
        }
        koMatches.push(...current);
        previous = current;
        count /= 2;
        round++;
      }
      matches = [...groupMatches, ...koMatches];
      break;
    }
  }

  // Renumber globally so match numbers are unique within the tournament.
  matches.forEach((match, index) => {
    match.matchNumber = index + 1;
  });

  const { chats, systemMessages } = buildChats(tournament, ordered, matches, groupLabels);
  return { matches, chats, systemMessages, seededOrder: ordered.map((r) => r.id) };
}

export interface ScheduledSlot {
  scheduledAt: Date;
  tableNo: string;
}

export function scheduleMatches(
  matches: DrawMatch[],
  opts: { startDate?: Date | string | null; tableCount?: number | null; defaultMatchMinutes?: number | null; roundDurations?: DrawRoundDuration[] | null },
): Map<string, ScheduledSlot> {
  const result = new Map<string, ScheduledSlot>();
  const start = opts.startDate ? new Date(opts.startDate) : null;
  if (!start || Number.isNaN(start.getTime()) || matches.length === 0) return result;

  const tableCount = Math.max(1, Math.floor(opts.tableCount ?? 1));
  const defaultMinutes = Math.max(5, Math.floor(opts.defaultMatchMinutes ?? 30));
  const durations = Array.isArray(opts.roundDurations) ? opts.roundDurations : [];
  const durationForRound = (round: number) => {
    const found = durations.find((d) => Number(d.round) === Number(round));
    const mins = found ? Number(found.minutes) : defaultMinutes;
    return Math.max(5, Math.floor(Number.isFinite(mins) ? mins : defaultMinutes));
  };

  const byRound = new Map<number, DrawMatch[]>();
  for (const m of matches) {
    const list = byRound.get(m.round) ?? [];
    list.push(m);
    byRound.set(m.round, list);
  }
  const rounds = [...byRound.keys()].sort((a, b) => a - b);
  const tableNextFree = Array.from({ length: tableCount }, () => new Date(start.getTime()));
  let roundCursor = new Date(start.getTime());

  for (const round of rounds) {
    const roundMatches = (byRound.get(round) ?? []).slice().sort((a, b) => (a.matchNumber ?? 0) - (b.matchNumber ?? 0));
    const minutes = durationForRound(round);
    let roundEnd = new Date(roundCursor.getTime());
    for (const match of roundMatches) {
      let tableIdx = 0;
      for (let i = 1; i < tableNextFree.length; i++) {
        if (tableNextFree[i].getTime() < tableNextFree[tableIdx].getTime()) tableIdx = i;
      }
      const slotStartMs = Math.max(roundCursor.getTime(), tableNextFree[tableIdx].getTime());
      const slotStart = new Date(slotStartMs);
      const slotEnd = new Date(slotStartMs + minutes * 60_000);
      tableNextFree[tableIdx] = slotEnd;
      if (slotEnd.getTime() > roundEnd.getTime()) roundEnd = slotEnd;
      result.set(match.key, { scheduledAt: slotStart, tableNo: String(tableIdx + 1) });
    }
    roundCursor = roundEnd;
  }

  return result;
}

/**
 * Compute standings from matches + registrations. Points: win = 2, loss = 0.
 * Tie breaks: frame difference, then head-to-head, then a play-off flag.
 */
export function buildStandings(
  registrations: Array<{ id: number; participantId: string | null; name: string; photoUrl?: string | null; status: string }>,
  matches: StandingMatch[],
): Standing[] {
  const standings: Standing[] = registrations.map((r) => ({
    registrationId: r.id,
    participantId: r.participantId,
    name: r.name,
    photoUrl: r.photoUrl ?? null,
    wins: 0,
    losses: 0,
    framesFor: 0,
    framesAgainst: 0,
    points: 0,
    status: r.status,
    playoff: false,
  }));

  const byId = new Map(standings.map((s) => [s.registrationId, s]));
  for (const match of matches) {
    const a = match.playerAId != null ? byId.get(match.playerAId) : undefined;
    const b = match.playerBId != null ? byId.get(match.playerBId) : undefined;
    if (!a || !b) continue;
    if (!["completed", "walkover"].includes(match.status)) continue;

    const scoreA = match.scoreA ?? 0;
    const scoreB = match.scoreB ?? 0;
    a.framesFor += scoreA;
    a.framesAgainst += scoreB;
    b.framesFor += scoreB;
    b.framesAgainst += scoreA;

    if (match.winnerId === a.registrationId) {
      a.wins++;
      b.losses++;
    } else if (match.winnerId === b.registrationId) {
      b.wins++;
      a.losses++;
    }
  }
  for (const s of standings) s.points = s.wins * 2;

  standings.sort((x, y) => {
    if (y.points !== x.points) return y.points - x.points;
    const diffX = x.framesFor - x.framesAgainst;
    const diffY = y.framesFor - y.framesAgainst;
    if (diffY !== diffX) return diffY - diffX;
    // Head-to-head (only meaningful when both have played each other).
    const h2h = matches.find(
      (m) =>
        ["completed", "walkover"].includes(m.status) &&
        ((m.playerAId === x.registrationId && m.playerBId === y.registrationId) ||
          (m.playerAId === y.registrationId && m.playerBId === x.registrationId)),
    );
    if (h2h?.winnerId === x.registrationId) return -1;
    if (h2h?.winnerId === y.registrationId) return 1;
    return x.registrationId - y.registrationId;
  });

  // Identical records that are not separated by head-to-head need a play-off.
  for (let i = 1; i < standings.length; i++) {
    const prev = standings[i - 1];
    const cur = standings[i];
    const sameRecord =
      prev.points === cur.points &&
      prev.framesFor - prev.framesAgainst === cur.framesFor - cur.framesAgainst &&
      prev.wins === cur.wins;
    if (sameRecord) {
      const h2h = matches.find(
        (m) =>
          ["completed", "walkover"].includes(m.status) &&
          ((m.playerAId === prev.registrationId && m.playerBId === cur.registrationId) ||
            (m.playerAId === cur.registrationId && m.playerBId === prev.registrationId)),
      );
      if (!h2h || h2h.winnerId == null) {
        prev.playoff = true;
        cur.playoff = true;
      }
    }
  }

  return standings;
}
