import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { Radio, RefreshCw, Swords, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth';
import { useSEO } from '@/lib/seo';
import { errorMessage, pretty, standingsAsRegistrations, tournamentApi, TournamentMatch } from './api';
import {
  BracketView, EmptyBlock, ErrorBlock, LoadingBlock, MatchCard, PageHeader,
  StandingsTable, StatusBadge,
} from './components';

export default function TournamentLive() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { isAuthenticated } = useAuth();
  const paramId = Number(searchParams.get('t') || 0);
  const [selectedId, setSelectedId] = useState<number>(paramId);
  const [tab, setTab] = useState('scores');

  useSEO({
    title: 'Live Tournament Scores',
    path: '/tournaments/live',
    description: 'Follow live frames, results and bracket updates from ATA Sports Live tournaments.',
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

  const selectTournament = (id: number) => {
    setSelectedId(id);
    setSearchParams({ t: String(id) }, { replace: true });
  };

  const scoresQuery = useQuery({
    queryKey: ['tournament-scores', selectedId],
    queryFn: () => tournamentApi.scores(selectedId),
    enabled: selectedId > 0,
    refetchInterval: 15_000,
  });

  const bracketQuery = useQuery({
    queryKey: ['tournament-bracket', selectedId],
    queryFn: () => tournamentApi.bracket(selectedId),
    enabled: selectedId > 0,
  });

  const standingsQuery = useQuery({
    queryKey: ['tournament-standings', selectedId],
    queryFn: () => tournamentApi.leaderboard(selectedId),
    enabled: selectedId > 0,
  });

  const selected = tournaments.find((t) => Number(t.id) === selectedId);
  const matches: TournamentMatch[] = scoresQuery.data?.matches ?? [];
  const participants = standingsAsRegistrations(standingsQuery.data?.standings ?? []);
  const live = matches.filter((m) => String(m.status ?? '').toLowerCase() === 'live');
  const completed = matches.filter((m) => String(m.status ?? '').toLowerCase() === 'completed');
  const upcoming = matches.filter((m) => !['live', 'completed'].includes(String(m.status ?? '').toLowerCase()));

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Radio}
        eyebrow="Live updates"
        title="Tournament Live Scores"
        description="Frames update automatically every 15 seconds while a tournament is in progress."
        actions={
          <>
            <Link href="/tournaments">
              <Button variant="outline" size="sm" className="border-slate-700 bg-slate-900 text-slate-200">
                All tournaments
              </Button>
            </Link>
            {isAuthenticated && (
              <Link href="/tournaments/my">
                <Button size="sm" className="bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold">
                  My tournaments
                </Button>
              </Link>
            )}
          </>
        }
      />

      {/* Tournament selector */}
      {listQuery.isLoading ? (
        <LoadingBlock rows={1} />
      ) : tournaments.length === 0 ? (
        <EmptyBlock icon={Trophy} title="No tournaments available" description="Live scores will appear here when a tournament is published." />
      ) : (
        <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
          {tournaments.map((tournament) => {
            const active = Number(tournament.id) === selectedId;
            const isLiveNow = String(tournament.status ?? '').toLowerCase() === 'in_progress';
            return (
              <button
                key={tournament.id}
                onClick={() => selectTournament(Number(tournament.id))}
                className={`shrink-0 rounded-xl border px-3 py-2 text-left transition-colors ${
                  active
                    ? 'border-teal-500/50 bg-teal-500/10'
                    : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                }`}
              >
                <p className={`max-w-[190px] truncate text-xs font-semibold ${active ? 'text-teal-300' : 'text-white'}`}>
                  {tournament.name}
                </p>
                <p className="mt-0.5 flex items-center gap-1 text-[10px] text-slate-500">
                  {isLiveNow && <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse" />}
                  {pretty(tournament.status ?? 'draft')} · {pretty(tournament.sport)}
                </p>
              </button>
            );
          })}
        </div>
      )}

      {selected && (
        <Card className="border-slate-800 bg-slate-900/60">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="text-sm font-bold text-white">{selected.name}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                {pretty(selected.format)} · {selected.venue || 'Venue TBA'}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <StatusBadge status={selected.status ?? 'draft'} />
              <span className="inline-flex items-center gap-1 text-[10px] text-slate-500">
                <RefreshCw className="h-3 w-3" /> Auto-refresh 15s
              </span>
            </div>
          </CardContent>
        </Card>
      )}

      {selectedId > 0 && (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="bg-slate-900 border border-slate-800">
            <TabsTrigger value="scores" className="text-xs data-[state=active]:bg-slate-800 data-[state=active]:text-teal-400">
              Scores {live.length > 0 && <span className="ml-1.5 rounded bg-red-500/20 px-1 text-[9px] text-red-400">{live.length}</span>}
            </TabsTrigger>
            <TabsTrigger value="bracket" className="text-xs data-[state=active]:bg-slate-800 data-[state=active]:text-teal-400">Bracket</TabsTrigger>
            <TabsTrigger value="standings" className="text-xs data-[state=active]:bg-slate-800 data-[state=active]:text-teal-400">Standings</TabsTrigger>
          </TabsList>

          <TabsContent value="scores" className="mt-4 space-y-5">
            {scoresQuery.isLoading ? (
              <LoadingBlock rows={4} />
            ) : scoresQuery.isError ? (
              <ErrorBlock message={errorMessage(scoresQuery.error)} onRetry={() => scoresQuery.refetch()} />
            ) : matches.length === 0 ? (
              <EmptyBlock icon={Swords} title="No matches published" description="Match scores will show here once the draw is run." />
            ) : (
              <>
                {live.length > 0 && (
                  <section className="space-y-3">
                    <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-white">
                      <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" /> Live now ({live.length})
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {live.map((match) => <MatchCard key={match.id} match={match} registrations={participants} />)}
                    </div>
                  </section>
                )}

                {upcoming.length > 0 && (
                  <section className="space-y-3">
                    <h2 className="text-sm font-bold uppercase tracking-wider text-white">Upcoming ({upcoming.length})</h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {upcoming.map((match) => <MatchCard key={match.id} match={match} registrations={participants} compact />)}
                    </div>
                  </section>
                )}

                {completed.length > 0 && (
                  <section className="space-y-3">
                    <h2 className="text-sm font-bold uppercase tracking-wider text-white">Recent results ({completed.length})</h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {completed.map((match) => <MatchCard key={match.id} match={match} registrations={participants} compact />)}
                    </div>
                  </section>
                )}
              </>
            )}
          </TabsContent>

          <TabsContent value="bracket" className="mt-4">
            {bracketQuery.isLoading ? (
              <LoadingBlock rows={3} />
            ) : bracketQuery.isError ? (
              <ErrorBlock message={errorMessage(bracketQuery.error)} onRetry={() => bracketQuery.refetch()} />
            ) : (
              <Card className="border-slate-800 bg-slate-900/70 p-4">
                <BracketView rounds={bracketQuery.data?.rounds ?? []} registrations={participants} />
              </Card>
            )}
          </TabsContent>

          <TabsContent value="standings" className="mt-4">
            {standingsQuery.isLoading ? (
              <LoadingBlock rows={3} />
            ) : standingsQuery.isError ? (
              <ErrorBlock message={errorMessage(standingsQuery.error)} onRetry={() => standingsQuery.refetch()} />
            ) : (
              <StandingsTable standings={standingsQuery.data?.standings ?? []} />
            )}
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
