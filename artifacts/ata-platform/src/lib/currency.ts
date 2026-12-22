import { useQuery } from '@tanstack/react-query';

/** Fallback UGX per $1 if the admin setting is missing or invalid. */
export const USD_TO_UGX_FALLBACK = 3700;

/**
 * Format an estimated UGX equivalent for a USD amount, e.g. "$1.70" -> "≈ UGX 6,290".
 * Returns null for missing, non-finite, zero or negative amounts.
 */
export function formatUgxEstimate(
  value: number | string | null | undefined,
  rate: number = USD_TO_UGX_FALLBACK,
): string | null {
  const usd = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(usd) || usd <= 0) return null;
  const safeRate = Number.isFinite(rate) && rate > 0 ? rate : USD_TO_UGX_FALLBACK;
  const ugx = Math.round(usd * safeRate);
  if (!Number.isFinite(ugx) || ugx <= 0) return null;
  return `≈ UGX ${ugx.toLocaleString('en-US')}`;
}

/** Reads the site's configured USD→UGX rate from public settings. */
export function useUsdUgxRate(): number {
  const { data } = useQuery<Record<string, string>>({
    queryKey: ['settings', 'public'],
    queryFn: () => fetch('/api/settings/public').then((r) => (r.ok ? r.json() : {})),
    staleTime: 5 * 60_000,
  });
  const rate = parseFloat(data?.pawapay_exchange_rate ?? '');
  return Number.isFinite(rate) && rate > 0 ? rate : USD_TO_UGX_FALLBACK;
}
