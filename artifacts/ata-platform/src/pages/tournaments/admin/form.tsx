import React from 'react';
import { Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { pretty, toDateTimeInput, type Tournament } from '../api';

export const SPORTS = ['pool', 'boxing', 'darts', 'chess', 'futsal', 'other'];
export const FORMATS = [
  { value: 'single', label: 'Single Elimination' },
  { value: 'double', label: 'Double Elimination' },
  { value: 'double_to_single', label: 'Double to Single' },
  { value: 'round_robin', label: 'Round Robin' },
  { value: 'group_knockout', label: 'Group + Knockout' },
];
export const STATUSES = ['draft', 'open', 'closed', 'in_progress', 'completed'];
export const SEED_BY = ['random', 'ranking'];
export const DEFAULT_TERMS =
  'By registering, the player agrees to the tournament rules, fair-play requirements and the published schedule. Entry fees are non-refundable once the draw has been published. Players must check in before their scheduled match time.';

export interface PrizeRow { place: number; label: string; amount: string; }
export interface RoundDurationRow { round: number; label: string; minutes: string; }

export interface TournamentFormData {
  name: string;
  slug: string;
  sport: string;
  format: string;
  entryFee: string;
  maxPlayers: string;
  startDate: string;
  endDate: string;
  venue: string;
  categories: string;
  description: string;
  terms: string;
  prize: string;
  raceTo: string;
  seedBy: string;
  status: string;
  tableCount: string;
  defaultMatchMinutes: string;
  roundDurations: RoundDurationRow[];
  prizeBreakdown: PrizeRow[];
}

export function localInputDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultPrizeBreakdown(): PrizeRow[] {
  return Array.from({ length: 16 }, (_, i) => ({ place: i + 1, label: `#${i + 1}`, amount: '' }));
}

function defaultRoundDurations(): RoundDurationRow[] {
  return [
    { round: 1, label: 'Round 1', minutes: '30' },
    { round: 2, label: 'Round 2', minutes: '30' },
    { round: 3, label: 'Quarter Final', minutes: '45' },
    { round: 4, label: 'Semi Final', minutes: '45' },
    { round: 5, label: 'Final', minutes: '60' },
  ];
}

export function toForm(t?: Tournament): TournamentFormData {
  const now = Date.now();
  const defaultStart = localInputDate(new Date(now + 7 * 86_400_000));
  const defaultEnd = localInputDate(new Date(now + 28 * 86_400_000));
  const pb = Array.isArray((t as any)?.prizeBreakdown) ? (t as any).prizeBreakdown : [];
  const rd = Array.isArray((t as any)?.roundDurations) ? (t as any).roundDurations : [];
  return {
    name: t?.name ?? '',
    slug: t?.slug ?? '',
    sport: t?.sport ?? 'pool',
    format: t?.format ?? 'single',
    entryFee: String(t?.entryFee ?? 0),
    maxPlayers: String(t?.maxPlayers ?? 16),
    startDate: t ? toDateTimeInput(t.startDate) : defaultStart,
    endDate: t ? toDateTimeInput(t.endDate) : defaultEnd,
    venue: t?.venue ?? '',
    categories: t?.categories ?? '',
    description: t?.description ?? '',
    terms: t?.terms ?? DEFAULT_TERMS,
    prize: t?.prize != null ? String(t.prize) : '',
    raceTo: String(t?.raceTo ?? 11),
    seedBy: t?.seedBy ?? 'random',
    status: t?.status ?? 'draft',
    tableCount: String((t as any)?.tableCount ?? 1),
    defaultMatchMinutes: String((t as any)?.defaultMatchMinutes ?? 30),
    roundDurations: rd.length > 0 ? rd.map((r: any, i: number) => ({ round: Number(r.round ?? i + 1), label: String(r.label ?? `Round ${r.round ?? i + 1}`), minutes: String(r.minutes ?? 30) })) : defaultRoundDurations(),
    prizeBreakdown: pb.length > 0 ? Array.from({ length: 16 }, (_, i) => {
      const found = pb.find((p: any) => Number(p.place) === i + 1);
      return { place: i + 1, label: String(found?.label ?? `#${i + 1}`), amount: found?.amount != null ? String(found.amount) : '' };
    }) : defaultPrizeBreakdown(),
  };
}

export function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function toIsoOrNull(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function buildPayload(form: TournamentFormData, includeStatus = false): Record<string, unknown> {
  const prizeBreakdown = form.prizeBreakdown
    .filter((p) => String(p.amount).trim() !== '' && Number(p.amount) >= 0)
    .map((p) => ({ place: p.place, label: p.label || `#${p.place}`, amount: Number(p.amount) || 0 }));
  const roundDurations = form.roundDurations
    .filter((r) => Number(r.minutes) > 0)
    .map((r) => ({ round: r.round, label: r.label || `Round ${r.round}`, minutes: Math.max(1, Math.floor(Number(r.minutes) || 30)) }));
  const totalPrize = prizeBreakdown.reduce((s, p) => s + Number(p.amount || 0), 0);
  return {
    name: form.name.trim(),
    slug: slugify(form.slug || form.name),
    sport: form.sport,
    format: form.format,
    entryFee: Number(form.entryFee) || 0,
    maxPlayers: Number(form.maxPlayers) || null,
    startDate: toIsoOrNull(form.startDate),
    endDate: toIsoOrNull(form.endDate),
    venue: form.venue || null,
    categories: form.categories || null,
    description: form.description || null,
    terms: form.terms || null,
    prize: prizeBreakdown.length > 0 ? totalPrize : (Number(form.prize) || 0),
    prizeBreakdown,
    raceTo: Number(form.raceTo) || null,
    tableCount: Math.max(1, Math.floor(Number(form.tableCount) || 1)),
    defaultMatchMinutes: Math.max(5, Math.floor(Number(form.defaultMatchMinutes) || 30)),
    roundDurations,
    seedBy: form.seedBy,
    ...(includeStatus ? { status: form.status } : {}),
  };
}

export function TournamentForm({
  form,
  setForm,
  onSubmit,
  submitting,
  submitLabel,
  showStatus = false,
}: {
  form: TournamentFormData;
  setForm: (next: TournamentFormData) => void;
  onSubmit: () => void;
  submitting: boolean;
  submitLabel: string;
  showStatus?: boolean;
}) {
  type StringField = { [K in keyof TournamentFormData]-?: TournamentFormData[K] extends string ? K : never }[keyof TournamentFormData];
  const field = (key: StringField, label: string, placeholder?: string) => (
    <div className="space-y-1">
      <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</Label>
      <Input
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        placeholder={placeholder}
        className="h-9 bg-slate-950 border-slate-800 text-white text-xs placeholder:text-slate-700"
      />
    </div>
  );

  const setRound = (idx: number, patch: Partial<RoundDurationRow>) => {
    const roundDurations = form.roundDurations.map((r, i) => (i === idx ? { ...r, ...patch } : r));
    setForm({ ...form, roundDurations });
  };
  const setPrize = (idx: number, patch: Partial<PrizeRow>) => {
    const prizeBreakdown = form.prizeBreakdown.map((r, i) => (i === idx ? { ...r, ...patch } : r));
    setForm({ ...form, prizeBreakdown });
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {field('name', 'Tournament name *', 'e.g. Kampala Pool Open 2026')}
        {field('slug', 'URL slug', 'auto-generated from name')}
        <div className="space-y-1">
          <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Sport</Label>
          <select value={form.sport} onChange={(e) => setForm({ ...form, sport: e.target.value })}
            className="w-full h-9 rounded-lg bg-slate-950 border border-slate-800 px-2 text-xs text-white capitalize outline-none focus:border-teal-500/60">
            {SPORTS.map((s) => <option key={s} value={s}>{pretty(s)}</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Format</Label>
          <select value={form.format} onChange={(e) => setForm({ ...form, format: e.target.value })}
            className="w-full h-9 rounded-lg bg-slate-950 border border-slate-800 px-2 text-xs text-white outline-none focus:border-teal-500/60">
            {FORMATS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </div>
        {field('entryFee', 'Entry fee (USD)', '0')}
        {field('maxPlayers', 'Max players', '16')}
        <div className="space-y-1">
          <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Start date &amp; time</Label>
          <Input type="datetime-local" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })}
            className="h-9 bg-slate-950 border-slate-800 text-white text-xs" />
        </div>
        <div className="space-y-1">
          <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">End date &amp; time</Label>
          <Input type="datetime-local" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })}
            className="h-9 bg-slate-950 border-slate-800 text-white text-xs" />
        </div>
        {field('venue', 'Venue', 'e.g. Nsambya, Kampala')}
        {field('tableCount', 'Number of tables at venue', '1')}
        {field('categories', 'Categories (comma separated)', 'e.g. Open, Women, Junior')}
        {field('raceTo', 'Race to (frames)', '11')}
        {field('defaultMatchMinutes', 'Default match duration (minutes)', '30')}
        <div className="space-y-1">
          <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Seeding</Label>
          <select value={form.seedBy} onChange={(e) => setForm({ ...form, seedBy: e.target.value })}
            className="w-full h-9 rounded-lg bg-slate-950 border border-slate-800 px-2 text-xs text-white capitalize outline-none focus:border-teal-500/60">
            {SEED_BY.map((s) => <option key={s} value={s}>{pretty(s)}</option>)}
          </select>
        </div>
        {showStatus && (
          <div className="space-y-1">
            <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Status</Label>
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}
              className="w-full h-9 rounded-lg bg-slate-950 border border-slate-800 px-2 text-xs text-white capitalize outline-none focus:border-teal-500/60">
              {STATUSES.map((s) => <option key={s} value={s}>{pretty(s)}</option>)}
            </select>
          </div>
        )}
      </div>

      <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <div className="flex items-center justify-between gap-2">
          <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Round durations (minutes)</Label>
          <Button type="button" size="sm" variant="outline" className="h-7 border-slate-700 bg-slate-900 text-xs text-slate-300"
            onClick={() => setForm({ ...form, roundDurations: [...form.roundDurations, { round: form.roundDurations.length + 1, label: `Round ${form.roundDurations.length + 1}`, minutes: String(form.defaultMatchMinutes || 30) }] })}>
            <Plus className="h-3 w-3 mr-1" /> Add round
          </Button>
        </div>
        <div className="space-y-2">
          {form.roundDurations.map((r, idx) => (
            <div key={`${r.round}-${idx}`} className="grid grid-cols-[80px_1fr_110px_36px] gap-2 items-center">
              <Input value={String(r.round)} onChange={(e) => setRound(idx, { round: Number(e.target.value) || idx + 1 })} className="h-8 bg-slate-950 border-slate-800 text-xs text-white" placeholder="Round" />
              <Input value={r.label} onChange={(e) => setRound(idx, { label: e.target.value })} className="h-8 bg-slate-950 border-slate-800 text-xs text-white" placeholder="Label" />
              <Input value={r.minutes} onChange={(e) => setRound(idx, { minutes: e.target.value })} className="h-8 bg-slate-950 border-slate-800 text-xs text-white" placeholder="Minutes" />
              <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-slate-500 hover:text-red-400" onClick={() => setForm({ ...form, roundDurations: form.roundDurations.filter((_, i) => i !== idx) })}><Trash2 className="h-3.5 w-3.5" /></Button>
            </div>
          ))}
        </div>
        <p className="text-[10px] text-slate-500">Draw scheduling uses these round durations and fills tables from tournament start without double-booking.</p>
      </div>

      <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Prize breakdown (1st - 16th)</Label>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {form.prizeBreakdown.map((p, idx) => (
            <div key={p.place} className="grid grid-cols-[70px_1fr_120px] gap-2 items-center">
              <div className="text-xs text-slate-400 font-semibold">#{p.place}</div>
              <Input value={p.label} onChange={(e) => setPrize(idx, { label: e.target.value })} className="h-8 bg-slate-950 border-slate-800 text-xs text-white" placeholder={`Place ${p.place}`} />
              <Input value={p.amount} onChange={(e) => setPrize(idx, { amount: e.target.value })} className="h-8 bg-slate-950 border-slate-800 text-xs text-white" placeholder="Amount" />
            </div>
          ))}
        </div>
        <p className="text-[10px] text-slate-500">Leave amount empty for places with no prize. Total prize is calculated from this breakdown.</p>
      </div>

      <div className="space-y-1">
        <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Description</Label>
        <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3}
          placeholder="Short summary shown on the public tournament page"
          className="bg-slate-950 border-slate-800 text-white text-xs placeholder:text-slate-700" />
      </div>
      <div className="space-y-1">
        <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Terms &amp; conditions</Label>
        <Textarea value={form.terms} onChange={(e) => setForm({ ...form, terms: e.target.value })} rows={4}
          className="bg-slate-950 border-slate-800 text-white text-xs" />
      </div>

      <Button onClick={onSubmit} disabled={submitting}
        className="bg-gradient-to-r from-teal-400 to-emerald-400 text-slate-950 hover:brightness-110 font-bold">
        {submitting ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        {submitting ? 'Saving…' : submitLabel}
      </Button>
    </div>
  );
}
