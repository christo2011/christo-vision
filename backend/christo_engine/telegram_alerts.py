"""Optional official Telegram Bot API notifier for CHRISTO ANALYSE.

Security rules:
  - Credentials (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID) are read ONLY from
    server-side environment variables.
  - Tokens are NEVER returned in API responses, logs, or frontend storage.
  - Duplicate alerts are prevented via an in-memory hash ledger.
  - When unconfigured, all functions fail safely with clear guidance.
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Set

from .time_utils import iso_ist

API_BASE = "https://api.telegram.org"


class TelegramNotifier:
    def __init__(self):
        self._lock = threading.Lock()
        self._sent_hashes: Set[str] = set()
        self._history: List[Dict[str, Any]] = []
        self._prefs: Dict[str, bool] = {
            "send_new_signals": True,
            "send_invalidations": True,
            "include_simulated_warnings": True,
        }

    def _creds(self) -> tuple[Optional[str], Optional[str]]:
        token = (os.environ.get("TELEGRAM_BOT_TOKEN") or "").strip() or None
        chat_id = (os.environ.get("TELEGRAM_CHAT_ID") or "").strip() or None
        return token, chat_id

    def is_configured(self) -> bool:
        token, chat_id = self._creds()
        return bool(token and chat_id)

    def status(self) -> Dict[str, Any]:
        token, chat_id = self._creds()
        return {
            "configured": bool(token and chat_id),
            "token_present": bool(token),
            "chat_id_present": bool(chat_id),
            "chat_id_masked": (f"***{chat_id[-4:]}" if chat_id and len(chat_id) >= 4 else ("set" if chat_id else None)),
            "preferences": dict(self._prefs),
            "sent_count": len(self._history),
            "recent_events": list(self._history[:20]),
            "setup_instructions": [
                "Create a bot via @BotFather on Telegram to obtain TELEGRAM_BOT_TOKEN.",
                "Get your numeric chat ID via @userinfobot or getUpdates.",
                "Add TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID to server-side environment variables / Secrets (never frontend).",
            ],
        }

    def update_preferences(self, prefs: Dict[str, Any]) -> Dict[str, bool]:
        with self._lock:
            for key in ("send_new_signals", "send_invalidations", "include_simulated_warnings"):
                if key in prefs:
                    self._prefs[key] = bool(prefs[key])
            return dict(self._prefs)

    def _record(self, event_type: str, ok: bool, detail: str, dedup_hash: Optional[str] = None) -> None:
        with self._lock:
            self._history.insert(
                0,
                {
                    "at_ist": iso_ist(),
                    "event_type": event_type,
                    "ok": ok,
                    "detail": detail,
                },
            )
            self._history = self._history[:50]
            if ok and dedup_hash:
                self._sent_hashes.add(dedup_hash)
                if len(self._sent_hashes) > 500:
                    self._sent_hashes.clear()

    def send_message(self, text: str, event_type: str = "ALERT", dedup_key: Optional[str] = None) -> Dict[str, Any]:
        dedup_hash = hashlib.sha256(dedup_key.encode("utf-8")).hexdigest()[:16] if dedup_key else None
        if dedup_hash:
            with self._lock:
                if dedup_hash in self._sent_hashes:
                    return {"ok": False, "skipped_duplicate": True, "message": "Duplicate alert prevented."}

        token, chat_id = self._creds()
        if not token or not chat_id:
            msg = "Telegram is not configured. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in server environment variables."
            self._record(event_type, False, msg)
            return {"ok": False, "configured": False, "message": msg}

        url = f"{API_BASE}/bot{token}/sendMessage"
        payload = json.dumps({"chat_id": chat_id, "text": text, "disable_web_page_preview": True}).encode("utf-8")
        req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                body = json.loads(resp.read().decode("utf-8", "replace"))
                if body.get("ok"):
                    self._record(event_type, True, "Sent successfully via Telegram Bot API.", dedup_hash)
                    return {"ok": True, "configured": True, "message": "Telegram alert delivered."}
                err = body.get("description") or "Telegram API returned ok=false"
                self._record(event_type, False, err)
                return {"ok": False, "configured": True, "message": err}
        except urllib.error.HTTPError as e:
            code = e.code
            e.close()
            msg = f"Telegram API HTTP {code} error. Verify TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID."
            self._record(event_type, False, msg)
            return {"ok": False, "configured": True, "message": msg}
        except (urllib.error.URLError, OSError) as e:
            msg = f"Network error reaching Telegram API: {e}"
            self._record(event_type, False, msg)
            return {"ok": False, "configured": True, "message": msg}

    def send_test(self) -> Dict[str, Any]:
        text = (
            "CHRISTO ANALYSE — Test Notification\n"
            f"Time: {iso_ist()}\n"
            "Telegram alert delivery is configured on your server.\n"
            "Mode: Paper trading / analysis alerts only (no auto-execution)."
        )
        return self.send_message(text, event_type="TEST")

    def send_signal_alert(self, analysis: Dict[str, Any]) -> Dict[str, Any]:
        if not self._prefs.get("send_new_signals", True):
            return {"ok": False, "message": "New signal alerts are disabled in preferences."}
        if analysis.get("is_simulated") and not self._prefs.get("include_simulated_warnings", True):
            return {"ok": False, "message": "Simulated signal alerts are suppressed by preferences."}

        direction = analysis.get("direction", "WAIT")
        ez = analysis.get("entry_zone") or {}
        sim_banner = "[SIMULATED DEMO — NOT LIVE]\n" if analysis.get("is_simulated") else ""
        text = (
            f"{sim_banner}CHRISTO ANALYSE — {analysis.get('instrument')} ({analysis.get('timeframe')})\n"
            f"DIRECTION: {direction}\n"
            f"OPTION BIAS: {analysis.get('option_bias', 'NONE')}\n"
            f"ENTRY ZONE: {ez.get('low', 'N/A')} – {ez.get('high', 'N/A')}\n"
            f"TARGETS: T1 {analysis.get('target_1', 'N/A')} | T2 {analysis.get('target_2', 'N/A')} | T3 {analysis.get('target_3', 'N/A')}\n"
            f"STOP-LOSS: {analysis.get('stop_loss', 'N/A')}\n"
            f"RISK-REWARD: {analysis.get('risk_reward', 'N/A')}\n"
            f"DATA SOURCE: {analysis.get('data_source')}\n"
            f"DATA TIMESTAMP: {analysis.get('data_timestamp')}\n"
            f"STATUS: {analysis.get('data_status')}\n"
            "Analysis only — verify option chain quotes before trading."
        )
        dedup = f"{analysis.get('instrument')}|{analysis.get('timeframe')}|{direction}|{analysis.get('data_timestamp')}"
        return self.send_message(text, event_type="SIGNAL", dedup_key=dedup)

    def send_invalidation_alert(self, instrument: str, timeframe: str, reason: str) -> Dict[str, Any]:
        if not self._prefs.get("send_invalidations", True):
            return {"ok": False, "message": "Invalidation alerts are disabled in preferences."}
        text = (
            f"CHRISTO ANALYSE — Signal Invalidation\n"
            f"INSTRUMENT: {instrument} ({timeframe})\n"
            f"REASON: {reason}\n"
            f"TIME: {iso_ist()}"
        )
        return self.send_message(text, event_type="INVALIDATION", dedup_key=f"INV|{instrument}|{timeframe}|{reason}")
