export type InstrumentId = 'NIFTY' | 'SENSEX';
export type TimeframeId = '1m' | '3m' | '5m' | '15m' | '1d';
export type DataModeId = 'auto' | 'mode_a' | 'mode_b' | 'mode_c';

export type PageId =
  | 'dashboard'
  | 'overview'
  | 'charts'
  | 'technical'
  | 'cepe'
  | 'planner'
  | 'sr'
  | 'risk'
  | 'backtest'
  | 'signals'
  | 'telegram'
  | 'status';

export interface CandleBar {
  t: number;
  time_ist: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface MarketMeta {
  instrument: InstrumentId;
  name: string;
  symbol: string;
  exchange: string;
  currency: string;
  timezone: string;
  timeframe: TimeframeId;
  range: string;
  mode: string;
  mode_label: string;
  data_source: string;
  is_live: boolean;
  is_simulated: boolean;
  is_stale: boolean;
  cached: boolean;
  data_timestamp_utc: string | null;
  data_timestamp_ist: string | null;
  latest_bar_ist: string | null;
  fetched_at_utc: string;
  fetched_at_ist: string;
  data_age_seconds: number | null;
  volume_available: boolean;
  nonzero_volume_bars: number;
  bar_count: number;
  last_price: number | null;
  prev_close: number | null;
  change: number | null;
  change_pct: number | null;
  day_high: number | null;
  day_low: number | null;
  lot_size_reference: number;
  notes: string[];
  fallback_reason?: string;
}

export interface SeriesPoint {
  t: number;
  value: number;
}

export interface SRLevel {
  price: number;
  touches: number;
  zone_low: number;
  zone_high: number;
  distance_pct: number;
}

export interface PivotSet {
  pp: number;
  r1: number;
  r2: number;
  r3: number;
  s1: number;
  s2: number;
  s3: number;
}

export interface IndicatorsData {
  available: boolean;
  bar_count: number;
  latest_price?: number;
  trend?: string;
  reason?: string;
  latest?: {
    ema20: number | null;
    ema50: number | null;
    ema200: number | null;
    rsi14: number | null;
    macd: number | null;
    macd_signal: number | null;
    macd_hist: number | null;
    atr14: number | null;
    atr_pct: number | null;
    atr_stop_1_5x: number | null;
    atr_stop_2x: number | null;
    vwap: number | null;
    vwap_available: boolean;
  };
  pivots?: {
    available: boolean;
    reference_session?: string;
    source_label?: string;
    prev_high?: number;
    prev_low?: number;
    prev_close?: number;
    standard?: PivotSet;
    fibonacci?: PivotSet;
  };
  support_resistance?: {
    available: boolean;
    supports: SRLevel[];
    resistances: SRLevel[];
    cluster_tolerance_pct?: number;
    reason?: string;
  };
  candlestick?: {
    latest_pattern: string;
    patterns: string[];
    candle_bias: string;
    body_pct: number;
    upper_wick: number;
    lower_wick: number;
    structure: string;
  };
  volume?: {
    available: boolean;
    status: string;
    latest: number | null;
    avg_20: number | null;
    ratio: number | null;
    note: string;
  };
  opening_range?: {
    session_date: string;
    high: number;
    low: number;
    midpoint: number;
    bars_used: number;
  } | null;
  series?: {
    ema20: SeriesPoint[];
    ema50: SeriesPoint[];
    ema200: SeriesPoint[];
    vwap: SeriesPoint[];
    rsi14: SeriesPoint[];
    macd: { t: number; macd: number; signal: number | null; hist: number | null }[];
  };
}

export interface AnalysisResult {
  instrument: string;
  symbol: string | null;
  timeframe: string | null;
  direction: 'BULLISH' | 'BEARISH' | 'WAIT';
  option_bias: 'CE' | 'PE' | 'NONE';
  status_summary: string;
  bullish_count?: number;
  bearish_count?: number;
  entry_zone: { low: number; high: number; ref: number } | null;
  target_1: number | null;
  target_2: number | null;
  target_3: number | null;
  stop_loss: number | null;
  risk_points: number | null;
  risk_reward: string | null;
  atr_multiplier?: number;
  supporting_conditions: string[];
  contradicting_conditions: string[];
  invalidation_conditions: string[];
  data_source: string;
  data_timestamp: string;
  data_age_seconds?: number | null;
  data_status: string;
  is_simulated: boolean;
  is_live: boolean;
  volume_available?: boolean;
  options_disclaimer: string;
  indicators: IndicatorsData;
}

export interface AnalysisPayload {
  ok: boolean;
  market: MarketMeta;
  bars: CandleBar[];
  analysis: AnalysisResult;
  signal_record?: { recorded: boolean; duplicate?: boolean } | null;
}

export interface OverviewItem {
  instrument: InstrumentId;
  name: string;
  symbol?: string;
  exchange?: string;
  last_price?: number | null;
  prev_close?: number | null;
  change?: number | null;
  change_pct?: number | null;
  day_high?: number | null;
  day_low?: number | null;
  bar_count?: number;
  mode?: string;
  mode_label?: string;
  data_source?: string;
  data_timestamp_ist?: string | null;
  latest_bar_ist?: string | null;
  data_age_seconds?: number | null;
  is_simulated?: boolean;
  is_stale?: boolean;
  is_live?: boolean;
  volume_available?: boolean;
  direction?: 'BULLISH' | 'BEARISH' | 'WAIT';
  option_bias?: 'CE' | 'PE' | 'NONE';
  rsi14?: number | null;
  atr14?: number | null;
  trend?: string;
  status_summary?: string;
  fallback_reason?: string;
  error?: string;
}

export interface OverviewPayload {
  ok: boolean;
  timestamp_ist: string;
  market_open: boolean;
  market_status_reason: string;
  instruments: OverviewItem[];
}

export interface SignalRecord {
  id: string;
  recorded_at_utc: string;
  recorded_at_ist: string;
  instrument: string;
  symbol: string;
  timeframe: string;
  direction: string;
  option_bias: string;
  entry_ref: number | null;
  stop_loss: number | null;
  target_1: number | null;
  target_2: number | null;
  target_3: number | null;
  risk_reward: string | null;
  data_source: string;
  data_timestamp: string;
  data_status: string;
  is_simulated: boolean;
  status_summary: string;
}

export interface PaperTrade {
  id: string;
  logged_at_ist: string;
  closed_at_ist?: string;
  instrument: string;
  side: string;
  quantity: number;
  entry: number;
  stop_loss: number;
  target: number;
  exit_price: number | null;
  status: string;
  pnl_inr: number;
  notes: string;
  is_simulated: boolean;
}

export interface RiskResult {
  ok: boolean;
  verdict: 'PASS' | 'BLOCK';
  instrument: string;
  side: string;
  paper_mode: boolean;
  manual_execution_only: boolean;
  capital: number;
  max_risk_pct: number;
  max_risk_inr: number;
  daily_loss_limit: number;
  daily_loss_used: number;
  entry: number;
  stop_loss: number;
  target: number;
  risk_per_unit: number;
  reward_per_unit: number;
  reward_risk_ratio: number;
  lot_size: number;
  lots: number;
  quantity: number;
  bound_by: string;
  notional_exposure: number;
  potential_loss_inr: number;
  potential_profit_inr: number;
  fingerprint: string;
  reasons: string[];
  warnings: string[];
}

export interface ExitPlanResult {
  ok: boolean;
  side: string;
  entry: number;
  stop_loss: number;
  stop_label: string;
  risk_points: number;
  risk_pct: number;
  target_1: number;
  target_2: number;
  target_3: number;
  target_r: number;
  flat_by_ist: string;
  note: string;
}

export interface BacktestTrade {
  trade_no: number;
  side: string;
  entry_time: string;
  exit_time: string;
  entry_price: number;
  exit_price: number;
  stop_loss: number;
  target: number;
  qty: number;
  exit_reason: string;
  gross_pnl_inr: number;
  costs_inr: number;
  net_pnl_inr: number;
  equity_after: number;
  setup: string;
}

export interface BacktestResult {
  ok: boolean;
  error?: string;
  instrument?: string;
  symbol?: string;
  timeframe?: string;
  range?: string;
  strategy?: string;
  data_source?: string;
  data_status?: string;
  is_simulated?: boolean;
  assumptions?: {
    starting_capital_inr: number;
    risk_per_trade_pct: number;
    atr_sl_multiplier: number;
    reward_risk_target: number;
    slippage_pct_per_side: number;
    round_trip_cost_inr: number;
    look_ahead_prevention: string;
  };
  stats?: {
    total_bars_tested: number;
    total_trades: number;
    winning_trades: number;
    losing_trades: number;
    win_rate_pct: number;
    net_pnl_inr: number;
    return_pct: number;
    ending_equity_inr: number;
    max_drawdown_inr: number;
    max_drawdown_pct: number;
    profit_factor: number | null;
    avg_win_inr: number;
    avg_loss_inr: number;
    total_costs_inr: number;
  };
  trades: BacktestTrade[];
  equity_curve: { t: number; time_ist: string; equity: number; drawdown_pct: number }[];
  disclaimer?: string;
}

export interface TelegramStatus {
  ok: boolean;
  configured: boolean;
  token_present: boolean;
  chat_id_present: boolean;
  chat_id_masked: string | null;
  preferences: {
    send_new_signals: boolean;
    send_invalidations: boolean;
    include_simulated_warnings: boolean;
  };
  sent_count: number;
  recent_events: { at_ist: string; event_type: string; ok: boolean; detail: string }[];
  setup_instructions: string[];
}

export interface SystemStatusPayload {
  ok: boolean;
  backend: string;
  timestamp_ist: string;
  market_open: boolean;
  market_status_reason: string;
  data_providers: {
    active_default_mode: string;
    live_provider_configured: boolean;
    providers: {
      id: string;
      name: string;
      mode: string;
      requires_api_key: boolean;
      cost: string;
      real_time: boolean;
      status: string;
      supported_instruments?: string[];
      supported_timeframes?: string[];
      last_success_utc?: string | null;
      last_error?: string | null;
      last_error_utc?: string | null;
      requests_this_session?: number;
      cache_ttl_seconds?: number;
      notes?: string;
    }[];
  };
  telegram: TelegramStatus;
  repository_modules: { module: string; status: string; note: string }[];
  free_tier_notes: string[];
}
