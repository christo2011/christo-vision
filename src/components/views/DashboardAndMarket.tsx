import { useState } from 'react';
import { CandlestickChart } from '../CandlestickChart';
import { directionTone, fmtAge, fmtInr, fmtNum, fmtTrend } from '../../format';
import type { AnalysisPayload, InstrumentId, OverviewPayload, PageId, TimeframeId } from '../../types';

interface DashboardProps {
  data: AnalysisPayload | null;
  overview: OverviewPayload | null;
  loading: boolean;
  onNavigate: (page: PageId) => void;
  onSelectInstrument: (inst: InstrumentId) => void;
  onSaveSignal: () => void;
  saveStatus: string | null;
}

export function DashboardView({
  data,
  overview,
  loading,
  onNavigate,
  onSelectInstrument,
  onSaveSignal,
  saveStatus,
}: DashboardProps) {
  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded border border-[#1E2633] bg-[#11161F]" />
          ))}
        </div>
        <div className="h-96 animate-pulse rounded border border-[#1E2633] bg-[#11161F]" />
      </div>
    );
  }

  const m = data?.market;
  const a = data?.analysis;
  const ind = a?.indicators?.latest;

  return (
    <div className="space-y-6">
      {/* Primary KPI row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded border border-[#1E2633] bg-[#11161F] p-4">
          <div className="text-xs text-[#8C96A6]">
            {m?.name || 'Index'} · {m?.timeframe?.toUpperCase()}
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#E8ECF2]">
            {fmtInr(m?.last_price)}
          </div>
          <div
            className={`mt-1 font-mono text-xs tabular-nums ${
              (m?.change ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {m?.change !== null && m?.change !== undefined
              ? `${m.change >= 0 ? '+' : ''}${fmtNum(m.change)} (${m.change_pct !== null ? `${m.change_pct >= 0 ? '+' : ''}${m.change_pct.toFixed(2)}%` : '—'})`
              : 'Unavailable'}
          </div>
        </div>

        <div className="rounded border border-[#1E2633] bg-[#11161F] p-4">
          <div className="text-xs text-[#8C96A6]">Scenario Direction</div>
          <div className={`mt-1.5 text-2xl font-semibold tracking-tight ${directionTone(a?.direction)}`}>
            {a?.direction || 'WAIT'}
          </div>
          <div className="mt-1 text-xs text-[#8C96A6]">
            Option bias: <span className={`font-semibold ${directionTone(a?.option_bias)}`}>{a?.option_bias || 'NONE'}</span>
            {a?.bullish_count !== undefined && a?.bearish_count !== undefined && (
              <span> · {a.bullish_count} bull / {a.bearish_count} bear</span>
            )}
          </div>
        </div>

        <div className="rounded border border-[#1E2633] bg-[#11161F] p-4">
          <div className="text-xs text-[#8C96A6]">Momentum &amp; Volatility</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#E8ECF2]">
            {ind?.rsi14 !== null && ind?.rsi14 !== undefined ? ind.rsi14.toFixed(1) : '—'}
          </div>
          <div className="mt-1 font-mono text-xs tabular-nums text-[#8C96A6]">
            RSI(14) · ATR(14): {fmtNum(ind?.atr14)}
          </div>
        </div>

        <div className="rounded border border-[#1E2633] bg-[#11161F] p-4">
          <div className="text-xs text-[#8C96A6]">Trend Structure</div>
          <div className="mt-1.5 text-lg font-semibold text-[#E8ECF2]">{fmtTrend(a?.indicators?.trend)}</div>
          <div className="mt-1 text-xs text-[#8C96A6]">
            {overview?.market_open ? 'NSE/BSE Regular Session Open' : overview?.market_status_reason || 'Market Status Checking'}
          </div>
        </div>
      </div>

      {/* Main split: Chart + Scenario Card */}
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
        <div className="flex flex-col rounded border border-[#1E2633] bg-[#11161F] p-4 lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#E8ECF2]">
                {m?.name} Candlestick Chart ({m?.timeframe})
              </h2>
              <p className="text-xs text-[#8C96A6]">
                {m?.bar_count ?? 0} candles · EMA 20 (blue) · EMA 50 (amber) · Entry/SL/Target lines
              </p>
            </div>
            <button
              onClick={() => onNavigate('charts')}
              className="rounded border border-[#2A3548] bg-[#161C27] px-3 py-1.5 text-xs font-medium text-[#E8ECF2] transition-colors hover:border-[#3B82F6] whitespace-nowrap shrink-0"
            >
              Expand Chart
            </button>
          </div>
          <CandlestickChart
            bars={data?.bars || []}
            analysis={a || null}
            height={380}
            showEma20
            showEma50
            showEma200={false}
            showScenarioLines
          />
        </div>

        <div className="flex flex-col justify-between rounded border border-[#1E2633] bg-[#11161F] p-4 lg:col-span-4">
          <div className="space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-[#E8ECF2]">Active Index Scenario</h2>
              <p className="mt-1 text-xs leading-relaxed text-[#8C96A6]">{a?.status_summary}</p>
            </div>

            <div className="divide-y divide-[#1E2633] border-y border-[#1E2633] text-xs">
              <div className="flex items-center justify-between py-2">
                <span className="text-[#8C96A6]">Direction</span>
                <span className={`font-semibold ${directionTone(a?.direction)}`}>{a?.direction || 'WAIT'}</span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-[#8C96A6]">Option Bias (Index)</span>
                <span className={`font-semibold ${directionTone(a?.option_bias)}`}>{a?.option_bias || 'NONE'}</span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-[#8C96A6]">Entry Zone</span>
                <span className="font-mono tabular-nums text-[#E8ECF2]">
                  {a?.entry_zone ? `${fmtNum(a.entry_zone.low)} – ${fmtNum(a.entry_zone.high)}` : 'No Trade'}
                </span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-[#8C96A6]">Stop-Loss</span>
                <span className="font-mono tabular-nums text-rose-400">{fmtNum(a?.stop_loss)}</span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-[#8C96A6]">Target 1 / 2 / 3</span>
                <span className="font-mono tabular-nums text-emerald-400">
                  {a?.target_1 ? `${fmtNum(a.target_1, 0)} / ${fmtNum(a.target_2, 0)} / ${fmtNum(a.target_3, 0)}` : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-[#8C96A6]">Risk-Reward (T2)</span>
                <span className="font-mono tabular-nums text-[#E8ECF2]">{a?.risk_reward || '—'}</span>
              </div>
            </div>

            {a?.is_simulated && (
              <p className="text-xs text-amber-300">
                Simulated demo data active. Do not treat these levels as live market signals.
              </p>
            )}
          </div>

          <div className="mt-4 space-y-2">
            <div className="flex gap-2">
              <button
                onClick={onSaveSignal}
                className="flex-1 rounded bg-[#2563EB] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8] whitespace-nowrap"
              >
                Log Signal
              </button>
              <button
                onClick={() => onNavigate('cepe')}
                className="flex-1 rounded border border-[#2A3548] bg-[#161C27] px-3 py-2 text-xs font-medium text-[#E8ECF2] transition-colors hover:border-[#3B82F6] whitespace-nowrap"
              >
                CE/PE Detail
              </button>
            </div>
            {saveStatus && <p className="text-xs text-[#8C96A6]">{saveStatus}</p>}
          </div>
        </div>
      </div>

      {/* Dual Index Quick Compare Table */}
      <div className="rounded border border-[#1E2633] bg-[#11161F] p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#E8ECF2]">Indian Index Watchlist</h2>
          <button
            onClick={() => onNavigate('overview')}
            className="text-xs text-[#60A5FA] hover:underline whitespace-nowrap"
          >
            Open Market Overview
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="border-b border-[#1E2633] text-[#8C96A6]">
              <tr>
                <th className="py-2 pr-4 font-medium">Instrument</th>
                <th className="py-2 px-3 text-right font-medium">Last</th>
                <th className="py-2 px-3 text-right font-medium">Change</th>
                <th className="py-2 px-3 text-right font-medium">RSI(14)</th>
                <th className="py-2 px-3 font-medium">Direction / Bias</th>
                <th className="py-2 px-3 font-medium">Data Mode</th>
                <th className="py-2 pl-3 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2633]">
              {(overview?.instruments || []).map((item) => (
                <tr key={item.instrument} className="hover:bg-[#161C27]/70">
                  <td className="py-2.5 pr-4">
                    <div className="font-medium text-[#E8ECF2]">{item.name}</div>
                    <div className="font-mono text-[11px] text-[#5D6778]">
                      {item.symbol} · {item.exchange}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#E8ECF2]">
                    {fmtInr(item.last_price)}
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                      (item.change ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {item.change_pct !== undefined && item.change_pct !== null
                      ? `${item.change_pct >= 0 ? '+' : ''}${item.change_pct.toFixed(2)}%`
                      : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#E8ECF2]">
                    {item.rsi14 !== undefined && item.rsi14 !== null ? item.rsi14.toFixed(1) : '—'}
                  </td>
                  <td className="py-2.5 px-3">
                    <span className={`font-semibold ${directionTone(item.direction)}`}>{item.direction || 'WAIT'}</span>
                    <span className="text-[#5D6778]"> · </span>
                    <span className={directionTone(item.option_bias)}>{item.option_bias || 'NONE'}</span>
                  </td>
                  <td className="py-2.5 px-3 text-[#8C96A6]">
                    {item.is_simulated ? 'Simulated Sample' : item.mode === 'MODE_C_LIVE_UNCONFIGURED' ? 'Unconfigured' : 'Public Historical'}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <button
                      onClick={() => {
                        onSelectInstrument(item.instrument);
                        onNavigate('cepe');
                      }}
                      className="text-xs font-medium text-[#60A5FA] hover:underline whitespace-nowrap"
                    >
                      Inspect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

interface OverviewProps {
  overview: OverviewPayload | null;
  loading: boolean;
  onSelectInstrument: (inst: InstrumentId) => void;
  onNavigate: (page: PageId) => void;
}

export function MarketOverviewView({ overview, loading, onSelectInstrument, onNavigate }: OverviewProps) {
  if (loading && !overview) {
    return <div className="h-64 animate-pulse rounded border border-[#1E2633] bg-[#11161F]" />;
  }

  return (
    <div className="space-y-6">
      <div className="rounded border border-[#1E2633] bg-[#11161F] p-5">
        <h2 className="text-base font-semibold text-[#E8ECF2]">Session Status</h2>
        <p className="mt-1 text-sm text-[#8C96A6]">
          {overview?.market_open ? 'Regular Trading Session Open' : overview?.market_status_reason} · Checked{' '}
          <span className="font-mono tabular-nums">{overview?.timestamp_ist}</span>
        </p>
        <p className="mt-2 text-xs text-[#5D6778]">
          NSE &amp; BSE regular equity index session runs Monday–Friday, 09:15 to 15:30 IST. Data shown below is fetched via
          the active adapter mode and is not a guaranteed real-time tick feed.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {(overview?.instruments || []).map((item) => (
          <div key={item.instrument} className="flex flex-col justify-between rounded border border-[#1E2633] bg-[#11161F] p-5">
            <div>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-lg font-semibold text-[#E8ECF2]">{item.name}</h3>
                  <div className="font-mono text-xs text-[#8C96A6]">
                    {item.symbol} · {item.exchange} · {item.bar_count ?? 0} bars
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-mono text-xl font-semibold tabular-nums text-[#E8ECF2]">{fmtInr(item.last_price)}</div>
                  <div
                    className={`font-mono text-xs tabular-nums ${
                      (item.change ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {item.change !== null && item.change !== undefined
                      ? `${item.change >= 0 ? '+' : ''}${fmtNum(item.change)} (${item.change_pct !== null && item.change_pct !== undefined ? `${item.change_pct >= 0 ? '+' : ''}${item.change_pct.toFixed(2)}%` : '—'})`
                      : '—'}
                  </div>
                </div>
              </div>

              <div className="mt-4 divide-y divide-[#1E2633] border-y border-[#1E2633] text-xs">
                <div className="flex justify-between py-2">
                  <span className="text-[#8C96A6]">Window High / Low</span>
                  <span className="font-mono tabular-nums text-[#E8ECF2]">
                    {fmtNum(item.day_high)} / {fmtNum(item.day_low)}
                  </span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#8C96A6]">Previous Close</span>
                  <span className="font-mono tabular-nums text-[#E8ECF2]">{fmtNum(item.prev_close)}</span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#8C96A6]">Trend &amp; RSI(14)</span>
                  <span className="font-mono tabular-nums text-[#E8ECF2]">
                    {fmtTrend(item.trend)} · {item.rsi14 !== undefined && item.rsi14 !== null ? item.rsi14.toFixed(1) : '—'}
                  </span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#8C96A6]">Volume Feed</span>
                  <span className={item.volume_available ? 'text-emerald-400' : 'text-amber-400'}>
                    {item.volume_available ? 'Available' : 'Unavailable (0 reported)'}
                  </span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#8C96A6]">Latest Bar &amp; Age</span>
                  <span className="font-mono tabular-nums text-[#8C96A6]">
                    {item.latest_bar_ist || '—'} · {fmtAge(item.data_age_seconds)}
                  </span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#8C96A6]">Scenario</span>
                  <span className={`font-semibold ${directionTone(item.direction)}`}>
                    {item.direction || 'WAIT'} / {item.option_bias || 'NONE'}
                  </span>
                </div>
              </div>

              <p className="mt-3 text-xs leading-relaxed text-[#8C96A6]">{item.status_summary || item.error}</p>
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <button
                onClick={() => {
                  onSelectInstrument(item.instrument);
                  onNavigate('charts');
                }}
                className="rounded bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] whitespace-nowrap"
              >
                Open Chart
              </button>
              <button
                onClick={() => {
                  onSelectInstrument(item.instrument);
                  onNavigate('technical');
                }}
                className="rounded border border-[#2A3548] bg-[#161C27] px-4 py-2 text-xs font-medium text-[#E8ECF2] hover:border-[#3B82F6] whitespace-nowrap"
              >
                Indicators
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface ChartsViewProps {
  data: AnalysisPayload | null;
  timeframe: TimeframeId;
  onRangeChange: (rng: string) => void;
  selectedRange: string;
}

export function ChartsView({ data, timeframe, onRangeChange, selectedRange }: ChartsViewProps) {
  const [showEma20, setShowEma20] = useState(true);
  const [showEma50, setShowEma50] = useState(true);
  const [showEma200, setShowEma200] = useState(true);
  const [showVwap, setShowVwap] = useState(false);
  const [showScenario, setShowScenario] = useState(true);
  const [showSr, setShowSr] = useState(true);

  const vwapAvailable = Boolean(data?.analysis?.indicators?.latest?.vwap_available);
  const ranges = timeframe === '1m' || timeframe === '3m' ? ['1d', '5d'] : timeframe === '1d' ? ['3mo', '6mo', '1y', '2y'] : ['5d', '1mo', '60d'];

  const toggleBtn = (active: boolean, label: string, onClick: () => void, disabled = false) => (
    <button
      disabled={disabled}
      onClick={onClick}
      className={`rounded border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
        disabled
          ? 'cursor-not-allowed border-[#1E2633] bg-[#0B0E14] text-[#5D6778]'
          : active
            ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-[#93C5FD]'
            : 'border-[#1E2633] bg-[#161C27] text-[#8C96A6] hover:text-[#E8ECF2]'
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#1E2633] bg-[#11161F] p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {toggleBtn(showEma20, 'EMA 20', () => setShowEma20((v) => !v))}
          {toggleBtn(showEma50, 'EMA 50', () => setShowEma50((v) => !v))}
          {toggleBtn(showEma200, 'EMA 200', () => setShowEma200((v) => !v))}
          {toggleBtn(showVwap && vwapAvailable, vwapAvailable ? 'VWAP' : 'VWAP (No Vol)', () => setShowVwap((v) => !v), !vwapAvailable)}
          {toggleBtn(showScenario, 'Entry / SL / Target', () => setShowScenario((v) => !v))}
          {toggleBtn(showSr, 'Support / Resistance', () => setShowSr((v) => !v))}
        </div>
        <div className="flex items-center gap-1 rounded border border-[#1E2633] bg-[#0B0E14] p-0.5">
          {ranges.map((rng) => (
            <button
              key={rng}
              onClick={() => onRangeChange(rng)}
              className={`rounded px-2.5 py-1 text-xs font-mono font-medium transition-colors whitespace-nowrap ${
                selectedRange === rng ? 'bg-[#1E293B] text-[#E8ECF2]' : 'text-[#8C96A6] hover:text-[#E8ECF2]'
              }`}
            >
              {rng}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded border border-[#1E2633] bg-[#11161F] p-4">
        <CandlestickChart
          bars={data?.bars || []}
          analysis={data?.analysis || null}
          height={520}
          showEma20={showEma20}
          showEma50={showEma50}
          showEma200={showEma200}
          showVwap={showVwap && vwapAvailable}
          showScenarioLines={showScenario}
          showSrLines={showSr}
        />
      </div>

      <div className="rounded border border-[#1E2633] bg-[#11161F] p-4">
        <h3 className="mb-2 text-xs font-semibold text-[#E8ECF2]">Recent Closed Candles</h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[540px] text-left font-mono text-xs tabular-nums">
            <thead className="border-b border-[#1E2633] text-[#8C96A6]">
              <tr>
                <th className="py-1.5 pr-4 font-sans font-medium">Timestamp (IST)</th>
                <th className="py-1.5 px-2 text-right font-sans font-medium">Open</th>
                <th className="py-1.5 px-2 text-right font-sans font-medium">High</th>
                <th className="py-1.5 px-2 text-right font-sans font-medium">Low</th>
                <th className="py-1.5 px-2 text-right font-sans font-medium">Close</th>
                <th className="py-1.5 pl-2 text-right font-sans font-medium">Volume</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2633]">
              {[...(data?.bars || [])].slice(-12).reverse().map((b) => (
                <tr key={b.t} className="hover:bg-[#161C27]/60">
                  <td className="py-1.5 pr-4 text-[#8C96A6]">{b.time_ist}</td>
                  <td className="py-1.5 px-2 text-right text-[#E8ECF2]">{fmtNum(b.o)}</td>
                  <td className="py-1.5 px-2 text-right text-[#E8ECF2]">{fmtNum(b.h)}</td>
                  <td className="py-1.5 px-2 text-right text-[#E8ECF2]">{fmtNum(b.l)}</td>
                  <td className={`py-1.5 px-2 text-right font-medium ${b.c >= b.o ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {fmtNum(b.c)}
                  </td>
                  <td className="py-1.5 pl-2 text-right text-[#8C96A6]">
                    {b.v > 0 ? b.v.toLocaleString('en-IN') : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
