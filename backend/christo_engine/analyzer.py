"""Automated NIFTY 50 & SENSEX Scenario Analyzer (CE / PE / WAIT).

Adapts day-trader-skill/trader-entry (completed-bar confirmation) and
trader-exit (ATR / structure stop-loss and R-multiple targets) to produce
transparent index-level scenarios without fabricating option strikes,
expiries, or premiums.
"""

from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Dict, List, Optional

from .indicators import compute_all_indicators

MIN_BARS_REQUIRED = 35
CENT = Decimal("0.01")


def _r2(val: Optional[float]) -> Optional[float]:
    if val is None:
        return None
    return float(Decimal(str(val)).quantize(CENT, rounding=ROUND_HALF_UP))


def build_analysis(market_data: Dict[str, Any], min_rr: float = 1.5, atr_mult: float = 1.5) -> Dict[str, Any]:
    bars: List[Dict[str, Any]] = market_data.get("bars") or []
    instrument_name = market_data.get("name", market_data.get("instrument", "UNKNOWN"))
    mode = market_data.get("mode", "MODE_C_LIVE_UNCONFIGURED")
    mode_label = market_data.get("mode_label", "UNKNOWN")
    data_source = market_data.get("data_source", "Unknown")
    data_ts = market_data.get("data_timestamp_ist") or "Unavailable"

    # MODE C: Live provider not configured — return safe WAIT / NO TRADE
    if mode == "MODE_C_LIVE_UNCONFIGURED" or len(bars) == 0:
        return {
            "instrument": instrument_name,
            "symbol": market_data.get("symbol"),
            "timeframe": market_data.get("timeframe"),
            "direction": "WAIT",
            "option_bias": "NONE",
            "status_summary": "Live provider not configured — no trade scenario generated.",
            "entry_zone": None,
            "target_1": None,
            "target_2": None,
            "target_3": None,
            "stop_loss": None,
            "risk_points": None,
            "risk_reward": None,
            "supporting_conditions": [],
            "contradicting_conditions": ["No real-time market-data feed is connected (MODE C)."],
            "invalidation_conditions": ["Connect an authorised provider or switch to Mode A (Public Historical) / Mode B (Simulated Demo)."],
            "data_source": data_source,
            "data_timestamp": data_ts,
            "data_status": mode_label,
            "is_simulated": False,
            "is_live": False,
            "options_disclaimer": "Index-level analysis only. No option strikes, expiries, or premiums are invented. Use actual broker option-chain quotes before entering any CE/PE contract.",
            "indicators": {"available": False, "bar_count": 0},
        }

    ind = compute_all_indicators(bars, bool(market_data.get("volume_available")))
    if len(bars) < MIN_BARS_REQUIRED or ind["latest"]["ema20"] is None or ind["latest"]["rsi14"] is None or ind["latest"]["atr14"] is None:
        return {
            "instrument": instrument_name,
            "symbol": market_data.get("symbol"),
            "timeframe": market_data.get("timeframe"),
            "direction": "WAIT",
            "option_bias": "NONE",
            "status_summary": f"Insufficient candle history ({len(bars)} bars; minimum {MIN_BARS_REQUIRED} required for EMA/RSI/MACD/ATR).",
            "entry_zone": None,
            "target_1": None,
            "target_2": None,
            "target_3": None,
            "stop_loss": None,
            "risk_points": None,
            "risk_reward": None,
            "supporting_conditions": [],
            "contradicting_conditions": [f"Only {len(bars)} closed candles available (need at least {MIN_BARS_REQUIRED})."],
            "invalidation_conditions": ["Load a wider historical range or higher candle count before evaluating setups."],
            "data_source": data_source,
            "data_timestamp": data_ts,
            "data_status": mode_label,
            "is_simulated": bool(market_data.get("is_simulated")),
            "is_live": bool(market_data.get("is_live")),
            "options_disclaimer": "Index-level analysis only. No option strikes, expiries, or premiums are invented.",
            "indicators": ind,
        }

    lt = ind["latest"]
    price = float(bars[-1]["c"])
    ema20, ema50, ema200 = lt["ema20"], lt["ema50"], lt["ema200"]
    rsi = lt["rsi14"]
    macd_l, macd_s, macd_h = lt["macd"], lt["macd_signal"], lt["macd_hist"]
    atr = float(lt["atr14"])
    vwap = lt["vwap"]
    orr = ind.get("opening_range")
    sr = ind.get("support_resistance") or {}
    candle = ind.get("candlestick") or {}

    bull_points: List[str] = []
    bear_points: List[str] = []

    # 1. Price vs EMA 20
    if price > ema20:
        bull_points.append(f"Close ₹{price:,.2f} is above EMA 20 (₹{ema20:,.2f})")
    else:
        bear_points.append(f"Close ₹{price:,.2f} is below EMA 20 (₹{ema20:,.2f})")

    # 2. EMA 20 vs EMA 50 alignment
    if ema50 is not None:
        if ema20 > ema50:
            bull_points.append(f"EMA 20 (₹{ema20:,.2f}) is above EMA 50 (₹{ema50:,.2f})")
        else:
            bear_points.append(f"EMA 20 (₹{ema20:,.2f}) is below EMA 50 (₹{ema50:,.2f})")

    # 3. EMA 200 macro filter (only if sufficient history)
    if ema200 is not None:
        if price > ema200:
            bull_points.append(f"Close is above EMA 200 (₹{ema200:,.2f})")
        else:
            bear_points.append(f"Close is below EMA 200 (₹{ema200:,.2f})")

    # 4. RSI momentum band
    if 52.0 <= rsi <= 72.0:
        bull_points.append(f"RSI(14) at {rsi:.1f} supports bullish momentum without extreme overbought reading")
    elif 28.0 <= rsi <= 48.0:
        bear_points.append(f"RSI(14) at {rsi:.1f} supports bearish momentum without extreme oversold reading")
    elif rsi > 72.0:
        bear_points.append(f"RSI(14) at {rsi:.1f} is overbought — exhaustion risk for fresh CE chase")
    elif rsi < 28.0:
        bull_points.append(f"RSI(14) at {rsi:.1f} is oversold — bounce risk for fresh PE chase")

    # 5. MACD histogram / signal cross
    if macd_l is not None and macd_s is not None and macd_h is not None:
        if macd_h > 0 and macd_l > macd_s:
            bull_points.append(f"MACD ({macd_l:.2f}) is above signal ({macd_s:.2f}), histogram +{macd_h:.2f}")
        elif macd_h < 0 and macd_l < macd_s:
            bear_points.append(f"MACD ({macd_l:.2f}) is below signal ({macd_s:.2f}), histogram {macd_h:.2f}")

    # 6. VWAP confirmation (only if real volume exists)
    if vwap is not None:
        if price > vwap:
            bull_points.append(f"Price holds above VWAP (₹{vwap:,.2f})")
        else:
            bear_points.append(f"Price holds below VWAP (₹{vwap:,.2f})")

    # 7. Opening Range breakout check (adapted from trader-entry)
    if orr and orr.get("high") and orr.get("low"):
        if price > orr["high"]:
            bull_points.append(f"Closed above 15m opening range high (₹{orr['high']:,.2f})")
        elif price < orr["low"]:
            bear_points.append(f"Closed below 15m opening range low (₹{orr['low']:,.2f})")

    # 8. Candlestick bias
    cb = candle.get("candle_bias")
    if cb == "BULLISH":
        bull_points.append(f"Latest candle structure: {candle.get('latest_pattern')}")
    elif cb == "BEARISH":
        bear_points.append(f"Latest candle structure: {candle.get('latest_pattern')}")

    b_count = len(bull_points)
    s_count = len(bear_points)
    total_eval = b_count + s_count

    # Strict decision rule: require clear edge (>= 2 condition advantage and >= 4 supporting)
    # Otherwise honestly return WAIT / NO TRADE
    direction = "WAIT"
    option_bias = "NONE"
    supporting: List[str] = []
    contradicting: List[str] = []
    invalidation: List[str] = []
    entry_zone = None
    stop_loss = None
    t1 = t2 = t3 = None
    risk_pts = None
    rr_str = None
    status_summary = ""

    band = max(price * 0.0005, atr * 0.2)

    if b_count >= 4 and (b_count - s_count) >= 2 and not (rsi > 76.0):
        direction = "BULLISH"
        option_bias = "CE"
        supporting = bull_points
        contradicting = bear_points
        entry_low = _r2(price - band)
        entry_high = _r2(price + band)
        entry_zone = {"low": entry_low, "high": entry_high, "ref": _r2(price)}
        sl_raw = price - atr * atr_mult
        # Respect nearest support if closer within sensible range (>0.05% away)
        supports = sr.get("supports") or []
        if supports:
            near_s = float(supports[0]["price"])
            if 0.001 * price < (price - near_s) < atr * 2.5:
                sl_raw = min(sl_raw, near_s - atr * 0.25)
        stop_loss = _r2(sl_raw)
        risk_pts = _r2(price - stop_loss)
        if risk_pts and risk_pts >= price * 0.0005:
            t1 = _r2(price + risk_pts * max(1.0, min_rr - 0.5))
            t2 = _r2(price + risk_pts * max(1.5, min_rr))
            t3 = _r2(price + risk_pts * max(2.5, min_rr + 1.0))
            rr_str = f"1 : {((t2 - price) / risk_pts):.2f}"
        invalidation = [
            f"Completed {market_data.get('timeframe')} candle close below stop-loss ₹{stop_loss:,.2f}",
            f"EMA 20 (₹{ema20:,.2f}) rolling below EMA 50" + (f" (₹{ema50:,.2f})" if ema50 else ""),
            "Loss of opening-range midpoint or sudden reversal candle on closing basis",
        ]
        status_summary = (
            f"Bullish index alignment ({b_count} supporting vs {s_count} contradicting conditions). "
            f"Index-level potential CE bias — verify actual option chain premium, IV, and liquidity before any trade."
        )
    elif s_count >= 4 and (s_count - b_count) >= 2 and not (rsi < 24.0):
        direction = "BEARISH"
        option_bias = "PE"
        supporting = bear_points
        contradicting = bull_points
        entry_low = _r2(price - band)
        entry_high = _r2(price + band)
        entry_zone = {"low": entry_low, "high": entry_high, "ref": _r2(price)}
        sl_raw = price + atr * atr_mult
        resistances = sr.get("resistances") or []
        if resistances:
            near_r = float(resistances[0]["price"])
            if 0.001 * price < (near_r - price) < atr * 2.5:
                sl_raw = max(sl_raw, near_r + atr * 0.25)
        stop_loss = _r2(sl_raw)
        risk_pts = _r2(stop_loss - price)
        if risk_pts and risk_pts >= price * 0.0005:
            t1 = _r2(price - risk_pts * max(1.0, min_rr - 0.5))
            t2 = _r2(price - risk_pts * max(1.5, min_rr))
            t3 = _r2(price - risk_pts * max(2.5, min_rr + 1.0))
            rr_str = f"1 : {((price - t2) / risk_pts):.2f}"
        invalidation = [
            f"Completed {market_data.get('timeframe')} candle close above stop-loss ₹{stop_loss:,.2f}",
            f"EMA 20 (₹{ema20:,.2f}) reclaiming above EMA 50" + (f" (₹{ema50:,.2f})" if ema50 else ""),
            "Reclaim of opening-range midpoint or bullish engulfing rejection close",
        ]
        status_summary = (
            f"Bearish index alignment ({s_count} supporting vs {b_count} contradicting conditions). "
            f"Index-level potential PE bias — verify actual option chain premium, IV, and liquidity before any trade."
        )
    else:
        direction = "WAIT"
        option_bias = "NONE"
        supporting = bull_points if b_count >= s_count else bear_points
        contradicting = bear_points if b_count >= s_count else bull_points
        invalidation = [
            "Wait for a completed candle close with clear EMA + momentum alignment (>=2 condition margin).",
            f"RSI currently {rsi:.1f}; avoid chasing extremes.",
        ]
        status_summary = (
            f"Mixed or insufficient edge ({b_count} bullish vs {s_count} bearish conditions out of {total_eval}). "
            f"Returning WAIT / NO TRADE to avoid low-conviction setups."
        )

    # Check if stale / simulated and add explicit caveat
    if market_data.get("is_simulated"):
        data_status = "SIMULATED SAMPLE DATA (NOT LIVE)"
    elif market_data.get("is_stale"):
        data_status = "PUBLIC HISTORICAL (STALE / MARKET CLOSED OR DELAYED)"
    else:
        data_status = "PUBLIC HISTORICAL (DELAYED / UNOFFICIAL)"

    return {
        "instrument": instrument_name,
        "symbol": market_data.get("symbol"),
        "timeframe": market_data.get("timeframe"),
        "direction": direction,
        "option_bias": option_bias,
        "status_summary": status_summary,
        "bullish_count": b_count,
        "bearish_count": s_count,
        "entry_zone": entry_zone,
        "target_1": t1,
        "target_2": t2,
        "target_3": t3,
        "stop_loss": stop_loss,
        "risk_points": risk_pts,
        "risk_reward": rr_str,
        "atr_multiplier": atr_mult,
        "supporting_conditions": supporting,
        "contradicting_conditions": contradicting,
        "invalidation_conditions": invalidation,
        "data_source": data_source,
        "data_timestamp": data_ts,
        "data_age_seconds": market_data.get("data_age_seconds"),
        "data_status": data_status,
        "is_simulated": bool(market_data.get("is_simulated")),
        "is_live": False,
        "volume_available": bool(market_data.get("volume_available")),
        "options_disclaimer": (
            "Index direction alone does not guarantee option contract price movement (theta decay, implied volatility, delta, and bid-ask spread apply). "
            "No option strikes, expiry dates, or premiums are fabricated here. Enter actual broker option contract quotes for option-specific planning."
        ),
        "indicators": ind,
    }
