"""Optional FastAPI wrapper for deploying CHRISTO ANALYSE on free-tier Python hosts.

Install dependencies via:
    pip install -r backend/requirements.txt

Run locally:
    uvicorn backend.fastapi_app:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

from typing import Any, Dict, Optional

try:
    from fastapi import FastAPI, HTTPException, Query
    from fastapi.middleware.cors import CORSMiddleware
    from fastapi.responses import PlainTextResponse
except ImportError as exc:
    raise RuntimeError(
        "FastAPI is not installed. Run `pip install -r backend/requirements.txt`, "
        "or use the zero-dependency server: `python3 -m backend.christo_engine.http_server`."
    ) from exc

from .christo_engine.analyzer import build_analysis
from .christo_engine.backtester import run_backtest, trades_to_csv
from .christo_engine.data_provider import DataManager, DataProviderError
from .christo_engine.risk_engine import SignalAndTradeStore, calculate_position_and_risk, plan_exit
from .christo_engine.telegram_alerts import TelegramNotifier
from .christo_engine.time_utils import is_market_open, iso_ist, iso_utc

app = FastAPI(title="CHRISTO ANALYSE API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Configure strict origin list in production deployments
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)

DATA_MANAGER = DataManager()
STORE = SignalAndTradeStore(path="data/journal.json")
TELEGRAM = TelegramNotifier()


@app.get("/api/health")
def health() -> Dict[str, Any]:
    ok, why = is_market_open()
    return {
        "ok": True,
        "service": "CHRISTO ANALYSE FastAPI",
        "timestamp_utc": iso_utc(),
        "timestamp_ist": iso_ist(),
        "market_open": ok,
        "market_status_reason": why,
    }


@app.get("/api/status")
def status() -> Dict[str, Any]:
    ok, why = is_market_open()
    return {
        "ok": True,
        "timestamp_ist": iso_ist(),
        "market_open": ok,
        "market_status_reason": why,
        "data_providers": DATA_MANAGER.status(),
        "telegram": TELEGRAM.status(),
    }


@app.get("/api/analysis")
def analysis(
    instrument: str = Query("NIFTY"),
    timeframe: str = Query("15m"),
    range: Optional[str] = Query(None),
    mode: str = Query("auto"),
    force: int = Query(0),
    min_rr: float = Query(1.5, ge=0.5, le=10.0),
    atr_mult: float = Query(1.5, ge=0.5, le=5.0),
) -> Dict[str, Any]:
    try:
        md = DATA_MANAGER.get_candles(instrument, timeframe, rng=range, mode=mode, force=bool(force))
        an = build_analysis(md, min_rr=min_rr, atr_mult=atr_mult)
        return {"ok": True, "market": {k: v for k, v in md.items() if k != "bars"}, "bars": md.get("bars", []), "analysis": an}
    except DataProviderError as e:
        raise HTTPException(status_code=503, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/risk/calculate")
def risk_calculate(payload: Dict[str, Any]) -> Dict[str, Any]:
    try:
        return {"ok": True, **calculate_position_and_risk(payload)}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/planner/exit")
def planner_exit(payload: Dict[str, Any]) -> Dict[str, Any]:
    try:
        return {
            "ok": True,
            **plan_exit(
                entry=float(payload.get("entry", 0)),
                side=str(payload.get("side", "BUY")),
                stop_mode=str(payload.get("stop_mode", "pct")),
                stop_value=float(payload.get("stop_value", 0.5)),
                target_r=float(payload.get("target_r", 2.0)),
                atr=float(payload["atr"]) if payload.get("atr") not in (None, "") else None,
                or_high=float(payload["or_high"]) if payload.get("or_high") not in (None, "") else None,
                or_low=float(payload["or_low"]) if payload.get("or_low") not in (None, "") else None,
            ),
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/backtest")
def backtest(payload: Dict[str, Any]) -> Any:
    try:
        md = DATA_MANAGER.get_candles(
            str(payload.get("instrument", "NIFTY")),
            str(payload.get("timeframe", "15m")),
            rng=str(payload.get("range", "60d")),
            mode=str(payload.get("mode", "auto")),
        )
        res = run_backtest(
            md,
            strategy=str(payload.get("strategy", "ema_rsi_trend")),
            capital=float(payload.get("capital", 100000)),
            risk_pct=float(payload.get("risk_pct", 1.0)),
            atr_sl_mult=float(payload.get("atr_sl_mult", 1.5)),
            rr_target=float(payload.get("rr_target", 2.0)),
            slippage_pct=float(payload.get("slippage_pct", 0.02)),
            cost_per_trade_inr=float(payload.get("cost_per_trade_inr", 60.0)),
        )
        if payload.get("format") == "csv":
            return PlainTextResponse(trades_to_csv(res.get("trades", [])), media_type="text/csv")
        return res
    except DataProviderError as e:
        raise HTTPException(status_code=503, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/telegram/status")
def telegram_status() -> Dict[str, Any]:
    return {"ok": True, **TELEGRAM.status()}


@app.post("/api/telegram/test")
def telegram_test() -> Dict[str, Any]:
    return TELEGRAM.send_test()
