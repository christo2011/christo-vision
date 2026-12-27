import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Calculator,
  CandlestickChart as ChartIcon,
  Compass,
  History,
  Layers,
  LayoutDashboard,
  Menu,
  RefreshCw,
  Server,
  ShieldCheck,
  TrendingUp,
  X,
} from 'lucide-react';
import { api } from './api';
import { DataModeBanner } from './components/DataModeBanner';
import { ChartsView, DashboardView, MarketOverviewView } from './components/views/DashboardAndMarket';
import { CePeAnalysisView, SupportResistanceView, TechnicalAnalysisView } from './components/views/AnalysisViews';
import { EntryExitPlannerView, RiskCalculatorView } from './components/views/PlanningViews';
import { BacktestView, SignalHistoryView, SystemStatusView, TelegramAlertsView } from './components/views/HistoryAndOpsViews';
import type { AnalysisPayload, DataModeId, InstrumentId, OverviewPayload, PageId, TimeframeId } from './types';

const NAV_ITEMS: { id: PageId; label: string; group: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', group: 'Markets', icon: LayoutDashboard },
  { id: 'overview', label: 'Market Overview', group: 'Markets', icon: Activity },
  { id: 'charts', label: 'Charts', group: 'Markets', icon: ChartIcon },
  { id: 'technical', label: 'Technical Analysis', group: 'Analysis', icon: BarChart3 },
  { id: 'cepe', label: 'CE / PE Analysis', group: 'Analysis', icon: Compass },
  { id: 'sr', label: 'Support & Resistance', group: 'Analysis', icon: Layers },
  { id: 'planner', label: 'Entry & Exit Planner', group: 'Planning', icon: TrendingUp },
  { id: 'risk', label: 'Risk Calculator', group: 'Planning', icon: ShieldCheck },
  { id: 'backtest', label: 'Backtesting', group: 'Research', icon: Calculator },
  { id: 'signals', label: 'Signal History', group: 'Research', icon: History },
  { id: 'telegram', label: 'Telegram Alerts', group: 'System', icon: Bell },
  { id: 'status', label: 'Provider & Status', group: 'System', icon: Server },
];

const NAV_GROUPS = ['Markets', 'Analysis', 'Planning', 'Research', 'System'];
const TIMEFRAMES: TimeframeId[] = ['1m', '3m', '5m', '15m', '1d'];

export default function App() {
  const [page, setPage] = useState<PageId>('dashboard');
  const [mobileOpen, setMobileOpen] = useState(false);

  const [instrument, setInstrument] = useState<InstrumentId>('NIFTY');
  const [timeframe, setTimeframe] = useState<TimeframeId>('15m');
  const [mode, setMode] = useState<DataModeId>('auto');
  const [chartRange, setChartRange] = useState<string>('1mo');

  const [analysisData, setAnalysisData] = useState<AnalysisPayload | null>(null);
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const defaultRangeForTf = (tf: TimeframeId) => {
    if (tf === '1m' || tf === '3m') return '5d';
    if (tf === '5m') return '5d';
    if (tf === '15m') return '1mo';
    return '1y';
  };

  const fetchAll = useCallback(
    async (opts?: { force?: boolean; customRange?: string }) => {
      setLoading(true);
      setError(null);
      const useRange = opts?.customRange || chartRange;
      try {
        const [anRes, ovRes] = await Promise.all([
          api.getAnalysis(instrument, timeframe, mode, {
            range: useRange,
            force: opts?.force,
          }),
          api.getOverview(mode, timeframe, opts?.force),
        ]);
        setAnalysisData(anRes);
        setOverview(ovRes);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Unable to reach Python analysis backend.');
      } finally {
        setLoading(false);
      }
    },
    [instrument, timeframe, mode, chartRange]
  );

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const handleTimeframeChange = (tf: TimeframeId) => {
    setTimeframe(tf);
    setChartRange(defaultRangeForTf(tf));
  };

  const handleSaveSignal = async () => {
    setFeedback(null);
    try {
      const res = await api.recordSignal(instrument, timeframe, mode);
      if (res.recorded) {
        setFeedback('Signal saved to history.');
      } else if (res.duplicate) {
        setFeedback('Duplicate signal skipped (already recorded for this timestamp).');
      }
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : 'Could not record signal.');
    }
  };

  const handleSendTelegramSignal = async () => {
    setFeedback(null);
    try {
      const res = await api.sendTelegramSignal(instrument, timeframe, mode);
      setFeedback(res.message);
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : 'Telegram send failed.');
    }
  };

  const currentNav = NAV_ITEMS.find((n) => n.id === page) || NAV_ITEMS[0];

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col bg-[#0E121A]">
      <div className="flex h-14 items-center justify-between border-b border-[#1E2633] px-5">
        <button
          onClick={() => {
            setPage('dashboard');
            setMobileOpen(false);
          }}
          className="text-left text-sm font-bold tracking-wide text-[#E8ECF2] whitespace-nowrap"
        >
          CHRISTO ANALYSE
        </button>
        <button
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
          className="rounded p-1 text-[#8C96A6] hover:text-[#E8ECF2] lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4">
        {NAV_GROUPS.map((grp) => (
          <div key={grp} className="mb-5">
            <div className="mb-1.5 px-2.5 text-[11px] font-medium text-[#5D6778]">{grp}</div>
            <div className="space-y-0.5">
              {NAV_ITEMS.filter((item) => item.group === grp).map((item) => {
                const Icon = item.icon;
                const active = page === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setPage(item.id);
                      setMobileOpen(false);
                      setFeedback(null);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded px-2.5 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#1A2232] text-[#E8ECF2]'
                        : 'text-[#8C96A6] hover:bg-[#141A26] hover:text-[#E8ECF2]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-[#1E2633] px-5 py-3 text-[11px] text-[#5D6778]">
        Paper trading default · ₹0 public feed mode
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#0B0E14] text-[#E8ECF2]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 border-r border-[#1E2633] lg:block lg:sticky lg:top-0 lg:h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/70" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 w-64 max-w-[82vw] border-r border-[#1E2633] shadow-2xl">
            {renderSidebarContent()}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean single-row top header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-[#1E2633] bg-[#0B0E14]/95 px-4 backdrop-blur lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              aria-label="Open menu"
              onClick={() => setMobileOpen(true)}
              className="rounded border border-[#1E2633] p-1.5 text-[#8C96A6] hover:text-[#E8ECF2] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="truncate text-sm font-semibold text-[#E8ECF2]">{currentNav.label}</h1>
          </div>

          <button
            onClick={() => fetchAll({ force: true })}
            disabled={loading}
            className="flex items-center gap-2 rounded border border-[#2A3548] bg-[#161C27] px-3 py-1.5 text-xs font-medium text-[#E8ECF2] transition-colors hover:border-[#3B82F6] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Refreshing' : 'Refresh'}</span>
          </button>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-5 p-4 lg:p-6">
          {/* Workspace Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-0.5 rounded border border-[#1E2633] bg-[#11161F] p-0.5">
                {(['NIFTY', 'SENSEX'] as InstrumentId[]).map((id) => (
                  <button
                    key={id}
                    onClick={() => setInstrument(id)}
                    className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      instrument === id ? 'bg-[#2563EB] text-white' : 'text-[#8C96A6] hover:text-[#E8ECF2]'
                    }`}
                  >
                    {id === 'NIFTY' ? 'NIFTY 50' : 'SENSEX'}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-0.5 rounded border border-[#1E2633] bg-[#11161F] p-0.5">
                {TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    onClick={() => handleTimeframeChange(tf)}
                    className={`rounded px-2.5 py-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap ${
                      timeframe === tf ? 'bg-[#1E293B] text-[#E8ECF2]' : 'text-[#8C96A6] hover:text-[#E8ECF2]'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="data-mode" className="text-xs text-[#8C96A6] whitespace-nowrap">
                Data Mode
              </label>
              <select
                id="data-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as DataModeId)}
                className="rounded border border-[#2A3548] bg-[#11161F] px-3 py-1.5 text-xs text-[#E8ECF2] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="auto">Auto (Mode A → B fallback)</option>
                <option value="mode_a">Mode A: Public Historical</option>
                <option value="mode_b">Mode B: Simulated Sample</option>
                <option value="mode_c">Mode C: Unconfigured Live</option>
              </select>
            </div>
          </div>

          <DataModeBanner market={analysisData?.market || null} />

          {error && (
            <div className="rounded border border-rose-500/40 bg-rose-500/5 px-4 py-3 text-xs text-rose-300">
              {error}
            </div>
          )}

          {/* Active Page View */}
          {page === 'dashboard' && (
            <DashboardView
              data={analysisData}
              overview={overview}
              loading={loading}
              onNavigate={setPage}
              onSelectInstrument={setInstrument}
              onSaveSignal={handleSaveSignal}
              saveStatus={feedback}
            />
          )}
          {page === 'overview' && (
            <MarketOverviewView
              overview={overview}
              loading={loading}
              onSelectInstrument={setInstrument}
              onNavigate={setPage}
            />
          )}
          {page === 'charts' && (
            <ChartsView
              data={analysisData}
              timeframe={timeframe}
              selectedRange={chartRange}
              onRangeChange={(rng) => {
                setChartRange(rng);
                fetchAll({ customRange: rng });
              }}
            />
          )}
          {page === 'technical' && <TechnicalAnalysisView data={analysisData} />}
          {page === 'cepe' && (
            <CePeAnalysisView
              data={analysisData}
              onNavigate={setPage}
              onSaveSignal={handleSaveSignal}
              onSendTelegramSignal={handleSendTelegramSignal}
              feedback={feedback}
            />
          )}
          {page === 'sr' && <SupportResistanceView data={analysisData} />}
          {page === 'planner' && <EntryExitPlannerView data={analysisData} />}
          {page === 'risk' && <RiskCalculatorView data={analysisData} />}
          {page === 'backtest' && <BacktestView instrument={instrument} timeframe={timeframe} mode={mode} />}
          {page === 'signals' && <SignalHistoryView onSaveCurrent={handleSaveSignal} />}
          {page === 'telegram' && <TelegramAlertsView instrument={instrument} timeframe={timeframe} mode={mode} />}
          {page === 'status' && <SystemStatusView />}
        </main>

        <footer className="border-t border-[#1E2633] px-4 py-4 text-xs text-[#5D6778] lg:px-6">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2">
            <span>CHRISTO ANALYSE · Educational &amp; analytical tooling only — not financial advice.</span>
            <span>Paper trading default · No automated live order execution.</span>
          </div>
        </footer>
      </div>
    </div>
  );
}
