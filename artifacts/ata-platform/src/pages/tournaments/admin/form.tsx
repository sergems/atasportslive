import React from 'react';
import { RefreshCw, Save } from 'lucide-react';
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
}

export function localInputDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function toForm(t?: Tournament): TournamentFormData {
  const now = Date.now();
  const defaultStart = localInputDate(new Date(now + 7 * 86_400_000));
  const defaultEnd = localInputDate(new Date(now + 28 * 86_400_000));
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
    prize: t?.prize ?? '',
    raceTo: String(t?.raceTo ?? 11),
    seedBy: t?.seedBy ?? 'random',
    status: t?.status ?? 'draft',
  };
}

export function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildPayload(form: TournamentFormData, includeStatus = false): Record<string, unknown> {
  return {
    name: form.name.trim(),
    slug: slugify(form.slug || form.name),
    sport: form.sport,
    format: form.format,
    entryFee: Number(form.entryFee) || 0,
    maxPlayers: Number(form.maxPlayers) || null,
    startDate: form.startDate || null,
    endDate: form.endDate || null,
    venue: form.venue || null,
    categories: form.categories || null,
    description: form.description || null,
    terms: form.terms || null,
    prize: form.prize || null,
    raceTo: Number(form.raceTo) || null,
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
  const field = (key: keyof TournamentFormData, label: string, placeholder?: string) => (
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
        {field('categories', 'Categories', 'e.g. Open, Women, Junior')}
        {field('raceTo', 'Race to (frames)', '11')}
        <div className="space-y-1">
          <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Seeding</Label>
          <select value={form.seedBy} onChange={(e) => setForm({ ...form, seedBy: e.target.value })}
            className="w-full h-9 rounded-lg bg-slate-950 border border-slate-800 px-2 text-xs text-white capitalize outline-none focus:border-teal-500/60">
            {SEED_BY.map((s) => <option key={s} value={s}>{pretty(s)}</option>)}
          </select>
        </div>
        {field('prize', 'Prize', 'e.g. 1,000,000 UGX')}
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
