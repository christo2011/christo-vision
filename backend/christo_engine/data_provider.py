"""Modular market-data provider adapter for CHRISTO ANALYSE.

Supports three explicit modes (never silently mislabeling simulated data as live):
  MODE_A_PUBLIC_HISTORICAL  Yahoo Finance public v8 chart JSON (unofficial, free,
                            potentially delayed/rate-limited; no API key required)
  MODE_B_SIMULATED_SAMPLE   Clearly labelled deterministic synthetic candles for
                            UI/calculation testing when public data is unavailable
  MODE_C_LIVE_UNCONFIGURED  Explicitly reports that no authorised real-time
                            broker/data-provider credential is connected

Reuses Yahoo host-failover and retry discipline from day-trader-skill/trader-entry.
"""

from __future__ import annotations

import datetime
import json
import math
import random
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

from .time_utils import iso_ist, iso_utc, ts_of, ts_to_ist_str, utc_now, utc_of, IST_OFFSET

UA = "Mozilla/5.0 (compatible; CHRISTO-ANALYSE/1.0)"
HOSTS = ("query2", "query1")
BACKOFF_SEC = 2.0
CACHE_TTL_SEC = 60  # polite cache to avoid unnecessary polling on free tier

INSTRUMENTS: Dict[str, Dict[str, Any]] = {
    "NIFTY": {
        "id": "NIFTY",
        "name": "NIFTY 50",
        "symbol": "^NSEI",
        "exchange": "NSE",
        "currency": "INR",
        "lot_size_reference": 75,  # user-editable reference; verify current NSE circular
        "description": "National Stock Exchange benchmark 50-stock index",
        "sample_base": 25250.0,
        "sample_step_pct": 0.0014,
    },
    "SENSEX": {
        "id": "SENSEX",
        "name": "SENSEX",
        "symbol": "^BSESN",
        "exchange": "BSE",
        "currency": "INR",
        "lot_size_reference": 20,  # user-editable reference; verify current BSE circular
        "description": "Bombay Stock Exchange benchmark 30-stock index",
        "sample_base": 82150.0,
        "sample_step_pct": 0.0013,
    },
}

TIMEFRAME_CONFIG: Dict[str, Dict[str, Any]] = {
    "1m": {"seconds": 60, "yahoo_interval": "1m", "default_range": "5d", "max_range": "5d", "resampled": False},
    "3m": {"seconds": 180, "yahoo_interval": "1m", "default_range": "5d", "max_range": "5d", "resampled": True},
    "5m": {"seconds": 300, "yahoo_interval": "5m", "default_range": "5d", "max_range": "60d", "resampled": False},
    "15m": {"seconds": 900, "yahoo_interval": "15m", "default_range": "1mo", "max_range": "60d", "resampled": False},
    "1d": {"seconds": 86400, "yahoo_interval": "1d", "default_range": "1y", "max_range": "2y", "resampled": False},
}

VALID_RANGES = ("1d", "5d", "1mo", "60d", "3mo", "6mo", "1y", "2y")


class DataProviderError(Exception):
    pass


def normalize_instrument(raw: str) -> str:
    key = (raw or "NIFTY").strip().upper()
    aliases = {
        "NIFTY": "NIFTY",
        "NIFTY50": "NIFTY",
        "NIFTY 50": "NIFTY",
        "^NSEI": "NIFTY",
        "SENSEX": "SENSEX",
        "BSESN": "SENSEX",
        "^BSESN": "SENSEX",
    }
    if key in aliases:
        return aliases[key]
    raise DataProviderError(f"Unsupported instrument '{raw}'. Supported: NIFTY, SENSEX.")


def normalize_timeframe(raw: str) -> str:
    tf = (raw or "15m").strip().lower()
    if tf not in TIMEFRAME_CONFIG:
        raise DataProviderError(f"Unsupported timeframe '{raw}'. Supported: {', '.join(TIMEFRAME_CONFIG.keys())}.")
    return tf


def resample_bars(bars: List[Dict[str, Any]], target_seconds: int) -> List[Dict[str, Any]]:
    """Aggregate lower-timeframe OHLCV bars into exact grid-aligned target bars."""
    if not bars:
        return []
    buckets: Dict[int, List[Dict[str, Any]]] = {}
    for b in sorted(bars, key=lambda x: x["t"]):
        bucket_ts = (int(b["t"]) // target_seconds) * target_seconds
        buckets.setdefault(bucket_ts, []).append(b)
    out: List[Dict[str, Any]] = []
    for bt in sorted(buckets.keys()):
        grp = buckets[bt]
        out.append(
            {
                "t": bt,
                "time_ist": ts_to_ist_str(bt),
                "o": round(float(grp[0]["o"]), 2),
                "h": round(max(float(x["h"]) for x in grp), 2),
                "l": round(min(float(x["l"]) for x in grp), 2),
                "c": round(float(grp[-1]["c"]), 2),
                "v": int(sum(int(x.get("v") or 0) for x in grp)),
            }
        )
    return out


class BaseDataProvider:
    name: str = "base"

    def fetch(self, instrument_id: str, timeframe: str, rng: Optional[str] = None) -> Dict[str, Any]:
        raise NotImplementedError


class YahooFinanceAdapter(BaseDataProvider):
    """Unofficial Yahoo Finance public v8 chart JSON adapter (no API key)."""

    name = "Yahoo Finance (Public Chart JSON)"

    def __init__(self, cache_ttl: int = CACHE_TTL_SEC):
        self._cache_ttl = cache_ttl
        self._cache: Dict[Tuple[str, str, str], Tuple[float, Dict[str, Any]]] = {}
        self._lock = threading.Lock()
        self.last_success_utc: Optional[str] = None
        self.last_error: Optional[str] = None
        self.last_error_utc: Optional[str] = None
        self.request_count: int = 0

    def _http_get(self, path: str, timeout: int = 12) -> str:
        last_err = "No response"
        for host in HOSTS:
            url = f"https://{host}.finance.yahoo.com{path}"
            for attempt in (0, 1):
                try:
                    req = urllib.request.Request(
                        url,
                        headers={"User-Agent": UA, "Accept": "application/json"},
                    )
                    with urllib.request.urlopen(req, timeout=timeout) as resp:
                        return resp.read().decode("utf-8", "replace")
                except urllib.error.HTTPError as e:
                    code = e.code
                    e.close()
                    last_err = f"HTTP {code}"
                    if code == 429 and attempt == 0:
                        time.sleep(BACKOFF_SEC)
                        continue
                    if code == 429 or code >= 500:
                        break
                    raise DataProviderError(f"Yahoo Finance returned HTTP {code} for {path.split('?')[0]}")
                except urllib.error.URLError as e:
                    last_err = f"Connection error: {e.reason}"
                    break
                except OSError as e:
                    last_err = f"Network error: {e}"
                    break
        raise DataProviderError(f"Yahoo Finance unavailable ({last_err}).")

    def fetch(self, instrument_id: str, timeframe: str, rng: Optional[str] = None, force: bool = False) -> Dict[str, Any]:
        inst = INSTRUMENTS[instrument_id]
        tf_cfg = TIMEFRAME_CONFIG[timeframe]
        chosen_range = rng if (rng in VALID_RANGES) else tf_cfg["default_range"]

        # Yahoo keeps 1m bars for ~7 days max; cap safely
        if tf_cfg["yahoo_interval"] == "1m" and chosen_range not in ("1d", "5d"):
            chosen_range = "5d"
        if tf_cfg["yahoo_interval"] in ("5m", "15m") and chosen_range in ("3mo", "6mo", "1y", "2y"):
            chosen_range = "60d"

        cache_key = (instrument_id, timeframe, chosen_range)
        now_mono = time.monotonic()
        if not force:
            with self._lock:
                hit = self._cache.get(cache_key)
                if hit and (now_mono - hit[0]) < self._cache_ttl:
                    payload = dict(hit[1])
                    payload["cached"] = True
                    return payload

        path = f"/v8/finance/chart/{urllib.parse.quote(inst['symbol'])}?range={chosen_range}&interval={tf_cfg['yahoo_interval']}"
        try:
            self.request_count += 1
            raw = self._http_get(path)
            parsed = self._parse(raw, inst, timeframe, chosen_range, tf_cfg)
            now_u = utc_now()
            self.last_success_utc = iso_utc(now_u)
            self.last_error = None
            with self._lock:
                self._cache[cache_key] = (now_mono, parsed)
            return dict(parsed)
        except DataProviderError as e:
            self.last_error = str(e)
            self.last_error_utc = iso_utc()
            raise

    def _parse(
        self,
        raw: str,
        inst: Dict[str, Any],
        timeframe: str,
        chosen_range: str,
        tf_cfg: Dict[str, Any],
    ) -> Dict[str, Any]:
        try:
            doc = json.loads(raw)
            results = (doc.get("chart") or {}).get("result")
        except (ValueError, TypeError) as e:
            raise DataProviderError(f"Malformed JSON from Yahoo Finance: {e}")
        if not results:
            err = ((doc.get("chart") or {}).get("error") or {}).get("description") or "No chart result returned"
            raise DataProviderError(f"No data for {inst['symbol']}: {err}")

        r = results[0] or {}
        meta = r.get("meta") or {}
        timestamps = r.get("timestamp") or []
        quote = ((r.get("indicators") or {}).get("quote") or [{}])[0] or {}

        def _val(key: str, idx: int) -> Any:
            arr = quote.get(key) or []
            return arr[idx] if idx < len(arr) else None

        bars: List[Dict[str, Any]] = []
        seen_t = set()
        for i, t in enumerate(timestamps):
            c = _val("close", i)
            if t is None or c is None:
                continue
            ti = int(t)
            # Filter out duplicate timestamps or NaN-like values
            if ti in seen_t:
                continue
            try:
                cf = float(c)
                if math.isnan(cf) or math.isinf(cf) or cf <= 0:
                    continue
                of = float(_val("open", i) if _val("open", i) is not None else cf)
                hf = float(_val("high", i) if _val("high", i) is not None else cf)
                lf = float(_val("low", i) if _val("low", i) is not None else cf)
                vf = int(_val("volume", i) or 0)
            except (TypeError, ValueError):
                continue
            # Ensure OHLC consistency
            hf = max(hf, of, cf)
            lf = min(lf, of, cf)
            seen_t.add(ti)
            bars.append(
                {
                    "t": ti,
                    "time_ist": ts_to_ist_str(ti),
                    "o": round(of, 2),
                    "h": round(hf, 2),
                    "l": round(lf, 2),
                    "c": round(cf, 2),
                    "v": max(0, vf),
                }
            )

        if tf_cfg["resampled"] and bars:
            bars = resample_bars(bars, tf_cfg["seconds"])

        bars.sort(key=lambda b: b["t"])
        if not bars:
            raise DataProviderError(f"Provider returned zero valid candles for {inst['symbol']} ({timeframe}).")

        nonzero_vol = sum(1 for b in bars if b["v"] > 0)
        volume_available = nonzero_vol > max(1, int(len(bars) * 0.1))

        reg_time = meta.get("regularMarketTime")
        latest_bar_ts = bars[-1]["t"]
        data_ts = int(reg_time) if reg_time else latest_bar_ts
        age_sec = max(0, int(time.time()) - data_ts)
        is_stale = age_sec > 900  # >15 min old

        prev_close = meta.get("chartPreviousClose") or meta.get("previousClose")
        if prev_close is None and len(bars) > 1:
            prev_close = bars[0]["o"]

        # Calculate session day change accurately using last close vs previous session close if available
        last_close = bars[-1]["c"]
        if timeframe == "1d" and len(bars) >= 2:
            ref_prev = bars[-2]["c"]
        else:
            ref_prev = float(prev_close) if prev_close else last_close
        change = round(last_close - ref_prev, 2)
        change_pct = round((change / ref_prev) * 100.0, 2) if ref_prev else 0.0

        now_u = utc_now()
        notes = [
            "Unofficial Yahoo Finance public historical chart feed (no API key required).",
            "Data may be delayed or rate-limited; not a guaranteed real-time tick feed.",
        ]
        if tf_cfg["resampled"]:
            notes.append("3m candles resampled from public 1m Yahoo Finance bars.")
        if not volume_available:
            notes.append("Intraday index volume is reported as 0 by Yahoo Finance; VWAP and volume filters are disabled honestly.")

        return {
            "instrument": inst["id"],
            "name": inst["name"],
            "symbol": inst["symbol"],
            "exchange": meta.get("exchangeName") or inst["exchange"],
            "currency": meta.get("currency") or "INR",
            "timezone": meta.get("exchangeTimezoneName") or "Asia/Kolkata",
            "timeframe": timeframe,
            "range": chosen_range,
            "mode": "MODE_A_PUBLIC_HISTORICAL",
            "mode_label": "PUBLIC HISTORICAL DATA (DELAYED / UNOFFICIAL)",
            "data_source": self.name,
            "is_live": False,
            "is_simulated": False,
            "is_stale": is_stale,
            "cached": False,
            "data_timestamp_utc": iso_utc(utc_of(data_ts)),
            "data_timestamp_ist": iso_ist(utc_of(data_ts)),
            "latest_bar_ist": bars[-1]["time_ist"],
            "fetched_at_utc": iso_utc(now_u),
            "fetched_at_ist": iso_ist(now_u),
            "data_age_seconds": age_sec,
            "volume_available": volume_available,
            "nonzero_volume_bars": nonzero_vol,
            "bar_count": len(bars),
            "last_price": round(float(last_close), 2),
            "prev_close": round(float(ref_prev), 2) if ref_prev else None,
            "change": change,
            "change_pct": change_pct,
            "day_high": round(max(b["h"] for b in bars[-min(len(bars), 75):]), 2),
            "day_low": round(min(b["l"] for b in bars[-min(len(bars), 75):]), 2),
            "lot_size_reference": inst["lot_size_reference"],
            "notes": notes,
            "bars": bars,
        }


class SampleDataAdapter(BaseDataProvider):
    """Deterministic simulated dataset for Mode B testing (NEVER labelled live)."""

    name = "Simulated Sample Dataset (Demo Only)"

    def fetch(self, instrument_id: str, timeframe: str, rng: Optional[str] = None) -> Dict[str, Any]:
        inst = INSTRUMENTS[instrument_id]
        tf_cfg = TIMEFRAME_CONFIG[timeframe]
        chosen_range = rng if (rng in VALID_RANGES) else tf_cfg["default_range"]
        step = tf_cfg["seconds"]
        count = 240 if timeframe != "1d" else 220

        # Deterministic seed per instrument + timeframe
        seed = hash((instrument_id, timeframe)) & 0xFFFF
        r = random.Random(seed)
        base = inst["sample_base"]
        vol_scale = inst["sample_step_pct"] * (1.8 if timeframe == "1d" else 1.0)

        # Anchor strictly to a past historical weekday ending Friday 2026-12-18 15:15 IST
        end_ist = datetime.datetime(2026, 12, 18, 15, 15)
        end_utc = end_ist - IST_OFFSET
        end_ts = ts_of(end_utc)

        bars: List[Dict[str, Any]] = []
        price = base * 0.985
        for i in range(count):
            t = end_ts - (count - 1 - i) * step
            # Smooth regime wave so EMA/RSI/MACD behave realistically in demo tests
            drift = 0.00028 * math.sin(i / 18.0) + 0.00012
            ret = drift + r.gauss(0, vol_scale)
            o = price
            c = max(100.0, o * (1.0 + ret))
            wick_up = abs(r.gauss(0, vol_scale * 0.6)) * o
            wick_dn = abs(r.gauss(0, vol_scale * 0.6)) * o
            h = max(o, c) + wick_up
            l = min(o, c) - wick_dn
            vol = int(max(1000, r.gauss(85000, 22000)))
            bars.append(
                {
                    "t": int(t),
                    "time_ist": ts_to_ist_str(int(t)),
                    "o": round(o, 2),
                    "h": round(h, 2),
                    "l": round(l, 2),
                    "c": round(c, 2),
                    "v": vol,
                }
            )
            price = c

        now_u = utc_now()
        last_close = bars[-1]["c"]
        prev_close = bars[-2]["c"] if len(bars) >= 2 else bars[0]["o"]
        change = round(last_close - prev_close, 2)
        change_pct = round((change / prev_close) * 100.0, 2) if prev_close else 0.0

        return {
            "instrument": inst["id"],
            "name": inst["name"],
            "symbol": f"SIM:{inst['id']}",
            "exchange": inst["exchange"],
            "currency": "INR",
            "timezone": "Asia/Kolkata",
            "timeframe": timeframe,
            "range": chosen_range,
            "mode": "MODE_B_SIMULATED_SAMPLE",
            "mode_label": "SIMULATED SAMPLE DATA (NOT LIVE)",
            "data_source": self.name,
            "is_live": False,
            "is_simulated": True,
            "is_stale": True,
            "cached": False,
            "data_timestamp_utc": iso_utc(utc_of(bars[-1]["t"])),
            "data_timestamp_ist": iso_ist(utc_of(bars[-1]["t"])),
            "latest_bar_ist": bars[-1]["time_ist"],
            "fetched_at_utc": iso_utc(now_u),
            "fetched_at_ist": iso_ist(now_u),
            "data_age_seconds": max(0, int(time.time()) - bars[-1]["t"]),
            "volume_available": True,
            "nonzero_volume_bars": len(bars),
            "bar_count": len(bars),
            "last_price": last_close,
            "prev_close": prev_close,
            "change": change,
            "change_pct": change_pct,
            "day_high": round(max(b["h"] for b in bars[-75:]), 2),
            "day_low": round(min(b["l"] for b in bars[-75:]), 2),
            "lot_size_reference": inst["lot_size_reference"],
            "notes": [
                "SIMULATED SAMPLE DATA — synthetic candles generated deterministically for UI and calculation testing.",
                "Do NOT use these prices or signals for real trading decisions.",
            ],
            "bars": bars,
        }


class AuthorisedBrokerAdapterStub(BaseDataProvider):
    """Placeholder adapter for Mode C — future authorised broker/data API."""

    name = "Authorised Real-Time Provider (Not Configured)"

    def fetch(self, instrument_id: str, timeframe: str, rng: Optional[str] = None) -> Dict[str, Any]:
        return {
            "instrument": instrument_id,
            "name": INSTRUMENTS[instrument_id]["name"],
            "symbol": INSTRUMENTS[instrument_id]["symbol"],
            "exchange": INSTRUMENTS[instrument_id]["exchange"],
            "currency": "INR",
            "timezone": "Asia/Kolkata",
            "timeframe": timeframe,
            "range": rng or TIMEFRAME_CONFIG[timeframe]["default_range"],
            "mode": "MODE_C_LIVE_UNCONFIGURED",
            "mode_label": "LIVE PROVIDER NOT CONFIGURED",
            "data_source": self.name,
            "is_live": False,
            "is_simulated": False,
            "is_stale": True,
            "cached": False,
            "data_timestamp_utc": None,
            "data_timestamp_ist": None,
            "latest_bar_ist": None,
            "fetched_at_utc": iso_utc(),
            "fetched_at_ist": iso_ist(),
            "data_age_seconds": None,
            "volume_available": False,
            "nonzero_volume_bars": 0,
            "bar_count": 0,
            "last_price": None,
            "prev_close": None,
            "change": None,
            "change_pct": None,
            "day_high": None,
            "day_low": None,
            "lot_size_reference": INSTRUMENTS[instrument_id]["lot_size_reference"],
            "notes": [
                "No real-time market-data source or broker API key is connected.",
                "Switch to Mode A (Public Historical Data) for delayed historical analysis or Mode B for simulated demo testing.",
            ],
            "bars": [],
        }


class DataManager:
    """Routes requests across MODE_A, MODE_B, and MODE_C transparently."""

    def __init__(self):
        self.yahoo = YahooFinanceAdapter()
        self.sample = SampleDataAdapter()
        self.live_stub = AuthorisedBrokerAdapterStub()

    def get_candles(
        self,
        instrument: str = "NIFTY",
        timeframe: str = "15m",
        rng: Optional[str] = None,
        mode: str = "auto",
        force: bool = False,
    ) -> Dict[str, Any]:
        inst_id = normalize_instrument(instrument)
        tf = normalize_timeframe(timeframe)
        req_mode = (mode or "auto").strip().lower()

        if req_mode in ("mode_c", "live", "broker"):
            return self.live_stub.fetch(inst_id, tf, rng)

        if req_mode in ("mode_b", "sample", "demo", "simulated"):
            return self.sample.fetch(inst_id, tf, rng)

        # auto or mode_a: try real public historical Yahoo data first
        try:
            return self.yahoo.fetch(inst_id, tf, rng, force=force)
        except DataProviderError as err:
            if req_mode == "mode_a":
                raise
            # Transparent fallback to clearly labelled MODE B
            payload = self.sample.fetch(inst_id, tf, rng)
            payload["fallback_reason"] = str(err)
            payload["notes"].insert(
                0, f"Public provider failed ({err}). Showing clearly labelled SIMULATED SAMPLE DATA (MODE B)."
            )
            return payload

    def status(self) -> Dict[str, Any]:
        import os

        broker_configured = bool(os.environ.get("BROKER_API_KEY") and os.environ.get("BROKER_API_SECRET"))
        return {
            "active_default_mode": "MODE_A_PUBLIC_HISTORICAL",
            "live_provider_configured": broker_configured,
            "providers": [
                {
                    "id": "yahoo_public",
                    "name": "Yahoo Finance Public Chart API",
                    "mode": "MODE_A_PUBLIC_HISTORICAL",
                    "requires_api_key": False,
                    "cost": "₹0 (Unofficial public endpoint)",
                    "real_time": False,
                    "supported_instruments": ["NIFTY 50 (^NSEI)", "SENSEX (^BSESN)"],
                    "supported_timeframes": ["1m (5d max)", "3m (resampled from 1m)", "5m (60d max)", "15m (60d max)", "1d (2y+)"],
                    "last_success_utc": self.yahoo.last_success_utc,
                    "last_error": self.yahoo.last_error,
                    "last_error_utc": self.yahoo.last_error_utc,
                    "requests_this_session": self.yahoo.request_count,
                    "cache_ttl_seconds": CACHE_TTL_SEC,
                    "status": "AVAILABLE" if self.yahoo.last_error is None else "DEGRADED",
                },
                {
                    "id": "sample_demo",
                    "name": "Deterministic Simulated Sample Provider",
                    "mode": "MODE_B_SIMULATED_SAMPLE",
                    "requires_api_key": False,
                    "cost": "₹0 (Offline local synthesis)",
                    "real_time": False,
                    "supported_instruments": ["NIFTY 50", "SENSEX"],
                    "supported_timeframes": ["1m", "3m", "5m", "15m", "1d"],
                    "status": "READY_FALLBACK",
                },
                {
                    "id": "authorised_broker",
                    "name": "Authorised Broker / Live Market Feed",
                    "mode": "MODE_C_LIVE_UNCONFIGURED",
                    "requires_api_key": True,
                    "cost": "Paid / Broker Subscription",
                    "real_time": True,
                    "status": "CONFIGURED" if broker_configured else "NOT_CONFIGURED",
                    "notes": "Connect an eligible SEBI-registered broker API (e.g., Zerodha Kite, Upstox, Dhan, Angel One) to enable live tick & actual option-chain pricing.",
                },
            ],
        }


# Need urllib.parse inside module scope
import urllib.parse  # noqa: E402
