import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { useGetWallet } from '@workspace/api-client-react';
import {
  ArrowRight, Check, CheckCircle2, ClipboardCheck, CreditCard, Lock, Radio,
  ShieldCheck, Swords, Trophy, Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth';
import { makeBreadcrumb, SITE_URL, useSEO } from '@/lib/seo';
import {
  errorMessage, money, prizeLabel, pretty, standingsAsRegistrations,
  tournamentApi, TournamentMatch,
} from './api';
import {
  BracketView, EmptyBlock, ErrorBlock, FormatBadge, LoadingBlock, MatchCard,
  PageHeader, StandingsTable, StatusBadge, TournamentMeta, TournamentStats,
} from './components';

const PAYMENT_METHODS = [
  { value: 'wallet', label: 'Wallet', hint: 'Pay instantly from your ATA wallet', icon: Wallet },
  { value: 'manual', label: 'Manual', hint: 'Bank transfer / Mobile Money — awaiting approval', icon: CreditCard },
  { value: 'pawapay', label: 'PawaPay', hint: 'Mobile Money payment gateway', icon: CreditCard },
  { value: 'pesapal', label: 'Pesapal', hint: 'Card / Mobile Money payment gateway', icon: CreditCard },
];

export default function TournamentDetail() {
  const { slug } = useParams<{ slug: string }>();
  const { isAuthenticated } = useAuth();

  const detailQuery = useQuery({
    queryKey: ['tournament-detail', slug, isAuthenticated],
    queryFn: () => tournamentApi.detail(slug, isAuthenticated),
    enabled: !!slug,
  });

  const tournament = detailQuery.data?.tournament;
  const registration = detailQuery.data?.registration ?? null;
  const id = tournament?.id;
  const status = String(tournament?.status ?? '').toLowerCase();

  const bracketQuery = useQuery({
    queryKey: ['tournament-bracket', id],
    queryFn: () => tournamentApi.bracket(id!),
    enabled: !!id,
  });
  const scoresQuery = useQuery({
    queryKey: ['tournament-scores', id],
    queryFn: () => tournamentApi.scores(id!),
    enabled: !!id,
    refetchInterval: 15_000,
  });
  const standingsQuery = useQuery({
    queryKey: ['tournament-standings', id],
    queryFn: () => tournamentApi.leaderboard(id!),
    enabled: !!id,
  });

  const { data: wallet } = useGetWallet({
    query: { enabled: isAuthenticated, queryKey: ['wallet'] },
  });

  const [tab, setTab] = useState('overview');
  const [accepted, setAccepted] = useState(false);
  const [category, setCategory] = useState('');
  const [method, setMethod] = useState('wallet');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setAccepted(false);
    setCategory('');
    setReference('');
  }, [slug]);

  useSEO({
    title: tournament?.name ?? 'Tournament',
    path: `/tournaments/${slug ?? ''}`,
    description: tournament?.description
      ? String(tournament.description).slice(0, 155)
      : 'Follow live scores, standings and registration for this ATA Sports Live tournament.',
    noindex: false,
    jsonLd: tournament
      ? makeBreadcrumb([
          { name: 'Home', url: SITE_URL },
          { name: 'Tournaments', url: `${SITE_URL}/tournaments` },
          { name: tournament.name, url: `${SITE_URL}/tournaments/${slug}` },
        ])
      : undefined,
  });

  const reload = async () => {
    await detailQuery.refetch();
  };

  const handleRegister = async () => {
    if (!id) return;
    if (!accepted) {
      toast.error('Please accept the tournament terms to continue.');
      return;
    }
    setBusy(true);
    try {
      await tournamentApi.register(id, {
        acceptTerms: true,
        ...(category.trim() ? { category: category.trim() } : {}),
      });
      await reload();
      toast.success('Registration submitted — choose a payment method to confirm your place.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handlePay = async () => {
    if (!id) return;
    if ((method === 'manual' || method === 'pawapay' || method === 'pesapal') && !reference.trim()) {
      toast.error('Please enter a payment reference so we can match your payment.');
      return;
    }
    setBusy(true);
    try {
      await tournamentApi.pay(id, {
        method,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
      });
      await reload();
      toast.success(
        method === 'manual'
          ? 'Payment submitted. Your place will be confirmed once an admin approves it.'
          : 'Payment successful — you are registered!'
      );
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const isPaid =
    registration &&
    ['paid', 'checked_in', 'winner'].includes(String(registration.status ?? '').toLowerCase());

  const renderRegistrationPanel = () => {
    if (!isAuthenticated) {
      return (
        <Card className="border-slate-800 bg-slate-900/80">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base text-white">
              <Lock className="h-4 w-4 text-teal-400" /> Register
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-slate-400">
              Sign in to register for this tournament, accept the terms and complete payment.
            </p>
            <Link href={`/login?redirect=${encodeURIComponent(`/tournaments/${slug}`)}`}>
              <Button className="w-full bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold">
                Login to register <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
          </CardContent>
        </Card>
      );
    }

    if (isPaid) {
      return (
        <Card className="border-teal-500/30 bg-teal-500/5">
          <CardContent className="flex flex-col items-center gap-3 p-6 text-center">
            <CheckCircle2 className="h-10 w-10 text-teal-400" />
            <div>
              <p className="font-bold text-white">You are registered</p>
              <p className="mt-1 text-xs text-slate-400">Keep your participant ID handy for check-in.</p>
            </div>
            {registration?.participantId && (
              <div className="rounded-lg border border-teal-500/30 bg-slate-950/60 px-4 py-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Participant ID</p>
                <p className="font-mono text-base font-bold text-teal-400">{registration.participantId}</p>
              </div>
            )}
            <Link href="/tournaments/my">
              <Button size="sm" className="bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold">
                View my tournament <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
          </CardContent>
        </Card>
      );
    }

    if (registration) {
      const regStatus = String(registration.status ?? 'pending').toLowerCase();
      return (
        <Card className="border-amber-500/30 bg-slate-900/80">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center justify-between gap-2 text-base text-white">
              <span className="flex items-center gap-2"><CreditCard className="h-4 w-4 text-amber-400" /> Complete payment</span>
              <StatusBadge status={registration.status ?? 'pending'} />
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {registration.paymentMethod && (
              <p className="text-xs text-slate-400">
                Previous method: <span className="font-semibold capitalize text-slate-300">{pretty(registration.paymentMethod)}</span>
              </p>
            )}
            {regStatus === 'pending' && registration.paymentMethod === 'manual' && (
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-300">
                Your manual payment is awaiting admin approval. You may also retry with another method.
              </div>
            )}

            <div className="space-y-2">
              <Label className="text-xs text-slate-400">Payment method</Label>
              <div className="grid grid-cols-2 gap-2">
                {PAYMENT_METHODS.map(({ value, label, hint, icon: Icon }) => (
                  <button
                    key={value}
                    onClick={() => setMethod(value)}
                    title={hint}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                      method === value
                        ? 'border-teal-500/50 bg-teal-500/10 text-teal-400'
                        : 'border-slate-700 bg-slate-950/60 text-slate-400 hover:border-slate-600'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" /> {label}
                  </button>
                ))}
              </div>
            </div>

            {method === 'wallet' && (
              <p className="text-xs text-slate-400">
                Available balance:{' '}
                <span className="font-mono font-bold text-green-400">
                  ${(wallet?.availableBalance ?? 0).toFixed(2)}
                </span>
                {Number(tournament?.entryFee ?? 0) > (wallet?.availableBalance ?? 0) && (
                  <span className="mt-1 block text-amber-400">
                    Low balance — please top up your wallet first.
                  </span>
                )}
              </p>
            )}

            {method !== 'wallet' && (
              <div className="space-y-1.5">
                <Label htmlFor="payment-reference" className="text-xs text-slate-400">
                  Payment reference {method === 'manual' ? '(required)' : '(optional)'}
                </Label>
                <Input
                  id="payment-reference"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="e.g. MTN123456789"
                  className="bg-slate-950 border-slate-700 text-white placeholder:text-slate-600"
                />
              </div>
            )}

            <Button
              onClick={handlePay}
              disabled={busy}
              className="w-full bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold"
            >
              {busy ? 'Processing…' : `Pay ${money(tournament?.entryFee)}`}
            </Button>
          </CardContent>
        </Card>
      );
    }

    if (status !== 'open') {
      return (
        <Card className="border-slate-800 bg-slate-900/80">
          <CardContent className="p-6 text-center text-sm text-slate-400">
            Registration is {status === 'draft' ? 'not open yet' : status.replace('_', ' ')}.
          </CardContent>
        </Card>
      );
    }

    return (
      <Card className="border-slate-800 bg-slate-900/80">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base text-white">
            <ClipboardCheck className="h-4 w-4 text-teal-400" /> Register for this event
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2.5">
            <span className="text-xs text-slate-400">Entry fee</span>
            <span className="text-sm font-bold text-amber-400">
              {Number(tournament?.entryFee ?? 0) > 0 ? money(tournament?.entryFee) : 'Free'}
            </span>
          </div>

          {tournament?.categories && (
            <div className="space-y-1.5">
              <Label htmlFor="tournament-category" className="text-xs text-slate-400">Category</Label>
              <Input
                id="tournament-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder={String(tournament.categories)}
                className="bg-slate-950 border-slate-700 text-white placeholder:text-slate-600"
              />
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold text-slate-300">Tournament terms</Label>
              <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-[9px] text-amber-400">
                Must accept
              </Badge>
            </div>
            <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs leading-relaxed text-slate-400 whitespace-pre-wrap">
              {tournament?.terms || 'No specific terms have been published for this tournament. By registering you agree to follow the organiser’s rules and fair-play requirements.'}
            </div>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2.5 select-none">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(e) => setAccepted(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-teal-500"
              />
              <span className="text-xs text-slate-300">
                I have read and accept the tournament terms and rules.
              </span>
            </label>
          </div>

          <Button
            onClick={handleRegister}
            disabled={busy || !accepted}
            className="w-full bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold disabled:opacity-40"
          >
            {busy ? 'Submitting…' : 'Continue to payment'} <ArrowRight className="h-4 w-4" />
          </Button>
          <p className="text-center text-[10px] text-slate-500">
            <ShieldCheck className="mr-1 inline h-3 w-3" /> Your details are populated from your ATA account.
          </p>
        </CardContent>
      </Card>
    );
  };

  if (detailQuery.isLoading) {
    return (
      <div className="space-y-6">
        <LoadingBlock rows={4} />
      </div>
    );
  }

  if (detailQuery.isError || !tournament) {
    return (
      <ErrorBlock
        message={detailQuery.isError ? errorMessage(detailQuery.error) : 'Tournament not found.'}
        onRetry={() => detailQuery.refetch()}
      />
    );
  }

  const matches: TournamentMatch[] = scoresQuery.data?.matches ?? [];
  const participants = standingsAsRegistrations(standingsQuery.data?.standings ?? []);
  const liveMatches = matches.filter((m) => String(m.status ?? '').toLowerCase() === 'live');
  const recentMatches = matches.filter((m) => String(m.status ?? '').toLowerCase() !== 'live');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <Link href="/tournaments" className="hover:text-teal-400">Tournaments</Link>
        <span>/</span>
        <span className="text-slate-300">{tournament.name}</span>
      </div>

      <PageHeader
        icon={Trophy}
        eyebrow={`${pretty(tournament.sport)} · ${formatNameSafe(tournament.format)}`}
        title={tournament.name}
        description={tournament.description ?? undefined}
        actions={
          <>
            <Link href={`/tournaments/live?t=${id}`}>
              <Button variant="outline" size="sm" className="border-slate-700 bg-slate-900 text-slate-200">
                <Radio className="h-4 w-4 mr-1.5 text-red-400" /> Live Scores
              </Button>
            </Link>
            <Link href={`/tournaments/leaderboard?t=${id}`}>
              <Button variant="outline" size="sm" className="border-slate-700 bg-slate-900 text-slate-200">
                <Trophy className="h-4 w-4 mr-1.5 text-amber-400" /> Standings
              </Button>
            </Link>
            <Link href="/tournaments/my">
              <Button size="sm" className="bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold">
                My Tournaments
              </Button>
            </Link>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={tournament.status ?? 'draft'} />
        <FormatBadge format={tournament.format} />
        {Number(tournament.entryFee ?? 0) > 0 && (
          <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-[10px] font-bold text-amber-400">
            {money(tournament.entryFee)} entry
          </Badge>
        )}
        {prizeLabel(tournament.prize) && (
          <Badge variant="outline" className="border-teal-500/30 bg-teal-500/10 text-[10px] font-bold text-teal-400">
            <Trophy className="mr-1 h-3 w-3" />{prizeLabel(tournament.prize)}
          </Badge>
        )}
      </div>

      <TournamentMeta
        startDate={tournament.startDate}
        endDate={tournament.endDate}
        venue={tournament.venue}
        players={detailQuery.data?.stats?.players}
        maxPlayers={tournament.maxPlayers}
      />
      <TournamentStats stats={detailQuery.data?.stats} />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-6 items-start">
        <div className="min-w-0">
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="w-full justify-start overflow-x-auto bg-slate-900 border border-slate-800 h-auto p-1">
              <TabsTrigger value="overview" className="text-xs data-[state=active]:bg-slate-800 data-[state=active]:text-teal-400">Overview</TabsTrigger>
              <TabsTrigger value="bracket" className="text-xs data-[state=active]:bg-slate-800 data-[state=active]:text-teal-400">Bracket</TabsTrigger>
              <TabsTrigger value="scores" className="text-xs data-[state=active]:bg-slate-800 data-[state=active]:text-teal-400">Scores</TabsTrigger>
              <TabsTrigger value="standings" className="text-xs data-[state=active]:bg-slate-800 data-[state=active]:text-teal-400">Standings</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="mt-4 space-y-4">
              <Card className="border-slate-800 bg-slate-900/70">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base text-white">About this tournament</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm text-slate-400">
                  <p className="whitespace-pre-wrap leading-relaxed">
                    {tournament.description || 'No description has been provided for this tournament.'}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2">
                    <InfoCell label="Format" value={formatNameSafe(tournament.format)} />
                    <InfoCell label="Race to" value={tournament.raceTo != null ? String(tournament.raceTo) : '—'} />
                    <InfoCell label="Seeding" value={pretty(tournament.seedBy ?? 'random')} />
                    <InfoCell label="Sport" value={pretty(tournament.sport)} />
                    <InfoCell label="Max players" value={tournament.maxPlayers ? String(tournament.maxPlayers) : '—'} />
                    <InfoCell label="Venue" value={tournament.venue || '—'} />
                  </div>
                  {tournament.categories && (
                    <p className="text-xs">
                      <span className="font-semibold text-slate-300">Categories:</span> {String(tournament.categories)}
                    </p>
                  )}
                </CardContent>
              </Card>

              {liveMatches.length > 0 && (
                <div className="space-y-3">
                  <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-white">
                    <Radio className="h-4 w-4 text-red-400" /> Live now
                  </h2>
                  {liveMatches.slice(0, 3).map((match) => (
                    <MatchCard key={match.id} match={match} registrations={participants} />
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="bracket" className="mt-4">
              <Card className="border-slate-800 bg-slate-900/70 p-4">
                <BracketView rounds={bracketQuery.data?.rounds ?? []} registrations={participants} />
              </Card>
            </TabsContent>

            <TabsContent value="scores" className="mt-4 space-y-3">
              {scoresQuery.isLoading ? (
                <LoadingBlock rows={3} />
              ) : scoresQuery.isError ? (
                <ErrorBlock message={errorMessage(scoresQuery.error)} onRetry={() => scoresQuery.refetch()} />
              ) : matches.length === 0 ? (
                <EmptyBlock icon={Swords} title="No matches yet" description="Scores will appear once the draw is published." />
              ) : (
                <>
                  {liveMatches.map((match) => (
                    <MatchCard key={match.id} match={match} registrations={participants} />
                  ))}
                  {recentMatches.map((match) => (
                    <MatchCard key={match.id} match={match} registrations={participants} compact />
                  ))}
                </>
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
        </div>

        <aside className="lg:sticky lg:top-24 space-y-4">
          {tournament.terms && (
            <Card className="border-slate-800 bg-slate-900/50">
              <CardContent className="p-4">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Terms summary</p>
                <p className="mt-1.5 line-clamp-4 whitespace-pre-wrap text-xs text-slate-400">
                  {String(tournament.terms)}
                </p>
              </CardContent>
            </Card>
          )}
          {renderRegistrationPanel()}
        </aside>
      </div>
    </div>
  );
}

function InfoCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-0.5 truncate text-sm font-medium text-white" title={value}>{value}</p>
    </div>
  );
}

function formatNameSafe(format?: string | null): string {
  const map: Record<string, string> = {
    single: 'Single Elimination',
    double: 'Double Elimination',
    double_to_single: 'Double to Single',
    round_robin: 'Round Robin',
    group_knockout: 'Group + Knockout',
  };
  return map[String(format ?? '').toLowerCase()] ?? pretty(format);
}
