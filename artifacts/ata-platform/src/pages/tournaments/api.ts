import { apiErrorMessage, readJsonOrThrow } from '@/lib/api-response';
import { useAuthStore } from '@/lib/auth-store';

/* ────────────────────────────────────────────────────────────────────────────
 * Tournament API — plain fetch against the contract in docs/TOURNAMENT_CONTRACT.md
 * ──────────────────────────────────────────────────────────────────────────── */

export interface PrizeBreakdownItem {
  place: number;
  label: string;
  amount: number | string;
}

export interface RoundDurationItem {
  round: number;
  label?: string;
  minutes: number;
}

export interface Tournament {
  id: number;
  slug: string;
  name: string;
  sport: string;
  format: string;
  entryFee?: number | string | null;
  maxPlayers?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  venue?: string | null;
  categories?: string | null;
  description?: string | null;
  terms?: string | null;
  prize?: string | null;
  prizeBreakdown?: PrizeBreakdownItem[] | null;
  raceTo?: number | null;
  tableCount?: number | null;
  defaultMatchMinutes?: number | null;
  roundDurations?: RoundDurationItem[] | null;
  seedBy?: string | null;
  status?: string | null;
  publicVisible?: boolean | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  [key: string]: any;
}

export interface Registration {
  id: number;
  tournamentId?: number;
  userId?: number;
  participantId?: string | null;
  status?: string | null;
  paymentMethod?: string | null;
  paymentReference?: string | null;
  amount?: number | string | null;
  acceptedTerms?: boolean | null;
  displayName?: string | null;
  category?: string | null;
  photoUrl?: string | null;
  seed?: number | null;
  groupLabel?: string | null;
  fullName?: string | null;
  username?: string | null;
  name?: string | null;
  accountName?: string | null;
  createdAt?: string | null;
  [key: string]: any;
}

export interface TournamentMatch {
  id: number;
  tournamentId?: number;
  round?: number | null;
  roundLabel?: string | null;
  bracket?: string | null;
  matchNumber?: number | null;
  playerAId?: number | null;
  playerBId?: number | null;
  winnerId?: number | null;
  status?: string | null;
  scoreA?: number | string | null;
  scoreB?: number | string | null;
  raceTo?: number | null;
  tableNo?: string | number | null;
  umpireId?: number | null;
  scheduledAt?: string | null;
  nextMatchId?: number | null;
  nextSlot?: string | null;
  groupLabel?: string | null;
  [key: string]: any;
}

export interface Standing {
  registrationId: number;
  participantId?: string | null;
  name?: string | null;
  photoUrl?: string | null;
  wins?: number | null;
  losses?: number | null;
  framesFor?: number | null;
  framesAgainst?: number | null;
  points?: number | null;
  status?: string | null;
  [key: string]: any;
}

export interface TournamentListData {
  tournaments: Tournament[];
  [key: string]: any;
}

export interface TournamentDetailData {
  tournament: Tournament;
  registration?: Registration | null;
  stats?: { players?: number; matches?: number; live?: number; [key: string]: any };
  [key: string]: any;
}

export interface BracketRound {
  round: number;
  label: string;
  bracket: string;
  matches: TournamentMatch[];
  [key: string]: any;
}

export interface BracketData {
  rounds: BracketRound[];
  [key: string]: any;
}

export interface ScoresData {
  matches: TournamentMatch[];
  [key: string]: any;
}

export interface LeaderboardData {
  standings: Standing[];
  [key: string]: any;
}

export interface MyTournamentsData {
  registrations: Registration[];
  [key: string]: any;
}

export interface MyTournamentData {
  registration: Registration;
  nextMatch?: TournamentMatch | null;
  chat?: any;
  results?: TournamentMatch[];
  prize?: any;
  [key: string]: any;
}

export interface AdminData {
  registrations: Registration[];
  matches: TournamentMatch[];
  chats: any[];
  pendingPayments: Registration[];
  [key: string]: any;
}

export interface ChatData {
  messages?: any[];
  chat?: any;
  [key: string]: any;
}

/** Bearer headers for authenticated tournament endpoints. */
export function authHeaders(): Record<string, string> {
  const token = useAuthStore.getState().token;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  /** Attach the bearer token. */
  auth?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = false } = options;
  const headers: Record<string, string> = auth
    ? authHeaders()
    : { 'Content-Type': 'application/json' };
  if (body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`/api/tournaments${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (!res.ok) throw new Error(await apiErrorMessage(res));
  if (res.status === 204) return undefined as T;
  return readJsonOrThrow<T>(res);
}

export const tournamentApi = {
  list: () => request<TournamentListData>('', { auth: true }),
  detail: (slugOrId: string | number, auth = true) =>
    request<TournamentDetailData>(`/${encodeURIComponent(String(slugOrId))}`, { auth }),
  bracket: (id: number | string) => request<BracketData>(`/${id}/bracket`, { auth: true }),
  scores: (id: number | string) => request<ScoresData>(`/${id}/scores`, { auth: true }),
  leaderboard: (id: number | string) => request<LeaderboardData>(`/${id}/leaderboard`, { auth: true }),
  my: () => request<MyTournamentsData>('/my', { auth: true }),
  myForTournament: (id: number | string) =>
    request<MyTournamentData>(`/${id}/my`, { auth: true }),
  register: (id: number | string, body: { acceptTerms: boolean; displayName: string; category?: string; photoUrl?: string }) =>
    request(`/${id}/register`, { method: 'POST', auth: true, body }),
  pay: (id: number | string, body: { method: string }) =>
    request(`/${id}/pay`, { method: 'POST', auth: true, body }),
  chat: (id: number | string, chatId: number | string) =>
    request<ChatData>(`/${id}/chat/${chatId}`, { auth: true }),
  sendChat: (id: number | string, chatId: number | string, message: string) =>
    request(`/${id}/chat/${chatId}/message`, { method: 'POST', auth: true, body: { message } }),
  create: (body: Record<string, unknown>) =>
    request<Tournament>('', { method: 'POST', auth: true, body }),
  update: (id: number | string, body: Record<string, unknown>) =>
    request<Tournament>(`/${id}`, { method: 'PATCH', auth: true, body }),
  setStatus: (id: number | string, status: string) =>
    request(`/${id}/status`, { method: 'POST', auth: true, body: { status } }),
  draw: (id: number | string, force = false) =>
    request(`/${id}/draw`, { method: 'POST', auth: true, body: { force } }),
  admin: (id: number | string) => request<AdminData>(`/${id}/admin`, { auth: true }),
  approvePayment: (id: number | string, regId: number | string) =>
    request(`/${id}/approve/${regId}`, { method: 'POST', auth: true }),
  assignMatch: (id: number | string, matchId: number | string, body: Record<string, unknown>) =>
    request(`/${id}/matches/${matchId}/assign`, { method: 'POST', auth: true, body }),
  saveScore: (id: number | string, matchId: number | string, scoreA: number, scoreB: number) =>
    request(`/${id}/matches/${matchId}/score`, { method: 'POST', auth: true, body: { scoreA, scoreB } }),
  confirmMatch: (id: number | string, matchId: number | string) =>
    request(`/${id}/matches/${matchId}/confirm`, { method: 'POST', auth: true }),
  walkover: (id: number | string, matchId: number | string, winnerRegistrationId: number) =>
    request(`/${id}/matches/${matchId}/walkover`, {
      method: 'POST',
      auth: true,
      body: { winnerRegistrationId },
    }),
  disqualify: (id: number | string, regId: number | string) =>
    request(`/${id}/players/${regId}/disqualify`, { method: 'POST', auth: true }),
  broadcast: (id: number | string, message: string) =>
    request(`/${id}/broadcast`, { method: 'POST', auth: true, body: { message } }),
  setVisibility: (id: number | string, publicVisible: boolean) =>
    request(`/${id}/visibility`, { method: 'POST', auth: true, body: { publicVisible } }),
  delete: (id: number | string) =>
    request(`/${id}`, { method: 'DELETE', auth: true }),
};

/* ────────────────────────────────────────────────────────────────────────────
 * Display helpers
 * ──────────────────────────────────────────────────────────────────────────── */

export const STATUS_STYLES: Record<string, string> = {
  draft: 'bg-slate-700/40 text-slate-300 border-slate-600/50',
  open: 'bg-teal-500/15 text-teal-400 border-teal-500/30',
  closed: 'bg-slate-600/30 text-slate-400 border-slate-600/40',
  in_progress: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  completed: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
  pending: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  paid: 'bg-teal-500/15 text-teal-400 border-teal-500/30',
  checked_in: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  eliminated: 'bg-slate-700/40 text-slate-400 border-slate-600/50',
  winner: 'bg-amber-400/15 text-amber-300 border-amber-400/40',
  disqualified: 'bg-red-500/15 text-red-400 border-red-500/30',
  live: 'bg-red-500/15 text-red-400 border-red-500/40',
  walkover: 'bg-violet-500/15 text-violet-400 border-violet-500/30',
};

export const FORMAT_LABELS: Record<string, string> = {
  single: 'Single Elimination',
  double: 'Double Elimination',
  double_to_single: 'Double → Single',
  round_robin: 'Round Robin',
  group_knockout: 'Group + Knockout',
};

export const BRACKET_LABELS: Record<string, string> = {
  winners: 'Winners',
  losers: 'Losers',
  group: 'Groups',
  final: 'Final',
};

export function pretty(value?: string | null): string {
  if (!value) return '—';
  return String(value)
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatName(format?: string | null): string {
  return FORMAT_LABELS[String(format ?? '').toLowerCase()] ?? pretty(format);
}

export function formatDate(
  value?: string | null,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }
): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-UG', options);
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('en-UG', {
        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
      });
}

export function money(value?: number | string | null): string {
  const n = Number(value ?? 0);
  return `$${(Number.isFinite(n) ? n : 0).toFixed(2)}`;
}

export function toDateInput(value?: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function toDateTimeInput(value?: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Registrations come back with user data joined under a few possible keys
 * depending on the endpoint. Normalise here so every page shows the same name.
 */
export function playerName(registration?: any): string {
  if (!registration) return 'TBD';
  const candidate =
    registration.displayName ??
    registration.fullName ??
    registration.userFullName ??
    registration.name ??
    registration.username ??
    registration.userName ??
    registration.user?.displayName ??
    registration.user?.fullName ??
    registration.user?.username;
  if (candidate) return String(candidate);
  if (registration.participantId) return String(registration.participantId);
  return `Player #${registration.id ?? registration.registrationId ?? '?'}`;
}

/** Resolve a match side to a display name, using joined data or the registration map. */
export function matchPlayer(
  match?: TournamentMatch | any,
  side: 'A' | 'B' = 'A',
  registrations: Registration[] = []
): string {
  if (!match) return 'TBD';
  const id = side === 'A' ? match.playerAId : match.playerBId;
  const direct = side === 'A' ? match.playerA : match.playerB;
  const named = side === 'A' ? match.playerAName : match.playerBName;
  const nested = side === 'A' ? match.playerARegistration : match.playerBRegistration;
  const reg = registrations.find((r) => Number(r.id) === Number(id) && id != null);

  if (direct && typeof direct === 'object') return playerName(direct);
  if (typeof direct === 'string' && direct.trim()) return direct;
  if (typeof named === 'string' && named.trim()) return named;
  if (nested) return playerName(nested);
  if (reg) return playerName(reg);
  if (id == null) return 'BYE';
  return `Player #${id}`;
}

export function scoreText(match?: TournamentMatch | any): string {
  if (!match) return '– : –';
  if (match.playerBId == null && match.status !== 'completed') return 'BYE';
  if (match.scoreA == null && match.scoreB == null) return '– : –';
  return `${match.scoreA ?? 0} : ${match.scoreB ?? 0}`;
}

export function tournamentName(registration?: any): string {
  if (!registration) return 'Tournament';
  const candidate =
    registration.tournamentName ??
    registration.tournament?.name ??
    registration.eventName ??
    registration.name;
  return candidate ? String(candidate) : `Tournament #${registration.tournamentId ?? '?'}`;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

/** Standings carry resolved player names; adapt them for match-side lookups. */
export function standingsAsRegistrations(standings: Standing[] = []): Registration[] {
  return standings.map((s) => ({
    id: s.registrationId,
    name: s.name,
    participantId: s.participantId,
    status: s.status,
    photoUrl: (s as any).photoUrl,
  }));
}

/** Public serializers return numeric prizes — treat "0" as no published prize. */
export function prizeLabel(value?: string | number | null): string {
  if (value == null) return '';
  const text = String(value).trim();
  if (!text || text === '0' || text === '0.00') return '';
  return text;
}
