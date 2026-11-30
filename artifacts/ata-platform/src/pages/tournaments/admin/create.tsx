import React, { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ArrowLeft, BadgeCheck, CalendarDays, CircleDollarSign, ListChecks, Trophy, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useSEO } from '@/lib/seo';
import { errorMessage, tournamentApi } from '../api';
import { PageHeader } from '../components';
import { buildPayload, toForm, TournamentForm, type TournamentFormData } from './form';

export default function CreateTournament() {
  const [, navigate] = useLocation();
  const [form, setForm] = useState<TournamentFormData>(() => toForm());
  const [busy, setBusy] = useState(false);

  useSEO({ title: 'Create Tournament', path: '/tournaments/admin/create', noindex: true });

  const submit = async () => {
    if (!form.name.trim()) {
      toast.error('Tournament name is required.');
      return;
    }
    setBusy(true);
    try {
      const created: any = await tournamentApi.create(buildPayload(form, true));
      const id = Number(created?.id ?? created?.tournament?.id ?? 0);
      toast.success('Tournament created.');
      navigate(id > 0 ? `/tournaments/admin/${id}` : '/tournaments/admin');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Link href="/tournaments/admin" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-teal-300">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to Tournament Centre
      </Link>

      <div className="relative overflow-hidden rounded-2xl border border-teal-500/20 bg-gradient-to-br from-slate-900 via-slate-900 to-teal-950/30 p-5 md:p-7">
        <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-teal-500/10 blur-3xl" />
        <div className="relative">
          <PageHeader
            icon={Trophy}
            eyebrow="Tournament Centre"
            title="Create a tournament"
            description="Set the format, entry fee and schedule. You can open registration and publish the draw once it is saved."
            actions={
              <Link href="/tournaments">
                <Button variant="outline" size="sm" className="border-slate-700 bg-slate-900/70 text-slate-200">
                  View public list
                </Button>
              </Link>
            }
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_300px] items-start">
        <Card className="border-slate-800 bg-slate-900/70">
          <CardHeader className="border-b border-slate-800 pb-4">
            <CardTitle className="flex items-center gap-2 text-base text-white">
              <ListChecks className="h-4 w-4 text-teal-400" /> Tournament details
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-5">
            <TournamentForm
              form={form}
              setForm={setForm}
              onSubmit={() => void submit()}
              submitting={busy}
              submitLabel="Create tournament"
              showStatus
            />
          </CardContent>
        </Card>

        <div className="space-y-3">
          <Card className="border-teal-500/20 bg-teal-500/5">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm text-white">
                <BadgeCheck className="h-4 w-4 text-teal-400" /> What happens next
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs leading-relaxed text-slate-400">
              <p>1. Open registration so players can accept the terms and pay the entry fee.</p>
              <p>2. Approve any manual payments from the Tournament Centre.</p>
              <p>3. Run the draw — matches and chat rooms are created automatically.</p>
              <p>4. Enter scores live and confirm winners; the bracket advances itself.</p>
            </CardContent>
          </Card>
          <Card className="border-slate-800 bg-slate-900/70">
            <CardContent className="space-y-3 p-4">
              <div className="flex items-center gap-3 text-xs text-slate-400"><Users className="h-4 w-4 text-teal-400" /> Supports 1v1, doubles and team formats</div>
              <div className="flex items-center gap-3 text-xs text-slate-400"><CalendarDays className="h-4 w-4 text-amber-400" /> Dates and venue appear on the public page</div>
              <div className="flex items-center gap-3 text-xs text-slate-400"><CircleDollarSign className="h-4 w-4 text-emerald-400" /> Wallet, manual and gateway payments supported</div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
