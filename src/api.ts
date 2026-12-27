import type {
  AnalysisPayload,
  BacktestResult,
  DataModeId,
  ExitPlanResult,
  InstrumentId,
  OverviewPayload,
  PaperTrade,
  RiskResult,
  SignalRecord,
  SystemStatusPayload,
  TelegramStatus,
  TimeframeId,
} from './types';

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }));
  if (!resp.ok && data && typeof data === 'object' && 'ok' in data && !data.ok) {
    throw new Error(data.error || data.message || `Request failed (${resp.status})`);
  }
  if (!resp.ok) {
    throw new Error(data.error || data.message || `HTTP ${resp.status}`);
  }
  return data as T;
}

export const api = {
  getOverview: (mode: DataModeId, timeframe: TimeframeId, force = false) =>
    fetchJson<OverviewPayload>(
      `/api/market/overview?mode=${encodeURIComponent(mode)}&timeframe=${encodeURIComponent(timeframe)}&force=${force ? '1' : '0'}`
    ),

  getAnalysis: (
    instrument: InstrumentId,
    timeframe: TimeframeId,
    mode: DataModeId,
    opts?: { range?: string; force?: boolean; record?: boolean; min_rr?: number; atr_mult?: number }
  ) => {
    const qs = new URLSearchParams({
      instrument,
      timeframe,
      mode,
      force: opts?.force ? '1' : '0',
      record: opts?.record ? '1' : '0',
    });
    if (opts?.range) qs.set('range', opts.range);
    if (opts?.min_rr) qs.set('min_rr', String(opts.min_rr));
    if (opts?.atr_mult) qs.set('atr_mult', String(opts.atr_mult));
    return fetchJson<AnalysisPayload>(`/api/analysis?${qs.toString()}`);
  },

  calculateRisk: (payload: Record<string, unknown>) =>
    fetchJson<RiskResult>('/api/risk/calculate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  planExit: (payload: Record<string, unknown>) =>
    fetchJson<ExitPlanResult>('/api/planner/exit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  runBacktest: (payload: Record<string, unknown>) =>
    fetchJson<BacktestResult>('/api/backtest', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  downloadBacktestCsv: async (payload: Record<string, unknown>) => {
    const resp = await fetch('/api/backtest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, format: 'csv' }),
    });
    if (!resp.ok) throw new Error(`CSV export failed (HTTP ${resp.status})`);
    return resp.text();
  },

  getSignals: () => fetchJson<{ ok: boolean; signals: SignalRecord[] }>('/api/signals'),

  recordSignal: (instrument: InstrumentId, timeframe: TimeframeId, mode: DataModeId) =>
    fetchJson<{ ok: boolean; recorded: boolean; duplicate?: boolean }>('/api/signals/record', {
      method: 'POST',
      body: JSON.stringify({ instrument, timeframe, mode }),
    }),

  clearSignals: () =>
    fetchJson<{ ok: boolean; signals: SignalRecord[] }>('/api/signals/clear', { method: 'POST', body: '{}' }),

  getTrades: () => fetchJson<{ ok: boolean; trades: PaperTrade[] }>('/api/trades'),

  logTrade: (payload: Record<string, unknown>) =>
    fetchJson<{ ok: boolean; trade: PaperTrade }>('/api/trades', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  closeTrade: (id: string, exit_price: number) =>
    fetchJson<{ ok: boolean; trade: PaperTrade }>('/api/trades/close', {
      method: 'POST',
      body: JSON.stringify({ id, exit_price }),
    }),

  getTelegramStatus: () => fetchJson<TelegramStatus>('/api/telegram/status'),

  updateTelegramPrefs: (prefs: Record<string, boolean>) =>
    fetchJson<{ ok: boolean; preferences: TelegramStatus['preferences'] }>('/api/telegram/preferences', {
      method: 'POST',
      body: JSON.stringify(prefs),
    }),

  sendTelegramTest: async () => {
    const resp = await fetch('/api/telegram/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    return resp.json() as Promise<{ ok: boolean; configured?: boolean; message: string }>;
  },

  sendTelegramSignal: async (instrument: InstrumentId, timeframe: TimeframeId, mode: DataModeId) => {
    const resp = await fetch('/api/telegram/send-signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instrument, timeframe, mode }),
    });
    return resp.json() as Promise<{ ok: boolean; message: string; skipped_duplicate?: boolean }>;
  },

  getSystemStatus: () => fetchJson<SystemStatusPayload>('/api/status'),
};
