import React from 'react';
import { formatUgxEstimate, useUsdUgxRate } from '@/lib/currency';

interface UgxApproxProps {
  /** USD amount to convert. Missing, zero or negative values render nothing. */
  usd: number | string | null | undefined;
  /** Render inline instead of on its own line. */
  inline?: boolean;
  className?: string;
}

/** Small secondary label showing an estimated UGX equivalent of a USD price. */
export function UgxApprox({ usd, inline = false, className = '' }: UgxApproxProps) {
  const rate = useUsdUgxRate();
  const estimate = formatUgxEstimate(usd, rate);
  if (!estimate) return null;
  return (
    <span
      className={`${inline ? 'inline' : 'block'} text-[10px] font-mono leading-tight text-slate-400 ${className}`}
      title={`Estimated at $1 = UGX ${Math.round(rate).toLocaleString('en-US')}`}
    >
      {estimate}
    </span>
  );
}
