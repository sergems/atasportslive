import React from 'react';
import {
  AlertCircle, ArrowRight, CalendarDays, Check, Clock3, Inbox, MapPin,
  Medal, Radio, RefreshCw, Swords, Table2, Trophy, Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  BRACKET_LABELS, Registration, Standing, STATUS_STYLES, TournamentMatch,
  formatDateTime, formatName, matchPlayer, playerName, pretty, scoreText,
} from './api';

/* ── Shared building blocks ─────────────────────────────────────────────── */

export function StatusBadge({ status, className = '' }: { status?: string | null; className?: string }) {
  const key = String(status ?? 'unknown').toLowerCase();
  return (
    <Badge
      variant="outline"
      className={`${STATUS_STYLES[key] ?? 'bg-slate-700/30 text-slate-400 border-slate-700'} text-[10px] font-bold uppercase tracking-wider ${className}`}
    >
      {pretty(status)}
    </Badge>
  );
}

export function FormatBadge({ format }: { format?: string | null }) {
  return (
    <Badge variant="outline" className="bg-slate-800/70 text-slate-300 border-slate-700 text-[10px] font-semibold">
      {formatName(format)}
    </Badge>
  );
}

export function PageHeader({
  icon: Icon = Trophy,
  eyebrow,
  title,
  description,
  actions,
}: {
  icon?: React.ElementType | null;
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
      <div className="flex items-start gap-3">
        {Icon && (
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-teal-500/30 bg-teal-500/10">
            <Icon className="h-5 w-5 text-teal-400" />
          </div>
        )}
        <div className="min-w-0">
          {eyebrow && (
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-teal-400 mb-1">{eyebrow}</p>
          )}
          <h1 className="text-2xl md:text-3xl font-bold text-white leading-tight">{title}</h1>
          {description && <p className="mt-1.5 text-sm text-slate-400 max-w-2xl">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export function StatBox({
  icon: Icon,
  label,
  value,
  accent = 'text-teal-400',
}: {
  icon: React.ElementType;
  label: string;
  value: React.ReactNode;
  accent?: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-800/70">
        <Icon className={`h-4 w-4 ${accent}`} />
      </div>
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
        <p className="text-lg font-bold text-white leading-tight tabular-nums">{value}</p>
      </div>
    </div>
  );
}

export function SectionTitle({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 mb-3">
      <h2 className="text-sm font-bold uppercase tracking-[0.14em] text-slate-300">{children}</h2>
      {hint && <span className="text-xs text-slate-500">{hint}</span>}
    </div>
  );
}

export function LoadingBlock({ label = 'Loading…', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="space-y-3" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-16 w-full rounded-xl bg-slate-800/70" />
      ))}
    </div>
  );
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-red-500/20 bg-red-500/5 px-6 py-10 text-center">
      <AlertCircle className="h-8 w-8 text-red-400" />
      <p className="text-sm text-red-300">{message}</p>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry} className="border-slate-700 bg-slate-900 text-slate-200">
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Try again
        </Button>
      )}
    </div>
  );
}

export function EmptyBlock({
  icon: Icon = Inbox,
  title,
  description,
  action,
}: {
  icon?: React.ElementType;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-12 text-center">
      <Icon className="h-9 w-9 text-slate-600 mb-1" />
      <p className="text-sm font-semibold text-slate-300">{title}</p>
      {description && <p className="text-xs text-slate-500 max-w-md">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

/* ── Match card ─────────────────────────────────────────────────────────── */

export function MatchCard({
  match,
  registrations = [],
  highlightRegistrationId,
  actions,
  compact = false,
  children,
}: {
  match: TournamentMatch;
  registrations?: Registration[];
  highlightRegistrationId?: number | null;
  actions?: React.ReactNode;
  compact?: boolean;
  children?: React.ReactNode;
}) {
  const isLive = String(match.status ?? '').toLowerCase() === 'live';
  const isDone = String(match.status ?? '').toLowerCase() === 'completed';
  const nameA = matchPlayer(match, 'A', registrations);
  const nameB = matchPlayer(match, 'B', registrations);
  const aId = Number(match.playerAId ?? 0);
  const bId = Number(match.playerBId ?? 0);
  const regA = registrations.find((r) => Number(r.id) === aId && aId > 0);
  const regB = registrations.find((r) => Number(r.id) === bId && bId > 0);
  const photoA = (regA as any)?.photoUrl || (match as any).playerA?.photoUrl || (match as any).playerARegistration?.photoUrl;
  const photoB = (regB as any)?.photoUrl || (match as any).playerB?.photoUrl || (match as any).playerBRegistration?.photoUrl;
  const aWinner = isDone && match.winnerId != null && Number(match.winnerId) === aId;
  const bWinner = isDone && match.winnerId != null && Number(match.winnerId) === bId;

  const row = (name: string, isWinner: boolean, highlighted: boolean, side: 'A' | 'B', photoUrl?: string | null) => (
    <div
      className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2 border ${
        isWinner
          ? 'bg-teal-500/10 border-teal-500/30'
          : highlighted
          ? 'bg-amber-500/5 border-amber-500/30'
          : 'bg-slate-800/50 border-slate-800'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {isWinner ? (
          <Check className="h-3.5 w-3.5 shrink-0 text-teal-400" />
        ) : photoUrl ? (
          <img src={String(photoUrl)} alt="" className="h-6 w-6 rounded-full object-cover border border-slate-700 shrink-0" />
        ) : (
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-slate-600" />
        )}
        <span className={`truncate text-sm ${isWinner ? 'text-white font-semibold' : 'text-slate-300'}`}>
          {name}
        </span>
        {highlighted && (
          <span className="shrink-0 rounded bg-amber-500/15 px-1 py-px text-[9px] font-bold uppercase text-amber-400">You</span>
        )}
      </div>
      <span className={`font-mono text-base font-bold tabular-nums ${isWinner ? 'text-teal-400' : 'text-slate-400'}`}>
        {side === 'A' ? (match.scoreA ?? '–') : (match.scoreB ?? '–')}
      </span>
    </div>
  );

  return (
    <Card
      className={`overflow-hidden border-slate-800 bg-slate-900/70 ${
        isLive ? 'ring-1 ring-red-500/30' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          {isLive && <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse" />}
          <span className="truncate text-[11px] font-bold uppercase tracking-wider text-slate-400">
            {match.groupLabel
              ? `Group ${match.groupLabel}`
              : match.roundLabel
              ? pretty(match.roundLabel)
              : match.bracket
              ? BRACKET_LABELS[String(match.bracket).toLowerCase()] ?? pretty(match.bracket)
              : `Round ${match.round ?? '—'}`}
          </span>
          {match.matchNumber != null && (
            <span className="text-[10px] text-slate-600 font-mono">#{match.matchNumber}</span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {match.tableNo != null && match.tableNo !== '' && (
            <span className="inline-flex items-center gap-1 text-[10px] text-slate-500">
              <Table2 className="h-3 w-3" /> {match.tableNo}
            </span>
          )}
          <StatusBadge status={match.status ?? 'pending'} className="px-1.5 py-0" />
        </div>
      </div>
      <CardContent className={`${compact ? 'p-2' : 'p-3'} space-y-1.5`}>
        {row(nameA, aWinner, highlightRegistrationId != null && aId === Number(highlightRegistrationId), 'A', photoA)}
        {row(nameB, bWinner, highlightRegistrationId != null && bId === Number(highlightRegistrationId), 'B', photoB)}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[10px] text-slate-500">
          {match.scheduledAt && (
            <span className="inline-flex items-center gap-1">
              <Clock3 className="h-3 w-3" /> {formatDateTime(match.scheduledAt)}
            </span>
          )}
          {match.raceTo != null && <span>Race to {match.raceTo}</span>}
          {match.bracket && (
            <span className="capitalize">{BRACKET_LABELS[String(match.bracket).toLowerCase()] ?? match.bracket}</span>
          )}
          {!match.scheduledAt && !match.raceTo && (match.status ?? 'pending') === 'pending' && (
            <span>Awaiting schedule</span>
          )}
        </div>
        {actions && <div className="pt-2">{actions}</div>}
        {children && <div className="pt-2">{children}</div>}
      </CardContent>
    </Card>
  );
}

/* ── Bracket visualisation ──────────────────────────────────────────────── */

export function BracketView({
  rounds,
  registrations = [],
  highlightRegistrationId,
  emptyTitle = 'Bracket not published yet',
}: {
  rounds: any[];
  registrations?: Registration[];
  highlightRegistrationId?: number | null;
  emptyTitle?: string;
}) {
  const validRounds = (rounds ?? []).filter((r) => Array.isArray(r?.matches));
  if (validRounds.length === 0) {
    return (
      <EmptyBlock
        icon={Swords}
        title={emptyTitle}
        description="The draw will appear here once the tournament administrator publishes it."
      />
    );
  }

  return (
    <div className="overflow-x-auto pb-3 -mx-1 px-1">
      <div className="flex items-stretch gap-5 min-w-max">
        {validRounds.map((round, roundIndex) => (
          <div
            key={`${round.bracket}-${round.round}-${roundIndex}`}
            className="relative flex w-[224px] shrink-0 flex-col gap-2 border-l border-slate-800 pl-4"
          >
            <div className="mb-1">
              <p className="text-xs font-bold uppercase tracking-wider text-white">{pretty(round.label)}</p>
              <p className="text-[10px] text-slate-500">
                {BRACKET_LABELS[String(round.bracket ?? '').toLowerCase()] ?? pretty(round.bracket)} · {round.matches.length} match{round.matches.length !== 1 ? 'es' : ''}
              </p>
            </div>
            {round.matches.map((match: TournamentMatch) => {
              const isDone = String(match.status ?? '').toLowerCase() === 'completed';
              const highlight =
                highlightRegistrationId != null &&
                (Number(match.playerAId) === Number(highlightRegistrationId) ||
                  Number(match.playerBId) === Number(highlightRegistrationId));
              return (
                <div
                  key={match.id}
                  className={`relative rounded-lg border bg-slate-900/80 p-2 ${
                    highlight ? 'border-amber-500/40' : 'border-slate-800'
                  } ${roundIndex > 0 ? 'before:absolute before:-left-4 before:top-1/2 before:h-px before:w-4 before:bg-slate-700' : ''}`}
                >
                  {[
                    { name: matchPlayer(match, 'A', registrations), id: match.playerAId, score: match.scoreA },
                    { name: matchPlayer(match, 'B', registrations), id: match.playerBId, score: match.scoreB },
                  ].map((side, idx) => {
                    const winner = isDone && match.winnerId != null && Number(match.winnerId) === Number(side.id);
                    return (
                      <div
                        key={idx}
                        className={`flex items-center justify-between gap-2 rounded px-2 py-1 text-[11px] ${
                          winner ? 'bg-teal-500/10 text-teal-300' : 'text-slate-400'
                        }`}
                      >
                        <span className="truncate">{side.name}</span>
                        <span className="font-mono font-bold tabular-nums">{side.score ?? '–'}</span>
                      </div>
                    );
                  })}
                  <div className="mt-1 flex items-center justify-between px-2 text-[9px] uppercase tracking-wider text-slate-600">
                    <span>{pretty(match.status ?? 'pending')}</span>
                    {match.tableNo != null && match.tableNo !== '' && <span>Table {match.tableNo}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── Standings ──────────────────────────────────────────────────────────── */

export function StandingsTable({
  standings,
  highlightParticipantId,
}: {
  standings: Standing[];
  highlightParticipantId?: string | null;
}) {
  const rows = standings ?? [];
  if (rows.length === 0) {
    return (
      <EmptyBlock
        icon={Medal}
        title="No standings yet"
        description="Results will appear here as matches are confirmed."
      />
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800">
      <table className="w-full min-w-[680px] text-left text-sm">
        <thead className="bg-slate-900/90 text-[10px] font-bold uppercase tracking-wider text-slate-500">
          <tr>
            <th className="px-3 py-2.5 w-12 text-center">#</th>
            <th className="px-3 py-2.5">Player</th>
            <th className="px-3 py-2.5">Participant ID</th>
            <th className="px-3 py-2.5 text-center">W</th>
            <th className="px-3 py-2.5 text-center">L</th>
            <th className="px-3 py-2.5 text-center">Frames +</th>
            <th className="px-3 py-2.5 text-center">Frames –</th>
            <th className="px-3 py-2.5 text-center">Diff</th>
            <th className="px-3 py-2.5 text-center">Pts</th>
            <th className="px-3 py-2.5">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/70">
          {rows.map((row, index) => {
            const diff = Number(row.framesFor ?? 0) - Number(row.framesAgainst ?? 0);
            const highlighted =
              !!highlightParticipantId && row.participantId === highlightParticipantId;
            const podium =
              index === 0 ? 'text-amber-300' : index === 1 ? 'text-slate-300' : index === 2 ? 'text-orange-400' : 'text-slate-500';
            return (
              <tr
                key={row.registrationId ?? index}
                className={`transition-colors ${
                  highlighted ? 'bg-amber-500/10' : 'bg-slate-950/30 hover:bg-slate-800/40'
                }`}
              >
                <td className={`px-3 py-2.5 text-center font-bold tabular-nums ${podium}`}>
                  {index === 0 ? <Medal className="inline h-4 w-4" /> : index + 1}
                </td>
                <td className="px-3 py-2.5 font-medium text-white">
                  <div className="flex items-center gap-2">
                    {(row as any).photoUrl ? <img src={String((row as any).photoUrl)} alt="" className="h-6 w-6 rounded-full object-cover border border-slate-700" /> : null}
                    <span>{row.name ?? playerName(row)}</span>
                    {highlighted && (
                      <span className="rounded bg-amber-500/15 px-1 py-px text-[9px] font-bold uppercase text-amber-400">You</span>
                    )}
                  </div>
                </td>
                <td className="px-3 py-2.5 font-mono text-xs text-teal-400">{row.participantId ?? '—'}</td>
                <td className="px-3 py-2.5 text-center font-semibold text-teal-400 tabular-nums">{row.wins ?? 0}</td>
                <td className="px-3 py-2.5 text-center text-slate-400 tabular-nums">{row.losses ?? 0}</td>
                <td className="px-3 py-2.5 text-center text-slate-400 tabular-nums">{row.framesFor ?? 0}</td>
                <td className="px-3 py-2.5 text-center text-slate-400 tabular-nums">{row.framesAgainst ?? 0}</td>
                <td className={`px-3 py-2.5 text-center font-semibold tabular-nums ${diff > 0 ? 'text-teal-400' : diff < 0 ? 'text-red-400' : 'text-slate-500'}`}>
                  {diff > 0 ? '+' : ''}{diff}
                </td>
                <td className="px-3 py-2.5 text-center font-bold text-white tabular-nums">{row.points ?? 0}</td>
                <td className="px-3 py-2.5"><StatusBadge status={row.status ?? 'checked_in'} className="px-1.5 py-0" /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ── Small tournament meta row ──────────────────────────────────────────── */

export function TournamentMeta({
  startDate,
  endDate,
  venue,
  players,
  maxPlayers,
}: {
  startDate?: string | null;
  endDate?: string | null;
  venue?: string | null;
  players?: number | null;
  maxPlayers?: number | null;
}) {
  const items: { icon: React.ElementType; text: string }[] = [];
  if (startDate) items.push({ icon: CalendarDays, text: formatDateTime(startDate) });
  if (endDate && endDate !== startDate) items.push({ icon: ArrowRight, text: formatDateTime(endDate) });
  if (venue) items.push({ icon: MapPin, text: venue });
  if (players != null || maxPlayers != null) {
    items.push({ icon: Users, text: `${players ?? 0}${maxPlayers ? ` / ${maxPlayers}` : ''} players` });
  }
  if (items.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-400">
      {items.map(({ icon: Icon, text }, i) => (
        <span key={i} className="inline-flex items-center gap-1.5">
          <Icon className="h-3.5 w-3.5 text-slate-500" /> {text}
        </span>
      ))}
    </div>
  );
}

export function LiveDot() {
  return (
    <span className="inline-flex items-center gap-1 rounded bg-red-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-red-400">
      <Radio className="h-2.5 w-2.5 animate-pulse" /> Live
    </span>
  );
}

/** Quick stats shown on tournament detail / admin pages. */
export function TournamentStats({ stats }: { stats?: any }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
      <StatBox icon={Users} label="Players" value={stats?.players ?? 0} />
      <StatBox icon={Swords} label="Matches" value={stats?.matches ?? 0} accent="text-amber-400" />
      <StatBox icon={Radio} label="Live now" value={stats?.live ?? 0} accent="text-red-400" />
    </div>
  );
}

/** Used by admin match rows to show a tiny score summary. */
export function ScoreInline({ match }: { match: TournamentMatch }) {
  return (
    <span className="font-mono text-sm font-bold text-white tabular-nums">{scoreText(match)}</span>
  );
}
