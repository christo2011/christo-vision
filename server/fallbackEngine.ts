import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Request, Response } from 'express';

const IST_OFFSET_SEC = 5 * 3600 + 30 * 60;
const UA = 'Mozilla/5.0 (compatible; CHRISTO-ANALYSE/1.0)';
const HOSTS = ['query2', 'query1'] as const;
const CACHE_TTL_MS = 60_000;
const MIN_BARS_REQUIRED = 35;

const INDIA_HOLIDAYS_2026: Record<string, string> = {
  '2026-01-26': 'Republic Day',
  '2026-03-03': 'Holi',
  '2026-03-26': 'Shri Ram Navami',
  '2026-03-31': 'Shri Mahavir Jayanti',
  '2026-04-03': 'Good Friday',
  '2026-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2026-05-01': 'Maharashtra Day',
  '2026-05-28': 'Bakri Id',
  '2026-06-26': 'Muharram',
  '2026-09-14': 'Ganesh Chaturthi',
  '2026-10-02': 'Mahatma Gandhi Jayanti',
  '2026-10-20': 'Dussehra',
  '2026-11-10': 'Diwali Balipratipada',
  '2026-11-24': 'Prakash Gurpurb Sri Guru Nanak Dev',
  '2026-12-25': 'Christmas',
};

interface InstrumentCfg {
  id: 'NIFTY' | 'SENSEX';
  name: string;
  symbol: string;
  exchange: string;
  lot_size_reference: number;
  sample_base: number;
  sample_step_pct: number;
}

const INSTRUMENTS: Record<'NIFTY' | 'SENSEX', InstrumentCfg> = {
  NIFTY: {
    id: 'NIFTY',
    name: 'NIFTY 50',
    symbol: '^NSEI',
    exchange: 'NSE',
    lot_size_reference: 75,
    sample_base: 25250.0,
    sample_step_pct: 0.0014,
  },
  SENSEX: {
    id: 'SENSEX',
    name: 'SENSEX',
    symbol: '^BSESN',
    exchange: 'BSE',
    lot_size_reference: 20,
    sample_base: 82150.0,
    sample_step_pct: 0.0013,
  },
};

const TIMEFRAME_CFG: Record<
  string,
  { seconds: number; yahooInterval: string; defaultRange: string; resampled: boolean }
> = {
  '1m': { seconds: 60, yahooInterval: '1m', defaultRange: '5d', resampled: false },
  '3m': { seconds: 180, yahooInterval: '1m', defaultRange: '5d', resampled: true },
  '5m': { seconds: 300, yahooInterval: '5m', defaultRange: '5d', resampled: false },
  '15m': { seconds: 900, yahooInterval: '15m', defaultRange: '1mo', resampled: false },
  '1d': { seconds: 86400, yahooInterval: '1d', defaultRange: '1y', resampled: false },
};

const VALID_RANGES = new Set(['1d', '5d', '1mo', '60d', '3mo', '6mo', '1y', '2y']);

interface Bar {
  t: number;
  time_ist: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

interface MarketPayload {
  instrument: string;
  name: string;
  symbol: string;
  exchange: string;
  currency: string;
  timezone: string;
  timeframe: string;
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
  bars: Bar[];
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toIstDateObj(unixSec: number): Date {
  return new Date((unixSec + IST_OFFSET_SEC) * 1000);
}

function tsToIstStr(unixSec: number): string {
  const d = toIstDateObj(unixSec);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} IST`;
}

function tsToIstDate(unixSec: number): string {
  const d = toIstDateObj(unixSec);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function isoUtc(d = new Date()): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function isoIst(d = new Date()): string {
  const ist = new Date(d.getTime() + IST_OFFSET_SEC * 1000);
  return `${ist.getUTCFullYear()}-${pad2(ist.getUTCMonth() + 1)}-${pad2(ist.getUTCDate())} ${pad2(ist.getUTCHours())}:${pad2(ist.getUTCMinutes())}:${pad2(ist.getUTCSeconds())} IST`;
}

function isMarketOpen(now = new Date()): { open: boolean; reason: string } {
  const ist = new Date(now.getTime() + IST_OFFSET_SEC * 1000);
  const dow = ist.getUTCDay();
  const dateStr = `${ist.getUTCFullYear()}-${pad2(ist.getUTCMonth() + 1)}-${pad2(ist.getUTCDate())}`;
  if (dow === 0 || dow === 6) return { open: false, reason: 'Weekend' };
  const hol = INDIA_HOLIDAYS_2026[dateStr];
  if (hol) return { open: false, reason: `Exchange holiday: ${hol}` };
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  if (mins < 9 * 60 + 15) return { open: false, reason: 'Pre-open (NSE/BSE regular session opens 09:15 IST)' };
  if (mins >= 15 * 60 + 30) return { open: false, reason: 'After market close (regular session closed 15:30 IST)' };
  return { open: true, reason: 'Regular session open (09:15 - 15:30 IST)' };
}

function normalizeInstrument(raw?: string): 'NIFTY' | 'SENSEX' {
  const k = (raw || 'NIFTY').trim().toUpperCase();
  if (['NIFTY', 'NIFTY50', 'NIFTY 50', '^NSEI'].includes(k)) return 'NIFTY';
  if (['SENSEX', 'BSESN', '^BSESN'].includes(k)) return 'SENSEX';
  throw new Error(`Unsupported instrument '${raw}'. Supported: NIFTY, SENSEX.`);
}

function normalizeTimeframe(raw?: string): string {
  const tf = (raw || '15m').trim().toLowerCase();
  if (!TIMEFRAME_CFG[tf]) {
    throw new Error(`Unsupported timeframe '${raw}'. Supported: ${Object.keys(TIMEFRAME_CFG).join(', ')}.`);
  }
  return tf;
}

function resampleBars(bars: Bar[], targetSeconds: number): Bar[] {
  if (!bars.length) return [];
  const buckets = new Map<number, Bar[]>();
  for (const b of [...bars].sort((a, z) => a.t - z.t)) {
    const bt = Math.floor(b.t / targetSeconds) * targetSeconds;
    const arr = buckets.get(bt) || [];
    arr.push(b);
    buckets.set(bt, arr);
  }
  const out: Bar[] = [];
  for (const bt of [...buckets.keys()].sort((a, z) => a - z)) {
    const grp = buckets.get(bt)!;
    out.push({
      t: bt,
      time_ist: tsToIstStr(bt),
      o: round2(grp[0].o),
      h: round2(Math.max(...grp.map((x) => x.h))),
      l: round2(Math.min(...grp.map((x) => x.l))),
      c: round2(grp[grp.length - 1].c),
      v: grp.reduce((s, x) => s + (x.v || 0), 0),
    });
  }
  return out;
}

// ---------- Data Provider State ----------
const yahooCache = new Map<string, { at: number; data: MarketPayload }>();
const yahooState = {
  lastSuccessUtc: null as string | null,
  lastError: null as string | null,
  lastErrorUtc: null as string | null,
  requests: 0,
};

async function yahooGet(urlPath: string): Promise<string> {
  let lastErr = 'No response';
  for (const host of HOSTS) {
    const url = `https://${host}.finance.yahoo.com${urlPath}`;
    for (const attempt of [0, 1]) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      try {
        const resp = await fetch(url, {
          headers: { 'User-Agent': UA, Accept: 'application/json' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (resp.ok) return await resp.text();
        lastErr = `HTTP ${resp.status}`;
        if (resp.status === 429 && attempt === 0) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        if (resp.status === 429 || resp.status >= 500) break;
        throw new Error(`Yahoo Finance returned HTTP ${resp.status}`);
      } catch (e) {
        clearTimeout(timer);
        lastErr = e instanceof Error ? e.message : 'Network error';
        break;
      }
    }
  }
  throw new Error(`Yahoo Finance unavailable (${lastErr}).`);
}

async function fetchYahoo(instId: 'NIFTY' | 'SENSEX', timeframe: string, rng?: string, force = false): Promise<MarketPayload> {
  const inst = INSTRUMENTS[instId];
  const tfCfg = TIMEFRAME_CFG[timeframe];
  let chosenRange = rng && VALID_RANGES.has(rng) ? rng : tfCfg.defaultRange;
  if (tfCfg.yahooInterval === '1m' && chosenRange !== '1d' && chosenRange !== '5d') chosenRange = '5d';
  if ((tfCfg.yahooInterval === '5m' || tfCfg.yahooInterval === '15m') && ['3mo', '6mo', '1y', '2y'].includes(chosenRange)) {
    chosenRange = '60d';
  }

  const key = `${instId}:${timeframe}:${chosenRange}`;
  if (!force) {
    const hit = yahooCache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return { ...hit.data, cached: true };
    }
  }

  const urlPath = `/v8/finance/chart/${encodeURIComponent(inst.symbol)}?range=${chosenRange}&interval=${tfCfg.yahooInterval}`;
  yahooState.requests += 1;
  try {
    const raw = await yahooGet(urlPath);
    const doc = JSON.parse(raw);
    const res = doc?.chart?.result?.[0];
    if (!res) {
      const desc = doc?.chart?.error?.description || 'No chart result returned';
      throw new Error(`No data for ${inst.symbol}: ${desc}`);
    }
    const meta = res.meta || {};
    const timestamps: (number | null)[] = res.timestamp || [];
    const q = res.indicators?.quote?.[0] || {};
    const seen = new Set<number>();
    let bars: Bar[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const t = timestamps[i];
      const c = q.close?.[i];
      if (t == null || c == null || !Number.isFinite(c) || c <= 0) continue;
      const ti = Math.floor(t);
      if (seen.has(ti)) continue;
      const o = Number.isFinite(q.open?.[i]) ? Number(q.open[i]) : Number(c);
      const hRaw = Number.isFinite(q.high?.[i]) ? Number(q.high[i]) : Number(c);
      const lRaw = Number.isFinite(q.low?.[i]) ? Number(q.low[i]) : Number(c);
      const v = Math.max(0, Math.floor(Number(q.volume?.[i] || 0)));
      seen.add(ti);
      bars.push({
        t: ti,
        time_ist: tsToIstStr(ti),
        o: round2(o),
        h: round2(Math.max(hRaw, o, Number(c))),
        l: round2(Math.min(lRaw, o, Number(c))),
        c: round2(Number(c)),
        v,
      });
    }
    if (tfCfg.resampled && bars.length) bars = resampleBars(bars, tfCfg.seconds);
    bars.sort((a, z) => a.t - z.t);
    if (!bars.length) throw new Error(`Provider returned zero valid candles for ${inst.symbol} (${timeframe}).`);

    const nonzeroVol = bars.filter((b) => b.v > 0).length;
    const volumeAvailable = nonzeroVol > Math.max(1, Math.floor(bars.length * 0.1));
    const dataTs = Number(meta.regularMarketTime || bars[bars.length - 1].t);
    const ageSec = Math.max(0, Math.floor(Date.now() / 1000) - dataTs);
    const lastClose = bars[bars.length - 1].c;
    const refPrev =
      timeframe === '1d' && bars.length >= 2
        ? bars[bars.length - 2].c
        : Number(meta.chartPreviousClose || meta.previousClose || bars[0].o);
    const change = round2(lastClose - refPrev);
    const changePct = refPrev ? round2((change / refPrev) * 100) : 0;
    const recent = bars.slice(-Math.min(bars.length, 75));
    const notes = [
      'Unofficial Yahoo Finance public historical chart feed (no API key required).',
      'Data may be delayed or rate-limited; not a guaranteed real-time tick feed.',
    ];
    if (tfCfg.resampled) notes.push('3m candles resampled from public 1m Yahoo Finance bars.');
    if (!volumeAvailable) {
      notes.push('Intraday index volume is reported as 0 by Yahoo Finance; VWAP and volume filters are disabled honestly.');
    }
    const now = new Date();
    const payload: MarketPayload = {
      instrument: inst.id,
      name: inst.name,
      symbol: inst.symbol,
      exchange: meta.exchangeName || inst.exchange,
      currency: meta.currency || 'INR',
      timezone: meta.exchangeTimezoneName || 'Asia/Kolkata',
      timeframe,
      range: chosenRange,
      mode: 'MODE_A_PUBLIC_HISTORICAL',
      mode_label: 'PUBLIC HISTORICAL DATA (DELAYED / UNOFFICIAL)',
      data_source: 'Yahoo Finance (Public Chart JSON)',
      is_live: false,
      is_simulated: false,
      is_stale: ageSec > 900,
      cached: false,
      data_timestamp_utc: isoUtc(new Date(dataTs * 1000)),
      data_timestamp_ist: isoIst(new Date(dataTs * 1000)),
      latest_bar_ist: bars[bars.length - 1].time_ist,
      fetched_at_utc: isoUtc(now),
      fetched_at_ist: isoIst(now),
      data_age_seconds: ageSec,
      volume_available: volumeAvailable,
      nonzero_volume_bars: nonzeroVol,
      bar_count: bars.length,
      last_price: round2(lastClose),
      prev_close: round2(refPrev),
      change,
      change_pct: changePct,
      day_high: round2(Math.max(...recent.map((b) => b.h))),
      day_low: round2(Math.min(...recent.map((b) => b.l))),
      lot_size_reference: inst.lot_size_reference,
      notes,
      bars,
    };
    yahooState.lastSuccessUtc = isoUtc(now);
    yahooState.lastError = null;
    yahooCache.set(key, { at: Date.now(), data: payload });
    return payload;
  } catch (e) {
    yahooState.lastError = e instanceof Error ? e.message : String(e);
    yahooState.lastErrorUtc = isoUtc();
    throw e;
  }
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function gauss(rand: () => number, mean = 0, std = 1): number {
  const u1 = Math.max(1e-7, rand());
  const u2 = rand();
  return mean + std * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function fetchSample(instId: 'NIFTY' | 'SENSEX', timeframe: string, rng?: string): MarketPayload {
  const inst = INSTRUMENTS[instId];
  const tfCfg = TIMEFRAME_CFG[timeframe];
  const chosenRange = rng && VALID_RANGES.has(rng) ? rng : tfCfg.defaultRange;
  const count = timeframe === '1d' ? 220 : 240;
  const seed = [...`${instId}:${timeframe}`].reduce((a, c) => (a * 31 + c.charCodeAt(0)) & 0xffff, 17);
  const rand = seededRand(seed);
  const volScale = inst.sample_step_pct * (timeframe === '1d' ? 1.8 : 1.0);
  const endUtcSec = Math.floor(Date.UTC(2026, 11, 18, 9, 45, 0) / 1000); // 15:15 IST

  const bars: Bar[] = [];
  let price = inst.sample_base * 0.985;
  for (let i = 0; i < count; i++) {
    const t = endUtcSec - (count - 1 - i) * tfCfg.seconds;
    const drift = 0.00028 * Math.sin(i / 18) + 0.00012;
    const o = price;
    const c = Math.max(100, o * (1 + drift + gauss(rand, 0, volScale)));
    const h = Math.max(o, c) + Math.abs(gauss(rand, 0, volScale * 0.6)) * o;
    const l = Math.min(o, c) - Math.abs(gauss(rand, 0, volScale * 0.6)) * o;
    const v = Math.floor(Math.max(1000, gauss(rand, 85000, 22000)));
    bars.push({ t, time_ist: tsToIstStr(t), o: round2(o), h: round2(h), l: round2(l), c: round2(c), v });
    price = c;
  }
  const now = new Date();
  const lastClose = bars[bars.length - 1].c;
  const prevClose = bars.length >= 2 ? bars[bars.length - 2].c : bars[0].o;
  const change = round2(lastClose - prevClose);
  const recent = bars.slice(-75);
  return {
    instrument: inst.id,
    name: inst.name,
    symbol: `SIM:${inst.id}`,
    exchange: inst.exchange,
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    timeframe,
    range: chosenRange,
    mode: 'MODE_B_SIMULATED_SAMPLE',
    mode_label: 'SIMULATED SAMPLE DATA (NOT LIVE)',
    data_source: 'Simulated Sample Dataset (Demo Only)',
    is_live: false,
    is_simulated: true,
    is_stale: true,
    cached: false,
    data_timestamp_utc: isoUtc(new Date(bars[bars.length - 1].t * 1000)),
    data_timestamp_ist: isoIst(new Date(bars[bars.length - 1].t * 1000)),
    latest_bar_ist: bars[bars.length - 1].time_ist,
    fetched_at_utc: isoUtc(now),
    fetched_at_ist: isoIst(now),
    data_age_seconds: Math.max(0, Math.floor(Date.now() / 1000) - bars[bars.length - 1].t),
    volume_available: true,
    nonzero_volume_bars: bars.length,
    bar_count: bars.length,
    last_price: lastClose,
    prev_close: prevClose,
    change,
    change_pct: prevClose ? round2((change / prevClose) * 100) : 0,
    day_high: round2(Math.max(...recent.map((b) => b.h))),
    day_low: round2(Math.min(...recent.map((b) => b.l))),
    lot_size_reference: inst.lot_size_reference,
    notes: [
      'SIMULATED SAMPLE DATA — synthetic candles generated deterministically for UI and calculation testing.',
      'Do NOT use these prices or signals for real trading decisions.',
    ],
    bars,
  };
}

function fetchUnconfiguredLive(instId: 'NIFTY' | 'SENSEX', timeframe: string, rng?: string): MarketPayload {
  const inst = INSTRUMENTS[instId];
  const now = new Date();
  return {
    instrument: inst.id,
    name: inst.name,
    symbol: inst.symbol,
    exchange: inst.exchange,
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    timeframe,
    range: rng || TIMEFRAME_CFG[timeframe].defaultRange,
    mode: 'MODE_C_LIVE_UNCONFIGURED',
    mode_label: 'LIVE PROVIDER NOT CONFIGURED',
    data_source: 'Authorised Real-Time Provider (Not Configured)',
    is_live: false,
    is_simulated: false,
    is_stale: true,
    cached: false,
    data_timestamp_utc: null,
    data_timestamp_ist: null,
    latest_bar_ist: null,
    fetched_at_utc: isoUtc(now),
    fetched_at_ist: isoIst(now),
    data_age_seconds: null,
    volume_available: false,
    nonzero_volume_bars: 0,
    bar_count: 0,
    last_price: null,
    prev_close: null,
    change: null,
    change_pct: null,
    day_high: null,
    day_low: null,
    lot_size_reference: inst.lot_size_reference,
    notes: [
      'No real-time market-data source or broker API key is connected.',
      'Switch to Mode A (Public Historical Data) for delayed historical analysis or Mode B for simulated demo testing.',
    ],
    bars: [],
  };
}

async function getCandles(
  instrument?: string,
  timeframe?: string,
  rng?: string,
  mode?: string,
  force = false
): Promise<MarketPayload> {
  const instId = normalizeInstrument(instrument);
  const tf = normalizeTimeframe(timeframe);
  const m = (mode || 'auto').trim().toLowerCase();
  if (m === 'mode_c' || m === 'live' || m === 'broker') return fetchUnconfiguredLive(instId, tf, rng);
  if (m === 'mode_b' || m === 'sample' || m === 'demo' || m === 'simulated') return fetchSample(instId, tf, rng);
  try {
    return await fetchYahoo(instId, tf, rng, force);
  } catch (err) {
    if (m === 'mode_a') throw err;
    const sample = fetchSample(instId, tf, rng);
    const msg = err instanceof Error ? err.message : String(err);
    sample.fallback_reason = msg;
    sample.notes.unshift(`Public provider failed (${msg}). Showing clearly labelled SIMULATED SAMPLE DATA (MODE B).`);
    return sample;
  }
}

// ---------- Technical Indicators ----------
function emaSeries(values: number[], period: number): (number | null)[] {
  const n = values.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (n < period || period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < n; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function rsiSeries(closes: number[], period = 14): (number | null)[] {
  const n = closes.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (n <= period) return out;
  let gSum = 0;
  let lSum = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    gSum += Math.max(d, 0);
    lSum += Math.max(-d, 0);
  }
  let ag = gSum / period;
  let al = lSum / period;
  const rsi = (g: number, l: number) => (l === 0 ? (g > 0 ? 100 : 50) : 100 - 100 / (1 + g / l));
  out[period] = rsi(ag, al);
  for (let i = period + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (period - 1) + Math.max(d, 0)) / period;
    al = (al * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = rsi(ag, al);
  }
  return out;
}

function macdSeries(closes: number[], fast = 12, slow = 26, signal = 9) {
  const n = closes.length;
  const ef = emaSeries(closes, fast);
  const es = emaSeries(closes, slow);
  const macdLine: (number | null)[] = new Array(n).fill(null);
  const validVals: number[] = [];
  const validIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    if (ef[i] != null && es[i] != null) {
      const v = ef[i]! - es[i]!;
      macdLine[i] = v;
      validVals.push(v);
      validIdx.push(i);
    }
  }
  const sigCompact = emaSeries(validVals, signal);
  const signalLine: (number | null)[] = new Array(n).fill(null);
  const hist: (number | null)[] = new Array(n).fill(null);
  for (let p = 0; p < validIdx.length; p++) {
    const s = sigCompact[p];
    if (s != null) {
      const idx = validIdx[p];
      signalLine[idx] = s;
      hist[idx] = macdLine[idx]! - s;
    }
  }
  return { macdLine, signalLine, hist };
}

function atrSeries(bars: Bar[], period = 14): (number | null)[] {
  const n = bars.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (n < period) return out;
  const trs: number[] = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (i === 0) trs.push(b.h - b.l);
    else {
      const pc = bars[i - 1].c;
      trs.push(Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc)));
    }
  }
  let sum = 0;
  for (let i = 0; i < period; i++) sum += trs[i];
  let prev = sum / period;
  out[period - 1] = prev;
  for (let i = period; i < n; i++) {
    prev = (prev * (period - 1) + trs[i]) / period;
    out[i] = prev;
  }
  return out;
}

function computeVwap(bars: Bar[]): { series: (number | null)[]; ok: boolean } {
  const totVol = bars.reduce((s, b) => s + (b.v || 0), 0);
  if (totVol <= 0) return { series: new Array(bars.length).fill(null), ok: false };
  const out: (number | null)[] = [];
  let curDate = '';
  let cumPv = 0;
  let cumV = 0;
  for (const b of bars) {
    const d = tsToIstDate(b.t);
    if (d !== curDate) {
      curDate = d;
      cumPv = 0;
      cumV = 0;
    }
    const tp = (b.h + b.l + b.c) / 3;
    cumPv += tp * b.v;
    cumV += b.v;
    out.push(cumV > 0 ? cumPv / cumV : null);
  }
  return { series: out, ok: true };
}

function computeAllIndicators(bars: Bar[], volumeAvailable: boolean) {
  const n = bars.length;
  if (!n) return { available: false, bar_count: 0, reason: 'No candles provided.' };
  const closes = bars.map((b) => b.c);
  const ema20 = emaSeries(closes, 20);
  const ema50 = emaSeries(closes, 50);
  const ema200 = emaSeries(closes, 200);
  const rsi14 = rsiSeries(closes, 14);
  const { macdLine, signalLine, hist } = macdSeries(closes, 12, 26, 9);
  const atr14 = atrSeries(bars, 14);
  const vwapRes = volumeAvailable ? computeVwap(bars) : { series: new Array(n).fill(null), ok: false };

  const lastC = closes[n - 1];
  const e20 = ema20[n - 1];
  const e50 = ema50[n - 1];
  const e200 = ema200[n - 1];
  const r14 = rsi14[n - 1];
  const ml = macdLine[n - 1];
  const ms = signalLine[n - 1];
  const mh = hist[n - 1];
  const a14 = atr14[n - 1];
  const vw = vwapRes.series[n - 1];

  let trend = 'INSUFFICIENT_DATA';
  if (e20 != null && e50 != null) {
    if (e200 != null) {
      if (lastC > e20 && e20 > e50 && e50 > e200) trend = 'STRONG_UPTREND';
      else if (lastC < e20 && e20 < e50 && e50 < e200) trend = 'STRONG_DOWNTREND';
      else if (lastC > e50 && e20 > e50) trend = 'BULLISH_BIAS';
      else if (lastC < e50 && e20 < e50) trend = 'BEARISH_BIAS';
      else trend = 'SIDEWAYS_MIXED';
    } else {
      if (lastC > e20 && e20 > e50) trend = 'BULLISH_BIAS';
      else if (lastC < e20 && e20 < e50) trend = 'BEARISH_BIAS';
      else trend = 'SIDEWAYS_MIXED';
    }
  }

  // Pivots
  const byDay = new Map<string, Bar[]>();
  for (const b of bars) {
    const d = tsToIstDate(b.t);
    const arr = byDay.get(d) || [];
    arr.push(b);
    byDay.set(d, arr);
  }
  const days = [...byDay.keys()].sort();
  const refDay = days.length >= 2 ? days[days.length - 2] : days[days.length - 1];
  const refBars = byDay.get(refDay)!;
  const ph = Math.max(...refBars.map((b) => b.h));
  const pl = Math.min(...refBars.map((b) => b.l));
  const pc = refBars[refBars.length - 1].c;
  const pp = (ph + pl + pc) / 3;
  const rng = ph - pl;
  const pivots = {
    available: true,
    reference_session: refDay,
    source_label: days.length >= 2 ? `Previous session (${refDay})` : `Current window range (${refDay}; prior session unavailable)`,
    prev_high: round2(ph),
    prev_low: round2(pl),
    prev_close: round2(pc),
    standard: {
      pp: round2(pp),
      r1: round2(2 * pp - pl),
      r2: round2(pp + rng),
      r3: round2(ph + 2 * (pp - pl)),
      s1: round2(2 * pp - ph),
      s2: round2(pp - rng),
      s3: round2(pl - 2 * (ph - pp)),
    },
    fibonacci: {
      pp: round2(pp),
      r1: round2(pp + 0.382 * rng),
      r2: round2(pp + 0.618 * rng),
      r3: round2(pp + rng),
      s1: round2(pp - 0.382 * rng),
      s2: round2(pp - 0.618 * rng),
      s3: round2(pp - rng),
    },
  };

  // Support & Resistance clustering
  const win = 3;
  const rawLevels: number[] = [];
  for (let i = win; i < n - win; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - win; j <= i + win; j++) {
      if (j === i) continue;
      if (bars[i].h < bars[j].h) isHigh = false;
      if (bars[i].l > bars[j].l) isLow = false;
    }
    if (isHigh) rawLevels.push(bars[i].h);
    if (isLow) rawLevels.push(bars[i].l);
  }
  const tol = lastC * 0.002;
  const sortedLv = rawLevels.sort((a, z) => a - z);
  const clusters: number[][] = [];
  for (const lv of sortedLv) {
    if (!clusters.length) clusters.push([lv]);
    else {
      const cur = clusters[clusters.length - 1];
      const avg = cur.reduce((s, x) => s + x, 0) / cur.length;
      if (Math.abs(lv - avg) <= tol) cur.push(lv);
      else clusters.push([lv]);
    }
  }
  const allLv = clusters.map((cl) => {
    const avg = cl.reduce((s, x) => s + x, 0) / cl.length;
    return {
      price: round2(avg),
      touches: cl.length,
      zone_low: round2(Math.min(...cl)),
      zone_high: round2(Math.max(...cl)),
      distance_pct: round2(((avg - lastC) / lastC) * 100),
    };
  });
  const sr = {
    available: n >= win * 2 + 3,
    supports: allLv.filter((x) => x.price < lastC).sort((a, z) => Math.abs(lastC - a.price) - Math.abs(lastC - z.price)).slice(0, 4),
    resistances: allLv.filter((x) => x.price >= lastC).sort((a, z) => Math.abs(a.price - lastC) - Math.abs(z.price - lastC)).slice(0, 4),
    cluster_tolerance_pct: 0.2,
  };

  // Candlestick structure
  const lb = bars[n - 1];
  const cRng = Math.max(lb.h - lb.l, 1e-6);
  const body = Math.abs(lb.c - lb.o);
  const uw = lb.h - Math.max(lb.o, lb.c);
  const lw = Math.min(lb.o, lb.c) - lb.l;
  const bodyPct = (body / cRng) * 100;
  const patterns: string[] = [];
  let cBias = 'NEUTRAL';
  if (bodyPct <= 12) patterns.push('Doji (Indecision)');
  else if (lw >= body * 2 && uw <= body * 0.6) {
    patterns.push('Hammer / Lower-Wick Rejection');
    cBias = 'BULLISH';
  } else if (uw >= body * 2 && lw <= body * 0.6) {
    patterns.push('Shooting Star / Upper-Wick Rejection');
    cBias = 'BEARISH';
  } else if (bodyPct >= 70) {
    patterns.push(lb.c > lb.o ? 'Strong Bullish Marubozu-like Candle' : 'Strong Bearish Marubozu-like Candle');
    cBias = lb.c > lb.o ? 'BULLISH' : 'BEARISH';
  }
  if (n >= 2) {
    const pv = bars[n - 2];
    if (lb.c > lb.o && pv.c < pv.o && lb.c >= pv.o && lb.o <= pv.c) {
      patterns.push('Bullish Engulfing');
      cBias = 'BULLISH';
    } else if (lb.c < lb.o && pv.c > pv.o && lb.o >= pv.c && lb.c <= pv.o) {
      patterns.push('Bearish Engulfing');
      cBias = 'BEARISH';
    }
    if (lb.h <= pv.h && lb.l >= pv.l) patterns.push('Inside Bar (Compression)');
  }
  if (!patterns.length) {
    patterns.push(lb.c > lb.o ? 'Bullish Body' : lb.c < lb.o ? 'Bearish Body' : 'Flat Candle');
    cBias = lb.c > lb.o ? 'BULLISH' : lb.c < lb.o ? 'BEARISH' : 'NEUTRAL';
  }
  let structure = 'INSUFFICIENT_DATA';
  if (n >= 20) {
    const f = bars.slice(-20, -10);
    const s = bars.slice(-10);
    const hh = Math.max(...s.map((x) => x.h)) > Math.max(...f.map((x) => x.h));
    const hl = Math.min(...s.map((x) => x.l)) > Math.min(...f.map((x) => x.l));
    const lh = Math.max(...s.map((x) => x.h)) < Math.max(...f.map((x) => x.h));
    const ll = Math.min(...s.map((x) => x.l)) < Math.min(...f.map((x) => x.l));
    structure = hh && hl ? 'Higher Highs & Higher Lows (Uptrend)' : lh && ll ? 'Lower Highs & Lower Lows (Downtrend)' : 'Range / Mixed Structure';
  }

  // Volume
  let volume: Record<string, unknown>;
  if (!volumeAvailable) {
    volume = {
      available: false,
      status: 'UNAVAILABLE',
      latest: null,
      avg_20: null,
      ratio: null,
      note: 'Provider reports zero/missing volume for intraday index candles. Daily timeframe or authorised futures/broker feed required for volume confirmation.',
    };
  } else if (n < 20) {
    volume = { available: true, status: 'INSUFFICIENT_HISTORY', latest: lb.v, avg_20: null, ratio: null, note: 'Fewer than 20 candles available.' };
  } else {
    const prev20 = bars.slice(-21, -1);
    const avg20 = prev20.reduce((s, x) => s + x.v, 0) / Math.max(1, prev20.length);
    const ratio = avg20 > 0 ? round2(lb.v / avg20) : null;
    volume = {
      available: true,
      status: 'VALID',
      latest: lb.v,
      avg_20: Math.round(avg20),
      ratio,
      note:
        ratio && ratio >= 1.2
          ? `Above average (${ratio.toFixed(2)}x 20-bar mean)`
          : ratio && ratio <= 0.8
            ? `Below average (${ratio.toFixed(2)}x 20-bar mean)`
            : ratio
              ? `Normal volume (${ratio.toFixed(2)}x 20-bar mean)`
              : 'Zero average volume',
    };
  }

  // Opening range
  const lastDay = days[days.length - 1];
  const dayBars = byDay.get(lastDay) || [];
  const orBars = dayBars.slice(0, 3);
  const orHigh = orBars.length ? Math.max(...orBars.map((b) => b.h)) : null;
  const orLow = orBars.length ? Math.min(...orBars.map((b) => b.l)) : null;
  const opening_range =
    orBars.length && orHigh != null && orLow != null
      ? {
          session_date: lastDay,
          high: round2(orHigh),
          low: round2(orLow),
          midpoint: round2((orHigh + orLow) / 2),
          bars_used: orBars.length,
        }
      : null;

  return {
    available: true,
    bar_count: n,
    latest_price: round2(lastC),
    trend,
    latest: {
      ema20: e20 != null ? round2(e20) : null,
      ema50: e50 != null ? round2(e50) : null,
      ema200: e200 != null ? round2(e200) : null,
      rsi14: r14 != null ? round2(r14) : null,
      macd: ml != null ? round4(ml) : null,
      macd_signal: ms != null ? round4(ms) : null,
      macd_hist: mh != null ? round4(mh) : null,
      atr14: a14 != null ? round2(a14) : null,
      atr_pct: a14 != null && lastC ? Math.round((a14 / lastC) * 100000) / 1000 : null,
      atr_stop_1_5x: a14 != null ? round2(a14 * 1.5) : null,
      atr_stop_2x: a14 != null ? round2(a14 * 2) : null,
      vwap: vw != null && vwapRes.ok ? round2(vw) : null,
      vwap_available: vwapRes.ok,
    },
    pivots,
    support_resistance: sr,
    candlestick: {
      latest_pattern: patterns[0],
      patterns,
      candle_bias: cBias,
      body_pct: Math.round(bodyPct * 10) / 10,
      upper_wick: round2(uw),
      lower_wick: round2(lw),
      structure,
    },
    volume,
    opening_range,
    series: {
      ema20: ema20.map((v, i) => (v != null ? { t: bars[i].t, value: round2(v) } : null)).filter(Boolean),
      ema50: ema50.map((v, i) => (v != null ? { t: bars[i].t, value: round2(v) } : null)).filter(Boolean),
      ema200: ema200.map((v, i) => (v != null ? { t: bars[i].t, value: round2(v) } : null)).filter(Boolean),
      vwap: vwapRes.series.map((v, i) => (v != null ? { t: bars[i].t, value: round2(v) } : null)).filter(Boolean),
      rsi14: rsi14.map((v, i) => (v != null ? { t: bars[i].t, value: round2(v) } : null)).filter(Boolean),
      macd: macdLine
        .map((v, i) =>
          v != null
            ? {
                t: bars[i].t,
                macd: Math.round(v * 1000) / 1000,
                signal: signalLine[i] != null ? Math.round(signalLine[i]! * 1000) / 1000 : null,
                hist: hist[i] != null ? Math.round(hist[i]! * 1000) / 1000 : null,
              }
            : null
        )
        .filter(Boolean),
    },
  };
}

function buildAnalysis(md: MarketPayload, minRr = 1.5, atrMult = 1.5) {
  const bars = md.bars || [];
  if (md.mode === 'MODE_C_LIVE_UNCONFIGURED' || bars.length === 0) {
    return {
      instrument: md.name,
      symbol: md.symbol,
      timeframe: md.timeframe,
      direction: 'WAIT',
      option_bias: 'NONE',
      status_summary: 'Live provider not configured — no trade scenario generated.',
      entry_zone: null,
      target_1: null,
      target_2: null,
      target_3: null,
      stop_loss: null,
      risk_points: null,
      risk_reward: null,
      supporting_conditions: [],
      contradicting_conditions: ['No real-time market-data feed is connected (MODE C).'],
      invalidation_conditions: ['Connect an authorised provider or switch to Mode A (Public Historical) / Mode B (Simulated Demo).'],
      data_source: md.data_source,
      data_timestamp: md.data_timestamp_ist || 'Unavailable',
      data_status: md.mode_label,
      is_simulated: false,
      is_live: false,
      options_disclaimer: 'Index-level analysis only. No option strikes, expiries, or premiums are invented.',
      indicators: { available: false, bar_count: 0 },
    };
  }

  const ind = computeAllIndicators(bars, md.volume_available) as any;
  if (bars.length < MIN_BARS_REQUIRED || !ind.latest || ind.latest.ema20 == null || ind.latest.rsi14 == null || ind.latest.atr14 == null) {
    return {
      instrument: md.name,
      symbol: md.symbol,
      timeframe: md.timeframe,
      direction: 'WAIT',
      option_bias: 'NONE',
      status_summary: `Insufficient candle history (${bars.length} bars; minimum ${MIN_BARS_REQUIRED} required).`,
      entry_zone: null,
      target_1: null,
      target_2: null,
      target_3: null,
      stop_loss: null,
      risk_points: null,
      risk_reward: null,
      supporting_conditions: [],
      contradicting_conditions: [`Only ${bars.length} closed candles available.`],
      invalidation_conditions: ['Load a wider historical range before evaluating setups.'],
      data_source: md.data_source,
      data_timestamp: md.data_timestamp_ist || 'Unavailable',
      data_status: md.mode_label,
      is_simulated: md.is_simulated,
      is_live: false,
      options_disclaimer: 'Index-level analysis only. No option strikes, expiries, or premiums are invented.',
      indicators: ind,
    };
  }

  const lt = ind.latest;
  const price = bars[bars.length - 1].c;
  const atr = Number(lt.atr14);
  const bull: string[] = [];
  const bear: string[] = [];

  if (price > lt.ema20) bull.push(`Close ₹${price.toLocaleString('en-IN')} is above EMA 20 (₹${lt.ema20.toLocaleString('en-IN')})`);
  else bear.push(`Close ₹${price.toLocaleString('en-IN')} is below EMA 20 (₹${lt.ema20.toLocaleString('en-IN')})`);

  if (lt.ema50 != null) {
    if (lt.ema20 > lt.ema50) bull.push(`EMA 20 (₹${lt.ema20.toLocaleString('en-IN')}) is above EMA 50 (₹${lt.ema50.toLocaleString('en-IN')})`);
    else bear.push(`EMA 20 (₹${lt.ema20.toLocaleString('en-IN')}) is below EMA 50 (₹${lt.ema50.toLocaleString('en-IN')})`);
  }
  if (lt.ema200 != null) {
    if (price > lt.ema200) bull.push(`Close is above EMA 200 (₹${lt.ema200.toLocaleString('en-IN')})`);
    else bear.push(`Close is below EMA 200 (₹${lt.ema200.toLocaleString('en-IN')})`);
  }
  if (lt.rsi14 >= 52 && lt.rsi14 <= 72) bull.push(`RSI(14) at ${lt.rsi14.toFixed(1)} supports bullish momentum`);
  else if (lt.rsi14 >= 28 && lt.rsi14 <= 48) bear.push(`RSI(14) at ${lt.rsi14.toFixed(1)} supports bearish momentum`);
  else if (lt.rsi14 > 72) bear.push(`RSI(14) at ${lt.rsi14.toFixed(1)} is overbought — exhaustion risk`);
  else if (lt.rsi14 < 28) bull.push(`RSI(14) at ${lt.rsi14.toFixed(1)} is oversold — bounce risk`);

  if (lt.macd != null && lt.macd_signal != null && lt.macd_hist != null) {
    if (lt.macd_hist > 0 && lt.macd > lt.macd_signal) bull.push(`MACD (${lt.macd.toFixed(2)}) above signal (${lt.macd_signal.toFixed(2)})`);
    else if (lt.macd_hist < 0 && lt.macd < lt.macd_signal) bear.push(`MACD (${lt.macd.toFixed(2)}) below signal (${lt.macd_signal.toFixed(2)})`);
  }
  if (lt.vwap != null) {
    if (price > lt.vwap) bull.push(`Price holds above VWAP (₹${lt.vwap.toLocaleString('en-IN')})`);
    else bear.push(`Price holds below VWAP (₹${lt.vwap.toLocaleString('en-IN')})`);
  }
  if (ind.opening_range) {
    if (price > ind.opening_range.high) bull.push(`Closed above opening range high (₹${ind.opening_range.high.toLocaleString('en-IN')})`);
    else if (price < ind.opening_range.low) bear.push(`Closed below opening range low (₹${ind.opening_range.low.toLocaleString('en-IN')})`);
  }
  if (ind.candlestick?.candle_bias === 'BULLISH') bull.push(`Latest candle: ${ind.candlestick.latest_pattern}`);
  else if (ind.candlestick?.candle_bias === 'BEARISH') bear.push(`Latest candle: ${ind.candlestick.latest_pattern}`);

  const bCnt = bull.length;
  const sCnt = bear.length;
  const band = Math.max(price * 0.0005, atr * 0.2);

  let direction: 'BULLISH' | 'BEARISH' | 'WAIT' = 'WAIT';
  let optionBias: 'CE' | 'PE' | 'NONE' = 'NONE';
  let entryZone = null;
  let stopLoss: number | null = null;
  let t1: number | null = null;
  let t2: number | null = null;
  let t3: number | null = null;
  let riskPts: number | null = null;
  let rrStr: string | null = null;
  let supporting = bCnt >= sCnt ? bull : bear;
  let contradicting = bCnt >= sCnt ? bear : bull;
  let invalidation: string[] = [
    'Wait for a completed candle close with clear EMA + momentum alignment (>=2 condition margin).',
    `RSI currently ${lt.rsi14.toFixed(1)}; avoid chasing extremes.`,
  ];
  let statusSummary = `Mixed or insufficient edge (${bCnt} bullish vs ${sCnt} bearish conditions). Returning WAIT / NO TRADE.`;

  if (bCnt >= 4 && bCnt - sCnt >= 2 && lt.rsi14 <= 76) {
    direction = 'BULLISH';
    optionBias = 'CE';
    supporting = bull;
    contradicting = bear;
    entryZone = { low: round2(price - band), high: round2(price + band), ref: round2(price) };
    let slRaw = price - atr * atrMult;
    const nearS = ind.support_resistance?.supports?.[0]?.price;
    if (nearS && price - nearS > 0.001 * price && price - nearS < atr * 2.5) slRaw = Math.min(slRaw, nearS - atr * 0.25);
    stopLoss = round2(slRaw);
    riskPts = round2(price - stopLoss);
    if (riskPts >= price * 0.0005) {
      t1 = round2(price + riskPts * Math.max(1.0, minRr - 0.5));
      t2 = round2(price + riskPts * Math.max(1.5, minRr));
      t3 = round2(price + riskPts * Math.max(2.5, minRr + 1.0));
      rrStr = `1 : ${((t2 - price) / riskPts).toFixed(2)}`;
    }
    invalidation = [
      `Completed ${md.timeframe} candle close below stop-loss ₹${stopLoss.toLocaleString('en-IN')}`,
      `EMA 20 rolling below EMA 50`,
      'Loss of opening-range midpoint on closing basis',
    ];
    statusSummary = `Bullish index alignment (${bCnt} supporting vs ${sCnt} contradicting). Index-level potential CE bias — verify live option-chain quotes before trading.`;
  } else if (sCnt >= 4 && sCnt - bCnt >= 2 && lt.rsi14 >= 24) {
    direction = 'BEARISH';
    optionBias = 'PE';
    supporting = bear;
    contradicting = bull;
    entryZone = { low: round2(price - band), high: round2(price + band), ref: round2(price) };
    let slRaw = price + atr * atrMult;
    const nearR = ind.support_resistance?.resistances?.[0]?.price;
    if (nearR && nearR - price > 0.001 * price && nearR - price < atr * 2.5) slRaw = Math.max(slRaw, nearR + atr * 0.25);
    stopLoss = round2(slRaw);
    riskPts = round2(stopLoss - price);
    if (riskPts >= price * 0.0005) {
      t1 = round2(price - riskPts * Math.max(1.0, minRr - 0.5));
      t2 = round2(price - riskPts * Math.max(1.5, minRr));
      t3 = round2(price - riskPts * Math.max(2.5, minRr + 1.0));
      rrStr = `1 : ${((price - t2) / riskPts).toFixed(2)}`;
    }
    invalidation = [
      `Completed ${md.timeframe} candle close above stop-loss ₹${stopLoss.toLocaleString('en-IN')}`,
      `EMA 20 reclaiming above EMA 50`,
      'Reclaim of opening-range midpoint on closing basis',
    ];
    statusSummary = `Bearish index alignment (${sCnt} supporting vs ${bCnt} contradicting). Index-level potential PE bias — verify live option-chain quotes before trading.`;
  }

  const dataStatus = md.is_simulated
    ? 'SIMULATED SAMPLE DATA (NOT LIVE)'
    : md.is_stale
      ? 'PUBLIC HISTORICAL (STALE / MARKET CLOSED OR DELAYED)'
      : 'PUBLIC HISTORICAL (DELAYED / UNOFFICIAL)';

  return {
    instrument: md.name,
    symbol: md.symbol,
    timeframe: md.timeframe,
    direction,
    option_bias: optionBias,
    status_summary: statusSummary,
    bullish_count: bCnt,
    bearish_count: sCnt,
    entry_zone: entryZone,
    target_1: t1,
    target_2: t2,
    target_3: t3,
    stop_loss: stopLoss,
    risk_points: riskPts,
    risk_reward: rrStr,
    atr_multiplier: atrMult,
    supporting_conditions: supporting,
    contradicting_conditions: contradicting,
    invalidation_conditions: invalidation,
    data_source: md.data_source,
    data_timestamp: md.data_timestamp_ist || 'Unavailable',
    data_age_seconds: md.data_age_seconds,
    data_status: dataStatus,
    is_simulated: md.is_simulated,
    is_live: false,
    volume_available: md.volume_available,
    options_disclaimer:
      'Index direction alone does not guarantee option contract price movement (theta decay, implied volatility, delta, and bid-ask spread apply). No option strikes, expiry dates, or premiums are fabricated here.',
    indicators: ind,
  };
}

// ---------- Risk & Exit Planner ----------
function calcRisk(params: Record<string, any>) {
  const num = (v: any, name: string) => {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`${name} must be a valid finite number`);
    return n;
  };
  const capital = num(params.capital ?? 100000, 'capital');
  const maxRiskPct = num(params.max_risk_pct ?? 1, 'max_risk_pct');
  const dailyLossLimit = num(params.daily_loss_limit ?? 3000, 'daily_loss_limit');
  const dailyLossUsed = num(params.daily_loss_used ?? 0, 'daily_loss_used');
  const maxTrades = Math.floor(num(params.max_trades_per_day ?? 3, 'max_trades_per_day'));
  const tradesToday = Math.floor(num(params.trades_today ?? 0, 'trades_today'));
  const minRr = num(params.min_reward_risk ?? 1.5, 'min_reward_risk');
  const side = String(params.side || 'BUY').toUpperCase();
  const entry = num(params.entry, 'entry');
  const stop = num(params.stop_loss, 'stop_loss');
  const target = num(params.target, 'target');
  const lotSize = Math.max(1, Math.floor(num(params.lot_size ?? 1, 'lot_size')));
  const instrument = String(params.instrument || 'NIFTY').toUpperCase();

  if (capital <= 0 || entry <= 0 || stop <= 0 || target <= 0) throw new Error('capital, entry, stop_loss, and target must be positive');
  if (maxRiskPct <= 0 || maxRiskPct > 10) throw new Error('max_risk_pct must be between 0.01% and 10%');
  if (side !== 'BUY' && side !== 'SELL') throw new Error('side must be BUY or SELL');

  const reasons: string[] = [];
  const warnings: string[] = [];
  let riskPerUnit = 0;
  let rewardPerUnit = 0;

  if (side === 'BUY') {
    if (stop >= entry) reasons.push(`Stop-loss ₹${round2(stop)} must be below entry ₹${round2(entry)} for a BUY position.`);
    if (target <= entry) reasons.push(`Target ₹${round2(target)} must be above entry ₹${round2(entry)} for a BUY position.`);
    riskPerUnit = entry - stop;
    rewardPerUnit = target - entry;
  } else {
    if (stop <= entry) reasons.push(`Stop-loss ₹${round2(stop)} must be above entry ₹${round2(entry)} for a SELL position.`);
    if (target >= entry) reasons.push(`Target ₹${round2(target)} must be below entry ₹${round2(entry)} for a SELL position.`);
    riskPerUnit = stop - entry;
    rewardPerUnit = entry - target;
  }

  const maxRiskInr = round2((capital * maxRiskPct) / 100);
  let qtyUnits = 0;
  let lots = 0;
  let rr = 0;
  let potentialLoss = 0;
  let potentialProfit = 0;
  let notional = 0;
  let boundBy = 'none';

  if (riskPerUnit > 0) {
    if (riskPerUnit < entry * 0.0005) {
      warnings.push(`Risk per unit (₹${round2(riskPerUnit)}) is under 0.05% of entry; stop may be too tight.`);
    }
    const rawRisk = Math.floor(maxRiskInr / riskPerUnit);
    const rawCap = Math.floor(capital / entry);
    if (lotSize > 1) {
      const lr = Math.floor(rawRisk / lotSize);
      const lc = Math.floor(rawCap / lotSize);
      lots = Math.max(0, Math.min(lr, lc));
      boundBy = lr <= lc ? 'max_risk_per_trade' : 'capital_limit';
      qtyUnits = lots * lotSize;
      if (lots === 0) reasons.push(`1 lot (${lotSize} units) risks ₹${round2(riskPerUnit * lotSize)}, exceeding max risk ₹${maxRiskInr}.`);
    } else {
      qtyUnits = Math.max(0, Math.min(rawRisk, rawCap));
      boundBy = rawRisk <= rawCap ? 'max_risk_per_trade' : 'capital_limit';
      lots = qtyUnits;
      if (qtyUnits === 0) reasons.push(`1 unit risks ₹${round2(riskPerUnit)}, exceeding max risk ₹${maxRiskInr}.`);
    }
    potentialLoss = round2(riskPerUnit * qtyUnits);
    potentialProfit = rewardPerUnit > 0 ? round2(rewardPerUnit * qtyUnits) : 0;
    notional = round2(entry * qtyUnits);
    if (rewardPerUnit > 0) {
      rr = round2(rewardPerUnit / riskPerUnit);
      if (rr < minRr) reasons.push(`Reward:Risk ${rr} is below minimum required ${minRr}.`);
    } else {
      reasons.push('Invalid target: reward per unit is not positive.');
    }
    if (dailyLossUsed + potentialLoss > dailyLossLimit) {
      reasons.push(`Daily loss limit exceeded: ₹${round2(dailyLossUsed + potentialLoss)} > limit ₹${round2(dailyLossLimit)}.`);
    }
  }
  if (tradesToday >= maxTrades) reasons.push(`Daily trade cap reached (${tradesToday}/${maxTrades} trades).`);
  warnings.push('Paper trading mode active by default. A stop-loss is a plan, not a guarantee against gap risk.');

  const fp = crypto.createHash('sha256').update(`${instrument}|${side}|${entry}|${stop}|${target}|${qtyUnits}`).digest('hex').slice(0, 12);
  return {
    verdict: reasons.length ? 'BLOCK' : 'PASS',
    instrument,
    side,
    paper_mode: true,
    manual_execution_only: true,
    capital: round2(capital),
    max_risk_pct: round2(maxRiskPct),
    max_risk_inr: maxRiskInr,
    daily_loss_limit: round2(dailyLossLimit),
    daily_loss_used: round2(dailyLossUsed),
    entry: round2(entry),
    stop_loss: round2(stop),
    target: round2(target),
    risk_per_unit: round2(Math.max(0, riskPerUnit)),
    reward_per_unit: round2(Math.max(0, rewardPerUnit)),
    reward_risk_ratio: rr,
    lot_size: lotSize,
    lots,
    quantity: qtyUnits,
    bound_by: boundBy,
    notional_exposure: notional,
    potential_loss_inr: potentialLoss,
    potential_profit_inr: potentialProfit,
    fingerprint: fp,
    reasons,
    warnings,
  };
}

function calcExitPlan(body: Record<string, any>) {
  const entry = Number(body.entry);
  const side = String(body.side || 'BUY').toUpperCase();
  const mode = String(body.stop_mode || 'pct').toLowerCase();
  const val = Number(body.stop_value ?? 0.5);
  const rMult = Number(body.target_r ?? 2.0);
  if (!Number.isFinite(entry) || entry <= 0) throw new Error('entry must be positive');
  if (side !== 'BUY' && side !== 'SELL') throw new Error('side must be BUY or SELL');
  if (!Number.isFinite(rMult) || rMult <= 0) throw new Error('target_r must be positive');

  let stop = entry;
  let stopLabel = '';
  if (mode === 'price') {
    stop = val;
    stopLabel = `Fixed price ₹${round2(stop)}`;
  } else if (mode === 'pct') {
    const delta = (entry * val) / 100;
    stop = side === 'BUY' ? entry - delta : entry + delta;
    stopLabel = `${val}% from entry`;
  } else if (mode === 'atr') {
    const atr = Number(body.atr);
    if (!Number.isFinite(atr) || atr <= 0) throw new Error('ATR value is required for ATR-based stop');
    const delta = atr * val;
    stop = side === 'BUY' ? entry - delta : entry + delta;
    stopLabel = `${val}x ATR(14)`;
  } else if (mode === 'or_mid') {
    const oh = Number(body.or_high);
    const ol = Number(body.or_low);
    if (!Number.isFinite(oh) || !Number.isFinite(ol)) throw new Error('or_high and or_low required');
    stop = (oh + ol) / 2;
    stopLabel = 'Opening range midpoint';
  } else if (mode === 'or_edge') {
    const oh = Number(body.or_high);
    const ol = Number(body.or_low);
    if (!Number.isFinite(oh) || !Number.isFinite(ol)) throw new Error('or_high and or_low required');
    stop = side === 'BUY' ? ol : oh;
    stopLabel = side === 'BUY' ? 'Opening range low' : 'Opening range high';
  } else {
    throw new Error(`Unknown stop_mode '${mode}'`);
  }
  stop = side === 'BUY' ? Math.floor(stop * 100) / 100 : Math.ceil(stop * 100) / 100;
  const risk = side === 'BUY' ? entry - stop : stop - entry;
  if (risk <= 0) throw new Error('Stop-loss is on the wrong side of entry.');
  return {
    side,
    entry: round2(entry),
    stop_loss: round2(stop),
    stop_label: stopLabel,
    risk_points: round2(risk),
    risk_pct: round2((risk / entry) * 100),
    target_1: round2(side === 'BUY' ? entry + risk : entry - risk),
    target_2: round2(side === 'BUY' ? entry + risk * rMult : entry - risk * rMult),
    target_3: round2(side === 'BUY' ? entry + risk * (rMult + 1) : entry - risk * (rMult + 1)),
    target_r: rMult,
    flat_by_ist: '15:15 IST',
    note: 'A stop-loss is a plan, not a guarantee: gaps or fast markets can fill beyond it.',
  };
}

// ---------- Backtester (no look-ahead) ----------
function runBacktest(md: MarketPayload, body: Record<string, any>) {
  const bars = md.bars || [];
  const n = bars.length;
  if (n < 60) {
    return { ok: false, error: `Insufficient historical candles (${n}; minimum 60 required).`, trades: [], equity_curve: [], stats: null };
  }
  const strategy = String(body.strategy || 'ema_rsi_trend');
  const capital = Number(body.capital ?? 100000);
  const riskPct = Number(body.risk_pct ?? 1.0);
  const atrMult = Number(body.atr_sl_mult ?? 1.5);
  const rrTarget = Number(body.rr_target ?? 2.0);
  const slip = Math.max(0, Number(body.slippage_pct ?? 0.02)) / 100;
  const costRt = Math.max(0, Number(body.cost_per_trade_inr ?? 60));

  const closes = bars.map((b) => b.c);
  const ema20 = emaSeries(closes, 20);
  const ema50 = emaSeries(closes, 50);
  const rsi14 = rsiSeries(closes, 14);
  const atr14 = atrSeries(bars, 14);
  const { macdLine, signalLine } = macdSeries(closes, 12, 26, 9);

  let equity = capital;
  let peak = equity;
  let maxDdInr = 0;
  let maxDdPct = 0;
  const trades: any[] = [];
  const eqCurve: any[] = [];
  let inPos = false;
  let pos: any = null;
  let pending: { side: 'BUY' | 'SELL'; riskPts: number; reason: string } | null = null;

  for (let i = 50; i < n; i++) {
    const b = bars[i];
    if (pending && !inPos) {
      const ep = pending.side === 'BUY' ? b.o * (1 + slip) : b.o * (1 - slip);
      const qRisk = Math.floor((equity * (riskPct / 100)) / pending.riskPts);
      const qCap = Math.floor(equity / ep);
      const qty = Math.min(qRisk, qCap) >= 1 ? Math.min(qRisk, qCap) : 0;
      if (qty > 0) {
        inPos = true;
        pos = {
          side: pending.side,
          entryTime: b.time_ist,
          entryPrice: ep,
          stopPrice: pending.side === 'BUY' ? ep - pending.riskPts : ep + pending.riskPts,
          targetPrice: pending.side === 'BUY' ? ep + pending.riskPts * rrTarget : ep - pending.riskPts * rrTarget,
          qty,
          reason: pending.reason,
        };
      }
      pending = null;
    }

    if (inPos && pos) {
      let exitPrice: number | null = null;
      let exitReason = '';
      if (pos.side === 'BUY') {
        if (b.l <= pos.stopPrice) {
          exitPrice = Math.min(b.o, pos.stopPrice) * (1 - slip);
          exitReason = 'STOP_LOSS';
        } else if (b.h >= pos.targetPrice) {
          exitPrice = Math.max(b.o, pos.targetPrice) * (1 - slip);
          exitReason = 'TARGET';
        }
      } else {
        if (b.h >= pos.stopPrice) {
          exitPrice = Math.max(b.o, pos.stopPrice) * (1 + slip);
          exitReason = 'STOP_LOSS';
        } else if (b.l <= pos.targetPrice) {
          exitPrice = Math.min(b.o, pos.targetPrice) * (1 + slip);
          exitReason = 'TARGET';
        }
      }
      if (exitPrice == null && i === n - 1) {
        exitPrice = pos.side === 'BUY' ? b.c * (1 - slip) : b.c * (1 + slip);
        exitReason = 'END_OF_DATA';
      }
      if (exitPrice != null) {
        const mult = pos.side === 'BUY' ? 1 : -1;
        const gross = (exitPrice - pos.entryPrice) * mult * pos.qty;
        const net = gross - costRt;
        equity += net;
        trades.push({
          trade_no: trades.length + 1,
          side: pos.side,
          entry_time: pos.entryTime,
          exit_time: b.time_ist,
          entry_price: round2(pos.entryPrice),
          exit_price: round2(exitPrice),
          stop_loss: round2(pos.stopPrice),
          target: round2(pos.targetPrice),
          qty: pos.qty,
          exit_reason: exitReason,
          gross_pnl_inr: round2(gross),
          costs_inr: round2(costRt),
          net_pnl_inr: round2(net),
          equity_after: round2(equity),
          setup: pos.reason,
        });
        inPos = false;
        pos = null;
      }
    }

    if (equity > peak) peak = equity;
    const ddInr = peak - equity;
    const ddPct = peak > 0 ? (ddInr / peak) * 100 : 0;
    if (ddInr > maxDdInr) maxDdInr = ddInr;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
    eqCurve.push({ t: b.t, time_ist: b.time_ist, equity: round2(equity), drawdown_pct: round2(ddPct) });

    if (!inPos && i < n - 2) {
      const e20 = ema20[i];
      const e50 = ema50[i];
      const e20p = ema20[i - 1];
      const e50p = ema50[i - 1];
      const r14 = rsi14[i];
      const a14 = atr14[i];
      if (e20 == null || e50 == null || e20p == null || e50p == null || r14 == null || a14 == null || a14 <= 0) continue;
      if (strategy === 'ema_rsi_trend') {
        if (e20 > e50 && e20p <= e50p && r14 >= 48 && r14 <= 72) pending = { side: 'BUY', riskPts: a14 * atrMult, reason: 'EMA20/50 Bull Cross + RSI' };
        else if (e20 < e50 && e20p >= e50p && r14 >= 28 && r14 <= 52) pending = { side: 'SELL', riskPts: a14 * atrMult, reason: 'EMA20/50 Bear Cross + RSI' };
      } else if (strategy === 'macd_momentum') {
        const ml = macdLine[i];
        const ms = signalLine[i];
        const mlp = macdLine[i - 1];
        const msp = signalLine[i - 1];
        if (ml != null && ms != null && mlp != null && msp != null) {
          if (ml > ms && mlp <= msp && b.c > e50) pending = { side: 'BUY', riskPts: a14 * atrMult, reason: 'MACD Bull Cross above EMA50' };
          else if (ml < ms && mlp >= msp && b.c < e50) pending = { side: 'SELL', riskPts: a14 * atrMult, reason: 'MACD Bear Cross below EMA50' };
        }
      } else if (strategy === 'rsi_mean_reversion') {
        const rp = rsi14[i - 1];
        if (rp != null) {
          if (rp < 32 && r14 >= 32) pending = { side: 'BUY', riskPts: a14 * atrMult, reason: 'RSI Oversold Recovery (>32)' };
          else if (rp > 68 && r14 <= 68) pending = { side: 'SELL', riskPts: a14 * atrMult, reason: 'RSI Overbought Reversal (<68)' };
        }
      }
    }
  }

  const wins = trades.filter((t) => t.net_pnl_inr > 0);
  const losses = trades.filter((t) => t.net_pnl_inr < 0);
  const gp = wins.reduce((s, t) => s + t.net_pnl_inr, 0);
  const gl = Math.abs(losses.reduce((s, t) => s + t.net_pnl_inr, 0));
  const ecOut = eqCurve.length > 300 ? eqCurve.filter((_, i) => i % Math.max(1, Math.floor(eqCurve.length / 250)) === 0 || i === eqCurve.length - 1) : eqCurve;

  return {
    ok: true,
    instrument: md.name,
    symbol: md.symbol,
    timeframe: md.timeframe,
    range: md.range,
    strategy,
    data_source: md.data_source,
    data_status: md.mode_label,
    is_simulated: md.is_simulated,
    assumptions: {
      starting_capital_inr: round2(capital),
      risk_per_trade_pct: riskPct,
      atr_sl_multiplier: atrMult,
      reward_risk_target: rrTarget,
      slippage_pct_per_side: Number(body.slippage_pct ?? 0.02),
      round_trip_cost_inr: costRt,
      look_ahead_prevention: 'Signals computed on closed candle i; entry executed at candle i+1 open. Stop checked before target.',
    },
    stats: {
      total_bars_tested: n,
      total_trades: trades.length,
      winning_trades: wins.length,
      losing_trades: losses.length,
      win_rate_pct: trades.length ? round2((wins.length / trades.length) * 100) : 0,
      net_pnl_inr: round2(equity - capital),
      return_pct: capital > 0 ? round2(((equity - capital) / capital) * 100) : 0,
      ending_equity_inr: round2(equity),
      max_drawdown_inr: round2(maxDdInr),
      max_drawdown_pct: round2(maxDdPct),
      profit_factor: gl > 0 ? round2(gp / gl) : gp === 0 ? null : 99.9,
      avg_win_inr: wins.length ? round2(gp / wins.length) : 0,
      avg_loss_inr: losses.length ? round2(-gl / losses.length) : 0,
      total_costs_inr: round2(trades.reduce((s, t) => s + t.costs_inr, 0)),
    },
    trades,
    equity_curve: ecOut,
    disclaimer: 'Historical simulation only — past hypothetical results do not guarantee future performance.',
  };
}

function tradesToCsv(trades: any[]): string {
  const fields = [
    'trade_no', 'side', 'entry_time', 'exit_time', 'entry_price', 'exit_price',
    'stop_loss', 'target', 'qty', 'exit_reason', 'gross_pnl_inr', 'costs_inr',
    'net_pnl_inr', 'equity_after', 'setup',
  ];
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [fields.join(','), ...trades.map((t) => fields.map((f) => esc(t[f])).join(','))].join('\n');
}

// ---------- Local Journal Store ----------
const JOURNAL_PATH = path.resolve(process.cwd(), 'data', 'journal.json');
const store: { signals: any[]; trades: any[]; seen_hashes: string[] } = { signals: [], trades: [], seen_hashes: [] };

function loadJournal() {
  try {
    if (fs.existsSync(JOURNAL_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(JOURNAL_PATH, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        store.signals = Array.isArray(parsed.signals) ? parsed.signals : [];
        store.trades = Array.isArray(parsed.trades) ? parsed.trades : [];
        store.seen_hashes = Array.isArray(parsed.seen_hashes) ? parsed.seen_hashes : [];
      }
    }
  } catch {
    // ignore corrupt local file
  }
}

function saveJournal() {
  try {
    const dir = path.dirname(JOURNAL_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(JOURNAL_PATH, JSON.stringify(store, null, 2));
  } catch {
    // read-only container fallback: keep in memory
  }
}
loadJournal();

// ---------- Telegram Optional Notifier ----------
const tgPrefs = { send_new_signals: true, send_invalidations: true, include_simulated_warnings: true };
const tgHistory: { at_ist: string; event_type: string; ok: boolean; detail: string }[] = [];
const tgSentHashes = new Set<string>();

function getTgStatus() {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  return {
    configured: Boolean(token && chatId),
    token_present: Boolean(token),
    chat_id_present: Boolean(chatId),
    chat_id_masked: chatId ? (chatId.length >= 4 ? `***${chatId.slice(-4)}` : 'set') : null,
    preferences: { ...tgPrefs },
    sent_count: tgHistory.length,
    recent_events: tgHistory.slice(0, 20),
    setup_instructions: [
      'Create a bot via @BotFather on Telegram to obtain TELEGRAM_BOT_TOKEN.',
      'Get your numeric chat ID via @userinfobot or getUpdates.',
      'Add TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID to server-side environment variables / Secrets (never frontend).',
    ],
  };
}

async function sendTelegram(text: string, eventType: string, dedupKey?: string) {
  const hash = dedupKey ? crypto.createHash('sha256').update(dedupKey).digest('hex').slice(0, 16) : null;
  if (hash && tgSentHashes.has(hash)) {
    return { ok: false, skipped_duplicate: true, message: 'Duplicate alert prevented.' };
  }
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId) {
    const msg = 'Telegram is not configured. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in server environment variables.';
    tgHistory.unshift({ at_ist: isoIst(), event_type: eventType, ok: false, detail: msg });
    return { ok: false, configured: false, message: msg };
  }
  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    });
    const body = (await resp.json().catch(() => ({}))) as any;
    if (resp.ok && body?.ok) {
      if (hash) tgSentHashes.add(hash);
      tgHistory.unshift({ at_ist: isoIst(), event_type: eventType, ok: true, detail: 'Sent successfully via Telegram Bot API.' });
      return { ok: true, configured: true, message: 'Telegram alert delivered.' };
    }
    const err = body?.description || `Telegram API HTTP ${resp.status}`;
    tgHistory.unshift({ at_ist: isoIst(), event_type: eventType, ok: false, detail: err });
    return { ok: false, configured: true, message: err };
  } catch (e) {
    const msg = `Network error reaching Telegram API: ${e instanceof Error ? e.message : String(e)}`;
    tgHistory.unshift({ at_ist: isoIst(), event_type: eventType, ok: false, detail: msg });
    return { ok: false, configured: true, message: msg };
  }
}

function readJsonBody(req: Request): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk.toString();
      if (raw.length > 256 * 1024) {
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function recordSignal(analysis: any) {
  const key = `${analysis.instrument}|${analysis.timeframe}|${analysis.direction}|${analysis.data_timestamp}|${analysis.data_status}`;
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 14);
  if (store.seen_hashes.includes(hash)) return { recorded: false, duplicate: true, hash };
  const entry = {
    id: hash,
    recorded_at_utc: isoUtc(),
    recorded_at_ist: isoIst(),
    instrument: analysis.instrument,
    symbol: analysis.symbol,
    timeframe: analysis.timeframe,
    direction: analysis.direction,
    option_bias: analysis.option_bias,
    entry_ref: analysis.entry_zone?.ref ?? null,
    stop_loss: analysis.stop_loss ?? null,
    target_1: analysis.target_1 ?? null,
    target_2: analysis.target_2 ?? null,
    target_3: analysis.target_3 ?? null,
    risk_reward: analysis.risk_reward ?? null,
    data_source: analysis.data_source,
    data_timestamp: analysis.data_timestamp,
    data_status: analysis.data_status,
    is_simulated: Boolean(analysis.is_simulated),
    status_summary: analysis.status_summary,
  };
  store.signals.unshift(entry);
  store.signals = store.signals.slice(0, 200);
  store.seen_hashes.push(hash);
  store.seen_hashes = store.seen_hashes.slice(-500);
  saveJournal();
  return { recorded: true, duplicate: false, signal: entry };
}

export async function handleFallbackApi(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const route = req.path.replace(/\/+$/, '');
  const q = req.query as Record<string, string | undefined>;
  const mkt = isMarketOpen();

  try {
    if (req.method === 'GET' && route === '/api/health') {
      res.status(200).json({
        ok: true,
        service: 'CHRISTO ANALYSE Engine (Node.js Runtime)',
        runtime: `Node.js ${process.version} (Cloud Run built-in engine)`,
        timestamp_utc: isoUtc(),
        timestamp_ist: isoIst(),
        market_open: mkt.open,
        market_status_reason: mkt.reason,
      });
      return;
    }

    if (req.method === 'GET' && route === '/api/status') {
      const brokerConfigured = Boolean(process.env.BROKER_API_KEY && process.env.BROKER_API_SECRET);
      res.status(200).json({
        ok: true,
        backend: `Node.js ${process.version} built-in engine (Python runtime unavailable in this container; Python source included for standalone deployments)`,
        timestamp_ist: isoIst(),
        market_open: mkt.open,
        market_status_reason: mkt.reason,
        data_providers: {
          active_default_mode: 'MODE_A_PUBLIC_HISTORICAL',
          live_provider_configured: brokerConfigured,
          providers: [
            {
              id: 'yahoo_public',
              name: 'Yahoo Finance Public Chart API',
              mode: 'MODE_A_PUBLIC_HISTORICAL',
              requires_api_key: false,
              cost: '₹0 (Unofficial public endpoint)',
              real_time: false,
              supported_instruments: ['NIFTY 50 (^NSEI)', 'SENSEX (^BSESN)'],
              supported_timeframes: ['1m (5d max)', '3m (resampled from 1m)', '5m (60d max)', '15m (60d max)', '1d (2y+)'],
              last_success_utc: yahooState.lastSuccessUtc,
              last_error: yahooState.lastError,
              last_error_utc: yahooState.lastErrorUtc,
              requests_this_session: yahooState.requests,
              cache_ttl_seconds: Math.round(CACHE_TTL_MS / 1000),
              status: yahooState.lastError ? 'DEGRADED' : 'AVAILABLE',
            },
            {
              id: 'sample_demo',
              name: 'Deterministic Simulated Sample Provider',
              mode: 'MODE_B_SIMULATED_SAMPLE',
              requires_api_key: false,
              cost: '₹0 (Offline local synthesis)',
              real_time: false,
              supported_instruments: ['NIFTY 50', 'SENSEX'],
              supported_timeframes: ['1m', '3m', '5m', '15m', '1d'],
              status: 'READY_FALLBACK',
            },
            {
              id: 'authorised_broker',
              name: 'Authorised Broker / Live Market Feed',
              mode: 'MODE_C_LIVE_UNCONFIGURED',
              requires_api_key: true,
              cost: 'Paid / Broker Subscription',
              real_time: true,
              status: brokerConfigured ? 'CONFIGURED' : 'NOT_CONFIGURED',
              notes: 'Connect an eligible SEBI-registered broker API to enable live ticks and actual option-chain pricing.',
            },
          ],
        },
        telegram: getTgStatus(),
        repository_modules: [
          { module: 'trader-scanner', status: 'ADAPTED', note: 'NIFTY/SENSEX ORB & multi-index scan' },
          { module: 'trader-entry', status: 'ADAPTED', note: 'Completed-bar CE/PE/WAIT confirmation' },
          { module: 'trader-exit', status: 'ADAPTED', note: 'ATR/OR/pct stops & R-targets' },
          { module: 'trader-risk', status: 'ADAPTED', note: 'INR risk gate, daily cap, duplicate guard' },
          { module: 'trader-budget', status: 'ADAPTED', note: 'INR lot & unit position sizing' },
          { module: 'trader-alerts', status: 'ADAPTED', note: 'Optional Telegram Bot API notifications' },
          { module: 'trader-timemachine', status: 'ADAPTED', note: 'No-look-ahead backtest engine' },
          { module: 'trader-broker', status: 'PAPER_ONLY', note: 'Manual paper journal (no live order routing)' },
          { module: 'trader-news', status: 'US_ONLY_NOT_ACTIVE', note: 'Uses US SEC EDGAR; excluded for Indian indices' },
          { module: 'trader-analyst', status: 'US_ONLY_NOT_ACTIVE', note: 'Uses US SEC XBRL filings; excluded' },
          { module: 'trader-pelosi', status: 'US_ONLY_NOT_ACTIVE', note: 'Uses US House Clerk PTR filings; excluded' },
        ],
        free_tier_notes: [
          'Yahoo Finance public endpoint is unofficial, delayed, and rate-limited (60s server cache enabled).',
          'Intraday index volume for ^NSEI/^BSESN is reported as 0 by Yahoo Finance; VWAP/volume filters disable cleanly.',
          'Cloud Run container runs the built-in Node.js engine directly when python3 is absent; standalone Python/FastAPI backend remains included in backend/.',
          'Live real-time index ticks and live CE/PE option-chain premiums require a SEBI-registered broker API.',
        ],
      });
      return;
    }

    if (req.method === 'GET' && route === '/api/market/overview') {
      const summaries = [];
      for (const id of ['NIFTY', 'SENSEX'] as const) {
        try {
          const md = await getCandles(id, q.timeframe || '15m', undefined, q.mode || 'auto', q.force === '1');
          const an = buildAnalysis(md) as any;
          summaries.push({
            instrument: id,
            name: md.name,
            symbol: md.symbol,
            exchange: md.exchange,
            last_price: md.last_price,
            prev_close: md.prev_close,
            change: md.change,
            change_pct: md.change_pct,
            day_high: md.day_high,
            day_low: md.day_low,
            bar_count: md.bar_count,
            mode: md.mode,
            mode_label: md.mode_label,
            data_source: md.data_source,
            data_timestamp_ist: md.data_timestamp_ist,
            latest_bar_ist: md.latest_bar_ist,
            data_age_seconds: md.data_age_seconds,
            is_simulated: md.is_simulated,
            is_stale: md.is_stale,
            is_live: md.is_live,
            volume_available: md.volume_available,
            direction: an.direction,
            option_bias: an.option_bias,
            rsi14: an.indicators?.latest?.rsi14 ?? null,
            atr14: an.indicators?.latest?.atr14 ?? null,
            trend: an.indicators?.trend ?? null,
            status_summary: an.status_summary,
            fallback_reason: md.fallback_reason,
          });
        } catch (e) {
          summaries.push({ instrument: id, name: INSTRUMENTS[id].name, error: e instanceof Error ? e.message : String(e) });
        }
      }
      res.status(200).json({ ok: true, timestamp_ist: isoIst(), market_open: mkt.open, market_status_reason: mkt.reason, instruments: summaries });
      return;
    }

    if (req.method === 'GET' && route === '/api/market/candles') {
      const md = await getCandles(q.instrument, q.timeframe, q.range, q.mode, q.force === '1');
      res.status(200).json({ ok: true, ...md });
      return;
    }

    if (req.method === 'GET' && route === '/api/analysis') {
      const minRr = Math.max(0.5, Math.min(10, Number(q.min_rr || 1.5)));
      const atrMult = Math.max(0.5, Math.min(5, Number(q.atr_mult || 1.5)));
      const md = await getCandles(q.instrument, q.timeframe, q.range, q.mode, q.force === '1');
      const analysis = buildAnalysis(md, minRr, atrMult);
      const { bars, ...market } = md;
      const sigRec = q.record === '1' && bars.length > 0 ? recordSignal(analysis) : null;
      res.status(200).json({ ok: true, market, bars, analysis, signal_record: sigRec });
      return;
    }

    if (req.method === 'GET' && route === '/api/signals') {
      res.status(200).json({ ok: true, signals: store.signals });
      return;
    }

    if (req.method === 'GET' && route === '/api/trades') {
      res.status(200).json({ ok: true, trades: store.trades });
      return;
    }

    if (req.method === 'GET' && route === '/api/telegram/status') {
      res.status(200).json({ ok: true, ...getTgStatus() });
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);

      if (route === '/api/risk/calculate') {
        res.status(200).json({ ok: true, ...calcRisk(body) });
        return;
      }

      if (route === '/api/planner/exit') {
        res.status(200).json({ ok: true, ...calcExitPlan(body) });
        return;
      }

      if (route === '/api/backtest') {
        const md = await getCandles(body.instrument, body.timeframe, body.range || '60d', body.mode || 'auto');
        const bt = runBacktest(md, body);
        if (body.format === 'csv') {
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="christo_backtest_${md.instrument}_${md.timeframe}.csv"`);
          res.status(200).send(tradesToCsv(bt.trades || []));
          return;
        }
        res.status(200).json(bt);
        return;
      }

      if (route === '/api/signals/record') {
        const md = await getCandles(body.instrument, body.timeframe, undefined, body.mode || 'auto');
        const an = buildAnalysis(md);
        res.status(200).json({ ok: true, ...recordSignal(an), analysis: an });
        return;
      }

      if (route === '/api/signals/clear') {
        store.signals = [];
        store.seen_hashes = [];
        saveJournal();
        res.status(200).json({ ok: true, signals: [] });
        return;
      }

      if (route === '/api/trades') {
        const rec = {
          id: crypto.createHash('sha256').update(`${isoUtc()}|${body.instrument}|${body.entry}`).digest('hex').slice(0, 10),
          logged_at_ist: isoIst(),
          instrument: String(body.instrument || 'NIFTY').toUpperCase(),
          side: String(body.side || 'BUY').toUpperCase(),
          quantity: Math.max(1, Math.floor(Number(body.quantity || 1))),
          entry: Number(body.entry || 0),
          stop_loss: Number(body.stop_loss || 0),
          target: Number(body.target || 0),
          exit_price: body.exit_price != null ? Number(body.exit_price) : null,
          status: String(body.status || 'PAPER_OPEN').toUpperCase(),
          pnl_inr: round2(Number(body.pnl_inr || 0)),
          notes: String(body.notes || '').slice(0, 240),
          is_simulated: Boolean(body.is_simulated),
        };
        store.trades.unshift(rec);
        store.trades = store.trades.slice(0, 200);
        saveJournal();
        res.status(201).json({ ok: true, trade: rec });
        return;
      }

      if (route === '/api/trades/close') {
        const t = store.trades.find((x) => x.id === String(body.id || '') && x.status === 'PAPER_OPEN');
        if (!t) {
          res.status(404).json({ ok: false, error: 'Open paper trade not found.' });
          return;
        }
        t.exit_price = round2(Number(body.exit_price || 0));
        t.pnl_inr = round2((t.exit_price - t.entry) * (t.side === 'BUY' ? 1 : -1) * t.quantity);
        t.status = 'PAPER_CLOSED';
        t.closed_at_ist = isoIst();
        saveJournal();
        res.status(200).json({ ok: true, trade: t });
        return;
      }

      if (route === '/api/telegram/preferences') {
        for (const k of ['send_new_signals', 'send_invalidations', 'include_simulated_warnings'] as const) {
          if (k in body) tgPrefs[k] = Boolean(body[k]);
        }
        res.status(200).json({ ok: true, preferences: { ...tgPrefs } });
        return;
      }

      if (route === '/api/telegram/test') {
        const text = `CHRISTO ANALYSE — Test Notification\nTime: ${isoIst()}\nTelegram alert delivery is configured on your server.\nMode: Paper trading / analysis alerts only.`;
        const result = await sendTelegram(text, 'TEST');
        res.status(result.ok ? 200 : 400).json(result);
        return;
      }

      if (route === '/api/telegram/send-signal') {
        if (!tgPrefs.send_new_signals) {
          res.status(400).json({ ok: false, message: 'New signal alerts are disabled in preferences.' });
          return;
        }
        const md = await getCandles(body.instrument, body.timeframe, undefined, body.mode || 'auto');
        const an = buildAnalysis(md) as any;
        if (an.is_simulated && !tgPrefs.include_simulated_warnings) {
          res.status(400).json({ ok: false, message: 'Simulated signal alerts are suppressed by preferences.' });
          return;
        }
        const prefix = an.is_simulated ? '[SIMULATED DEMO — NOT LIVE]\n' : '';
        const text = `${prefix}CHRISTO ANALYSE — ${an.instrument} (${an.timeframe})\nDIRECTION: ${an.direction}\nOPTION BIAS: ${an.option_bias}\nENTRY: ${an.entry_zone?.ref ?? 'N/A'}\nSTOP-LOSS: ${an.stop_loss ?? 'N/A'}\nTARGETS: ${an.target_1 ?? 'N/A'} / ${an.target_2 ?? 'N/A'} / ${an.target_3 ?? 'N/A'}\nSTATUS: ${an.data_status}`;
        const result = await sendTelegram(text, 'SIGNAL', `${an.instrument}|${an.timeframe}|${an.direction}|${an.data_timestamp}`);
        res.status(result.ok ? 200 : 400).json(result);
        return;
      }

      if (route === '/api/telegram/send-invalidation') {
        if (!tgPrefs.send_invalidations) {
          res.status(400).json({ ok: false, message: 'Invalidation alerts are disabled in preferences.' });
          return;
        }
        const reason = String(body.reason || 'Manual invalidation alert').slice(0, 200);
        const result = await sendTelegram(
          `CHRISTO ANALYSE — Signal Invalidation\nINSTRUMENT: ${body.instrument || 'NIFTY'} (${body.timeframe || '15m'})\nREASON: ${reason}\nTIME: ${isoIst()}`,
          'INVALIDATION',
          `INV|${body.instrument}|${body.timeframe}|${reason}`
        );
        res.status(result.ok ? 200 : 400).json(result);
        return;
      }
    }

    res.status(404).json({ ok: false, error: `Unknown endpoint: ${route}` });
  } catch (e) {
    res.status(400).json({ ok: false, error: e instanceof Error ? e.message : 'Request failed' });
  }
}
