import { useEffect, useState } from 'react';
import { api } from '../../api';
import { EquityCurveChart } from '../EquityCurveChart';
import { directionTone, fmtInr, fmtNum } from '../../format';
import type {
  BacktestResult,
  DataModeId,
  InstrumentId,
  SignalRecord,
  SystemStatusPayload,
  TelegramStatus,
  TimeframeId,
} from '../../types';

interface BacktestProps {
  instrument: InstrumentId;
  timeframe: TimeframeId;
  mode: DataModeId;
}

export function BacktestView({ instrument, timeframe, mode }: BacktestProps) {
  const [btInst, setBtInst] = useState<InstrumentId>(instrument);
  const [btTf, setBtTf] = useState<TimeframeId>(timeframe === '1m' || timeframe === '3m' ? '15m' : timeframe);
  const [rng, setRng] = useState('60d');
  const [strategy, setStrategy] = useState('ema_rsi_trend');
  const [capital, setCapital] = useState('100000');
  const [riskPct, setRiskPct] = useState('1.0');
  const [atrMult, setAtrMult] = useState('1.5');
  const [rrTarget, setRrTarget] = useState('2.0');
  const [slippage, setSlippage] = useState('0.02');
  const [cost, setCost] = useState('60');

  const [result, setResult] = useState<BacktestResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const payload = () => ({
    instrument: btInst,
    timeframe: btTf,
    range: btTf === '1d' ? '1y' : rng,
    mode,
    strategy,
    capital: Number(capital),
    risk_pct: Number(riskPct),
    atr_sl_mult: Number(atrMult),
    rr_target: Number(rrTarget),
    slippage_pct: Number(slippage),
    cost_per_trade_inr: Number(cost),
  });

  const handleRun = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api.runBacktest(payload());
      setResult(res);
      if (!res.ok) setErr(res.error || 'Backtest could not complete.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Backtest request failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      const csv = await api.downloadBacktestCsv(payload());
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `christo_backtest_${btInst}_${btTf}_${strategy}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'CSV export failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
        <h2 className="text-base font-semibold text-[#E8ECF2]">Historical Strategy Backtest</h2>
        <p className="mt-1 text-xs text-[#8C96A6]">
          Signals are computed on closed candle i and entered at candle i+1 open (no look-ahead bias). Stop-loss is checked
          before target on any candle touching both. All outputs are historical simulations only.
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4 lg:grid-cols-5">
          <div>
            <label className="mb-1 block text-[#8C96A6]">Instrument</label>
            <select value={btInst} onChange={(e) => setBtInst(e.target.value as InstrumentId)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 text-[#E8ECF2]">
              <option value="NIFTY">NIFTY 50</option>
              <option value="SENSEX">SENSEX</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[#8C96A6]">Timeframe</label>
            <select value={btTf} onChange={(e) => setBtTf(e.target.value as TimeframeId)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 text-[#E8ECF2]">
              <option value="5m">5m</option>
              <option value="15m">15m</option>
              <option value="1d">1d (1Y)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[#8C96A6]">Period</label>
            <select value={rng} onChange={(e) => setRng(e.target.value)} disabled={btTf === '1d'} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 text-[#E8ECF2] disabled:opacity-50">
              <option value="1mo">1 Month</option>
              <option value="60d">60 Days</option>
            </select>
          </div>
          <div className="col-span-2 sm:col-span-1 lg:col-span-2">
            <label className="mb-1 block text-[#8C96A6]">Strategy</label>
            <select value={strategy} onChange={(e) => setStrategy(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 text-[#E8ECF2]">
              <option value="ema_rsi_trend">EMA 20/50 Cross + RSI Filter</option>
              <option value="macd_momentum">MACD Cross + EMA 50 Trend</option>
              <option value="rsi_mean_reversion">RSI(14) Mean Reversion</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[#8C96A6]">Capital (₹)</label>
            <input type="number" value={capital} onChange={(e) => setCapital(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
          </div>
          <div>
            <label className="mb-1 block text-[#8C96A6]">Risk / Trade %</label>
            <input type="number" step="0.1" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
          </div>
          <div>
            <label className="mb-1 block text-[#8C96A6]">ATR Stop Mult</label>
            <input type="number" step="0.1" value={atrMult} onChange={(e) => setAtrMult(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
          </div>
          <div>
            <label className="mb-1 block text-[#8C96A6]">Target R:R</label>
            <input type="number" step="0.1" value={rrTarget} onChange={(e) => setRrTarget(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
          </div>
          <div>
            <label className="mb-1 block text-[#8C96A6]">Slippage % / Cost ₹</label>
            <div className="flex gap-1.5">
              <input type="number" step="0.01" value={slippage} onChange={(e) => setSlippage(e.target.value)} className="w-1/2 rounded border border-[#2A3548] bg-[#0B0E14] px-2 py-2 font-mono tabular-nums text-[#E8ECF2]" />
              <input type="number" step="10" value={cost} onChange={(e) => setCost(e.target.value)} className="w-1/2 rounded border border-[#2A3548] bg-[#0B0E14] px-2 py-2 font-mono tabular-nums text-[#E8ECF2]" />
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            onClick={handleRun}
            disabled={busy}
            className="rounded bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-60"
          >
            {busy ? 'Running Simulation...' : 'Run Backtest'}
          </button>
          {result?.ok && result.trades.length > 0 && (
            <button
              onClick={handleExportCsv}
              className="rounded border border-[#2A3548] bg-[#161C27] px-4 py-2 text-xs font-medium text-[#E8ECF2] hover:border-[#3B82F6]"
            >
              Export Trades CSV
            </button>
          )}
        </div>
        {err && <p className="mt-3 text-xs text-rose-400">{err}</p>}
      </div>

      {result?.ok && result.stats && (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded border border-[#1E2633] bg-[#11161F] p-4">
              <div className="text-xs text-[#8C96A6]">Simulated Net P&amp;L</div>
              <div className={`mt-1 font-mono text-xl font-semibold tabular-nums ${result.stats.net_pnl_inr >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {result.stats.net_pnl_inr >= 0 ? '+' : ''}{fmtInr(result.stats.net_pnl_inr)}
              </div>
              <div className="mt-0.5 font-mono text-xs tabular-nums text-[#8C96A6]">
                Return: {result.stats.return_pct >= 0 ? '+' : ''}{result.stats.return_pct.toFixed(2)}%
              </div>
            </div>
            <div className="rounded border border-[#1E2633] bg-[#11161F] p-4">
              <div className="text-xs text-[#8C96A6]">Win Rate</div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#E8ECF2]">
                {result.stats.win_rate_pct.toFixed(1)}%
              </div>
              <div className="mt-0.5 font-mono text-xs tabular-nums text-[#8C96A6]">
                {result.stats.winning_trades}W / {result.stats.losing_trades}L ({result.stats.total_trades} total)
              </div>
            </div>
            <div className="rounded border border-[#1E2633] bg-[#11161F] p-4">
              <div className="text-xs text-[#8C96A6]">Max Drawdown</div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-rose-400">
                -{result.stats.max_drawdown_pct.toFixed(2)}%
              </div>
              <div className="mt-0.5 font-mono text-xs tabular-nums text-[#8C96A6]">
                {fmtInr(result.stats.max_drawdown_inr)}
              </div>
            </div>
            <div className="rounded border border-[#1E2633] bg-[#11161F] p-4">
              <div className="text-xs text-[#8C96A6]">Profit Factor</div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#E8ECF2]">
                {result.stats.profit_factor !== null ? result.stats.profit_factor.toFixed(2) : '—'}
              </div>
              <div className="mt-0.5 font-mono text-xs tabular-nums text-[#8C96A6]">
                Fees: {fmtInr(result.stats.total_costs_inr)}
              </div>
            </div>
          </div>

          <div className="rounded border border-[#1E2633] bg-[#11161F] p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#E8ECF2]">Simulated Equity Curve</span>
              <span className={result.is_simulated ? 'text-amber-400' : 'text-[#8C96A6]'}>
                {result.data_status} · {result.stats.total_bars_tested} bars
              </span>
            </div>
            <EquityCurveChart
              points={result.equity_curve}
              startingCapital={result.assumptions?.starting_capital_inr || Number(capital)}
            />
          </div>

          <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
            <h3 className="mb-3 text-sm font-semibold text-[#E8ECF2]">Simulated Trade History</h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left font-mono text-xs tabular-nums">
                <thead className="border-b border-[#1E2633] font-sans text-[#8C96A6]">
                  <tr>
                    <th className="py-2 pr-2 font-medium">#</th>
                    <th className="py-2 px-2 font-medium">Side</th>
                    <th className="py-2 px-2 font-medium">Entry (IST)</th>
                    <th className="py-2 px-2 font-medium">Exit (IST)</th>
                    <th className="py-2 px-2 text-right font-medium">Entry / Exit</th>
                    <th className="py-2 px-2 text-right font-medium">Qty</th>
                    <th className="py-2 px-2 font-medium">Reason</th>
                    <th className="py-2 pl-2 text-right font-medium">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2633]">
                  {result.trades.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-4 font-sans text-[#8C96A6]">
                        No trade triggers fired during the selected historical window.
                      </td>
                    </tr>
                  ) : (
                    result.trades.map((t) => (
                      <tr key={t.trade_no} className="hover:bg-[#161C27]/60">
                        <td className="py-2 pr-2 text-[#8C96A6]">{t.trade_no}</td>
                        <td className={`py-2 px-2 ${t.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>{t.side}</td>
                        <td className="py-2 px-2 text-[#8C96A6]">{t.entry_time}</td>
                        <td className="py-2 px-2 text-[#8C96A6]">{t.exit_time}</td>
                        <td className="py-2 px-2 text-right text-[#E8ECF2]">
                          {fmtNum(t.entry_price)} → {fmtNum(t.exit_price)}
                        </td>
                        <td className="py-2 px-2 text-right text-[#E8ECF2]">{t.qty}</td>
                        <td className="py-2 px-2 text-[#8C96A6]">{t.exit_reason}</td>
                        <td className={`py-2 pl-2 text-right font-medium ${t.net_pnl_inr >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {t.net_pnl_inr >= 0 ? '+' : ''}{fmtInr(t.net_pnl_inr)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <p className="mt-4 text-xs text-[#5D6778]">{result.disclaimer}</p>
          </div>
        </>
      )}
    </div>
  );
}

export function SignalHistoryView({ onSaveCurrent }: { onSaveCurrent: () => void }) {
  const [signals, setSignals] = useState<SignalRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const r = await api.getSignals();
      setSignals(r.signals);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleClear = async () => {
    await api.clearSignals();
    setSignals([]);
    setMsg('Signal history cleared.');
  };

  return (
    <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#E8ECF2]">Signal History</h2>
          <p className="text-xs text-[#8C96A6]">
            Duplicate prevention hashes instrument, timeframe, direction, data timestamp, and mode.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={async () => {
              await onSaveCurrent();
              load();
            }}
            className="rounded bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8]"
          >
            Record Current Signal
          </button>
          <button
            onClick={handleClear}
            className="rounded border border-[#2A3548] bg-[#161C27] px-3 py-1.5 text-xs font-medium text-[#E8ECF2] hover:border-rose-500/60"
          >
            Clear History
          </button>
        </div>
      </div>
      {msg && <p className="mb-3 text-xs text-[#8C96A6]">{msg}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[740px] text-left font-mono text-xs tabular-nums">
          <thead className="border-b border-[#1E2633] font-sans text-[#8C96A6]">
            <tr>
              <th className="py-2 pr-3 font-medium">Recorded (IST)</th>
              <th className="py-2 px-2 font-medium">Instrument</th>
              <th className="py-2 px-2 font-medium">Direction / Bias</th>
              <th className="py-2 px-2 text-right font-medium">Entry Ref</th>
              <th className="py-2 px-2 text-right font-medium">SL / T2</th>
              <th className="py-2 pl-2 font-medium">Data Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1E2633]">
            {loading ? (
              <tr>
                <td colSpan={6} className="py-6 font-sans text-[#8C96A6]">Loading signal ledger...</td>
              </tr>
            ) : signals.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-6 font-sans text-[#8C96A6]">
                  No signals recorded yet. Click &ldquo;Record Current Signal&rdquo; to log the active analysis.
                </td>
              </tr>
            ) : (
              signals.map((s) => (
                <tr key={s.id}>
                  <td className="py-2.5 pr-3 text-[#8C96A6]">{s.recorded_at_ist}</td>
                  <td className="py-2.5 px-2 text-[#E8ECF2]">
                    {s.instrument} · {s.timeframe}
                  </td>
                  <td className="py-2.5 px-2">
                    <span className={`font-semibold ${directionTone(s.direction)}`}>{s.direction}</span>
                    <span className="text-[#5D6778]"> / </span>
                    <span className={directionTone(s.option_bias)}>{s.option_bias}</span>
                  </td>
                  <td className="py-2.5 px-2 text-right text-[#E8ECF2]">{fmtNum(s.entry_ref)}</td>
                  <td className="py-2.5 px-2 text-right text-[#8C96A6]">
                    {fmtNum(s.stop_loss)} / {fmtNum(s.target_2)}
                  </td>
                  <td className={`py-2.5 pl-2 font-sans ${s.is_simulated ? 'text-amber-400' : 'text-[#8C96A6]'}`}>
                    {s.is_simulated ? 'SIMULATED' : 'HISTORICAL'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function TelegramAlertsView({
  instrument,
  timeframe,
  mode,
}: {
  instrument: InstrumentId;
  timeframe: TimeframeId;
  mode: DataModeId;
}) {
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    api.getTelegramStatus().then(setStatus).catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const togglePref = async (key: keyof TelegramStatus['preferences'], val: boolean) => {
    const resp = await api.updateTelegramPrefs({ [key]: val });
    setStatus((s) => (s ? { ...s, preferences: resp.preferences } : s));
  };

  const handleTest = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await api.sendTelegramTest();
    setFeedback(res.message);
    load();
    setBusy(false);
  };

  const handleSendSignal = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await api.sendTelegramSignal(instrument, timeframe, mode);
    setFeedback(res.message);
    load();
    setBusy(false);
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="space-y-6 lg:col-span-7">
        <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#E8ECF2]">Telegram Bot Integration (Optional)</h2>
            <span className={`text-xs font-semibold ${status?.configured ? 'text-emerald-400' : 'text-amber-400'}`}>
              {status?.configured ? 'Configured' : 'Not Configured'}
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#8C96A6]">
            Telegram credentials are stored strictly in server-side environment variables (<code className="font-mono text-[#E8ECF2]">TELEGRAM_BOT_TOKEN</code>{' '}
            and <code className="font-mono text-[#E8ECF2]">TELEGRAM_CHAT_ID</code>). They are never accepted in browser storage, exposed to the frontend,
            or returned by any API endpoint.
          </p>

          <div className="mt-4 divide-y divide-[#1E2633] border-y border-[#1E2633] text-xs">
            <div className="flex justify-between py-2">
              <span className="text-[#8C96A6]">Bot Token on Server</span>
              <span className="font-mono text-[#E8ECF2]">{status?.token_present ? 'Present (hidden)' : 'Missing'}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#8C96A6]">Chat ID on Server</span>
              <span className="font-mono text-[#E8ECF2]">{status?.chat_id_masked || 'Missing'}</span>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              onClick={handleTest}
              disabled={busy}
              className="rounded bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-60"
            >
              Send Test Notification
            </button>
            <button
              onClick={handleSendSignal}
              disabled={busy}
              className="rounded border border-[#2A3548] bg-[#161C27] px-4 py-2 text-xs font-medium text-[#E8ECF2] hover:border-[#3B82F6] disabled:opacity-60"
            >
              Send Active {instrument} Scenario
            </button>
          </div>
          {feedback && (
            <p className="mt-3 text-xs text-sky-300">{feedback}</p>
          )}
        </div>

        <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
          <h3 className="text-sm font-semibold text-[#E8ECF2]">Alert Preferences</h3>
          <div className="mt-3 space-y-3 text-xs">
            {status && (
              <>
                <label className="flex items-center justify-between gap-3">
                  <span className="text-[#C8D0DC]">Send new scenario alerts</span>
                  <input
                    type="checkbox"
                    checked={status.preferences.send_new_signals}
                    onChange={(e) => togglePref('send_new_signals', e.target.checked)}
                    className="h-4 w-4 accent-[#2563EB]"
                  />
                </label>
                <label className="flex items-center justify-between gap-3">
                  <span className="text-[#C8D0DC]">Send signal invalidation alerts</span>
                  <input
                    type="checkbox"
                    checked={status.preferences.send_invalidations}
                    onChange={(e) => togglePref('send_invalidations', e.target.checked)}
                    className="h-4 w-4 accent-[#2563EB]"
                  />
                </label>
                <label className="flex items-center justify-between gap-3">
                  <span className="text-[#C8D0DC]">Allow alerts tagged [SIMULATED DEMO]</span>
                  <input
                    type="checkbox"
                    checked={status.preferences.include_simulated_warnings}
                    onChange={(e) => togglePref('include_simulated_warnings', e.target.checked)}
                    className="h-4 w-4 accent-[#2563EB]"
                  />
                </label>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="space-y-6 lg:col-span-5">
        <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
          <h3 className="text-sm font-semibold text-[#E8ECF2]">Setup Steps</h3>
          <ol className="mt-3 list-decimal space-y-2 pl-4 text-xs leading-relaxed text-[#8C96A6]">
            {(status?.setup_instructions || []).map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
        </div>

        <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
          <h3 className="text-sm font-semibold text-[#E8ECF2]">Delivery Log</h3>
          <div className="mt-3 divide-y divide-[#1E2633] text-xs">
            {!status?.recent_events?.length ? (
              <p className="text-[#8C96A6]">No alert attempts yet this session.</p>
            ) : (
              status.recent_events.map((ev, i) => (
                <div key={i} className="py-2">
                  <div className="flex justify-between font-mono text-[11px]">
                    <span className={ev.ok ? 'text-emerald-400' : 'text-rose-400'}>
                      {ev.event_type} · {ev.ok ? 'DELIVERED' : 'FAILED'}
                    </span>
                    <span className="text-[#5D6778]">{ev.at_ist}</span>
                  </div>
                  <p className="mt-0.5 text-[#8C96A6]">{ev.detail}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function SystemStatusView() {
  const [sys, setSys] = useState<SystemStatusPayload | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = () => {
    setErr(null);
    api.getSystemStatus().then(setSys).catch((e) => setErr(e instanceof Error ? e.message : 'Status check failed'));
  };

  useEffect(() => {
    load();
  }, []);

  if (err) {
    return <div className="rounded border border-rose-500/40 bg-rose-500/5 p-5 text-sm text-rose-300">{err}</div>;
  }
  if (!sys) {
    return <div className="h-64 animate-pulse rounded border border-[#1E2633] bg-[#11161F]" />;
  }

  return (
    <div className="space-y-6">
      <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#E8ECF2]">Backend &amp; Market Runtime</h2>
            <p className="mt-1 text-xs text-[#8C96A6]">
              {sys.backend} · Checked {sys.timestamp_ist} · {sys.market_status_reason}
            </p>
          </div>
          <button
            onClick={load}
            className="rounded border border-[#2A3548] bg-[#161C27] px-3 py-1.5 text-xs font-medium text-[#E8ECF2] hover:border-[#3B82F6]"
          >
            Refresh Status
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {sys.data_providers.providers.map((p) => (
          <div key={p.id} className="rounded border border-[#1E2633] bg-[#11161F] p-5 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="font-semibold text-[#E8ECF2]">{p.name}</div>
              <span
                className={`font-mono font-semibold whitespace-nowrap ${
                  p.status === 'AVAILABLE' || p.status === 'CONFIGURED'
                    ? 'text-emerald-400'
                    : p.status === 'READY_FALLBACK'
                      ? 'text-amber-400'
                      : 'text-rose-400'
                }`}
              >
                {p.status}
              </span>
            </div>
            <div className="mt-2 space-y-1 text-[#8C96A6]">
              <div>Mode: {p.mode}</div>
              <div>Cost: {p.cost}</div>
              <div>API Key Required: {p.requires_api_key ? 'Yes' : 'No'}</div>
              <div>Real-Time Feed: {p.real_time ? 'Yes' : 'No'}</div>
              {p.requests_this_session !== undefined && <div>Requests: {p.requests_this_session} (cache {p.cache_ttl_seconds}s)</div>}
              {p.last_success_utc && <div className="font-mono text-[11px]">Last OK: {p.last_success_utc}</div>}
              {p.last_error && <div className="text-rose-400">Error: {p.last_error}</div>}
              {p.notes && <p className="pt-1 leading-relaxed">{p.notes}</p>}
            </div>
          </div>
        ))}
      </div>

      <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
        <h3 className="mb-3 text-sm font-semibold text-[#E8ECF2]">Source Repository Module Adaptation (11/11 Inspected)</h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-xs">
            <thead className="border-b border-[#1E2633] text-[#8C96A6]">
              <tr>
                <th className="py-2 pr-4 font-medium">Module</th>
                <th className="py-2 px-3 font-medium">Status</th>
                <th className="py-2 pl-3 font-medium">Indian Market Adaptation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2633]">
              {sys.repository_modules.map((m) => (
                <tr key={m.module}>
                  <td className="py-2 pr-4 font-mono text-[#E8ECF2]">{m.module}</td>
                  <td className="py-2 px-3 font-mono">
                    <span
                      className={
                        m.status === 'ADAPTED'
                          ? 'text-emerald-400'
                          : m.status === 'PAPER_ONLY'
                            ? 'text-sky-400'
                            : 'text-[#8C96A6]'
                      }
                    >
                      {m.status}
                    </span>
                  </td>
                  <td className="py-2 pl-3 text-[#8C96A6]">{m.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
        <h3 className="mb-2 text-sm font-semibold text-[#E8ECF2]">Free-Tier Limits &amp; Operational Notes</h3>
        <ul className="space-y-1.5 text-xs leading-relaxed text-[#8C96A6]">
          {sys.free_tier_notes.map((n, i) => (
            <li key={i}>• {n}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
