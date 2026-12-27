"""Historical Backtesting Engine (strictly NO look-ahead bias).

Adapts the conservative tie-break philosophy of day-trader-skill/trader-timemachine
(stop-loss is ALWAYS evaluated before take-profit on any candle touching both).

How look-ahead bias is prevented:
  1. Indicators up to index `i` ONLY use candles `[0..i]`.
  2. When a signal triggers on closed candle `i`, the trade enters at candle `i + 1` OPEN
     (plus adverse slippage).
  3. Stop-loss and target are evaluated only on candles `>= i + 1`.
  4. Transaction costs (brokerage + statutory fees assumption) and slippage are deducted
     from every round trip.
"""

from __future__ import annotations

import csv
import io
import math
from typing import Any, Dict, List, Optional

from .indicators import atr_series, ema_series, macd_series, rsi_series
from .time_utils import ts_to_ist_str


def _round2(x: float) -> float:
    return round(float(x), 2)


def run_backtest(
    market_data: Dict[str, Any],
    strategy: str = "ema_rsi_trend",
    capital: float = 100000.0,
    risk_pct: float = 1.0,
    atr_sl_mult: float = 1.5,
    rr_target: float = 2.0,
    slippage_pct: float = 0.02,
    cost_per_trade_inr: float = 60.0,
) -> Dict[str, Any]:
    bars: List[Dict[str, Any]] = market_data.get("bars") or []
    n = len(bars)
    if n < 60:
        return {
            "ok": False,
            "error": f"Insufficient historical candles ({n}; minimum 60 required for reliable backtesting).",
            "trades": [],
            "equity_curve": [],
            "stats": None,
        }

    closes = [float(b["c"]) for b in bars]
    ema20 = ema_series(closes, 20)
    ema50 = ema_series(closes, 50)
    rsi14 = rsi_series(closes, 14)
    atr14 = atr_series(bars, 14)
    macd_l, macd_s, macd_h = macd_series(closes, 12, 26, 9)

    slip = max(0.0, float(slippage_pct)) / 100.0
    cost_rt = max(0.0, float(cost_per_trade_inr))
    equity = float(capital)
    peak_equity = equity
    max_drawdown_inr = 0.0
    max_drawdown_pct = 0.0

    trades: List[Dict[str, Any]] = []
    equity_curve: List[Dict[str, Any]] = []

    in_pos = False
    pos: Dict[str, Any] = {}
    pending_entry: Optional[Dict[str, Any]] = None

    for i in range(50, n):
        bar = bars[i]
        o, h, l, c = float(bar["o"]), float(bar["h"]), float(bar["l"]), float(bar["c"])

        # Step 1: Execute any signal generated on the PREVIOUS closed bar (i-1) at bar i OPEN
        if pending_entry is not None and not in_pos:
            side = pending_entry["side"]
            entry_price = o * (1.0 + slip) if side == "BUY" else o * (1.0 - slip)
            risk_pts = pending_entry["risk_pts"]
            if risk_pts > 0 and entry_price > 0:
                stop_price = (entry_price - risk_pts) if side == "BUY" else (entry_price + risk_pts)
                target_price = (entry_price + risk_pts * rr_target) if side == "BUY" else (entry_price - risk_pts * rr_target)
                risk_budget = max(0.0, equity * (risk_pct / 100.0))
                qty_by_risk = int(math.floor(risk_budget / risk_pts))
                qty_by_cap = int(math.floor(equity / entry_price))
                qty = max(1, min(qty_by_risk, qty_by_cap)) if min(qty_by_risk, qty_by_cap) >= 1 else 0
                if qty > 0:
                    in_pos = True
                    pos = {
                        "side": side,
                        "entry_idx": i,
                        "entry_time": bar.get("time_ist") or ts_to_ist_str(int(bar["t"])),
                        "entry_price": entry_price,
                        "stop_price": stop_price,
                        "target_price": target_price,
                        "qty": qty,
                        "reason": pending_entry["reason"],
                    }
            pending_entry = None

        # Step 2: Manage open position on bar i (STOP evaluated BEFORE TARGET — conservative!)
        if in_pos:
            side = pos["side"]
            exit_price: Optional[float] = None
            exit_reason = ""
            if side == "BUY":
                if l <= pos["stop_price"]:
                    exit_price = min(o, pos["stop_price"]) * (1.0 - slip)
                    exit_reason = "STOP_LOSS"
                elif h >= pos["target_price"]:
                    exit_price = max(o, pos["target_price"]) * (1.0 - slip)
                    exit_reason = "TARGET"
            else:
                if h >= pos["stop_price"]:
                    exit_price = max(o, pos["stop_price"]) * (1.0 + slip)
                    exit_reason = "STOP_LOSS"
                elif l <= pos["target_price"]:
                    exit_price = min(o, pos["target_price"]) * (1.0 + slip)
                    exit_reason = "TARGET"

            # Close remaining open position at final bar of historical window
            if exit_price is None and i == n - 1:
                exit_price = c * (1.0 - slip) if side == "BUY" else c * (1.0 + slip)
                exit_reason = "END_OF_DATA"

            if exit_price is not None:
                mult = 1.0 if side == "BUY" else -1.0
                gross_pnl = (exit_price - pos["entry_price"]) * mult * pos["qty"]
                net_pnl = gross_pnl - cost_rt
                equity += net_pnl
                trades.append(
                    {
                        "trade_no": len(trades) + 1,
                        "side": side,
                        "entry_time": pos["entry_time"],
                        "exit_time": bar.get("time_ist") or ts_to_ist_str(int(bar["t"])),
                        "entry_price": _round2(pos["entry_price"]),
                        "exit_price": _round2(exit_price),
                        "stop_loss": _round2(pos["stop_price"]),
                        "target": _round2(pos["target_price"]),
                        "qty": pos["qty"],
                        "exit_reason": exit_reason,
                        "gross_pnl_inr": _round2(gross_pnl),
                        "costs_inr": _round2(cost_rt),
                        "net_pnl_inr": _round2(net_pnl),
                        "equity_after": _round2(equity),
                        "setup": pos["reason"],
                    }
                )
                in_pos = False
                pos = {}

        # Step 3: Track equity & drawdown curve
        if equity > peak_equity:
            peak_equity = equity
        dd_inr = peak_equity - equity
        dd_pct = (dd_inr / peak_equity) * 100.0 if peak_equity > 0 else 0.0
        if dd_inr > max_drawdown_inr:
            max_drawdown_inr = dd_inr
        if dd_pct > max_drawdown_pct:
            max_drawdown_pct = dd_pct

        equity_curve.append(
            {
                "t": int(bar["t"]),
                "time_ist": bar.get("time_ist") or ts_to_ist_str(int(bar["t"])),
                "equity": _round2(equity),
                "drawdown_pct": _round2(dd_pct),
            }
        )

        # Step 4: Evaluate entry signal ONLY from closed bars <= i (will enter on i+1 OPEN!)
        if not in_pos and i < n - 2:
            e20, e50 = ema20[i], ema50[i]
            e20_prev, e50_prev = ema20[i - 1], ema50[i - 1]
            r14 = rsi14[i]
            a14 = atr14[i]
            ml, ms = macd_l[i], macd_s[i]
            if None in (e20, e50, e20_prev, e50_prev, r14, a14) or a14 <= 0:
                continue

            if strategy == "ema_rsi_trend":
                if e20 > e50 and e20_prev <= e50_prev and 48.0 <= r14 <= 72.0:
                    pending_entry = {"side": "BUY", "risk_pts": a14 * atr_sl_mult, "reason": "EMA20/50 Bull Cross + RSI"}
                elif e20 < e50 and e20_prev >= e50_prev and 28.0 <= r14 <= 52.0:
                    pending_entry = {"side": "SELL", "risk_pts": a14 * atr_sl_mult, "reason": "EMA20/50 Bear Cross + RSI"}
            elif strategy == "macd_momentum":
                ml_p, ms_p = macd_l[i - 1], macd_s[i - 1]
                if None not in (ml, ms, ml_p, ms_p):
                    if ml > ms and ml_p <= ms_p and c > e50:
                        pending_entry = {"side": "BUY", "risk_pts": a14 * atr_sl_mult, "reason": "MACD Bull Cross above EMA50"}
                    elif ml < ms and ml_p >= ms_p and c < e50:
                        pending_entry = {"side": "SELL", "risk_pts": a14 * atr_sl_mult, "reason": "MACD Bear Cross below EMA50"}
            elif strategy == "rsi_mean_reversion":
                r_prev = rsi14[i - 1]
                if r_prev is not None:
                    if r_prev < 32.0 and r14 >= 32.0:
                        pending_entry = {"side": "BUY", "risk_pts": a14 * atr_sl_mult, "reason": "RSI Oversold Recovery (>32)"}
                    elif r_prev > 68.0 and r14 <= 68.0:
                        pending_entry = {"side": "SELL", "risk_pts": a14 * atr_sl_mult, "reason": "RSI Overbought Reversal (<68)"}

    # Summary statistics
    total_trades = len(trades)
    wins = [t for t in trades if t["net_pnl_inr"] > 0]
    losses = [t for t in trades if t["net_pnl_inr"] < 0]
    win_rate = (len(wins) / total_trades * 100.0) if total_trades > 0 else 0.0
    gross_profit = sum(t["net_pnl_inr"] for t in wins)
    gross_loss = abs(sum(t["net_pnl_inr"] for t in losses))
    profit_factor = (gross_profit / gross_loss) if gross_loss > 0 else (None if gross_profit == 0 else 99.9)
    net_pnl_total = equity - capital
    return_pct = (net_pnl_total / capital * 100.0) if capital > 0 else 0.0
    total_costs = sum(t["costs_inr"] for t in trades)

    # Downsample equity curve politely if huge (keep first, last, and evenly spaced points)
    ec_out = equity_curve
    if len(equity_curve) > 300:
        step = max(1, len(equity_curve) // 250)
        ec_out = equity_curve[::step]
        if ec_out[-1]["t"] != equity_curve[-1]["t"]:
            ec_out.append(equity_curve[-1])

    return {
        "ok": True,
        "instrument": market_data.get("name"),
        "symbol": market_data.get("symbol"),
        "timeframe": market_data.get("timeframe"),
        "range": market_data.get("range"),
        "strategy": strategy,
        "data_source": market_data.get("data_source"),
        "data_status": market_data.get("mode_label"),
        "is_simulated": bool(market_data.get("is_simulated")),
        "assumptions": {
            "starting_capital_inr": _round2(capital),
            "risk_per_trade_pct": float(risk_pct),
            "atr_sl_multiplier": float(atr_sl_mult),
            "reward_risk_target": float(rr_target),
            "slippage_pct_per_side": float(slippage_pct),
            "round_trip_cost_inr": float(cost_per_trade_inr),
            "look_ahead_prevention": "Signals computed on closed candle i; entry executed at candle i+1 open. Stop checked before target.",
        },
        "stats": {
            "total_bars_tested": n,
            "total_trades": total_trades,
            "winning_trades": len(wins),
            "losing_trades": len(losses),
            "win_rate_pct": _round2(win_rate),
            "net_pnl_inr": _round2(net_pnl_total),
            "return_pct": _round2(return_pct),
            "ending_equity_inr": _round2(equity),
            "max_drawdown_inr": _round2(max_drawdown_inr),
            "max_drawdown_pct": _round2(max_drawdown_pct),
            "profit_factor": _round2(profit_factor) if profit_factor is not None else None,
            "avg_win_inr": _round2(gross_profit / len(wins)) if wins else 0.0,
            "avg_loss_inr": _round2(-gross_loss / len(losses)) if losses else 0.0,
            "total_costs_inr": _round2(total_costs),
        },
        "trades": trades,
        "equity_curve": ec_out,
        "disclaimer": "Historical simulation only — past hypothetical results do not guarantee future performance. Real options/futures fills are subject to liquidity, theta decay, IV, and gaps.",
    }


def trades_to_csv(trades: List[Dict[str, Any]]) -> str:
    buf = io.StringIO()
    fields = [
        "trade_no",
        "side",
        "entry_time",
        "exit_time",
        "entry_price",
        "exit_price",
        "stop_loss",
        "target",
        "qty",
        "exit_reason",
        "gross_pnl_inr",
        "costs_inr",
        "net_pnl_inr",
        "equity_after",
        "setup",
    ]
    writer = csv.DictWriter(buf, fieldnames=fields)
    writer.writeheader()
    for t in trades:
        writer.writerow({k: t.get(k, "") for k in fields})
    return buf.getvalue()
