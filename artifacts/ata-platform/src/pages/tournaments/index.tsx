import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight, CalendarDays, DollarSign, MapPin, Plus, Radio, Search, Trophy, Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { UgxApprox } from '@/components/ui/ugx-approx';
import { useAuth } from '@/lib/auth';
import { makeBreadcrumb, SITE_URL, useSEO } from '@/lib/seo';
import { errorMessage, formatDate, money, prizeLabel, pretty, tournamentApi, Tournament } from './api';
import {
  EmptyBlock, ErrorBlock, FormatBadge, LoadingBlock, PageHeader, StatusBadge,
} from './components';

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'draft', label: 'Draft' },
];

function TournamentCard({ tournament }: { tournament: Tournament }) {
  const status = String(tournament.status ?? 'draft').toLowerCase();
  return (
    <Link href={`/tournaments/${tournament.slug}`}>
      <div className="group relative flex h-full cursor-pointer flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 transition-all duration-200 hover:-translate-y-0.5 hover:border-teal-500/40 hover:shadow-lg hover:shadow-teal-500/5">
        <div className="h-1 w-full bg-gradient-to-r from-teal-500 via-teal-400 to-amber-400 opacity-80" />
        <CardContent className="flex flex-1 flex-col gap-3 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" className="border-slate-700 bg-slate-800/60 text-[10px] font-bold uppercase tracking-wider text-slate-300">
                {pretty(tournament.sport)}
              </Badge>
              {status === 'in_progress' && (
                <span className="inline-flex items-center gap-1 rounded bg-red-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-red-400">
                  <Radio className="h-2.5 w-2.5 animate-pulse" /> Live
                </span>
              )}
            </div>
            <StatusBadge status={tournament.status ?? 'draft'} />
          </div>

          <div>
            <h3 className="text-base font-bold leading-snug text-white transition-colors group-hover:text-teal-300">
              {tournament.name}
            </h3>
            {tournament.description && (
              <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-400">
                {tournament.description}
              </p>
            )}
          </div>

          <div className="mt-auto space-y-2 pt-1">
            <FormatBadge format={tournament.format} />
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1">
                <CalendarDays className="h-3 w-3 text-slate-500" />
                {formatDate(tournament.startDate)}
                {tournament.endDate && tournament.endDate !== tournament.startDate
                  ? ` – ${formatDate(tournament.endDate)}`
                  : ''}
              </span>
              {tournament.venue && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3 w-3 text-slate-500" /> {tournament.venue}
                </span>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-slate-800 pt-2.5 text-[11px]">
              <span className="inline-flex items-center gap-1 font-semibold text-amber-400">
                <DollarSign className="h-3 w-3" />
                {Number(tournament.entryFee ?? 0) > 0 ? `${money(tournament.entryFee)} entry` : 'Free entry'}
                {Number(tournament.entryFee ?? 0) > 0 && <UgxApprox usd={tournament.entryFee} inline className="ml-0.5" />}
              </span>
              <span className="inline-flex items-center gap-1 text-slate-500">
                <Users className="h-3 w-3" />
                {tournament.maxPlayers ? `Max ${tournament.maxPlayers}` : 'Open field'}
              </span>
            </div>
            <div className="flex items-center justify-between pt-0.5">
              {prizeLabel(tournament.prize) ? (
                <span className="max-w-[65%] truncate text-[11px] font-semibold text-teal-400" title={prizeLabel(tournament.prize)}>
                  <Trophy className="mr-1 inline h-3 w-3" />{prizeLabel(tournament.prize)}
                </span>
              ) : (
                <span />
              )}
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-400 transition-colors group-hover:text-teal-300">
                View <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </div>
        </CardContent>
      </div>
    </Link>
  );
}

export default function TournamentsIndex() {
  const { isAuthenticated, canManageTournaments } = useAuth();

  useSEO({
    title: 'Tournaments',
    path: '/tournaments',
    description: 'Browse upcoming ATA Sports Live tournaments. Register, pay, follow live scores and track the leaderboard.',
    jsonLd: makeBreadcrumb([
      { name: 'Home', url: SITE_URL },
      { name: 'Tournaments', url: `${SITE_URL}/tournaments` },
    ]),
  });

  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const visibleFilters = canManageTournaments ? FILTERS : FILTERS.filter((f) => f.value !== 'draft');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['tournaments', 'list'],
    queryFn: () => tournamentApi.list(),
    refetchInterval: 30_000,
  });

  const tournaments = data?.tournaments ?? [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tournaments.filter((t) => {
      const statusMatch = filter === 'all' || String(t.status ?? '').toLowerCase() === filter;
      const queryMatch =
        !q ||
        [t.name, t.sport, t.venue, t.format, t.description].some((field) =>
          String(field ?? '').toLowerCase().includes(q)
        );
      return statusMatch && queryMatch;
    });
  }, [tournaments, filter, query]);

  useEffect(() => {
    document.title = 'Tournaments — ATA Sports Live';
  }, []);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={null}
        eyebrow="Compete"
        title="Tournaments"
        description="Register for upcoming competitions, follow every frame live and see who tops the table."
        actions={
          <>
            {canManageTournaments && (
              <Link href="/tournaments/admin/create">
                <Button size="sm" className="bg-gradient-to-r from-teal-400 to-emerald-400 text-slate-950 hover:brightness-110 font-bold">
                  <Plus className="h-4 w-4 mr-1.5" /> Create Tournament
                </Button>
              </Link>
            )}
            <Link href="/tournaments/live">
              <Button variant="outline" size="sm" className="border-slate-700 bg-slate-900 text-slate-200">
                <Radio className="h-4 w-4 mr-1.5 text-red-400" /> Live Scores
              </Button>
            </Link>
            <Link href="/tournaments/leaderboard">
              <Button variant="outline" size="sm" className="border-slate-700 bg-slate-900 text-slate-200">
                Leaderboard
              </Button>
            </Link>
            {isAuthenticated && (
              <Link href="/tournaments/my">
                <Button size="sm" className="bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold">
                  My Tournaments
                </Button>
              </Link>
            )}
          </>
        }
      />

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
        <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
          {visibleFilters.map(({ value, label }) => (
            <button
              key={value}
              onClick={() => setFilter(value)}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                filter === value
                  ? 'border-teal-500/50 bg-teal-500/15 text-teal-400'
                  : 'border-slate-700 bg-slate-900 text-slate-400 hover:border-slate-600 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-64 shrink-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tournaments…"
            className="h-9 bg-slate-900 border-slate-700 pl-9 text-sm text-white placeholder:text-slate-600"
          />
        </div>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <LoadingBlock rows={6} />
        </div>
      ) : isError ? (
        <ErrorBlock message={errorMessage(error)} onRetry={() => refetch()} />
      ) : filtered.length === 0 ? (
        <EmptyBlock
          icon={Trophy}
          title={tournaments.length === 0 ? 'No tournaments scheduled' : 'No tournaments match your filters'}
          description={
            tournaments.length === 0
              ? 'Check back soon — new competitions are published regularly.'
              : 'Try a different status or search term.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((tournament) => (
            <TournamentCard key={tournament.id} tournament={tournament} />
          ))}
        </div>
      )}
    </div>
  );
}
