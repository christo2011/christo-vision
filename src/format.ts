export function fmtInr(val: number | null | undefined, decimals = 2): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return `₹${val.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function fmtNum(val: number | null | undefined, decimals = 2): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function fmtAge(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'Unknown';
  if (seconds < 60) return `${seconds}s ago`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h ${mins % 60}m ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function fmtTrend(trend?: string): string {
  switch (trend) {
    case 'STRONG_UPTREND':
      return 'Strong Uptrend';
    case 'STRONG_DOWNTREND':
      return 'Strong Downtrend';
    case 'BULLISH_BIAS':
      return 'Bullish Bias';
    case 'BEARISH_BIAS':
      return 'Bearish Bias';
    case 'SIDEWAYS_MIXED':
      return 'Sideways / Mixed';
    default:
      return 'Insufficient Data';
  }
}

export function directionTone(dir?: string): string {
  if (dir === 'BULLISH' || dir === 'CE' || dir === 'PASS') return 'text-emerald-400';
  if (dir === 'BEARISH' || dir === 'PE' || dir === 'BLOCK') return 'text-rose-400';
  return 'text-amber-400';
}
