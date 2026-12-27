"""Pure-Python technical analysis indicator engine for CHRISTO ANALYSE.

Calculates:
  - EMA 20, EMA 50, EMA 200
  - RSI (14, Wilder's smoothing)
  - MACD (12, 26, 9)
  - VWAP (only when valid non-zero volume exists; never fabricated)
  - Standard & Fibonacci Pivot Points (from prior session / bar range)
  - Support & Resistance zones (swing high/low clustering)
  - ATR (14, Wilder's smoothing) + ATR-based stop distances
  - Volume analysis (honest check for volume availability)
  - Candlestick structure recognition
  - Trend analysis

Never invents missing indicator values: returns None when history is insufficient.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

from .time_utils import ts_to_ist_date


def _round2(val: Optional[float]) -> Optional[float]:
    return None if val is None else round(float(val), 2)


def _round4(val: Optional[float]) -> Optional[float]:
    return None if val is None else round(float(val), 4)


def ema_series(values: List[float], period: int) -> List[Optional[float]]:
    n = len(values)
    if n < period or period <= 0:
        return [None] * n
    out: List[Optional[float]] = [None] * n
    sma = sum(values[:period]) / period
    out[period - 1] = sma
    k = 2.0 / (period + 1.0)
    prev = sma
    for i in range(period, n):
        cur = values[i] * k + prev * (1.0 - k)
        out[i] = cur
        prev = cur
    return out


def rsi_series(closes: List[float], period: int = 14) -> List[Optional[float]]:
    n = len(closes)
    out: List[Optional[float]] = [None] * n
    if n <= period:
        return out
    gains: List[float] = []
    losses: List[float] = []
    for i in range(1, period + 1):
        delta = closes[i] - closes[i - 1]
        gains.append(max(delta, 0.0))
        losses.append(max(-delta, 0.0))
    avg_gain = sum(gains) / period
    avg_loss = sum(losses) / period

    def _rsi(ag: float, al: float) -> float:
        if al == 0:
            return 100.0 if ag > 0 else 50.0
        rs = ag / al
        return 100.0 - (100.0 / (1.0 + rs))

    out[period] = _rsi(avg_gain, avg_loss)
    for i in range(period + 1, n):
        delta = closes[i] - closes[i - 1]
        g = max(delta, 0.0)
        lo = max(-delta, 0.0)
        avg_gain = (avg_gain * (period - 1) + g) / period
        avg_loss = (avg_loss * (period - 1) + lo) / period
        out[i] = _rsi(avg_gain, avg_loss)
    return out


def macd_series(
    closes: List[float], fast: int = 12, slow: int = 26, signal: int = 9
) -> Tuple[List[Optional[float]], List[Optional[float]], List[Optional[float]]]:
    n = len(closes)
    ema_fast = ema_series(closes, fast)
    ema_slow = ema_series(closes, slow)
    macd_line: List[Optional[float]] = [None] * n
    valid_macd: List[float] = []
    valid_idx: List[int] = []
    for i in range(n):
        if ema_fast[i] is not None and ema_slow[i] is not None:
            v = ema_fast[i] - ema_slow[i]
            macd_line[i] = v
            valid_macd.append(v)
            valid_idx.append(i)
    sig_compact = ema_series(valid_macd, signal)
    signal_line: List[Optional[float]] = [None] * n
    hist: List[Optional[float]] = [None] * n
    for pos, idx in enumerate(valid_idx):
        s = sig_compact[pos]
        if s is not None:
            signal_line[idx] = s
            hist[idx] = macd_line[idx] - s  # type: ignore[operator]
    return macd_line, signal_line, hist


def atr_series(bars: List[Dict[str, Any]], period: int = 14) -> List[Optional[float]]:
    n = len(bars)
    out: List[Optional[float]] = [None] * n
    if n < period:
        return out
    trs: List[float] = []
    for i, b in enumerate(bars):
        if i == 0:
            tr = float(b["h"]) - float(b["l"])
        else:
            prev_c = float(bars[i - 1]["c"])
            tr = max(
                float(b["h"]) - float(b["l"]),
                abs(float(b["h"]) - prev_c),
                abs(float(b["l"]) - prev_c),
            )
        trs.append(tr)
    # Wilder's initial ATR
    first_atr = sum(trs[:period]) / period
    out[period - 1] = first_atr
    prev_atr = first_atr
    for i in range(period, n):
        cur = (prev_atr * (period - 1) + trs[i]) / period
        out[i] = cur
        prev_atr = cur
    return out


def vwap_series(bars: List[Dict[str, Any]]) -> Tuple[List[Optional[float]], bool]:
    """Session-anchored VWAP. Strictly returns Nones if volume is absent/zero."""
    total_vol = sum(int(b.get("v") or 0) for b in bars)
    if total_vol <= 0:
        return [None] * len(bars), False
    out: List[Optional[float]] = []
    cur_date: Optional[str] = None
    cum_pv = 0.0
    cum_v = 0.0
    for b in bars:
        d = ts_to_ist_date(int(b["t"]))
        if d != cur_date:
            cur_date = d
            cum_pv = 0.0
            cum_v = 0.0
        tp = (float(b["h"]) + float(b["l"]) + float(b["c"])) / 3.0
        v = float(b.get("v") or 0)
        cum_pv += tp * v
        cum_v += v
        out.append((cum_pv / cum_v) if cum_v > 0 else None)
    return out, True


def compute_pivots(bars: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Compute Classic Standard & Fibonacci pivots from the previous session."""
    if not bars:
        return {"available": False, "reason": "No candles available."}
    # Group by IST date
    by_day: Dict[str, List[Dict[str, Any]]] = {}
    for b in bars:
        d = ts_to_ist_date(int(b["t"]))
        by_day.setdefault(d, []).append(b)
    days = sorted(by_day.keys())
    if len(days) >= 2:
        ref_day = days[-2]
        ref_bars = by_day[ref_day]
        source_label = f"Previous session ({ref_day})"
    else:
        ref_day = days[-1]
        ref_bars = by_day[ref_day]
        source_label = f"Current window range ({ref_day}; prior session unavailable)"

    h = max(float(b["h"]) for b in ref_bars)
    l = min(float(b["l"]) for b in ref_bars)
    c = float(ref_bars[-1]["c"])
    p = (h + l + c) / 3.0
    rng = h - l
    return {
        "available": True,
        "reference_session": ref_day,
        "source_label": source_label,
        "prev_high": round(h, 2),
        "prev_low": round(l, 2),
        "prev_close": round(c, 2),
        "standard": {
            "pp": round(p, 2),
            "r1": round(2 * p - l, 2),
            "r2": round(p + rng, 2),
            "r3": round(h + 2 * (p - l), 2),
            "s1": round(2 * p - h, 2),
            "s2": round(p - rng, 2),
            "s3": round(l - 2 * (h - p), 2),
        },
        "fibonacci": {
            "pp": round(p, 2),
            "r1": round(p + 0.382 * rng, 2),
            "r2": round(p + 0.618 * rng, 2),
            "r3": round(p + 1.000 * rng, 2),
            "s1": round(p - 0.382 * rng, 2),
            "s2": round(p - 0.618 * rng, 2),
            "s3": round(p - 1.000 * rng, 2),
        },
    }


def compute_support_resistance(bars: List[Dict[str, Any]], window: int = 3) -> Dict[str, Any]:
    """Identify support & resistance levels by clustering fractal swing highs/lows."""
    n = len(bars)
    if n < window * 2 + 3:
        return {"available": False, "supports": [], "resistances": [], "reason": "Insufficient candles for swing analysis."}
    last_price = float(bars[-1]["c"])
    raw_highs: List[float] = []
    raw_lows: List[float] = []
    for i in range(window, n - window):
        h = float(bars[i]["h"])
        l = float(bars[i]["l"])
        if all(h >= float(bars[j]["h"]) for j in range(i - window, i + window + 1) if j != i):
            raw_highs.append(h)
        if all(l <= float(bars[j]["l"]) for j in range(i - window, i + window + 1) if j != i):
            raw_lows.append(l)

    tolerance = last_price * 0.002  # 0.20% clustering band

    def _cluster(levels: List[float]) -> List[Dict[str, Any]]:
        if not levels:
            return []
        levels_sorted = sorted(levels)
        clusters: List[List[float]] = [[levels_sorted[0]]]
        for lv in levels_sorted[1:]:
            if abs(lv - (sum(clusters[-1]) / len(clusters[-1]))) <= tolerance:
                clusters[-1].append(lv)
            else:
                clusters.append([lv])
        result = []
        for cl in clusters:
            avg = sum(cl) / len(cl)
            result.append(
                {
                    "price": round(avg, 2),
                    "touches": len(cl),
                    "zone_low": round(min(cl), 2),
                    "zone_high": round(max(cl), 2),
                    "distance_pct": round(((avg - last_price) / last_price) * 100.0, 2),
                }
            )
        return result

    all_levels = _cluster(raw_highs + raw_lows)
    supports = sorted([lv for lv in all_levels if lv["price"] < last_price], key=lambda x: abs(last_price - x["price"]))[:4]
    resistances = sorted([lv for lv in all_levels if lv["price"] >= last_price], key=lambda x: abs(x["price"] - last_price))[:4]
    return {
        "available": True,
        "supports": supports,
        "resistances": resistances,
        "cluster_tolerance_pct": 0.20,
    }


def analyze_candlestick_structure(bars: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Classify the latest completed candlestick structure and recent swing bias."""
    if not bars:
        return {"pattern": "None", "bias": "NEUTRAL", "details": "No bars available."}
    last = bars[-1]
    o, h, l, c = float(last["o"]), float(last["h"]), float(last["l"]), float(last["c"])
    rng = max(h - l, 1e-6)
    body = abs(c - o)
    upper_wick = h - max(o, c)
    lower_wick = min(o, c) - l
    body_pct = (body / rng) * 100.0

    patterns: List[str] = []
    bias = "NEUTRAL"
    if body_pct <= 12.0:
        patterns.append("Doji (Indecision)")
    elif lower_wick >= body * 2.0 and upper_wick <= body * 0.6:
        patterns.append("Hammer / Lower-Wick Rejection")
        bias = "BULLISH"
    elif upper_wick >= body * 2.0 and lower_wick <= body * 0.6:
        patterns.append("Shooting Star / Upper-Wick Rejection")
        bias = "BEARISH"
    elif body_pct >= 70.0:
        if c > o:
            patterns.append("Strong Bullish Marubozu-like Candle")
            bias = "BULLISH"
        else:
            patterns.append("Strong Bearish Marubozu-like Candle")
            bias = "BEARISH"

    if len(bars) >= 2:
        prev = bars[-2]
        po, ph, pl, pc = float(prev["o"]), float(prev["h"]), float(prev["l"]), float(prev["c"])
        if c > o and pc < po and c >= po and o <= pc:
            patterns.append("Bullish Engulfing")
            bias = "BULLISH"
        elif c < o and pc > po and o >= pc and c <= po:
            patterns.append("Bearish Engulfing")
            bias = "BEARISH"
        if h <= ph and l >= pl:
            patterns.append("Inside Bar (Compression)")

    if not patterns:
        patterns.append("Bullish Body" if c > o else "Bearish Body" if c < o else "Flat Candle")
        bias = "BULLISH" if c > o else "BEARISH" if c < o else "NEUTRAL"

    # Market structure over last 20 candles (HH/HL vs LH/LL)
    structure = "INSUFFICIENT_DATA"
    if len(bars) >= 20:
        first_half = bars[-20:-10]
        second_half = bars[-10:]
        hh = max(b["h"] for b in second_half) > max(b["h"] for b in first_half)
        hl = min(b["l"] for b in second_half) > min(b["l"] for b in first_half)
        lh = max(b["h"] for b in second_half) < max(b["h"] for b in first_half)
        ll = min(b["l"] for b in second_half) < min(b["l"] for b in first_half)
        if hh and hl:
            structure = "Higher Highs & Higher Lows (Uptrend)"
        elif lh and ll:
            structure = "Lower Highs & Lower Lows (Downtrend)"
        else:
            structure = "Range / Mixed Structure"

    return {
        "latest_pattern": patterns[0],
        "patterns": patterns,
        "candle_bias": bias,
        "body_pct": round(body_pct, 1),
        "upper_wick": round(upper_wick, 2),
        "lower_wick": round(lower_wick, 2),
        "structure": structure,
    }


def analyze_volume(bars: List[Dict[str, Any]], volume_available: bool) -> Dict[str, Any]:
    if not volume_available:
        return {
            "available": False,
            "status": "UNAVAILABLE",
            "latest": None,
            "avg_20": None,
            "ratio": None,
            "note": "Provider reports zero/missing volume for intraday index candles. Daily timeframe or authorised futures/broker feed required for volume confirmation.",
        }
    vols = [int(b.get("v") or 0) for b in bars]
    if len(vols) < 20:
        return {
            "available": True,
            "status": "INSUFFICIENT_HISTORY",
            "latest": vols[-1] if vols else None,
            "avg_20": None,
            "ratio": None,
            "note": "Fewer than 20 candles available for volume moving average.",
        }
    avg20 = sum(vols[-21:-1]) / 20.0 if len(vols) >= 21 else sum(vols[-20:]) / 20.0
    latest = vols[-1]
    ratio = round(latest / avg20, 2) if avg20 > 0 else None
    note = (
        f"Above average ({ratio:.2f}x 20-bar mean)" if (ratio and ratio >= 1.2)
        else f"Below average ({ratio:.2f}x 20-bar mean)" if (ratio and ratio <= 0.8)
        else f"Normal volume ({ratio:.2f}x 20-bar mean)" if ratio
        else "Zero average volume"
    )
    return {
        "available": True,
        "status": "VALID",
        "latest": latest,
        "avg_20": int(round(avg20)),
        "ratio": ratio,
        "note": note,
    }


def compute_all_indicators(bars: List[Dict[str, Any]], volume_available: bool) -> Dict[str, Any]:
    """Compute complete indicator suite plus overlay series aligned with bars."""
    n = len(bars)
    if n == 0:
        return {"available": False, "reason": "No candles provided.", "bar_count": 0}

    closes = [float(b["c"]) for b in bars]
    ema20 = ema_series(closes, 20)
    ema50 = ema_series(closes, 50)
    ema200 = ema_series(closes, 200)
    rsi14 = rsi_series(closes, 14)
    macd_l, macd_s, macd_h = macd_series(closes, 12, 26, 9)
    atr14 = atr_series(bars, 14)
    vwap_l, vwap_ok = vwap_series(bars) if volume_available else ([None] * n, False)

    latest_c = closes[-1]
    e20, e50, e200 = ema20[-1], ema50[-1], ema200[-1]
    r14 = rsi14[-1]
    ml, ms, mh = macd_l[-1], macd_s[-1], macd_h[-1]
    a14 = atr14[-1]
    vw = vwap_l[-1]

    # Trend summary from available EMAs
    trend = "INSUFFICIENT_DATA"
    if e20 is not None and e50 is not None:
        if e200 is not None:
            if latest_c > e20 > e50 > e200:
                trend = "STRONG_UPTREND"
            elif latest_c < e20 < e50 < e200:
                trend = "STRONG_DOWNTREND"
            elif latest_c > e50 and e20 > e50:
                trend = "BULLISH_BIAS"
            elif latest_c < e50 and e20 < e50:
                trend = "BEARISH_BIAS"
            else:
                trend = "SIDEWAYS_MIXED"
        else:
            if latest_c > e20 > e50:
                trend = "BULLISH_BIAS"
            elif latest_c < e20 < e50:
                trend = "BEARISH_BIAS"
            else:
                trend = "SIDEWAYS_MIXED"

    pivots = compute_pivots(bars)
    sr = compute_support_resistance(bars)
    candle = analyze_candlestick_structure(bars)
    volume = analyze_volume(bars, volume_available)

    # Opening range (first 15 min of latest IST session)
    latest_date = ts_to_ist_date(int(bars[-1]["t"]))
    today_bars = [b for b in bars if ts_to_ist_date(int(b["t"])) == latest_date]
    or_bars = today_bars[:3] if len(today_bars) >= 3 else today_bars
    opening_range = (
        {
            "session_date": latest_date,
            "high": round(max(b["h"] for b in or_bars), 2),
            "low": round(min(b["l"] for b in or_bars), 2),
            "midpoint": round((max(b["h"] for b in or_bars) + min(b["l"] for b in or_bars)) / 2.0, 2),
            "bars_used": len(or_bars),
        }
        if or_bars
        else None
    )

    # Chart overlay arrays (aligned timestamps)
    series_out = {
        "ema20": [{"t": bars[i]["t"], "value": round(ema20[i], 2)} for i in range(n) if ema20[i] is not None],
        "ema50": [{"t": bars[i]["t"], "value": round(ema50[i], 2)} for i in range(n) if ema50[i] is not None],
        "ema200": [{"t": bars[i]["t"], "value": round(ema200[i], 2)} for i in range(n) if ema200[i] is not None],
        "vwap": [{"t": bars[i]["t"], "value": round(vwap_l[i], 2)} for i in range(n) if vwap_l[i] is not None],
        "rsi14": [{"t": bars[i]["t"], "value": round(rsi14[i], 2)} for i in range(n) if rsi14[i] is not None],
        "macd": [
            {
                "t": bars[i]["t"],
                "macd": round(macd_l[i], 3),
                "signal": round(macd_s[i], 3) if macd_s[i] is not None else None,
                "hist": round(macd_h[i], 3) if macd_h[i] is not None else None,
            }
            for i in range(n)
            if macd_l[i] is not None
        ],
    }

    return {
        "available": True,
        "bar_count": n,
        "latest_price": round(latest_c, 2),
        "trend": trend,
        "latest": {
            "ema20": _round2(e20),
            "ema50": _round2(e50),
            "ema200": _round2(e200),
            "rsi14": _round2(r14),
            "macd": _round4(ml),
            "macd_signal": _round4(ms),
            "macd_hist": _round4(mh),
            "atr14": _round2(a14),
            "atr_pct": round((a14 / latest_c) * 100.0, 3) if (a14 and latest_c) else None,
            "atr_stop_1_5x": _round2(a14 * 1.5) if a14 else None,
            "atr_stop_2x": _round2(a14 * 2.0) if a14 else None,
            "vwap": _round2(vw) if vwap_ok else None,
            "vwap_available": vwap_ok,
        },
        "pivots": pivots,
        "support_resistance": sr,
        "candlestick": candle,
        "volume": volume,
        "opening_range": opening_range,
        "series": series_out,
    }
