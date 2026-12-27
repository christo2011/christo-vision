"""IST (Asia/Kolkata) timezone and NSE/BSE trading session helpers.

Replaces the US Eastern/NYSE calendar from day-trader-skill with
Indian Standard Time (UTC+05:30, no DST) and NSE/BSE regular equity
index hours (09:15 - 15:30 IST).
"""

from __future__ import annotations

import datetime
from typing import Dict, Optional, Tuple

IST_OFFSET = datetime.timedelta(hours=5, minutes=30)
IST_OPEN = datetime.time(9, 15)
IST_CLOSE = datetime.time(15, 30)
DEFAULT_NO_ENTRIES_BEFORE = datetime.time(9, 30)
DEFAULT_NO_ENTRIES_AFTER = datetime.time(15, 0)
DEFAULT_FLAT_BY = datetime.time(15, 15)

EPOCH = datetime.datetime(1970, 1, 1)

# Reference NSE/BSE weekday holidays for 2026 (indicative; verify with exchange circular)
INDIA_HOLIDAYS_2026: Dict[str, str] = {
    "2026-01-26": "Republic Day",
    "2026-03-03": "Holi",
    "2026-03-26": "Shri Ram Navami",
    "2026-03-31": "Shri Mahavir Jayanti",
    "2026-04-03": "Good Friday",
    "2026-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
    "2026-05-01": "Maharashtra Day",
    "2026-05-28": "Bakri Id",
    "2026-06-26": "Muharram",
    "2026-09-14": "Ganesh Chaturthi",
    "2026-10-02": "Mahatma Gandhi Jayanti",
    "2026-10-20": "Dussehra",
    "2026-11-10": "Diwali Balipratipada",
    "2026-11-24": "Prakash Gurpurb Sri Guru Nanak Dev",
    "2026-12-25": "Christmas",
}


def utc_now() -> datetime.datetime:
    return datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0, tzinfo=None)


def utc_of(ts: int | float) -> datetime.datetime:
    return EPOCH + datetime.timedelta(seconds=int(ts))


def ts_of(utc: datetime.datetime) -> int:
    return int((utc.replace(tzinfo=None) - EPOCH).total_seconds())


def to_ist(utc: datetime.datetime) -> datetime.datetime:
    return utc.replace(tzinfo=None) + IST_OFFSET


def ist_to_utc(ist: datetime.datetime) -> datetime.datetime:
    return ist.replace(tzinfo=None) - IST_OFFSET


def iso_utc(utc: Optional[datetime.datetime] = None) -> str:
    dt = utc or utc_now()
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def iso_ist(utc: Optional[datetime.datetime] = None) -> str:
    dt = to_ist(utc or utc_now())
    return dt.strftime("%Y-%m-%d %H:%M:%S IST")


def ts_to_ist_str(ts: int) -> str:
    return to_ist(utc_of(ts)).strftime("%Y-%m-%d %H:%M IST")


def ts_to_ist_date(ts: int) -> str:
    return to_ist(utc_of(ts)).date().isoformat()


def is_trading_day(d: datetime.date) -> Tuple[bool, str]:
    if d.weekday() >= 5:
        return False, "Weekend"
    hol = INDIA_HOLIDAYS_2026.get(d.isoformat())
    if hol:
        return False, f"Exchange holiday: {hol}"
    return True, ""


def is_market_open(now_utc: Optional[datetime.datetime] = None) -> Tuple[bool, str]:
    ist = to_ist(now_utc or utc_now())
    ok, why = is_trading_day(ist.date())
    if not ok:
        return False, why
    t = ist.time()
    if t < IST_OPEN:
        return False, "Pre-open (NSE/BSE regular session opens 09:15 IST)"
    if t >= IST_CLOSE:
        return False, "After market close (regular session closed 15:30 IST)"
    return True, "Regular session open (09:15 - 15:30 IST)"


def parse_hhmm(text: str) -> Optional[datetime.time]:
    if not text:
        return None
    parts = str(text).strip().split(":")
    if len(parts) != 2:
        return None
    try:
        h, m = int(parts[0]), int(parts[1])
        if 0 <= h <= 23 and 0 <= m <= 59:
            return datetime.time(h, m)
    except ValueError:
        return None
    return None
