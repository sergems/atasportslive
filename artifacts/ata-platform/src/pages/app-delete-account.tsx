import React, { useState } from 'react';
import { Link } from 'wouter';
import { AlertCircle, CheckCircle2, Loader2, Mail, Shield, Smartphone, Trash2 } from 'lucide-react';
import { useSEO } from '@/lib/seo';

type FormState = {
  name: string;
  email: string;
  accountIdentifier: string;
  reason: string;
  details: string;
  confirm: boolean;
};

const INITIAL: FormState = {
  name: '',
  email: '',
  accountIdentifier: '',
  reason: '',
  details: '',
  confirm: false,
};

export default function AppDeleteAccount() {
  useSEO({
    title: 'Delete Account Request — ATA Sports Live',
    path: '/app/delete-account',
    description: 'Request deletion of your ATA Sports Live account and associated data, or delete your account directly in the app.',
  });

  const [form, setForm] = useState<FormState>(INITIAL);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!form.name.trim()) return setError('Your name is required.');
    if (!form.email.trim()) return setError('A valid contact email is required.');
    if (!form.accountIdentifier.trim()) return setError('Provide the email or phone number on the account to delete.');
    if (!form.confirm) return setError('Please confirm that you want to request account and data deletion.');

    setSubmitting(true);
    try {
      const res = await fetch('/api/account-deletion/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          email: form.email.trim(),
          accountIdentifier: form.accountIdentifier.trim(),
          reason: form.reason.trim(),
          details: form.details.trim(),
          confirm: form.confirm,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to submit your request.');
      }
      setSuccess(data?.message || 'Your account deletion request has been sent.');
      setForm(INITIAL);
    } catch (err: any) {
      setError(err?.message || 'Failed to submit your request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <div className="max-w-3xl mx-auto py-10 px-4 sm:px-6">
        <Link href="/app" className="text-xs font-semibold text-teal-400 hover:underline">← Back to the app</Link>

        <div className="mt-6 flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-red-500/10 text-red-400">
            <Trash2 className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-red-400">Account &amp; data</p>
            <h1 className="mt-2 text-3xl font-bold text-white">Delete your account</h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              Request deletion of your ATA Sports Live account and associated data. We’ll verify your request before taking action.
            </p>
          </div>
        </div>

        <div className="mt-8 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Smartphone className="h-4 w-4 text-teal-400" /> Delete in the app
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              If you can access the app, you can delete your account directly:
            </p>
            <ol className="mt-3 list-decimal pl-5 space-y-1 text-sm text-slate-400">
              <li>Open <span className="font-medium text-slate-200">More → Profile</span>.</li>
              <li>Scroll down and choose <span className="font-medium text-slate-200">Delete Account</span>.</li>
              <li>Confirm the deletion when prompted.</li>
            </ol>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Shield className="h-4 w-4 text-teal-400" /> What happens next
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              After we verify ownership, we delete or anonymise your account and associated personal data, unless we must retain certain records for legal, financial, fraud-prevention, or dispute purposes.
            </p>
          </div>
        </div>

        <div className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/60 p-6 sm:p-8">
          <div className="flex items-center gap-2 text-white">
            <Mail className="h-5 w-5 text-teal-400" />
            <h2 className="text-lg font-semibold">Request deletion by email</h2>
          </div>
          <p className="mt-2 text-sm text-slate-400">
            Can’t access the app? Submit this form and we’ll send your request to <span className="text-slate-200">info@atasportslive.com</span>.
          </p>

          <form onSubmit={onSubmit} className="mt-6 space-y-5">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Your name" required>
                <input
                  value={form.name}
                  onChange={(e) => set('name', e.target.value)}
                  className={inputClass}
                  placeholder="Full name"
                  autoComplete="name"
                  maxLength={120}
                />
              </Field>
              <Field label="Contact email" required>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => set('email', e.target.value)}
                  className={inputClass}
                  placeholder="you@example.com"
                  autoComplete="email"
                  maxLength={200}
                />
              </Field>
            </div>

            <Field label="Account email or phone number" required hint="The email address or phone number on the ATA account you want deleted.">
              <input
                value={form.accountIdentifier}
                onChange={(e) => set('accountIdentifier', e.target.value)}
                className={inputClass}
                placeholder="Email or phone number on the account"
                maxLength={200}
              />
            </Field>

            <Field label="Reason for deletion" hint="Optional">
              <input
                value={form.reason}
                onChange={(e) => set('reason', e.target.value)}
                className={inputClass}
                placeholder="Optional reason"
                maxLength={500}
              />
            </Field>

            <Field label="Additional details" hint="Optional">
              <textarea
                value={form.details}
                onChange={(e) => set('details', e.target.value)}
                className={`${inputClass} min-h-[110px] resize-y`}
                placeholder="Anything else we should know to locate your account"
                maxLength={2000}
              />
            </Field>

            <label className="flex items-start gap-3 rounded-xl border border-slate-800 bg-slate-950/40 p-4 text-sm text-slate-300">
              <input
                type="checkbox"
                checked={form.confirm}
                onChange={(e) => set('confirm', e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-teal-500 focus:ring-teal-500"
              />
              <span>
                I confirm that I am requesting deletion of this ATA Sports Live account and associated data, and I understand the request will be verified before action is taken.
              </span>
            </label>

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {success && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{success}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-xl bg-red-500 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
                {submitting ? 'Sending request...' : 'Send deletion request'}
              </button>
              <p className="text-xs text-slate-500">
                Or email <a href="mailto:info@atasportslive.com?subject=Account%20Deletion%20Request" className="text-teal-400 hover:underline">info@atasportslive.com</a> directly.
              </p>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

const inputClass =
  'w-full rounded-xl border border-slate-700 bg-slate-950/60 px-4 py-3 text-sm text-white placeholder:text-slate-500 outline-none transition focus:border-teal-500/60 focus:ring-2 focus:ring-teal-500/20';

function Field({
  label,
  required,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <label className="text-sm font-medium text-slate-200">{label}</label>
        {required && <span className="text-xs text-red-400">Required</span>}
        {!required && hint && <span className="text-xs text-slate-500">{hint}</span>}
      </div>
      {children}
      {required && hint && <p className="mt-2 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
