import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Medal, Radio, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useSEO } from '@/lib/seo';
import {
  errorMessage, formatDateTime, pretty, tournamentApi, Tournament,
} from './api';
import {
  EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, StandingsTable, StatusBadge,
} from './components';

const PODIUM = [
  {
    label: '1st',
    image: 'https://commons.wikimedia.org/wiki/Special:FilePath/Simple_gold_cup.svg',
    ring: 'border-amber-400/50 bg-amber-400/10',
    text: 'text-amber-300',
  },
  {
    label: '2nd',
    image: 'https://commons.wikimedia.org/wiki/Special:FilePath/Simple_silver_cup.svg',
    ring: 'border-slate-400/40 bg-slate-400/10',
    text: 'text-slate-300',
  },
  {
    label: '3rd',
    image: 'https://commons.wikimedia.org/wiki/Special:FilePath/Simple_bronze_cup.svg',
    ring: 'border-orange-600/50 bg-orange-600/10',
    text: 'text-orange-400',
  },
];

export default function TournamentLeaderboard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const paramId = Number(searchParams.get('t') || 0);
  const [selectedId, setSelectedId] = useState<number>(paramId);

  useSEO({
    title: 'Tournament Leaderboard',
    path: '/tournaments/leaderboard',
    description: 'Live standings, wins, frame difference and points for ATA Sports Live tournaments.',
  });

  const listQuery = useQuery({
    queryKey: ['tournaments', 'list'],
    queryFn: () => tournamentApi.list(),
    refetchInterval: 60_000,
  });
  const tournaments = listQuery.data?.tournaments ?? [];

  useEffect(() => {
    if (selectedId > 0) return;
    const preferred = tournaments.find((t) => String(t.status ?? '').toLowerCase() === 'in_progress') ?? tournaments[0];
    if (preferred) setSelectedId(Number(preferred.id));
  }, [tournaments, selectedId]);

  const standingsQuery = useQuery({
    queryKey: ['tournament-standings', selectedId],
    queryFn: () => tournamentApi.leaderboard(selectedId),
    enabled: selectedId > 0,
    refetchInterval: 30_000,
  });

  const selected: Tournament | undefined = tournaments.find((t) => Number(t.id) === selectedId);
  const standings = standingsQuery.data?.standings ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Trophy}
        eyebrow="Rankings"
        title="Tournament Leaderboard"
        description="Standings are updated whenever a match result is confirmed by an official."
        actions={
          <>
            <Link href="/tournaments/live">
              <Button variant="outline" size="sm" className="border-slate-700 bg-slate-900 text-slate-200">
                <Radio className="h-4 w-4 mr-1.5 text-red-400" /> Live Scores
              </Button>
            </Link>
            <Link href="/tournaments">
              <Button variant="outline" size="sm" className="border-slate-700 bg-slate-900 text-slate-200">
                All tournaments <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
          </>
        }
      />

      {listQuery.isLoading ? (
        <LoadingBlock rows={1} />
      ) : tournaments.length === 0 ? (
        <EmptyBlock icon={Trophy} title="No tournaments available" description="Leaderboards will appear here once results are published." />
      ) : (
        <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
          {tournaments.map((tournament) => {
            const active = Number(tournament.id) === selectedId;
            return (
              <button
                key={tournament.id}
                onClick={() => {
                  setSelectedId(Number(tournament.id));
                  setSearchParams({ t: String(tournament.id) }, { replace: true });
                }}
                className={`shrink-0 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-teal-500/50 bg-teal-500/10 text-teal-300'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-white'
                }`}
              >
                {tournament.name}
              </button>
            );
          })}
        </div>
      )}

      {selected && (
        <Card className="border-slate-800 bg-slate-900/60">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <p className="text-sm font-bold text-white">{selected.name}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                {pretty(selected.format)} · {selected.venue || 'Venue TBA'}
              </p>
            </div>
            <div className="flex items-center gap-3">
              {selected.startDate && <span className="text-xs text-slate-500">Started {formatDateTime(selected.startDate)}</span>}
              <StatusBadge status={selected.status ?? 'draft'} />
            </div>
          </CardContent>
        </Card>
      )}

      {selectedId > 0 && (
        <>
          {standingsQuery.isLoading ? (
            <LoadingBlock rows={4} />
          ) : standingsQuery.isError ? (
            <ErrorBlock message={errorMessage(standingsQuery.error)} onRetry={() => standingsQuery.refetch()} />
          ) : standings.length === 0 ? (
            <EmptyBlock icon={Medal} title="No standings yet" description="Results will appear here as matches are confirmed." />
          ) : (
            <>
              {/* Podium */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {PODIUM.map((podium, index) => {
                  const row = standings[index];
                  return (
                    <div
                      key={podium.label}
                      className={`rounded-xl border p-4 ${row ? podium.ring : 'border-slate-800 bg-slate-900/40'}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className={`text-xs font-bold uppercase tracking-wider ${podium.text}`}>{podium.label}</span>
                        <img
                          src={podium.image}
                          alt={`${podium.label} trophy`}
                          className="h-9 w-9 object-contain drop-shadow-[0_2px_8px_rgba(0,0,0,0.5)]"
                        />
                      </div>
                      {row ? (
                        <>
                          <p className="mt-2 truncate text-sm font-bold text-white" title={row.name ?? ''}>
                            {row.name ?? 'Player'}
                          </p>
                          <p className="font-mono text-[11px] text-teal-400">{row.participantId ?? '—'}</p>
                          <div className="mt-3 flex items-center gap-3 text-[11px] text-slate-400">
                            <span><span className="font-bold text-white">{row.wins ?? 0}</span> W</span>
                            <span><span className="font-bold text-white">{row.losses ?? 0}</span> L</span>
                            <span><span className="font-bold text-white">{row.points ?? 0}</span> pts</span>
                          </div>
                        </>
                      ) : (
                        <p className="mt-3 text-xs text-slate-600">Awaiting results</p>
                      )}
                    </div>
                  );
                })}
              </div>

              <div>
                <h2 className="mb-3 text-sm font-bold uppercase tracking-[0.14em] text-slate-300">Full standings</h2>
                <StandingsTable standings={standings} />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
