import { directionTone, fmtInr, fmtNum, fmtTrend } from '../../format';
import type { AnalysisPayload, PageId } from '../../types';

interface Props {
  data: AnalysisPayload | null;
  onNavigate?: (page: PageId) => void;
  onSaveSignal?: () => void;
  onSendTelegramSignal?: () => void;
  feedback?: string | null;
}

export function TechnicalAnalysisView({ data }: Props) {
  const a = data?.analysis;
  const ind = a?.indicators;
  const lt = ind?.latest;

  if (!ind?.available || !lt) {
    return (
      <div className="rounded border border-[#1E2633] bg-[#11161F] p-6 text-sm text-[#8C96A6]">
        {ind?.reason || 'No indicator calculations available for the current data mode.'}
      </div>
    );
  }

  const rows = [
    { label: 'EMA 20', value: fmtNum(lt.ema20), note: ind.latest_price && lt.ema20 ? (ind.latest_price > lt.ema20 ? 'Price above EMA 20' : 'Price below EMA 20') : 'Insufficient history' },
    { label: 'EMA 50', value: fmtNum(lt.ema50), note: ind.latest_price && lt.ema50 ? (ind.latest_price > lt.ema50 ? 'Price above EMA 50' : 'Price below EMA 50') : 'Need ≥ 50 candles' },
    { label: 'EMA 200', value: fmtNum(lt.ema200), note: lt.ema200 ? (ind.latest_price && ind.latest_price > lt.ema200 ? 'Above macro 200 EMA' : 'Below macro 200 EMA') : 'Need ≥ 200 candles' },
    {
      label: 'RSI (14)',
      value: lt.rsi14 !== null ? lt.rsi14.toFixed(2) : '—',
      note: lt.rsi14 === null ? 'Insufficient data' : lt.rsi14 > 70 ? 'Overbought (>70)' : lt.rsi14 < 30 ? 'Oversold (<30)' : 'Neutral momentum zone',
    },
    {
      label: 'MACD (12, 26, 9)',
      value: lt.macd !== null ? `${lt.macd.toFixed(2)} / ${lt.macd_signal?.toFixed(2) ?? '—'}` : '—',
      note: lt.macd_hist !== null ? `Histogram: ${lt.macd_hist >= 0 ? '+' : ''}${lt.macd_hist.toFixed(2)}` : 'Need ≥ 35 candles',
    },
    {
      label: 'VWAP (Session)',
      value: lt.vwap_available ? fmtNum(lt.vwap) : 'Unavailable',
      note: lt.vwap_available ? 'Volume-weighted typical price' : 'Provider returned zero intraday index volume; not fabricated',
    },
    {
      label: 'ATR (14)',
      value: lt.atr14 !== null ? `${fmtNum(lt.atr14)} (${lt.atr_pct?.toFixed(2)}%)` : '—',
      note: lt.atr_stop_1_5x ? `1.5× ATR stop distance: ${fmtNum(lt.atr_stop_1_5x)} pts · 2× ATR: ${fmtNum(lt.atr_stop_2x)} pts` : 'Insufficient history',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded border border-[#1E2633] bg-[#11161F] p-5 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-[#E8ECF2]">Computed Indicators ({data?.market.name})</h2>
              <p className="text-xs text-[#8C96A6]">
                Calculated in Python from {ind.bar_count} completed {data?.market.timeframe} candles
              </p>
            </div>
            <div className="text-xs font-medium text-[#E8ECF2]">{fmtTrend(ind.trend)}</div>
          </div>

          <div className="divide-y divide-[#1E2633] border-y border-[#1E2633]">
            {rows.map((r) => (
              <div key={r.label} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs">
                <div>
                  <div className="font-medium text-[#E8ECF2]">{r.label}</div>
                  <div className="text-[#8C96A6]">{r.note}</div>
                </div>
                <div className="font-mono text-sm font-medium tabular-nums text-[#E8ECF2]">{r.value}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-6 lg:col-span-5">
          <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
            <h3 className="text-sm font-semibold text-[#E8ECF2]">Candlestick &amp; Market Structure</h3>
            <div className="mt-3 divide-y divide-[#1E2633] border-y border-[#1E2633] text-xs">
              <div className="flex justify-between py-2">
                <span className="text-[#8C96A6]">Latest Pattern</span>
                <span className="font-medium text-[#E8ECF2]">{ind.candlestick?.latest_pattern}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-[#8C96A6]">Candle Bias</span>
                <span className={`font-semibold ${directionTone(ind.candlestick?.candle_bias)}`}>
                  {ind.candlestick?.candle_bias}
                </span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-[#8C96A6]">Body % of Range</span>
                <span className="font-mono tabular-nums text-[#E8ECF2]">{ind.candlestick?.body_pct}%</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-[#8C96A6]">Upper / Lower Wick</span>
                <span className="font-mono tabular-nums text-[#E8ECF2]">
                  {fmtNum(ind.candlestick?.upper_wick)} / {fmtNum(ind.candlestick?.lower_wick)}
                </span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-[#8C96A6]">20-Bar Structure</span>
                <span className="text-right text-[#E8ECF2]">{ind.candlestick?.structure}</span>
              </div>
            </div>
          </div>

          <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
            <h3 className="text-sm font-semibold text-[#E8ECF2]">Volume Analysis</h3>
            <div className="mt-3 text-xs">
              <div className="flex justify-between border-b border-[#1E2633] pb-2">
                <span className="text-[#8C96A6]">Availability</span>
                <span className={ind.volume?.available ? 'font-medium text-emerald-400' : 'font-medium text-amber-400'}>
                  {ind.volume?.status}
                </span>
              </div>
              {ind.volume?.available && (
                <div className="mt-2 grid grid-cols-3 gap-2 font-mono tabular-nums">
                  <div>
                    <div className="font-sans text-[#8C96A6]">Latest</div>
                    <div className="text-[#E8ECF2]">{ind.volume.latest?.toLocaleString('en-IN') ?? '—'}</div>
                  </div>
                  <div>
                    <div className="font-sans text-[#8C96A6]">20-Bar Avg</div>
                    <div className="text-[#E8ECF2]">{ind.volume.avg_20?.toLocaleString('en-IN') ?? '—'}</div>
                  </div>
                  <div>
                    <div className="font-sans text-[#8C96A6]">Ratio</div>
                    <div className="text-[#E8ECF2]">{ind.volume.ratio ? `${ind.volume.ratio}x` : '—'}</div>
                  </div>
                </div>
              )}
              <p className="mt-3 leading-relaxed text-[#8C96A6]">{ind.volume?.note}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Supporting vs Contradicting conditions */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
          <h3 className="text-sm font-semibold text-emerald-400">
            Supporting Conditions ({a?.supporting_conditions.length ?? 0})
          </h3>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#C8D0DC]">
            {(a?.supporting_conditions || []).length === 0 ? (
              <li className="text-[#8C96A6]">No supporting conditions identified.</li>
            ) : (
              a?.supporting_conditions.map((c, i) => <li key={i}>• {c}</li>)
            )}
          </ul>
        </div>

        <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
          <h3 className="text-sm font-semibold text-rose-400">
            Contradicting Conditions ({a?.contradicting_conditions.length ?? 0})
          </h3>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#C8D0DC]">
            {(a?.contradicting_conditions || []).length === 0 ? (
              <li className="text-[#8C96A6]">No contradicting conditions identified.</li>
            ) : (
              a?.contradicting_conditions.map((c, i) => <li key={i}>• {c}</li>)
            )}
          </ul>
        </div>
      </div>
    </div>
  );
}

export function CePeAnalysisView({ data, onNavigate, onSaveSignal, onSendTelegramSignal, feedback }: Props) {
  const a = data?.analysis;

  if (!a) {
    return <div className="rounded border border-[#1E2633] bg-[#11161F] p-6 text-sm text-[#8C96A6]">No analysis loaded.</div>;
  }

  return (
    <div className="space-y-6">
      {/* Structured Scenario Sheet matching prompt specification */}
      <div className="rounded border border-[#1E2633] bg-[#11161F] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1E2633] pb-4">
          <div>
            <h2 className="text-lg font-semibold text-[#E8ECF2]">
              {a.instrument} · {a.timeframe} Scenario Report
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#8C96A6]">{a.status_summary}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {onSaveSignal && (
              <button
                onClick={onSaveSignal}
                className="rounded bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] whitespace-nowrap"
              >
                Save to Signal History
              </button>
            )}
            {onSendTelegramSignal && (
              <button
                onClick={onSendTelegramSignal}
                className="rounded border border-[#2A3548] bg-[#161C27] px-4 py-2 text-xs font-medium text-[#E8ECF2] hover:border-[#3B82F6] whitespace-nowrap"
              >
                Send to Telegram
              </button>
            )}
          </div>
        </div>
        {feedback && <p className="mt-3 text-xs text-sky-400">{feedback}</p>}

        <div className="mt-5 grid grid-cols-1 gap-x-8 gap-y-3 md:grid-cols-2">
          {[
            ['INSTRUMENT', `${a.instrument} (${a.symbol || '—'})`, 'text-[#E8ECF2]'],
            ['DIRECTION', a.direction, directionTone(a.direction)],
            ['OPTION BIAS', a.option_bias, directionTone(a.option_bias)],
            ['ENTRY OR ENTRY ZONE', a.entry_zone ? `${fmtInr(a.entry_zone.low)} – ${fmtInr(a.entry_zone.high)}` : 'WAIT / NO TRADE', 'text-[#E8ECF2]'],
            ['TARGET 1', a.target_1 ? fmtInr(a.target_1) : '—', 'text-emerald-400'],
            ['TARGET 2', a.target_2 ? fmtInr(a.target_2) : '—', 'text-emerald-400'],
            ['TARGET 3', a.target_3 ? fmtInr(a.target_3) : '—', 'text-emerald-400'],
            ['STOP-LOSS', a.stop_loss ? fmtInr(a.stop_loss) : '—', 'text-rose-400'],
            ['RISK-REWARD', a.risk_reward || '—', 'text-[#E8ECF2]'],
            ['DATA SOURCE', a.data_source, 'text-[#C8D0DC]'],
            ['DATA TIMESTAMP', a.data_timestamp, 'text-[#C8D0DC]'],
            ['DATA STATUS', a.data_status, a.is_simulated ? 'text-amber-400' : 'text-sky-400'],
          ].map(([k, v, cls]) => (
            <div key={k} className="flex items-baseline justify-between gap-4 border-b border-[#1E2633] py-2 text-xs">
              <span className="text-[#8C96A6] whitespace-nowrap">{k}</span>
              <span className={`text-right font-mono font-medium tabular-nums ${cls}`}>{v}</span>
            </div>
          ))}
        </div>

        <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
          <div>
            <h3 className="text-xs font-semibold text-[#E8ECF2]">Supporting Conditions</h3>
            <ul className="mt-2 space-y-1.5 text-xs text-[#C8D0DC]">
              {a.supporting_conditions.length > 0
                ? a.supporting_conditions.map((s, i) => <li key={i}>• {s}</li>)
                : <li className="text-[#8C96A6]">None — evidence insufficient.</li>}
            </ul>
          </div>
          <div>
            <h3 className="text-xs font-semibold text-[#E8ECF2]">Invalidation Conditions</h3>
            <ul className="mt-2 space-y-1.5 text-xs text-[#C8D0DC]">
              {a.invalidation_conditions.map((s, i) => (
                <li key={i}>• {s}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* Explicit Options Contract Boundary Warning */}
      <div className="rounded border border-amber-500/30 bg-amber-500/5 p-5 text-xs leading-relaxed text-amber-200">
        <div className="font-semibold text-amber-300">Index Direction vs. Option Contract Notice</div>
        <p className="mt-1.5">{a.options_disclaimer}</p>
        {onNavigate && (
          <button
            onClick={() => onNavigate('risk')}
            className="mt-3 rounded border border-amber-500/40 bg-[#11161F] px-3 py-1.5 font-medium text-amber-200 hover:bg-[#161C27]"
          >
            Enter Actual Option Quote in Risk Calculator
          </button>
        )}
      </div>
    </div>
  );
}

export function SupportResistanceView({ data }: Props) {
  const ind = data?.analysis?.indicators;
  const sr = ind?.support_resistance;
  const pv = ind?.pivots;
  const orr = ind?.opening_range;

  return (
    <div className="space-y-6">
      {/* Opening Range */}
      {orr && (
        <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
          <h2 className="text-sm font-semibold text-[#E8ECF2]">
            Opening Range Reference ({orr.session_date})
          </h2>
          <p className="mt-0.5 text-xs text-[#8C96A6]">
            Adapted from day-trader-skill/trader-entry using the first {orr.bars_used} candles of the IST session.
          </p>
          <div className="mt-4 grid grid-cols-3 gap-4 font-mono text-sm tabular-nums">
            <div>
              <div className="font-sans text-xs text-[#8C96A6]">Range High</div>
              <div className="mt-0.5 text-rose-400">{fmtInr(orr.high)}</div>
            </div>
            <div>
              <div className="font-sans text-xs text-[#8C96A6]">Midpoint</div>
              <div className="mt-0.5 text-[#E8ECF2]">{fmtInr(orr.midpoint)}</div>
            </div>
            <div>
              <div className="font-sans text-xs text-[#8C96A6]">Range Low</div>
              <div className="mt-0.5 text-emerald-400">{fmtInr(orr.low)}</div>
            </div>
          </div>
        </div>
      )}

      {/* Swing Support & Resistance Zones */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
          <h3 className="text-sm font-semibold text-rose-400">Resistance Zones (Above Price)</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left font-mono text-xs tabular-nums">
              <thead className="border-b border-[#1E2633] font-sans text-[#8C96A6]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Level</th>
                  <th className="py-2 px-2 font-medium">Zone</th>
                  <th className="py-2 px-2 text-right font-medium">Touches</th>
                  <th className="py-2 pl-2 text-right font-medium">Dist %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2633]">
                {sr?.resistances?.length ? (
                  sr.resistances.map((lv, i) => (
                    <tr key={i}>
                      <td className="py-2 pr-3 font-medium text-rose-400">{fmtNum(lv.price)}</td>
                      <td className="py-2 px-2 text-[#8C96A6]">
                        {fmtNum(lv.zone_low)}–{fmtNum(lv.zone_high)}
                      </td>
                      <td className="py-2 px-2 text-right text-[#E8ECF2]">{lv.touches}</td>
                      <td className="py-2 pl-2 text-right text-[#8C96A6]">+{lv.distance_pct.toFixed(2)}%</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="py-4 font-sans text-[#8C96A6]">
                      No clustered resistance levels found in current window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
          <h3 className="text-sm font-semibold text-emerald-400">Support Zones (Below Price)</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left font-mono text-xs tabular-nums">
              <thead className="border-b border-[#1E2633] font-sans text-[#8C96A6]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Level</th>
                  <th className="py-2 px-2 font-medium">Zone</th>
                  <th className="py-2 px-2 text-right font-medium">Touches</th>
                  <th className="py-2 pl-2 text-right font-medium">Dist %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2633]">
                {sr?.supports?.length ? (
                  sr.supports.map((lv, i) => (
                    <tr key={i}>
                      <td className="py-2 pr-3 font-medium text-emerald-400">{fmtNum(lv.price)}</td>
                      <td className="py-2 px-2 text-[#8C96A6]">
                        {fmtNum(lv.zone_low)}–{fmtNum(lv.zone_high)}
                      </td>
                      <td className="py-2 px-2 text-right text-[#E8ECF2]">{lv.touches}</td>
                      <td className="py-2 pl-2 text-right text-[#8C96A6]">{lv.distance_pct.toFixed(2)}%</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="py-4 font-sans text-[#8C96A6]">
                      No clustered support levels found in current window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Pivot Points */}
      <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
        <h3 className="text-sm font-semibold text-[#E8ECF2]">Pivot Points</h3>
        <p className="mt-0.5 text-xs text-[#8C96A6]">
          {pv?.source_label || 'Insufficient session data'} · H {fmtNum(pv?.prev_high)} · L {fmtNum(pv?.prev_low)} · C{' '}
          {fmtNum(pv?.prev_close)}
        </p>
        {pv?.available && pv.standard && pv.fibonacci && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[480px] text-left font-mono text-xs tabular-nums">
              <thead className="border-b border-[#1E2633] font-sans text-[#8C96A6]">
                <tr>
                  <th className="py-2 pr-4 font-medium">Method</th>
                  <th className="py-2 px-2 text-right font-medium text-emerald-400">S3</th>
                  <th className="py-2 px-2 text-right font-medium text-emerald-400">S2</th>
                  <th className="py-2 px-2 text-right font-medium text-emerald-400">S1</th>
                  <th className="py-2 px-2 text-right font-medium text-[#E8ECF2]">PP</th>
                  <th className="py-2 px-2 text-right font-medium text-rose-400">R1</th>
                  <th className="py-2 px-2 text-right font-medium text-rose-400">R2</th>
                  <th className="py-2 pl-2 text-right font-medium text-rose-400">R3</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2633]">
                <tr>
                  <td className="py-2.5 pr-4 font-sans text-[#E8ECF2]">Classic Standard</td>
                  <td className="py-2.5 px-2 text-right">{fmtNum(pv.standard.s3)}</td>
                  <td className="py-2.5 px-2 text-right">{fmtNum(pv.standard.s2)}</td>
                  <td className="py-2.5 px-2 text-right">{fmtNum(pv.standard.s1)}</td>
                  <td className="py-2.5 px-2 text-right font-semibold text-[#E8ECF2]">{fmtNum(pv.standard.pp)}</td>
                  <td className="py-2.5 px-2 text-right">{fmtNum(pv.standard.r1)}</td>
                  <td className="py-2.5 px-2 text-right">{fmtNum(pv.standard.r2)}</td>
                  <td className="py-2.5 pl-2 text-right">{fmtNum(pv.standard.r3)}</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-sans text-[#E8ECF2]">Fibonacci</td>
                  <td className="py-2.5 px-2 text-right">{fmtNum(pv.fibonacci.s3)}</td>
                  <td className="py-2.5 px-2 text-right">{fmtNum(pv.fibonacci.s2)}</td>
                  <td className="py-2.5 px-2 text-right">{fmtNum(pv.fibonacci.s1)}</td>
                  <td className="py-2.5 px-2 text-right font-semibold text-[#E8ECF2]">{fmtNum(pv.fibonacci.pp)}</td>
                  <td className="py-2.5 px-2 text-right">{fmtNum(pv.fibonacci.r1)}</td>
                  <td className="py-2.5 px-2 text-right">{fmtNum(pv.fibonacci.r2)}</td>
                  <td className="py-2.5 pl-2 text-right">{fmtNum(pv.fibonacci.r3)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
