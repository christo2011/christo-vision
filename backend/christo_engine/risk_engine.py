"""Risk management, position sizing, duplicate guard, and paper trade journal.

Adapted from day-trader-skill/trader-risk/check.py, trader-budget/size.py,
and trader-exit/exit.py using exact Decimal math in INR (₹).
Default mode is strictly PAPER TRADING with manual execution only.
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
from decimal import Decimal, ROUND_FLOOR, ROUND_HALF_UP, InvalidOperation
from typing import Any, Dict, List, Optional

from .time_utils import iso_ist, iso_utc, is_market_open, utc_now

PAISA = Decimal("0.01")
MIN_RISK_PCT = Decimal("0.05")


def _d(val: Any, name: str) -> Decimal:
    try:
        dec = Decimal(str(val).strip().replace(",", ""))
    except (InvalidOperation, ValueError, TypeError):
        raise ValueError(f"{name} must be a valid number, got {val!r}")
    if dec.is_nan() or dec.is_infinite():
        raise ValueError(f"{name} must be finite")
    return dec


def _r2(val: Decimal) -> float:
    return float(val.quantize(PAISA, rounding=ROUND_HALF_UP))


def calculate_position_and_risk(params: Dict[str, Any]) -> Dict[str, Any]:
    """Compute position size, stop/target validation, and risk gate verdict."""
    capital = _d(params.get("capital", 100000), "capital")
    max_risk_pct = _d(params.get("max_risk_pct", 1.0), "max_risk_pct")
    daily_loss_limit = _d(params.get("daily_loss_limit", 3000), "daily_loss_limit")
    daily_loss_used = _d(params.get("daily_loss_used", 0), "daily_loss_used")
    max_trades_per_day = int(params.get("max_trades_per_day", 3))
    trades_today = int(params.get("trades_today", 0))
    min_rr = _d(params.get("min_reward_risk", 1.5), "min_reward_risk")
    side = str(params.get("side", "BUY")).strip().upper()
    entry = _d(params.get("entry"), "entry")
    stop = _d(params.get("stop_loss"), "stop_loss")
    target = _d(params.get("target"), "target")
    lot_size = int(params.get("lot_size", 1))
    enforce_session = bool(params.get("enforce_session", False))
    instrument = str(params.get("instrument", "NIFTY")).strip().upper()

    if capital <= 0:
        raise ValueError("capital must be greater than 0")
    if max_risk_pct <= 0 or max_risk_pct > Decimal("10"):
        raise ValueError("max_risk_pct must be between 0.01% and 10%")
    if entry <= 0 or stop <= 0 or target <= 0:
        raise ValueError("entry, stop_loss, and target must all be positive")
    if lot_size < 1:
        raise ValueError("lot_size must be at least 1")
    if side not in ("BUY", "SELL"):
        raise ValueError("side must be BUY or SELL")

    reasons: List[str] = []
    warnings: List[str] = []

    if side == "BUY":
        if stop >= entry:
            reasons.append(f"Stop-loss ₹{_r2(stop):,.2f} must be below entry ₹{_r2(entry):,.2f} for a BUY position.")
        if target <= entry:
            reasons.append(f"Target ₹{_r2(target):,.2f} must be above entry ₹{_r2(entry):,.2f} for a BUY position.")
        risk_per_unit = entry - stop
        reward_per_unit = target - entry
    else:
        if stop <= entry:
            reasons.append(f"Stop-loss ₹{_r2(stop):,.2f} must be above entry ₹{_r2(entry):,.2f} for a SELL position.")
        if target >= entry:
            reasons.append(f"Target ₹{_r2(target):,.2f} must be below entry ₹{_r2(entry):,.2f} for a SELL position.")
        risk_per_unit = stop - entry
        reward_per_unit = entry - target

    max_risk_inr = (capital * max_risk_pct / Decimal("100")).quantize(PAISA, rounding=ROUND_HALF_UP)

    qty_units = 0
    lots = 0
    rr = Decimal("0")
    potential_loss = Decimal("0")
    potential_profit = Decimal("0")
    notional_exposure = Decimal("0")
    bound_by = "none"

    if risk_per_unit > 0:
        min_floor = entry * MIN_RISK_PCT / Decimal("100")
        if risk_per_unit < min_floor:
            warnings.append(
                f"Risk per unit (₹{_r2(risk_per_unit):,.2f}) is under 0.05% of entry (₹{_r2(min_floor):,.2f}); "
                "stop may be too tight for slippage/spread."
            )

        # Size by max loss limit
        raw_qty_risk = (max_risk_inr / risk_per_unit).to_integral_value(rounding=ROUND_FLOOR)
        # Size by capital cap (no leverage / margin assumed by default)
        raw_qty_cap = (capital / entry).to_integral_value(rounding=ROUND_FLOOR)

        # If lot_size > 1 (e.g. option contract or futures lot), size in whole lots
        if lot_size > 1:
            lots_by_risk = int(raw_qty_risk // lot_size)
            lots_by_cap = int(raw_qty_cap // lot_size)
            if lots_by_risk <= lots_by_cap:
                lots = max(0, lots_by_risk)
                bound_by = "max_risk_per_trade"
            else:
                lots = max(0, lots_by_cap)
                bound_by = "capital_limit"
            qty_units = lots * lot_size
            if lots == 0:
                reasons.append(
                    f"1 lot ({lot_size} units) risks ₹{_r2(risk_per_unit * lot_size):,.2f}, "
                    f"exceeding max risk per trade ₹{_r2(max_risk_inr):,.2f} (or capital ₹{_r2(capital):,.2f})."
                )
        else:
            if raw_qty_risk <= raw_qty_cap:
                qty_units = int(max(0, raw_qty_risk))
                bound_by = "max_risk_per_trade"
            else:
                qty_units = int(max(0, raw_qty_cap))
                bound_by = "capital_limit"
            lots = qty_units
            if qty_units == 0:
                reasons.append(
                    f"1 unit risks ₹{_r2(risk_per_unit):,.2f}, exceeding max risk per trade ₹{_r2(max_risk_inr):,.2f}."
                )

        potential_loss = risk_per_unit * qty_units
        potential_profit = reward_per_unit * qty_units if reward_per_unit > 0 else Decimal("0")
        notional_exposure = entry * qty_units

        if reward_per_unit > 0:
            rr = (reward_per_unit / risk_per_unit).quantize(PAISA, rounding=ROUND_HALF_UP)
            if rr < min_rr:
                reasons.append(f"Reward:Risk {rr} is below minimum required {min_rr}.")
        else:
            reasons.append("Invalid target: reward per unit is not positive.")

        if daily_loss_used + potential_loss > daily_loss_limit:
            reasons.append(
                f"Daily loss limit exceeded: ₹{_r2(daily_loss_used):,.2f} used + ₹{_r2(potential_loss):,.2f} "
                f"this trade = ₹{_r2(daily_loss_used + potential_loss):,.2f} > limit ₹{_r2(daily_loss_limit):,.2f}."
            )

    if trades_today >= max_trades_per_day:
        reasons.append(f"Daily trade cap reached ({trades_today}/{max_trades_per_day} trades).")

    if enforce_session:
        open_ok, open_why = is_market_open()
        if not open_ok:
            reasons.append(f"Session guard: {open_why}.")

    warnings.append("Paper trading mode active by default. A stop-loss is a plan, not a guarantee against gap risk.")

    fingerprint = hashlib.sha256(
        f"{instrument}|{side}|{_r2(entry)}|{_r2(stop)}|{_r2(target)}|{qty_units}".encode("utf-8")
    ).hexdigest()[:12]

    return {
        "verdict": "BLOCK" if reasons else "PASS",
        "instrument": instrument,
        "side": side,
        "paper_mode": True,
        "manual_execution_only": True,
        "capital": _r2(capital),
        "max_risk_pct": _r2(max_risk_pct),
        "max_risk_inr": _r2(max_risk_inr),
        "daily_loss_limit": _r2(daily_loss_limit),
        "daily_loss_used": _r2(daily_loss_used),
        "entry": _r2(entry),
        "stop_loss": _r2(stop),
        "target": _r2(target),
        "risk_per_unit": _r2(max(Decimal("0"), risk_per_unit)),
        "reward_per_unit": _r2(max(Decimal("0"), reward_per_unit)),
        "reward_risk_ratio": float(rr),
        "lot_size": lot_size,
        "lots": lots,
        "quantity": qty_units,
        "bound_by": bound_by,
        "notional_exposure": _r2(notional_exposure),
        "potential_loss_inr": _r2(potential_loss),
        "potential_profit_inr": _r2(potential_profit),
        "fingerprint": fingerprint,
        "reasons": reasons,
        "warnings": warnings,
    }


def plan_exit(
    entry: float,
    side: str = "BUY",
    stop_mode: str = "pct",
    stop_value: float = 0.5,
    target_r: float = 2.0,
    atr: Optional[float] = None,
    or_high: Optional[float] = None,
    or_low: Optional[float] = None,
) -> Dict[str, Any]:
    """Adapted from trader-exit/exit.py — exact Decimal stop/target planning."""
    e = _d(entry, "entry")
    s = side.strip().upper()
    if s not in ("BUY", "SELL"):
        raise ValueError("side must be BUY or SELL")
    r_mult = _d(target_r, "target_r")
    if r_mult <= 0:
        raise ValueError("target_r must be positive")

    mode = stop_mode.strip().lower()
    val = _d(stop_value, "stop_value")
    if mode == "price":
        stop_d = val
        stop_label = f"Fixed price ₹{_r2(stop_d):,.2f}"
    elif mode == "pct":
        if val <= 0 or val >= 50:
            raise ValueError("stop pct must be between 0 and 50")
        delta = e * (val / Decimal("100"))
        stop_d = (e - delta) if s == "BUY" else (e + delta)
        stop_label = f"{val}% from entry"
    elif mode == "atr":
        if atr is None or atr <= 0:
            raise ValueError("ATR value is required for ATR-based stop")
        delta = _d(atr, "atr") * val
        stop_d = (e - delta) if s == "BUY" else (e + delta)
        stop_label = f"{val}x ATR(14)"
    elif mode == "or_mid":
        if or_high is None or or_low is None:
            raise ValueError("or_high and or_low required for opening-range midpoint stop")
        stop_d = (_d(or_high, "or_high") + _d(or_low, "or_low")) / Decimal("2")
        stop_label = "Opening range midpoint"
    elif mode == "or_edge":
        if or_high is None or or_low is None:
            raise ValueError("or_high and or_low required for opening-range edge stop")
        stop_d = _d(or_low, "or_low") if s == "BUY" else _d(or_high, "or_high")
        stop_label = "Opening range low" if s == "BUY" else "Opening range high"
    else:
        raise ValueError(f"Unknown stop_mode '{stop_mode}'")

    stop_d = stop_d.quantize(PAISA, rounding=ROUND_FLOOR if s == "BUY" else ROUND_HALF_UP)
    risk = (e - stop_d) if s == "BUY" else (stop_d - e)
    if risk <= 0:
        raise ValueError("Stop-loss is on the wrong side of entry.")

    t1 = (e + risk * Decimal("1")) if s == "BUY" else (e - risk * Decimal("1"))
    t2 = (e + risk * r_mult) if s == "BUY" else (e - risk * r_mult)
    t3 = (e + risk * (r_mult + Decimal("1"))) if s == "BUY" else (e - risk * (r_mult + Decimal("1")))

    return {
        "side": s,
        "entry": _r2(e),
        "stop_loss": _r2(stop_d),
        "stop_label": stop_label,
        "risk_points": _r2(risk),
        "risk_pct": _r2((risk / e) * Decimal("100")),
        "target_1": _r2(t1),
        "target_2": _r2(t2),
        "target_3": _r2(t3),
        "target_r": float(r_mult),
        "flat_by_ist": "15:15 IST",
        "note": "A stop-loss is a plan, not a guarantee: gaps or fast markets can fill beyond it.",
    }


class SignalAndTradeStore:
    """Thread-safe local JSON persistence for signal history and paper trade logs."""

    def __init__(self, path: str = "data/journal.json"):
        self.path = path
        self._lock = threading.Lock()
        self._state: Dict[str, Any] = {"signals": [], "trades": [], "seen_hashes": []}
        self._load()

    def _load(self) -> None:
        if os.path.exists(self.path):
            try:
                with open(self.path, "r", encoding="utf-8") as fh:
                    loaded = json.load(fh)
                if isinstance(loaded, dict):
                    self._state["signals"] = loaded.get("signals", [])
                    self._state["trades"] = loaded.get("trades", [])
                    self._state["seen_hashes"] = loaded.get("seen_hashes", [])
            except (OSError, ValueError):
                pass

    def _save(self) -> None:
        d = os.path.dirname(self.path)
        if d:
            os.makedirs(d, exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(self._state, fh, indent=2)
        os.replace(tmp, self.path)

    def record_signal(self, analysis: Dict[str, Any]) -> Dict[str, Any]:
        """Store unique signals; prevent duplicates using instrument/tf/direction/timestamp hash."""
        sig_key = (
            f"{analysis.get('instrument')}|{analysis.get('timeframe')}|"
            f"{analysis.get('direction')}|{analysis.get('data_timestamp')}|"
            f"{analysis.get('data_status')}"
        )
        sig_hash = hashlib.sha256(sig_key.encode("utf-8")).hexdigest()[:14]

        with self._lock:
            if sig_hash in self._state["seen_hashes"]:
                return {"recorded": False, "duplicate": True, "hash": sig_hash}
            entry = {
                "id": sig_hash,
                "recorded_at_utc": iso_utc(),
                "recorded_at_ist": iso_ist(),
                "instrument": analysis.get("instrument"),
                "symbol": analysis.get("symbol"),
                "timeframe": analysis.get("timeframe"),
                "direction": analysis.get("direction"),
                "option_bias": analysis.get("option_bias"),
                "entry_ref": (analysis.get("entry_zone") or {}).get("ref"),
                "stop_loss": analysis.get("stop_loss"),
                "target_1": analysis.get("target_1"),
                "target_2": analysis.get("target_2"),
                "target_3": analysis.get("target_3"),
                "risk_reward": analysis.get("risk_reward"),
                "data_source": analysis.get("data_source"),
                "data_timestamp": analysis.get("data_timestamp"),
                "data_status": analysis.get("data_status"),
                "is_simulated": bool(analysis.get("is_simulated")),
                "status_summary": analysis.get("status_summary"),
            }
            self._state["signals"].insert(0, entry)
            self._state["signals"] = self._state["signals"][:200]
            self._state["seen_hashes"].append(sig_hash)
            self._state["seen_hashes"] = self._state["seen_hashes"][-500:]
            self._save()
            return {"recorded": True, "duplicate": False, "signal": entry}

    def list_signals(self) -> List[Dict[str, Any]]:
        with self._lock:
            return list(self._state["signals"])

    def log_paper_trade(self, trade: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            rec = {
                "id": hashlib.sha256(f"{iso_utc()}|{trade.get('instrument')}|{trade.get('entry')}".encode()).hexdigest()[:10],
                "logged_at_ist": iso_ist(),
                "instrument": str(trade.get("instrument", "NIFTY")).upper(),
                "side": str(trade.get("side", "BUY")).upper(),
                "quantity": int(trade.get("quantity", 1)),
                "entry": float(trade.get("entry", 0)),
                "stop_loss": float(trade.get("stop_loss", 0)),
                "target": float(trade.get("target", 0)),
                "exit_price": float(trade["exit_price"]) if trade.get("exit_price") is not None else None,
                "status": str(trade.get("status", "PAPER_OPEN")).upper(),
                "pnl_inr": round(float(trade.get("pnl_inr", 0)), 2),
                "notes": str(trade.get("notes", ""))[:240],
                "is_simulated": bool(trade.get("is_simulated", False)),
            }
            self._state["trades"].insert(0, rec)
            self._state["trades"] = self._state["trades"][:200]
            self._save()
            return rec

    def close_paper_trade(self, trade_id: str, exit_price: float) -> Optional[Dict[str, Any]]:
        with self._lock:
            for t in self._state["trades"]:
                if t["id"] == trade_id and t["status"] == "PAPER_OPEN":
                    t["exit_price"] = round(float(exit_price), 2)
                    mult = 1.0 if t["side"] == "BUY" else -1.0
                    t["pnl_inr"] = round((t["exit_price"] - t["entry"]) * mult * t["quantity"], 2)
                    t["status"] = "PAPER_CLOSED"
                    t["closed_at_ist"] = iso_ist()
                    self._save()
                    return dict(t)
        return None

    def list_trades(self) -> List[Dict[str, Any]]:
        with self._lock:
            return list(self._state["trades"])

    def clear_signals(self) -> None:
        with self._lock:
            self._state["signals"] = []
            self._state["seen_hashes"] = []
            self._save()
