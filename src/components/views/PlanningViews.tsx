import { useEffect, useState } from 'react';
import { api } from '../../api';
import { directionTone, fmtInr, fmtNum } from '../../format';
import type { AnalysisPayload, ExitPlanResult, PaperTrade, RiskResult } from '../../types';

interface Props {
  data: AnalysisPayload | null;
}

export function EntryExitPlannerView({ data }: Props) {
  const defaultEntry = data?.market?.last_price ?? 25250;
  const atr = data?.analysis?.indicators?.latest?.atr14 ?? null;
  const orr = data?.analysis?.indicators?.opening_range ?? null;

  const [entry, setEntry] = useState(String(defaultEntry));
  const [side, setSide] = useState<'BUY' | 'SELL'>(data?.analysis?.direction === 'BEARISH' ? 'SELL' : 'BUY');
  const [stopMode, setStopMode] = useState<'atr' | 'pct' | 'price' | 'or_mid' | 'or_edge'>(atr ? 'atr' : 'pct');
  const [stopValue, setStopValue] = useState(atr ? '1.5' : '0.5');
  const [targetR, setTargetR] = useState('2.0');
  const [plan, setPlan] = useState<ExitPlanResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data?.market?.last_price) {
      setEntry(String(data.market.last_price));
    }
  }, [data?.market?.instrument, data?.market?.last_price]);

  const handlePlan = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api.planExit({
        entry: Number(entry),
        side,
        stop_mode: stopMode,
        stop_value: Number(stopValue),
        target_r: Number(targetR),
        atr,
        or_high: orr?.high,
        or_low: orr?.low,
      });
      setPlan(res);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to compute exit plan');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="rounded border border-[#1E2633] bg-[#11161F] p-5 lg:col-span-5">
        <h2 className="text-base font-semibold text-[#E8ECF2]">Entry &amp; Exit Planner</h2>
        <p className="mt-1 text-xs text-[#8C96A6]">
          Adapted from day-trader-skill/trader-exit using exact Decimal rounding. Define stop-loss and targets before entry.
        </p>

        <div className="mt-5 space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[#8C96A6]">Side</label>
              <select
                value={side}
                onChange={(e) => setSide(e.target.value as 'BUY' | 'SELL')}
                className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-3 py-2 text-[#E8ECF2] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="BUY">BUY (Long)</option>
                <option value="SELL">SELL (Short)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[#8C96A6]">Reference Entry (₹)</label>
              <input
                type="number"
                step="0.05"
                value={entry}
                onChange={(e) => setEntry(e.target.value)}
                className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-3 py-2 font-mono tabular-nums text-[#E8ECF2] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[#8C96A6]">Stop-Loss Rule</label>
              <select
                value={stopMode}
                onChange={(e) => setStopMode(e.target.value as typeof stopMode)}
                className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-3 py-2 text-[#E8ECF2] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="atr">ATR(14) Multiple {atr ? `(${fmtNum(atr)})` : '(N/A)'}</option>
                <option value="pct">Percentage from Entry</option>
                <option value="price">Fixed Price (₹)</option>
                <option value="or_mid">Opening Range Midpoint</option>
                <option value="or_edge">Opening Range Edge</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[#8C96A6]">
                {stopMode === 'atr' ? 'ATR Multiplier' : stopMode === 'pct' ? 'Stop %' : 'Stop Value'}
              </label>
              <input
                type="number"
                step="0.1"
                disabled={stopMode === 'or_mid' || stopMode === 'or_edge'}
                value={stopValue}
                onChange={(e) => setStopValue(e.target.value)}
                className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-3 py-2 font-mono tabular-nums text-[#E8ECF2] disabled:opacity-50 focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[#8C96A6]">Primary Target R-Multiple (T2)</label>
            <input
              type="number"
              step="0.25"
              value={targetR}
              onChange={(e) => setTargetR(e.target.value)}
              className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-3 py-2 font-mono tabular-nums text-[#E8ECF2] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <button
            onClick={handlePlan}
            disabled={busy}
            className="w-full rounded bg-[#2563EB] px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-60"
          >
            {busy ? 'Computing...' : 'Compute Exit Plan'}
          </button>

          {err && <p className="text-xs text-rose-400">{err}</p>}
        </div>
      </div>

      <div className="rounded border border-[#1E2633] bg-[#11161F] p-5 lg:col-span-7">
        <h3 className="text-sm font-semibold text-[#E8ECF2]">Planned Levels</h3>
        {!plan ? (
          <p className="mt-4 text-xs text-[#8C96A6]">
            Select your stop rule and target R-multiple, then click &ldquo;Compute Exit Plan&rdquo; to generate exact levels
            from the Python engine.
          </p>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="divide-y divide-[#1E2633] border-y border-[#1E2633] text-xs">
              <div className="flex justify-between py-2.5">
                <span className="text-[#8C96A6]">Direction</span>
                <span className={`font-semibold ${plan.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>{plan.side}</span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-[#8C96A6]">Entry Reference</span>
                <span className="font-mono tabular-nums text-[#E8ECF2]">{fmtInr(plan.entry)}</span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-[#8C96A6]">Stop-Loss ({plan.stop_label})</span>
                <span className="font-mono tabular-nums text-rose-400">{fmtInr(plan.stop_loss)}</span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-[#8C96A6]">Risk per Unit</span>
                <span className="font-mono tabular-nums text-[#E8ECF2]">
                  {fmtInr(plan.risk_points)} ({plan.risk_pct.toFixed(2)}%)
                </span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-[#8C96A6]">Target 1 (1R)</span>
                <span className="font-mono tabular-nums text-emerald-400">{fmtInr(plan.target_1)}</span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-[#8C96A6]">Target 2 ({plan.target_r}R)</span>
                <span className="font-mono tabular-nums text-emerald-400">{fmtInr(plan.target_2)}</span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-[#8C96A6]">Target 3 ({plan.target_r + 1}R)</span>
                <span className="font-mono tabular-nums text-emerald-400">{fmtInr(plan.target_3)}</span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-[#8C96A6]">Suggested Intraday Flat-By</span>
                <span className="font-mono tabular-nums text-[#E8ECF2]">{plan.flat_by_ist}</span>
              </div>
            </div>
            <p className="text-xs text-[#8C96A6]">{plan.note}</p>
          </div>
        )}
      </div>
    </div>
  );
}

export function RiskCalculatorView({ data }: Props) {
  const defaultEntry = data?.market?.last_price ?? 25250;
  const defaultSl = data?.analysis?.stop_loss ?? Number((defaultEntry * 0.995).toFixed(2));
  const defaultTgt = data?.analysis?.target_2 ?? Number((defaultEntry * 1.01).toFixed(2));

  const [capital, setCapital] = useState('100000');
  const [maxRiskPct, setMaxRiskPct] = useState('1.0');
  const [dailyLossLimit, setDailyLossLimit] = useState('3000');
  const [dailyLossUsed, setDailyLossUsed] = useState('0');
  const [maxTrades, setMaxTrades] = useState('3');
  const [tradesToday, setTradesToday] = useState('0');
  const [minRr, setMinRr] = useState('1.5');
  const [side, setSide] = useState<'BUY' | 'SELL'>(data?.analysis?.direction === 'BEARISH' ? 'SELL' : 'BUY');
  const [entry, setEntry] = useState(String(defaultEntry));
  const [stopLoss, setStopLoss] = useState(String(defaultSl));
  const [target, setTarget] = useState(String(defaultTgt));
  const [lotSize, setLotSize] = useState('1');

  const [result, setResult] = useState<RiskResult | null>(null);
  const [trades, setTrades] = useState<PaperTrade[]>([]);
  const [closePrices, setClosePrices] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.getTrades().then((r) => setTrades(r.trades)).catch(() => {});
  }, []);

  const handleCalculate = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api.calculateRisk({
        instrument: data?.market?.instrument || 'NIFTY',
        capital: Number(capital),
        max_risk_pct: Number(maxRiskPct),
        daily_loss_limit: Number(dailyLossLimit),
        daily_loss_used: Number(dailyLossUsed),
        max_trades_per_day: Number(maxTrades),
        trades_today: Number(tradesToday),
        min_reward_risk: Number(minRr),
        side,
        entry: Number(entry),
        stop_loss: Number(stopLoss),
        target: Number(target),
        lot_size: Number(lotSize),
      });
      setResult(res);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Risk check failed');
    } finally {
      setBusy(false);
    }
  };

  const handleLogPaperTrade = async () => {
    if (!result || result.verdict !== 'PASS') return;
    try {
      const resp = await api.logTrade({
        instrument: result.instrument,
        side: result.side,
        quantity: result.quantity,
        entry: result.entry,
        stop_loss: result.stop_loss,
        target: result.target,
        notes: `Paper trade logged via Risk Calculator (fingerprint ${result.fingerprint})`,
        is_simulated: Boolean(data?.market?.is_simulated),
      });
      setTrades((prev) => [resp.trade, ...prev]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to log paper trade');
    }
  };

  const handleCloseTrade = async (id: string) => {
    const px = Number(closePrices[id]);
    if (!px || px <= 0) return;
    try {
      const resp = await api.closeTrade(id, px);
      setTrades((prev) => prev.map((t) => (t.id === id ? resp.trade : t)));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to close trade');
    }
  };

  const totalClosedPnl = trades
    .filter((t) => t.status === 'PAPER_CLOSED')
    .reduce((acc, t) => acc + t.pnl_inr, 0);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded border border-[#1E2633] bg-[#11161F] p-5 lg:col-span-6">
          <h2 className="text-base font-semibold text-[#E8ECF2]">Position Sizing &amp; Risk Gatekeeper</h2>
          <p className="mt-1 text-xs text-[#8C96A6]">
            Adapted from trader-risk &amp; trader-budget. Paper trading &amp; manual execution only. Use lot size 1 for unit
            analysis or enter your contract lot size with actual option premium quotes.
          </p>

          <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[#8C96A6]">Capital (₹)</label>
              <input type="number" value={capital} onChange={(e) => setCapital(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
            </div>
            <div>
              <label className="mb-1 block text-[#8C96A6]">Max Risk / Trade %</label>
              <input type="number" step="0.1" value={maxRiskPct} onChange={(e) => setMaxRiskPct(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
            </div>
            <div>
              <label className="mb-1 block text-[#8C96A6]">Daily Loss Limit (₹)</label>
              <input type="number" value={dailyLossLimit} onChange={(e) => setDailyLossLimit(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
            </div>
            <div>
              <label className="mb-1 block text-[#8C96A6]">Loss Used Today (₹)</label>
              <input type="number" value={dailyLossUsed} onChange={(e) => setDailyLossUsed(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
            </div>
            <div>
              <label className="mb-1 block text-[#8C96A6]">Max Trades / Day</label>
              <input type="number" value={maxTrades} onChange={(e) => setMaxTrades(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
            </div>
            <div>
              <label className="mb-1 block text-[#8C96A6]">Trades Done Today</label>
              <input type="number" value={tradesToday} onChange={(e) => setTradesToday(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
            </div>
            <div>
              <label className="mb-1 block text-[#8C96A6]">Side</label>
              <select value={side} onChange={(e) => setSide(e.target.value as 'BUY' | 'SELL')} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 text-[#E8ECF2]">
                <option value="BUY">BUY</option>
                <option value="SELL">SELL</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[#8C96A6]">Min Reward : Risk</label>
              <input type="number" step="0.1" value={minRr} onChange={(e) => setMinRr(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
            </div>
            <div>
              <label className="mb-1 block text-[#8C96A6]">Lot Size (units)</label>
              <input type="number" min="1" value={lotSize} onChange={(e) => setLotSize(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
            </div>
            <div>
              <label className="mb-1 block text-[#8C96A6]">Entry (₹)</label>
              <input type="number" step="0.05" value={entry} onChange={(e) => setEntry(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
            </div>
            <div>
              <label className="mb-1 block text-[#8C96A6]">Stop-Loss (₹)</label>
              <input type="number" step="0.05" value={stopLoss} onChange={(e) => setStopLoss(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
            </div>
            <div>
              <label className="mb-1 block text-[#8C96A6]">Target (₹)</label>
              <input type="number" step="0.05" value={target} onChange={(e) => setTarget(e.target.value)} className="w-full rounded border border-[#2A3548] bg-[#0B0E14] px-2.5 py-2 font-mono tabular-nums text-[#E8ECF2]" />
            </div>
          </div>

          <button
            onClick={handleCalculate}
            disabled={busy}
            className="mt-4 w-full rounded bg-[#2563EB] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-60"
          >
            {busy ? 'Checking Risk...' : 'Run Risk Check'}
          </button>
          {err && <p className="mt-2 text-xs text-rose-400">{err}</p>}
        </div>

        <div className="rounded border border-[#1E2633] bg-[#11161F] p-5 lg:col-span-6">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#E8ECF2]">Risk Verdict</h3>
            {result && (
              <span className={`font-mono text-sm font-semibold ${directionTone(result.verdict)}`}>
                {result.verdict}
              </span>
            )}
          </div>

          {!result ? (
            <p className="mt-4 text-xs text-[#8C96A6]">Run the risk check to validate sizing, stop-loss, R:R, and daily limits.</p>
          ) : (
            <div className="mt-4 space-y-4">
              <div className="divide-y divide-[#1E2633] border-y border-[#1E2633] text-xs">
                <div className="flex justify-between py-2">
                  <span className="text-[#8C96A6]">Allowed Size</span>
                  <span className="font-mono tabular-nums text-[#E8ECF2]">
                    {result.quantity} units ({result.lots} {result.lot_size > 1 ? 'lot(s)' : 'unit(s)'})
                  </span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#8C96A6]">Bound By</span>
                  <span className="text-[#C8D0DC]">{result.bound_by}</span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#8C96A6]">Max Risk Budget</span>
                  <span className="font-mono tabular-nums text-[#E8ECF2]">{fmtInr(result.max_risk_inr)}</span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#8C96A6]">Potential Loss at Stop</span>
                  <span className="font-mono tabular-nums text-rose-400">{fmtInr(result.potential_loss_inr)}</span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#8C96A6]">Potential Profit at Target</span>
                  <span className="font-mono tabular-nums text-emerald-400">{fmtInr(result.potential_profit_inr)}</span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#8C96A6]">Reward : Risk</span>
                  <span className="font-mono tabular-nums text-[#E8ECF2]">1 : {result.reward_risk_ratio.toFixed(2)}</span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#8C96A6]">Notional Exposure</span>
                  <span className="font-mono tabular-nums text-[#E8ECF2]">{fmtInr(result.notional_exposure)}</span>
                </div>
              </div>

              {result.reasons.length > 0 && (
                <div className="space-y-1 text-xs text-rose-400">
                  <div className="font-semibold">Blocking Reasons</div>
                  {result.reasons.map((r, i) => (
                    <div key={i}>• {r}</div>
                  ))}
                </div>
              )}

              {result.warnings.length > 0 && (
                <div className="space-y-1 text-xs text-[#8C96A6]">
                  {result.warnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}

              {result.verdict === 'PASS' && (
                <button
                  onClick={handleLogPaperTrade}
                  className="rounded border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                >
                  Log as Paper Trade (No Live Order)
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Paper Trade Journal */}
      <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#E8ECF2]">Paper Trade Log</h3>
            <p className="text-xs text-[#8C96A6]">Simulated manual execution log stored locally on the backend.</p>
          </div>
          <div className={`font-mono text-xs tabular-nums ${totalClosedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            Closed Simulated P&amp;L: {totalClosedPnl >= 0 ? '+' : ''}{fmtInr(totalClosedPnl)}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left font-mono text-xs tabular-nums">
            <thead className="border-b border-[#1E2633] font-sans text-[#8C96A6]">
              <tr>
                <th className="py-2 pr-3 font-medium">Logged (IST)</th>
                <th className="py-2 px-2 font-medium">Instrument</th>
                <th className="py-2 px-2 font-medium">Side / Qty</th>
                <th className="py-2 px-2 text-right font-medium">Entry</th>
                <th className="py-2 px-2 text-right font-medium">SL / Target</th>
                <th className="py-2 px-2 text-right font-medium">P&amp;L</th>
                <th className="py-2 pl-2 text-right font-medium">Status / Close</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2633]">
              {trades.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-4 font-sans text-[#8C96A6]">
                    No paper trades logged yet. Pass a risk check above to record one.
                  </td>
                </tr>
              ) : (
                trades.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2 pr-3 text-[#8C96A6]">{t.logged_at_ist}</td>
                    <td className="py-2 px-2 text-[#E8ECF2]">{t.instrument}</td>
                    <td className={`py-2 px-2 ${t.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {t.side} × {t.quantity}
                    </td>
                    <td className="py-2 px-2 text-right text-[#E8ECF2]">{fmtNum(t.entry)}</td>
                    <td className="py-2 px-2 text-right text-[#8C96A6]">
                      {fmtNum(t.stop_loss)} / {fmtNum(t.target)}
                    </td>
                    <td className={`py-2 px-2 text-right ${t.pnl_inr >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {t.status === 'PAPER_CLOSED' ? `${t.pnl_inr >= 0 ? '+' : ''}${fmtInr(t.pnl_inr)}` : '—'}
                    </td>
                    <td className="py-2 pl-2 text-right">
                      {t.status === 'PAPER_OPEN' ? (
                        <div className="flex items-center justify-end gap-1.5">
                          <input
                            type="number"
                            placeholder="Exit ₹"
                            value={closePrices[t.id] || ''}
                            onChange={(e) => setClosePrices((p) => ({ ...p, [t.id]: e.target.value }))}
                            className="w-24 rounded border border-[#2A3548] bg-[#0B0E14] px-2 py-1 text-right text-xs text-[#E8ECF2]"
                          />
                          <button
                            onClick={() => handleCloseTrade(t.id)}
                            className="rounded border border-[#2A3548] bg-[#161C27] px-2 py-1 font-sans text-xs text-[#E8ECF2] hover:border-[#3B82F6]"
                          >
                            Close
                          </button>
                        </div>
                      ) : (
                        <span className="font-sans text-[#8C96A6]">Closed @ {fmtNum(t.exit_price)}</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
