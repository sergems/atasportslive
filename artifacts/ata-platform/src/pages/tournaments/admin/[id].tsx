import React, { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, ArrowLeft, ArrowRight, Ban, Check, CheckCircle2, ClipboardList,
  CreditCard, Edit3, ExternalLink, Eye, EyeOff, ListOrdered, Megaphone, Plus, Radio,
  RefreshCw, Save, Send, ShieldCheck, Swords, Table2, Trash2, Trophy, Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth';
import { useSEO } from '@/lib/seo';
import {
  errorMessage, formatDateTime, money, playerName, pretty, scoreText,
  toDateTimeInput, tournamentApi, Tournament, TournamentMatch,
} from '../api';
import {
  BracketView, EmptyBlock, ErrorBlock, LoadingBlock, MatchCard, PageHeader,
  StandingsTable, StatBox, StatusBadge,
} from '../components';
import { buildPayload, STATUSES, toForm, TournamentForm, type TournamentFormData } from './form';

export default function TournamentAdmin() {
  const { id } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const tournamentId = Number(id || 0);

  useSEO({ title: 'Tournament Control Centre', path: '/tournaments/admin', noindex: true });

  const listQuery = useQuery({
    queryKey: ['tournaments', 'list'],
    queryFn: () => tournamentApi.list(),
    refetchInterval: 30_000,
  });

  const adminQuery = useQuery({
    queryKey: ['tournament-admin', tournamentId],
    queryFn: () => tournamentApi.admin(tournamentId),
    enabled: tournamentId > 0,
    refetchInterval: 30_000,
  });

  const bracketQuery = useQuery({
    queryKey: ['tournament-bracket', tournamentId],
    queryFn: () => tournamentApi.bracket(tournamentId),
    enabled: tournamentId > 0,
  });

  const standingsQuery = useQuery({
    queryKey: ['tournament-standings', tournamentId],
    queryFn: () => tournamentApi.leaderboard(tournamentId),
    enabled: tournamentId > 0,
  });

  const tournaments = listQuery.data?.tournaments ?? [];
  const tournament = tournaments.find((t) => Number(t.id) === tournamentId);
  const registrations = adminQuery.data?.registrations ?? [];
  const matches = adminQuery.data?.matches ?? [];
  const chats = adminQuery.data?.chats ?? [];
  const pendingPayments = adminQuery.data?.pendingPayments ?? [];

  const [editForm, setEditForm] = useState<TournamentFormData>(() => toForm(tournament));
  const [busy, setBusy] = useState(false);
  const [forceDraw, setForceDraw] = useState(false);
  const [broadcast, setBroadcast] = useState('');
  const [matchFilter, setMatchFilter] = useState('all');
  const [assignValues, setAssignValues] = useState<Record<number, { tableNo: string; umpireId: string; scheduledAt: string }>>({});
  const [scoreValues, setScoreValues] = useState<Record<number, { scoreA: string; scoreB: string }>>({});
  const [walkoverWinner, setWalkoverWinner] = useState<Record<number, string>>({});
  const [showPendingDrawsOnly, setShowPendingDrawsOnly] = useState(true);

  useEffect(() => {
    if (tournament) setEditForm(toForm(tournament));
  }, [tournament?.id, tournament?.updatedAt]);

  useEffect(() => {
    const current = adminQuery.data?.matches ?? [];
    if (current.length === 0) return;
    setAssignValues((prev) => {
      const next = { ...prev };
      current.forEach((m) => {
        if (!next[m.id]) {
          next[m.id] = {
            tableNo: String(m.tableNo ?? ''),
            umpireId: String(m.umpireId ?? ''),
            scheduledAt: toDateTimeInput(m.scheduledAt),
          };
        }
      });
      return next;
    });
    setScoreValues((prev) => {
      const next = { ...prev };
      current.forEach((m) => {
        if (!next[m.id]) {
          next[m.id] = { scoreA: String(m.scoreA ?? ''), scoreB: String(m.scoreB ?? '') };
        }
      });
      return next;
    });
  }, [adminQuery.data]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['tournament-admin', tournamentId] });
    queryClient.invalidateQueries({ queryKey: ['tournaments', 'list'] });
    queryClient.invalidateQueries({ queryKey: ['tournament-bracket', tournamentId] });
    queryClient.invalidateQueries({ queryKey: ['tournament-standings', tournamentId] });
    queryClient.invalidateQueries({ queryKey: ['tournament-detail'] });
    queryClient.invalidateQueries({ queryKey: ['tournament-scores', tournamentId] });
  };

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      invalidate();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleUpdate = () => {
    if (!editForm.name.trim()) {
      toast.error('Tournament name is required.');
      return;
    }
    void run(
      () => tournamentApi.update(tournamentId, buildPayload(editForm)),
      'Tournament updated.'
    );
  };

  const handleDraw = () => {
    if (matches.length > 0 && !forceDraw) {
      toast.error('Matches already exist. Tick "Force redraw" to replace them.');
      return;
    }
    if (forceDraw && !window.confirm('This will delete all existing matches and rebuild the draw. Continue?')) {
      return;
    }
    void run(() => tournamentApi.draw(tournamentId, forceDraw), 'Draw published. Players have been notified.');
  };

  const assignFor = (match: TournamentMatch) =>
    assignValues[match.id] ?? {
      tableNo: String(match.tableNo ?? ''),
      umpireId: String(match.umpireId ?? ''),
      scheduledAt: toDateTimeInput(match.scheduledAt),
    };
  const scoreFor = (match: TournamentMatch) =>
    scoreValues[match.id] ?? { scoreA: String(match.scoreA ?? ''), scoreB: String(match.scoreB ?? '') };

  const visibleMatches = matchFilter === 'all'
    ? matches
    : matches.filter((m) => String(m.status ?? '').toLowerCase() === matchFilter);

  /* ── Index view (no tournament selected) ─────────────────────────────── */
  if (!tournamentId) {
    const isPendingDraw = (t: any) => Number(t.matches ?? 0) === 0 && Number(t.paidPlayers ?? t.players ?? 0) >= 2 && ['open', 'closed', 'in_progress'].includes(String(t.status));
    const pendingDraws = tournaments.filter(isPendingDraw);
    const visibleTournaments = showPendingDrawsOnly ? pendingDraws : tournaments;
    const counts = {
      total: tournaments.length,
      pendingDraws: pendingDraws.length,
      open: tournaments.filter((t) => t.status === 'open').length,
      live: tournaments.filter((t) => t.status === 'in_progress').length,
    };

    return (
      <div className="space-y-7">
        <div className="relative overflow-hidden rounded-2xl border border-teal-500/20 bg-gradient-to-br from-slate-900 via-slate-900 to-teal-950/30 p-5 md:p-7">
          <div className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-teal-500/10 blur-3xl" />
          <div className="relative">
            <PageHeader
              icon={ShieldCheck}
              eyebrow="Administration"
              title="Tournament Centre"
              description="Create competitions, approve entries, publish draws and officiate every match from one place."
              actions={
                <>
                  <Link href="/tournaments">
                    <Button variant="outline" size="sm" className="border-slate-700 bg-slate-900/70 text-slate-200">
                      Public page <ExternalLink className="h-4 w-4" />
                    </Button>
                  </Link>
                  <Link href="/tournaments/admin/create">
                    <Button size="sm" className="bg-gradient-to-r from-teal-400 to-emerald-400 text-slate-950 hover:brightness-110 font-bold">
                      <Plus className="h-4 w-4 mr-1.5" /> Create tournament
                    </Button>
                  </Link>
                </>
              }
            />
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatBox icon={Trophy} label="Total" value={counts.total} />
              <StatBox icon={ListOrdered} label="Pending draws" value={counts.pendingDraws} accent="text-amber-400" />
              <StatBox icon={CheckCircle2} label="Open" value={counts.open} accent="text-emerald-400" />
              <StatBox icon={Radio} label="Live now" value={counts.live} accent="text-red-400" />
            </div>
          </div>
        </div>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button onClick={() => setShowPendingDrawsOnly(true)} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${showPendingDrawsOnly ? 'border-amber-500/50 bg-amber-500/15 text-amber-400' : 'border-slate-700 bg-slate-900 text-slate-400'}`}>Pending Draws ({pendingDraws.length})</button>
              <button onClick={() => setShowPendingDrawsOnly(false)} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${!showPendingDrawsOnly ? 'border-teal-500/50 bg-teal-500/15 text-teal-400' : 'border-slate-700 bg-slate-900 text-slate-400'}`}>All tournaments ({tournaments.length})</button>
            </div>
            <Link href="/tournaments/admin/create" className="text-xs font-semibold text-teal-400 hover:text-teal-300">+ New tournament</Link>
          </div>
          {listQuery.isLoading ? (
            <LoadingBlock rows={4} />
          ) : listQuery.isError ? (
            <ErrorBlock message={errorMessage(listQuery.error)} onRetry={() => listQuery.refetch()} />
          ) : visibleTournaments.length === 0 ? (
            <EmptyBlock icon={Trophy} title={showPendingDrawsOnly ? 'No pending draws' : 'No tournaments yet'} description={showPendingDrawsOnly ? 'Tournaments ready for draw will appear here.' : 'Create your first tournament to get started.'} />
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {visibleTournaments.map((t: any) => (
                <Card key={t.id} className="group border-slate-800 bg-slate-900/70 transition-colors hover:border-teal-500/40">
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="min-w-0 space-y-1.5">
                      <p className="truncate text-base font-bold text-white group-hover:text-teal-300">{t.name}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={t.status ?? 'draft'} />
                        {isPendingDraw(t) && <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-400">Pending draw</Badge>}
                        {t.publicVisible === false && <Badge variant="outline" className="border-slate-600/40 bg-slate-700/20 text-[10px] text-slate-400">Hidden</Badge>}
                        <span className="text-[11px] text-slate-500">{pretty(t.sport)} · {pretty(t.format)} · {money(t.entryFee)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Link href={`/tournaments/${t.slug}`}>
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-500 hover:text-teal-400" title="View public page">
                          <ExternalLink className="h-4 w-4" />
                        </Button>
                      </Link>
                      <Button size="sm" onClick={() => navigate(`/tournaments/admin/${t.id}`)}
                        className="bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold">
                        Manage <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <Link href="/tournaments/admin" className="hover:text-teal-400">Control centre</Link>
        <span>/</span>
        <span className="text-slate-300">{tournament?.name ?? `Tournament #${tournamentId}`}</span>
      </div>

      <PageHeader
        icon={ShieldCheck}
        eyebrow={`Admin · ${user?.role ?? ''}`}
        title={tournament?.name ?? `Tournament #${tournamentId}`}
        description="Edit details, open or close registration, publish the draw, approve payments and officiate matches."
        actions={
          <>
            {tournament && (
              <Link href={`/tournaments/${tournament.slug}`}>
                <Button variant="outline" size="sm" className="border-slate-700 bg-slate-900 text-slate-200">
                  Public page <ExternalLink className="h-4 w-4" />
                </Button>
              </Link>
            )}
            <Link href={`/tournaments/live?t=${tournamentId}`}>
              <Button variant="outline" size="sm" className="border-slate-700 bg-slate-900 text-slate-200">
                <Radio className="h-4 w-4 mr-1.5 text-red-400" /> Live view
              </Button>
            </Link>
          </>
        }
      />

      {adminQuery.isError ? (
        <ErrorBlock message={errorMessage(adminQuery.error)} onRetry={() => adminQuery.refetch()} />
      ) : adminQuery.isLoading ? (
        <LoadingBlock rows={4} />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatBox icon={Users} label="Registrations" value={registrations.length} />
            <StatBox icon={Swords} label="Matches" value={matches.length} accent="text-amber-400" />
            <StatBox icon={CreditCard} label="Pending payments" value={pendingPayments.length} accent="text-amber-400" />
            <StatBox icon={Megaphone} label="Chats" value={chats.length} accent="text-blue-400" />
          </div>

          <Tabs defaultValue="overview">
            <TabsList className="w-full justify-start overflow-x-auto bg-slate-900 border border-slate-800 h-auto p-1">
              <TabsTrigger value="overview" className="text-xs data-[state=active]:bg-slate-800 data-[state=active]:text-teal-400">Overview &amp; Draw</TabsTrigger>
              <TabsTrigger value="players" className="text-xs data-[state=active]:bg-slate-800 data-[state=active]:text-teal-400">Players &amp; Payments</TabsTrigger>
              <TabsTrigger value="matches" className="text-xs data-[state=active]:bg-slate-800 data-[state=active]:text-teal-400">Matches ({matches.length})</TabsTrigger>
              <TabsTrigger value="standings" className="text-xs data-[state=active]:bg-slate-800 data-[state=active]:text-teal-400">Bracket &amp; Standings</TabsTrigger>
              <TabsTrigger value="broadcast" className="text-xs data-[state=active]:bg-slate-800 data-[state=active]:text-teal-400">Broadcast</TabsTrigger>
            </TabsList>

            {/* Overview */}
            <TabsContent value="overview" className="mt-4 space-y-4">
              <Card className="border-slate-800 bg-slate-900/70">
                <CardHeader className="border-b border-slate-800 pb-3">
                  <CardTitle className="flex items-center justify-between gap-2 text-sm text-white">
                    <span className="flex items-center gap-2"><Edit3 className="h-4 w-4 text-teal-400" /> Tournament details</span>
                    <StatusBadge status={tournament?.status ?? 'draft'} />
                  </CardTitle>
                </CardHeader>
                <CardContent className="pt-4">
                  <TournamentForm
                    form={editForm}
                    setForm={setEditForm}
                    onSubmit={handleUpdate}
                    submitting={busy}
                    submitLabel="Save changes"
                  />
                </CardContent>
              </Card>

              <Card className="border-slate-800 bg-slate-900/70">
                <CardHeader className="border-b border-slate-800 pb-3">
                  <CardTitle className="flex items-center gap-2 text-sm text-white">
                    <ClipboardList className="h-4 w-4 text-amber-400" /> Registration status
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 pt-4">
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    Current status: <StatusBadge status={tournament?.status ?? 'draft'} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {STATUSES.map((status) => (
                      <Button
                        key={status}
                        size="sm"
                        disabled={busy || String(tournament?.status ?? '') === status}
                        onClick={() => void run(
                          () => tournamentApi.setStatus(tournamentId, status),
                          `Status set to ${pretty(status)}.`
                        )}
                        className={
                          String(tournament?.status ?? '') === status
                            ? 'bg-teal-500 text-slate-950 font-bold'
                            : status === 'open'
                            ? 'border border-teal-500/30 bg-teal-500/10 text-teal-400'
                            : status === 'closed'
                            ? 'border border-slate-700 bg-slate-800 text-slate-300'
                            : 'border border-slate-700 bg-slate-900 text-slate-400'
                        }
                      >
                        {pretty(status)}
                      </Button>
                    ))}
                  </div>
                </CardContent>
              </Card>

              <Card className="border-slate-800 bg-slate-900/70">
                <CardHeader className="border-b border-slate-800 pb-3">
                  <CardTitle className="flex items-center gap-2 text-sm text-white">
                    <ListOrdered className="h-4 w-4 text-teal-400" /> Draw engine
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 pt-4">
                  <p className="text-xs text-slate-400">
                    Builds the {pretty(tournament?.format ?? 'single')} bracket from paid registrations and notifies every player.
                  </p>
                  {matches.length > 0 && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-300">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{matches.length} matches already exist. A redraw will replace them.</span>
                    </div>
                  )}
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400 select-none">
                    <input
                      type="checkbox"
                      checked={forceDraw}
                      onChange={(e) => setForceDraw(e.target.checked)}
                      className="h-3.5 w-3.5 accent-amber-500"
                    />
                    Force redraw (discard existing matches)
                  </label>
                  <Button
                    onClick={handleDraw}
                    disabled={busy || registrations.length === 0}
                    className="bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold"
                  >
                    <Swords className="h-4 w-4" /> {matches.length > 0 ? 'Redraw bracket' : 'Run draw'}
                  </Button>
                  {registrations.length === 0 && (
                    <p className="text-[11px] text-slate-600">At least one paid registration is required.</p>
                  )}
                </CardContent>
              </Card>

              <Card className="border-slate-800 bg-slate-900/70">
                <CardHeader className="border-b border-slate-800 pb-3">
                  <CardTitle className="flex items-center gap-2 text-sm text-white">
                    {tournament?.publicVisible === false ? <EyeOff className="h-4 w-4 text-amber-400" /> : <Eye className="h-4 w-4 text-teal-400" />}
                    Visibility &amp; danger zone
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 pt-4">
                  <p className="text-xs text-slate-400">
                    {tournament?.publicVisible === false
                      ? 'This tournament is hidden from everyone except admins.'
                      : 'This tournament is visible to users based on its status.'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void run(() => tournamentApi.setVisibility(tournamentId, tournament?.publicVisible === false), tournament?.publicVisible === false ? 'Tournament is now visible to users.' : 'Tournament hidden from non-admin users.')}
                      className="border-slate-700 bg-slate-900 text-slate-200"
                    >
                      {tournament?.publicVisible === false ? <><Eye className="h-4 w-4 mr-1" /> Show to users</> : <><EyeOff className="h-4 w-4 mr-1" /> Hide from users</>}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        if (!window.confirm(`Delete "${tournament?.name ?? 'this tournament'}"? This removes registrations, matches, chats, and photos. This cannot be undone.`)) return;
                        setBusy(true);
                        tournamentApi.delete(tournamentId)
                          .then(() => { toast.success('Tournament deleted.'); queryClient.invalidateQueries({ queryKey: ['tournaments', 'list'] }); navigate('/tournaments/admin'); })
                          .catch((e) => toast.error(errorMessage(e)))
                          .finally(() => setBusy(false));
                      }}
                      className="border-red-500/30 bg-red-500/10 text-red-400 hover:bg-red-500/20"
                    >
                      <Trash2 className="h-4 w-4 mr-1" /> Delete tournament
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Players */}
            <TabsContent value="players" className="mt-4 space-y-4">
              <Card className="border-amber-500/30 bg-slate-900/70">
                <CardHeader className="border-b border-slate-800 pb-3">
                  <CardTitle className="flex items-center gap-2 text-sm text-white">
                    <CreditCard className="h-4 w-4 text-amber-400" /> Pending payments ({pendingPayments.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="pt-4">
                  {pendingPayments.length === 0 ? (
                    <p className="py-4 text-center text-xs text-slate-500">No payments awaiting approval.</p>
                  ) : (
                    <div className="space-y-2">
                      {pendingPayments.map((reg) => (
                        <div key={reg.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2.5">
                          <div className="flex items-center gap-3 min-w-0">
                            {reg.photoUrl ? <img src={String(reg.photoUrl)} alt="" className="h-9 w-9 rounded-full object-cover border border-slate-700" /> : <div className="h-9 w-9 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-xs text-slate-400">{playerName(reg).slice(0,1).toUpperCase()}</div>}
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-white">{playerName(reg)}</p>
                              <p className="text-[11px] text-slate-500">{money(reg.amount)} · {pretty(reg.paymentMethod ?? 'wallet')}</p>
                            </div>
                          </div>
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() => void run(
                              () => tournamentApi.approvePayment(tournamentId, reg.id),
                              `${playerName(reg)} approved.`
                            )}
                            className="bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold"
                          >
                            <Check className="h-3.5 w-3.5 mr-1" /> Approve
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="border-slate-800 bg-slate-900/70">
                <CardHeader className="border-b border-slate-800 pb-3">
                  <CardTitle className="flex items-center gap-2 text-sm text-white">
                    <Users className="h-4 w-4 text-teal-400" /> All registrations ({registrations.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="pt-4">
                  {registrations.length === 0 ? (
                    <p className="py-4 text-center text-xs text-slate-500">No registrations yet.</p>
                  ) : (
                    <div className="overflow-x-auto rounded-lg border border-slate-800">
                      <table className="w-full min-w-[720px] text-left text-xs">
                        <thead className="bg-slate-950/70 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          <tr>
                            <th className="px-3 py-2">Player</th>
                            <th className="px-3 py-2">Participant ID</th>
                            <th className="px-3 py-2">Status</th>
                            <th className="px-3 py-2">Payment</th>
                            <th className="px-3 py-2 text-center">Seed</th>
                            <th className="px-3 py-2">Group</th>
                            <th className="px-3 py-2 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {registrations.map((reg) => (
                            <tr key={reg.id} className="bg-slate-900/40 hover:bg-slate-800/40">
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-2">
                                  {reg.photoUrl ? <img src={String(reg.photoUrl)} alt="" className="h-7 w-7 rounded-full object-cover border border-slate-700" /> : <div className="h-7 w-7 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-[10px] text-slate-400">{playerName(reg).slice(0,1).toUpperCase()}</div>}
                                  <div className="min-w-0">
                                    <p className="font-medium text-white truncate">{playerName(reg)}</p>
                                    {reg.category && <p className="text-[10px] text-slate-500 truncate">{reg.category}</p>}
                                  </div>
                                </div>
                              </td>
                              <td className="px-3 py-2 font-mono text-teal-400">{reg.participantId ?? '—'}</td>
                              <td className="px-3 py-2"><StatusBadge status={reg.status ?? 'pending'} className="px-1.5 py-0" /></td>
                              <td className="px-3 py-2 text-slate-400 capitalize">{pretty(reg.paymentMethod ?? 'wallet')}</td>
                              <td className="px-3 py-2 text-center text-slate-400 tabular-nums">{reg.seed ?? '—'}</td>
                              <td className="px-3 py-2 text-slate-400">{reg.groupLabel ?? '—'}</td>
                              <td className="px-3 py-2 text-right">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={busy || String(reg.status ?? '').toLowerCase() === 'disqualified'}
                                  onClick={() => {
                                    if (!window.confirm(`Disqualify ${playerName(reg)}? This cannot be undone.`)) return;
                                    void run(
                                      () => tournamentApi.disqualify(tournamentId, reg.id),
                                      `${playerName(reg)} disqualified.`
                                    );
                                  }}
                                  className="h-7 px-2 text-[10px] text-red-400 hover:bg-red-500/10"
                                >
                                  <Ban className="h-3 w-3 mr-1" /> Disqualify
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {/* Matches */}
            <TabsContent value="matches" className="mt-4 space-y-4">
              <div className="flex flex-wrap gap-2">
                {['all', 'pending', 'live', 'completed', 'walkover'].map((status) => (
                  <button
                    key={status}
                    onClick={() => setMatchFilter(status)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      matchFilter === status
                        ? 'border-teal-500/50 bg-teal-500/15 text-teal-400'
                        : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
                    }`}
                  >
                    {pretty(status)}
                  </button>
                ))}
              </div>

              {visibleMatches.length === 0 ? (
                <EmptyBlock icon={Swords} title="No matches to officiate" description="Run the draw to create matches, or change the filter above." />
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  {visibleMatches.map((match) => {
                    const assign = assignFor(match);
                    const score = scoreFor(match);
                    const winner = walkoverWinner[match.id] ?? '';
                    const isDone = String(match.status ?? '').toLowerCase() === 'completed';
                    return (
                      <MatchCard key={match.id} match={match} registrations={registrations}>
                        <div className="space-y-3 border-t border-slate-800 pt-3">
                          {/* Assign */}
                          <div className="space-y-1.5">
                            <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                              <Table2 className="h-3 w-3" /> Assign table / umpire / time
                            </p>
                            <div className="grid grid-cols-3 gap-2">
                              <Input
                                value={assign.tableNo}
                                onChange={(e) => setAssignValues((p) => ({ ...p, [match.id]: { ...assign, tableNo: e.target.value } }))}
                                placeholder="Table"
                                className="h-8 bg-slate-950 border-slate-800 text-white text-xs"
                              />
                              <Input
                                type="number"
                                value={assign.umpireId}
                                onChange={(e) => setAssignValues((p) => ({ ...p, [match.id]: { ...assign, umpireId: e.target.value } }))}
                                placeholder="Umpire ID"
                                className="h-8 bg-slate-950 border-slate-800 text-white text-xs"
                              />
                              <Input
                                type="datetime-local"
                                value={assign.scheduledAt}
                                onChange={(e) => setAssignValues((p) => ({ ...p, [match.id]: { ...assign, scheduledAt: e.target.value } }))}
                                className="h-8 bg-slate-950 border-slate-800 text-white text-[10px]"
                              />
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => void run(
                                () => tournamentApi.assignMatch(tournamentId, match.id, {
                                  tableNo: assign.tableNo || undefined,
                                  umpireId: assign.umpireId ? Number(assign.umpireId) : undefined,
                                  scheduledAt: assign.scheduledAt || undefined,
                                }),
                                'Match assignment saved.'
                              )}
                              className="h-7 border-slate-700 bg-slate-900 text-slate-300 text-[10px]"
                            >
                              <Check className="h-3 w-3 mr-1" /> Assign
                            </Button>
                          </div>

                          {/* Score + confirm */}
                          <div className="space-y-1.5 border-t border-slate-800 pt-3">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Live score · {scoreText(match)}</p>
                            <div className="flex items-center gap-2">
                              <Input
                                type="number"
                                min={0}
                                value={score.scoreA}
                                onChange={(e) => setScoreValues((p) => ({ ...p, [match.id]: { ...score, scoreA: e.target.value } }))}
                                placeholder="A"
                                className="h-8 w-20 bg-slate-950 border-slate-800 text-white text-xs text-center"
                              />
                              <span className="text-slate-600">:</span>
                              <Input
                                type="number"
                                min={0}
                                value={score.scoreB}
                                onChange={(e) => setScoreValues((p) => ({ ...p, [match.id]: { ...score, scoreB: e.target.value } }))}
                                placeholder="B"
                                className="h-8 w-20 bg-slate-950 border-slate-800 text-white text-xs text-center"
                              />
                              <Button
                                size="sm"
                                disabled={busy || score.scoreA === '' || score.scoreB === ''}
                                onClick={() => void run(
                                  () => tournamentApi.saveScore(tournamentId, match.id, Number(score.scoreA), Number(score.scoreB)),
                                  'Score updated — players notified.'
                                )}
                                className="h-8 bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[10px]"
                              >
                                <Save className="h-3 w-3 mr-1" /> Save
                              </Button>
                              <Button
                                size="sm"
                                disabled={busy || isDone}
                                onClick={() => {
                                  if (!window.confirm('Confirm the winner and advance the bracket?')) return;
                                  void run(
                                    () => tournamentApi.confirmMatch(tournamentId, match.id),
                                    'Winner confirmed and bracket advanced.'
                                  );
                                }}
                                className="h-8 bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold text-[10px]"
                              >
                                <CheckCircle2 className="h-3 w-3 mr-1" /> Confirm
                              </Button>
                            </div>
                          </div>

                          {/* No-show / walkover */}
                          {!isDone && match.playerBId != null && (
                            <div className="space-y-1.5 border-t border-slate-800 pt-3">
                              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">No-show / walkover</p>
                              <div className="flex gap-2">
                                <select
                                  value={winner}
                                  onChange={(e) => setWalkoverWinner((p) => ({ ...p, [match.id]: e.target.value }))}
                                  className="h-8 min-w-0 flex-1 rounded bg-slate-950 border border-slate-800 px-2 text-xs text-white outline-none"
                                >
                                  <option value="">Select winner…</option>
                                  <option value={match.playerAId ?? ''}>{matchPlayerSafe(match, 'A', registrations)}</option>
                                  <option value={match.playerBId ?? ''}>{matchPlayerSafe(match, 'B', registrations)}</option>
                                </select>
                                <Button
                                  size="sm"
                                  variant="destructive"
                                  disabled={busy || !winner}
                                  onClick={() => {
                                    if (!window.confirm('Report a no-show and award the walkover?')) return;
                                    void run(
                                      () => tournamentApi.walkover(tournamentId, match.id, Number(winner)),
                                      'Walkover recorded.'
                                    );
                                  }}
                                  className="h-8 text-[10px]"
                                >
                                  Report no-show
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      </MatchCard>
                    );
                  })}
                </div>
              )}
            </TabsContent>

            {/* Bracket & standings */}
            <TabsContent value="standings" className="mt-4 space-y-5">
              <Card className="border-slate-800 bg-slate-900/70 p-4">
                <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-slate-300">Bracket</h2>
                <BracketView rounds={bracketQuery.data?.rounds ?? []} registrations={registrations} />
              </Card>
              <div>
                <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-slate-300">Standings</h2>
                <StandingsTable standings={standingsQuery.data?.standings ?? []} />
              </div>
            </TabsContent>

            {/* Broadcast */}
            <TabsContent value="broadcast" className="mt-4 space-y-4">
              <Card className="border-slate-800 bg-slate-900/70">
                <CardHeader className="border-b border-slate-800 pb-3">
                  <CardTitle className="flex items-center gap-2 text-sm text-white">
                    <Megaphone className="h-4 w-4 text-amber-400" /> Broadcast message
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 pt-4">
                  <p className="text-xs text-slate-400">
                    Posts a system message to every tournament chat and notifies all registered players.
                  </p>
                  <Textarea
                    value={broadcast}
                    onChange={(e) => setBroadcast(e.target.value)}
                    rows={4}
                    placeholder="e.g. The draw has been published. Check your next match in My Tournaments."
                    className="bg-slate-950 border-slate-800 text-white text-xs placeholder:text-slate-700"
                  />
                  <Button
                    disabled={busy || !broadcast.trim()}
                    onClick={() => {
                      const text = broadcast.trim();
                      void run(
                        async () => {
                          await tournamentApi.broadcast(tournamentId, text);
                          setBroadcast('');
                        },
                        'Broadcast sent to all players.'
                      );
                    }}
                    className="bg-teal-500 text-slate-950 hover:bg-teal-400 font-bold"
                  >
                    <Send className="h-4 w-4" /> Send broadcast
                  </Button>
                </CardContent>
              </Card>
              <Card className="border-slate-800 bg-slate-900/70">
                <CardHeader className="border-b border-slate-800 pb-3">
                  <CardTitle className="text-sm text-white">Tournament chats ({chats.length})</CardTitle>
                </CardHeader>
                <CardContent className="pt-4">
                  {chats.length === 0 ? (
                    <p className="py-4 text-center text-xs text-slate-500">No chats created yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {chats.map((chat: any) => (
                        <div key={chat.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-white">{chat.name ?? `Chat #${chat.id}`}</p>
                            <p className="text-[10px] text-slate-500">
                              {chat.groupLabel ? `Group ${chat.groupLabel}` : 'Match chat'} · {formatDateTime(chat.createdAt)}
                            </p>
                          </div>
                          <Badge variant="outline" className="border-slate-700 text-[10px] text-slate-500">#{chat.id}</Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}

/** Local fallback for match side names when joined player data is unavailable. */
function matchPlayerSafe(match: TournamentMatch, side: 'A' | 'B', registrations: any[]): string {
  const id = side === 'A' ? match.playerAId : match.playerBId;
  const reg = registrations.find((r) => Number(r.id) === Number(id));
  if (reg) return playerName(reg);
  return `Player #${id ?? '?'}`;
}
