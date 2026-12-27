import type { MarketMeta } from '../types';
import { fmtAge } from '../format';

interface Props {
  market: MarketMeta | null;
}

export function DataModeBanner({ market }: Props) {
  if (!market) return null;

  const isSim = market.is_simulated;
  const isUnconf = market.mode === 'MODE_C_LIVE_UNCONFIGURED';

  const borderTone = isSim
    ? 'border-amber-500/40 bg-amber-500/5 text-amber-200'
    : isUnconf
      ? 'border-rose-500/40 bg-rose-500/5 text-rose-200'
      : 'border-[#1E2633] bg-[#11161F] text-[#C8D0DC]';

  const labelTone = isSim ? 'text-amber-400' : isUnconf ? 'text-rose-400' : 'text-sky-400';

  return (
    <div className={`rounded border px-4 py-2.5 text-xs ${borderTone}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={`font-semibold ${labelTone}`}>{market.mode_label}</span>
          <span aria-hidden="true" className="text-[#5D6778]">·</span>
          <span>{market.data_source}</span>
          {market.cached && (
            <>
              <span aria-hidden="true" className="text-[#5D6778]">·</span>
              <span className="text-[#8C96A6]">Cached</span>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono tabular-nums text-[#8C96A6]">
          <span>Bar: {market.latest_bar_ist || '—'}</span>
          <span aria-hidden="true" className="text-[#5D6778]">·</span>
          <span>Age: {fmtAge(market.data_age_seconds)}</span>
          <span aria-hidden="true" className="text-[#5D6778]">·</span>
          <span>Updated: {market.fetched_at_ist}</span>
        </div>
      </div>
      {market.fallback_reason && (
        <p className="mt-1 text-amber-300/90">
          Public feed fallback triggered: {market.fallback_reason}. Displaying clearly labelled simulated demo data.
        </p>
      )}
    </div>
  );
}
