"""Zero-dependency Python HTTP JSON API server for CHRISTO ANALYSE.

Runs directly on Python 3.11 standard library (no pip install required).
For FastAPI + Uvicorn deployment on external free tiers, see backend/fastapi_app.py.

Usage:
    python3 -m backend.christo_engine.http_server --port 8001
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict

from .analyzer import build_analysis
from .backtester import run_backtest, trades_to_csv
from .data_provider import DataManager, DataProviderError, INSTRUMENTS
from .risk_engine import SignalAndTradeStore, calculate_position_and_risk, plan_exit
from .telegram_alerts import TelegramNotifier
from .time_utils import is_market_open, iso_ist, iso_utc

DATA_MANAGER = DataManager()
STORE = SignalAndTradeStore(path="data/journal.json")
TELEGRAM = TelegramNotifier()

MAX_BODY_BYTES = 256 * 1024


class ChristoAPIHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        # Keep stdout clean; only log errors
        if len(args) >= 2 and str(args[1]).startswith(("4", "5")):
            sys.stderr.write(f"[python-api] {self.address_string()} - {format % args}\n")

    def _send_json(self, code: int, payload: Dict[str, Any]) -> None:
        raw = json.dumps(payload, allow_nan=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(raw)

    def _send_text(self, code: int, content: str, content_type: str, filename: str = "") -> None:
        raw = content.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(raw)))
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(raw)

    def _read_body(self) -> Dict[str, Any]:
        length_raw = self.headers.get("Content-Length") or "0"
        try:
            length = int(length_raw)
        except ValueError:
            raise ValueError("Invalid Content-Length header")
        if length < 0 or length > MAX_BODY_BYTES:
            raise ValueError("Request body too large")
        if length == 0:
            return {}
        data = self.rfile.read(length).decode("utf-8", "replace")
        parsed = json.loads(data)
        if not isinstance(parsed, dict):
            raise ValueError("Expected JSON object body")
        return parsed

    def _query(self, parsed: urllib.parse.ParseResult) -> Dict[str, str]:
        qs = urllib.parse.parse_qs(parsed.query)
        return {k: v[0] for k, v in qs.items() if v}

    def do_GET(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/")
        q = self._query(parsed)

        try:
            if path == "/api/health":
                open_ok, open_why = is_market_open()
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "service": "CHRISTO ANALYSE Python Engine",
                        "runtime": f"Python {sys.version.split()[0]} (stdlib HTTP)",
                        "timestamp_utc": iso_utc(),
                        "timestamp_ist": iso_ist(),
                        "market_open": open_ok,
                        "market_status_reason": open_why,
                    },
                )
                return

            if path == "/api/status":
                open_ok, open_why = is_market_open()
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "backend": f"Python {sys.version.split()[0]} (zero external pip deps)",
                        "timestamp_ist": iso_ist(),
                        "market_open": open_ok,
                        "market_status_reason": open_why,
                        "data_providers": DATA_MANAGER.status(),
                        "telegram": TELEGRAM.status(),
                        "repository_modules": [
                            {"module": "trader-scanner", "status": "ADAPTED", "note": "NIFTY/SENSEX ORB & multi-index scan"},
                            {"module": "trader-entry", "status": "ADAPTED", "note": "Completed-bar CE/PE/WAIT confirmation"},
                            {"module": "trader-exit", "status": "ADAPTED", "note": "Decimal ATR/OR/pct stops & R-targets"},
                            {"module": "trader-risk", "status": "ADAPTED", "note": "INR risk gate, daily cap, duplicate guard"},
                            {"module": "trader-budget", "status": "ADAPTED", "note": "INR lot & unit position sizing"},
                            {"module": "trader-alerts", "status": "ADAPTED", "note": "Optional Telegram Bot API notifications"},
                            {"module": "trader-timemachine", "status": "ADAPTED", "note": "No-look-ahead backtest engine"},
                            {"module": "trader-broker", "status": "PAPER_ONLY", "note": "Manual paper journal (no live order routing)"},
                            {"module": "trader-news", "status": "US_ONLY_NOT_ACTIVE", "note": "Uses US SEC EDGAR; excluded for Indian indices"},
                            {"module": "trader-analyst", "status": "US_ONLY_NOT_ACTIVE", "note": "Uses US SEC XBRL filings; excluded"},
                            {"module": "trader-pelosi", "status": "US_ONLY_NOT_ACTIVE", "note": "Uses US House Clerk PTR filings; excluded"},
                        ],
                        "free_tier_notes": [
                            "Yahoo Finance public endpoint is unofficial, delayed, and rate-limited (60s server cache enabled).",
                            "Intraday index volume for ^NSEI/^BSESN is reported as 0 by Yahoo Finance; VWAP/volume filters disable cleanly.",
                            "Free-tier backends (Render/Railway/Fly) sleep after inactivity — manual/on-demand refresh avoids wasting quota.",
                            "Live real-time index ticks and live CE/PE option-chain premiums require a SEBI-registered broker API.",
                        ],
                    },
                )
                return

            if path == "/api/market/overview":
                mode = q.get("mode", "auto")
                tf = q.get("timeframe", "15m")
                force = q.get("force", "0") == "1"
                summaries = []
                for inst_id in ("NIFTY", "SENSEX"):
                    try:
                        md = DATA_MANAGER.get_candles(inst_id, tf, mode=mode, force=force)
                        an = build_analysis(md)
                        summaries.append(
                            {
                                "instrument": inst_id,
                                "name": md["name"],
                                "symbol": md["symbol"],
                                "exchange": md["exchange"],
                                "last_price": md["last_price"],
                                "prev_close": md["prev_close"],
                                "change": md["change"],
                                "change_pct": md["change_pct"],
                                "day_high": md["day_high"],
                                "day_low": md["day_low"],
                                "bar_count": md["bar_count"],
                                "mode": md["mode"],
                                "mode_label": md["mode_label"],
                                "data_source": md["data_source"],
                                "data_timestamp_ist": md["data_timestamp_ist"],
                                "latest_bar_ist": md["latest_bar_ist"],
                                "data_age_seconds": md["data_age_seconds"],
                                "is_simulated": md["is_simulated"],
                                "is_stale": md["is_stale"],
                                "is_live": md["is_live"],
                                "volume_available": md["volume_available"],
                                "direction": an["direction"],
                                "option_bias": an["option_bias"],
                                "rsi14": (an.get("indicators") or {}).get("latest", {}).get("rsi14"),
                                "atr14": (an.get("indicators") or {}).get("latest", {}).get("atr14"),
                                "trend": (an.get("indicators") or {}).get("trend"),
                                "status_summary": an["status_summary"],
                                "fallback_reason": md.get("fallback_reason"),
                            }
                        )
                    except DataProviderError as e:
                        summaries.append({"instrument": inst_id, "name": INSTRUMENTS[inst_id]["name"], "error": str(e)})
                open_ok, open_why = is_market_open()
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "timestamp_ist": iso_ist(),
                        "market_open": open_ok,
                        "market_status_reason": open_why,
                        "instruments": summaries,
                    },
                )
                return

            if path == "/api/market/candles":
                inst = q.get("instrument", "NIFTY")
                tf = q.get("timeframe", "15m")
                rng = q.get("range")
                mode = q.get("mode", "auto")
                force = q.get("force", "0") == "1"
                md = DATA_MANAGER.get_candles(inst, tf, rng=rng, mode=mode, force=force)
                self._send_json(200, {"ok": True, **md})
                return

            if path == "/api/analysis":
                inst = q.get("instrument", "NIFTY")
                tf = q.get("timeframe", "15m")
                rng = q.get("range")
                mode = q.get("mode", "auto")
                force = q.get("force", "0") == "1"
                record = q.get("record", "0") == "1"
                min_rr = max(0.5, min(10.0, float(q.get("min_rr", "1.5"))))
                atr_mult = max(0.5, min(5.0, float(q.get("atr_mult", "1.5"))))

                md = DATA_MANAGER.get_candles(inst, tf, rng=rng, mode=mode, force=force)
                analysis = build_analysis(md, min_rr=min_rr, atr_mult=atr_mult)
                recorded_info = None
                if record and md.get("bar_count", 0) > 0:
                    recorded_info = STORE.record_signal(analysis)
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "market": {k: v for k, v in md.items() if k != "bars"},
                        "bars": md.get("bars", []),
                        "analysis": analysis,
                        "signal_record": recorded_info,
                    },
                )
                return

            if path == "/api/signals":
                self._send_json(200, {"ok": True, "signals": STORE.list_signals()})
                return

            if path == "/api/trades":
                self._send_json(200, {"ok": True, "trades": STORE.list_trades()})
                return

            if path == "/api/telegram/status":
                self._send_json(200, {"ok": True, **TELEGRAM.status()})
                return

            self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {path}"})
        except DataProviderError as e:
            self._send_json(503, {"ok": False, "error": str(e)})
        except ValueError as e:
            self._send_json(400, {"ok": False, "error": str(e)})
        except Exception as e:
            self._send_json(500, {"ok": False, "error": f"Internal analysis error: {e}"})

    def do_POST(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/")

        try:
            body = self._read_body()

            if path == "/api/risk/calculate":
                res = calculate_position_and_risk(body)
                self._send_json(200, {"ok": True, **res})
                return

            if path == "/api/planner/exit":
                res = plan_exit(
                    entry=float(body.get("entry", 0)),
                    side=str(body.get("side", "BUY")),
                    stop_mode=str(body.get("stop_mode", "pct")),
                    stop_value=float(body.get("stop_value", 0.5)),
                    target_r=float(body.get("target_r", 2.0)),
                    atr=float(body["atr"]) if body.get("atr") not in (None, "") else None,
                    or_high=float(body["or_high"]) if body.get("or_high") not in (None, "") else None,
                    or_low=float(body["or_low"]) if body.get("or_low") not in (None, "") else None,
                )
                self._send_json(200, {"ok": True, **res})
                return

            if path == "/api/backtest":
                inst = str(body.get("instrument", "NIFTY"))
                tf = str(body.get("timeframe", "15m"))
                rng = str(body.get("range", "60d"))
                mode = str(body.get("mode", "auto"))
                strategy = str(body.get("strategy", "ema_rsi_trend"))
                capital = float(body.get("capital", 100000))
                risk_pct = float(body.get("risk_pct", 1.0))
                atr_sl_mult = float(body.get("atr_sl_mult", 1.5))
                rr_target = float(body.get("rr_target", 2.0))
                slippage_pct = float(body.get("slippage_pct", 0.02))
                cost_per_trade_inr = float(body.get("cost_per_trade_inr", 60.0))

                md = DATA_MANAGER.get_candles(inst, tf, rng=rng, mode=mode)
                bt = run_backtest(
                    md,
                    strategy=strategy,
                    capital=capital,
                    risk_pct=risk_pct,
                    atr_sl_mult=atr_sl_mult,
                    rr_target=rr_target,
                    slippage_pct=slippage_pct,
                    cost_per_trade_inr=cost_per_trade_inr,
                )
                if body.get("format") == "csv":
                    csv_data = trades_to_csv(bt.get("trades", []))
                    self._send_text(200, csv_data, "text/csv; charset=utf-8", f"christo_backtest_{inst}_{tf}.csv")
                    return
                self._send_json(200, bt)
                return

            if path == "/api/signals/record":
                inst = str(body.get("instrument", "NIFTY"))
                tf = str(body.get("timeframe", "15m"))
                mode = str(body.get("mode", "auto"))
                md = DATA_MANAGER.get_candles(inst, tf, mode=mode)
                an = build_analysis(md)
                rec = STORE.record_signal(an)
                self._send_json(200, {"ok": True, **rec, "analysis": an})
                return

            if path == "/api/signals/clear":
                STORE.clear_signals()
                self._send_json(200, {"ok": True, "signals": []})
                return

            if path == "/api/trades":
                rec = STORE.log_paper_trade(body)
                self._send_json(201, {"ok": True, "trade": rec})
                return

            if path == "/api/trades/close":
                tid = str(body.get("id", ""))
                exit_price = float(body.get("exit_price", 0))
                closed = STORE.close_paper_trade(tid, exit_price)
                if not closed:
                    self._send_json(404, {"ok": False, "error": "Open paper trade not found."})
                    return
                self._send_json(200, {"ok": True, "trade": closed})
                return

            if path == "/api/telegram/preferences":
                prefs = TELEGRAM.update_preferences(body)
                self._send_json(200, {"ok": True, "preferences": prefs})
                return

            if path == "/api/telegram/test":
                res = TELEGRAM.send_test()
                self._send_json(200 if res.get("ok") else 400, res)
                return

            if path == "/api/telegram/send-signal":
                inst = str(body.get("instrument", "NIFTY"))
                tf = str(body.get("timeframe", "15m"))
                mode = str(body.get("mode", "auto"))
                md = DATA_MANAGER.get_candles(inst, tf, mode=mode)
                an = build_analysis(md)
                res = TELEGRAM.send_signal_alert(an)
                self._send_json(200 if res.get("ok") else 400, res)
                return

            if path == "/api/telegram/send-invalidation":
                inst = str(body.get("instrument", "NIFTY"))
                tf = str(body.get("timeframe", "15m"))
                reason = str(body.get("reason", "Manual invalidation alert"))[:200]
                res = TELEGRAM.send_invalidation_alert(inst, tf, reason)
                self._send_json(200 if res.get("ok") else 400, res)
                return

            self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {path}"})
        except DataProviderError as e:
            self._send_json(503, {"ok": False, "error": str(e)})
        except ValueError as e:
            self._send_json(400, {"ok": False, "error": str(e)})
        except Exception as e:
            self._send_json(500, {"ok": False, "error": f"Internal error: {e}"})


def main() -> None:
    parser = argparse.ArgumentParser(description="CHRISTO ANALYSE Python API server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8001)
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), ChristoAPIHandler)
    print(f"CHRISTO ANALYSE Python API listening on http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
