import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight, CheckCircle2, Copy, CreditCard, MessageSquare, Radio, Send,
  Swords, Trophy, UserRound, Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { useSEO } from '@/lib/seo';
import {
  errorMessage, formatDate, formatDateTime, money, playerName, pretty,
  standingsAsRegistrations, tournamentApi, tournamentName,
} from './api';
import {
  EmptyBlock, ErrorBlock, LoadingBlock, MatchCard, PageHeader, StatusBadge,
} from './components';

export default function MyTournaments() {
  const { isAuthenticated, user } = useAuth();
  const [searchParams] = useSearchParams();
  const initialId = Number(searchParams.get('t') || searchParams.get('id') || 0);
  const [selectedTournamentId, setSelectedTournamentId] = useState<number>(initialId);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  useSEO({
    title: 'My Tournaments',
    path: '/tournaments/my',
    noindex: true,
  });

  const listQuery = useQuery({
    queryKey: ['my-tournaments'],
    queryFn: () => tournamentApi.my(),
    enabled: isAuthenticated,
    refetchInterval: 30_000,
  });

  const registrations = listQuery.data?.registrations ?? [];

  useEffect(() => {
    if (!selectedTournamentId && registrations.length > 0) {
      setSelectedTournamentId(Number(registrations[0].tournamentId ?? 0));
    }
  }, [registrations, selectedTournamentId]);

  const detailQuery = useQuery({
    queryKey: ['my-tournament', selectedTournamentId],
    queryFn: () => tournamentApi.myForTournament(selectedTournamentId),
    enabled: selectedTournamentId > 0,
    refetchInterval: 20_000,
  });

  const registration = detailQuery.data?.registration;
  const nextMatch = detailQuery.data?.nextMatch;
  const results = detailQuery.data?.results ?? [];
  const prize = detailQuery.data?.prize;

  const chatRaw = detailQuery.data?.chat;
  const chatId =
    chatRaw && typeof chatRaw === 'object' ? (chatRaw.id ?? chatRaw.chatId) : chatRaw;
  const chatName =
    chatRaw && typeof chatRaw === 'object' && chatRaw.name ? String(chatRaw.name) : 'Match chat';

  const chatQuery = useQuery({
    queryKey: ['tournament-chat', selectedTournamentId, chatId],
    queryFn: () => tournamentApi.chat(selectedTournamentId, chatId!),
    enabled: !!chatId,
    refetchInterval: 15_000,
  });

  // Standings carry display names for every participant, including opponents.
  const standingsQuery = useQuery({
    queryKey: ['tournament-standings', selectedTournamentId],
    queryFn: () => tournamentApi.leaderboard(selectedTournamentId),
    enabled: selectedTournamentId > 0,
  });
  const participants = standingsAsRegistrations(standingsQuery.data?.standings ?? []);

  const sendMessage = async () => {
    if (!chatId || !message.trim() || !selectedTournamentId) return;
    setSending(true);
    try {
      await tournamentApi.sendChat(selectedTournamentId, chatId, message.trim());
      setMessage('');
      await chatQuery.refetch();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  const copyParticipantId = async (value?: string | null) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast.success('Participant ID copied');
    } catch {
      toast.error('Could not copy — please select the text manually.');
    }
  };

  if (!isAuthenticated) {
    return (
      <EmptyBlock
        icon={UserRound}
        title="Sign in to see your tournaments"
        description="Your registrations, participant ID and next match are shown here once you log in."
        action={
          <Link href="/login?redirect=/tournaments/my">
            <Button className="bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold">Login</Button>
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={UserRound}
        eyebrow="Player zone"
        title="My Tournaments"
        description={`All your competition entries, participant IDs and upcoming matches${user?.fullName ? `, ${String(user.fullName).split(' ')[0]}` : ''}.`}
        actions={
          <Link href="/tournaments">
            <Button variant="outline" size="sm" className="border-slate-700 bg-slate-900 text-slate-200">
              Browse tournaments <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        }
      />

      {listQuery.isError ? (
        <ErrorBlock message={errorMessage(listQuery.error)} onRetry={() => listQuery.refetch()} />
      ) : listQuery.isLoading ? (
        <LoadingBlock rows={3} />
      ) : registrations.length === 0 ? (
        <EmptyBlock
          icon={Trophy}
          title="No registrations yet"
          description="You have not entered any tournaments. Browse upcoming events to get started."
          action={
            <Link href="/tournaments">
              <Button className="bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold">Find a tournament</Button>
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] gap-6 items-start">
          {/* Registration list */}
          <div className="space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Your entries ({registrations.length})</p>
            {registrations.map((reg) => {
              const tournamentId = Number(reg.tournamentId ?? 0);
              const active = tournamentId === selectedTournamentId;
              return (
                <button
                  key={reg.id}
                  onClick={() => setSelectedTournamentId(tournamentId)}
                  className={`w-full rounded-xl border px-3 py-3 text-left transition-colors ${
                    active
                      ? 'border-teal-500/40 bg-teal-500/10'
                      : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className={`truncate text-sm font-semibold ${active ? 'text-teal-300' : 'text-white'}`}>
                      {tournamentName(reg)}
                    </p>
                    <StatusBadge status={reg.status ?? 'pending'} className="px-1.5 py-0" />
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-slate-500">
                    {reg.participantId ?? 'ID assigned after payment'}
                  </p>
                  <p className="mt-0.5 text-[10px] text-slate-500 capitalize">
                    {pretty(reg.paymentMethod ?? 'wallet')} · {formatDate(reg.createdAt)}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Detail */}
          {detailQuery.isLoading ? (
            <LoadingBlock rows={4} />
          ) : detailQuery.isError || !registration ? (
            <ErrorBlock message={detailQuery.isError ? errorMessage(detailQuery.error) : 'Registration not found.'} onRetry={() => detailQuery.refetch()} />
          ) : (
            <div className="space-y-5 min-w-0">
              {/* Participant identity */}
              <Card className="overflow-hidden border-teal-500/30 bg-gradient-to-br from-teal-500/10 via-slate-900 to-slate-900">
                <CardContent className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-teal-400">Your participant ID</p>
                      <StatusBadge status={registration.status ?? 'pending'} />
                    </div>
                    <p className="mt-1 font-mono text-2xl font-bold tracking-wide text-white sm:text-3xl">
                      {registration.participantId ?? 'PENDING'}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      {playerName(registration)} · {tournamentName(registration)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => copyParticipantId(registration.participantId)}
                      className="border-slate-700 bg-slate-900/80 text-slate-200"
                    >
                      <Copy className="h-3.5 w-3.5 mr-1.5" /> Copy ID
                    </Button>
                    <Link href={`/tournaments/leaderboard?t=${selectedTournamentId}`}>
                      <Button size="sm" className="bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold">
                        <Trophy className="h-3.5 w-3.5 mr-1.5" /> Standings
                      </Button>
                    </Link>
                  </div>
                </CardContent>
              </Card>

              {/* Registration facts */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Fact icon={CreditCard} label="Payment" value={pretty(registration.paymentMethod ?? 'wallet')} />
                <Fact icon={Wallet} label="Amount" value={money(registration.amount)} />
                <Fact icon={Swords} label="Seed" value={registration.seed != null ? `#${registration.seed}` : '—'} />
                <Fact icon={Trophy} label="Group" value={registration.groupLabel ? `Group ${registration.groupLabel}` : '—'} />
              </div>

              {/* Next match */}
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-white">
                    <Swords className="h-4 w-4 text-teal-400" /> Next match
                  </h2>
                  <Link href={`/tournaments/live?t=${selectedTournamentId}`} className="text-xs text-teal-400 hover:text-teal-300">
                    Live scores →
                  </Link>
                </div>
                {nextMatch ? (
                  <MatchCard
                    match={nextMatch}
                    registrations={[registration, ...participants]}
                    highlightRegistrationId={Number(registration.id)}
                  />
                ) : (
                  <EmptyBlock
                    icon={Radio}
                    title="No match scheduled"
                    description={registration.status === 'pending'
                      ? 'Your registration is still being processed. Once confirmed, your first match will appear here.'
                      : 'The draw has not been published yet, or you have been eliminated.'}
                  />
                )}
              </div>

              {/* Results */}
              <div>
                <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-white">Your results</h2>
                {results.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 px-4 py-6 text-center text-xs text-slate-500">
                    No completed matches yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {results.map((match) => (
                      <MatchCard
                        key={match.id}
                        match={match}
                        registrations={[registration, ...participants]}
                        compact
                        highlightRegistrationId={Number(registration.id)}
                      />
                    ))}
                  </div>
                )}
              </div>

              {/* Prize */}
              {prize != null && prize !== '' && (
                <Card className="border-amber-500/30 bg-amber-500/5">
                  <CardContent className="flex items-center gap-3 p-4">
                    <Trophy className="h-5 w-5 text-amber-400" />
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-amber-400/80">Prize</p>
                      <p className="text-sm font-semibold text-white">
                        {typeof prize === 'object' ? JSON.stringify(prize) : String(prize)}
                      </p>
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* Chat */}
              {chatId != null && (
                <Card className="border-slate-800 bg-slate-900/70">
                  <CardHeader className="border-b border-slate-800 pb-3">
                    <CardTitle className="flex items-center gap-2 text-sm text-white">
                      <MessageSquare className="h-4 w-4 text-teal-400" /> {chatName}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 pt-4">
                    <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                      {chatQuery.isLoading ? (
                        <LoadingBlock rows={2} />
                      ) : (chatQuery.data?.messages ?? []).length === 0 ? (
                        <p className="py-4 text-center text-xs text-slate-500">No messages yet.</p>
                      ) : (
                        (chatQuery.data?.messages ?? []).map((msg: any, index: number) => {
                          const isSystem = msg.userId == null;
                          const mine = msg.userId != null && Number(msg.userId) === Number(user?.id);
                          return (
                            <div
                              key={msg.id ?? index}
                              className={`max-w-[85%] rounded-lg px-3 py-2 text-xs ${
                                isSystem
                                  ? 'mx-auto border border-slate-800 bg-slate-950/70 text-center text-slate-500 italic'
                                  : mine
                                  ? 'ml-auto bg-teal-500/15 text-teal-200'
                                  : 'bg-slate-800/70 text-slate-300'
                              }`}
                            >
                              {!isSystem && (
                                <p className="mb-0.5 text-[10px] font-bold opacity-70">
                                  {playerName(msg.user ?? { username: msg.username, fullName: msg.fullName })}
                                </p>
                              )}
                              <p className="whitespace-pre-wrap">{msg.message}</p>
                              {msg.createdAt && (
                                <p className="mt-1 text-[9px] opacity-50">{formatDateTime(msg.createdAt)}</p>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                    <div className="flex gap-2">
                      <Input
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            void sendMessage();
                          }
                        }}
                        placeholder="Write a message…"
                        className="bg-slate-950 border-slate-700 text-white placeholder:text-slate-600"
                      />
                      <Button
                        size="icon"
                        onClick={() => void sendMessage()}
                        disabled={sending || !message.trim()}
                        className="shrink-0 bg-teal-500 text-slate-950 hover:bg-teal-400"
                      >
                        <Send className="h-4 w-4" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Fact({ icon: Icon, label, value }: { icon: React.ElementType; label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        <Icon className="h-3 w-3" /> {label}
      </p>
      <p className="mt-1 truncate text-sm font-semibold text-white" title={value}>{value}</p>
    </div>
  );
}
