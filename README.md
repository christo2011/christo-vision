# CHRISTO ANALYSE

A responsive, ₹0-first dark trading-analysis terminal for **NIFTY 50 (`^NSEI`)** and **SENSEX (`^BSESN`)**, powered by a **real Python analysis backend** with zero paid API keys required to start.

Adapted from compatible open-source logic in [Jakeschincariol/day-trader-skill](https://github.com/Jakeschincariol/day-trader-skill) (`trader-scanner`, `trader-entry`, `trader-exit`, `trader-risk`, `trader-budget`, `trader-alerts`, `trader-timemachine`, `trader-broker`). The original reference source is kept untouched in `reference/day-trader-skill-main/` for inspection.

---

## Feature Classification (Transparency First)

- **Works with ₹0 & no API key:** All 12 frontend views, Python technical analysis engine (EMA 20/50/200, RSI, MACD, ATR, Pivot Points, Support/Resistance, Candlestick structure), Risk Calculator, Exit Planner, Signal History, Paper Trade Log, Backtesting + CSV export.
- **Uses unofficial public historical data (`MODE A`):** Yahoo Finance public v8 chart JSON for `^NSEI` (NIFTY 50) and `^BSESN` (SENSEX) across `1m`, `3m` (resampled from `1m`), `5m`, `15m`, and `1d`. Potentially delayed and rate-limited (60s server cache enabled).
  - *Honest Volume Note:* Yahoo Finance reports `0` volume for intraday `^NSEI`/`^BSESN` index bars; VWAP and volume filters automatically disable instead of inventing numbers. Daily (`1d`) bars include valid volume.
- **Uses simulated sample data (`MODE B`):** Deterministic offline synthetic candles strictly labelled `SIMULATED SAMPLE DATA (NOT LIVE)`. Triggered manually or transparently when the public feed fails. Never disguised as live prices.
- **Requires external credentials / paid provider (`MODE C`):** True tick-by-tick real-time index streaming and actual live CE/PE option-chain strikes, expiries, premiums, IV, and Greeks require connecting an eligible SEBI-registered broker API (e.g., Zerodha Kite, Upstox, Dhan, Angel One).
- **Optional external credentials:** Telegram notifications (`TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`) via the official Telegram Bot API. The app runs cleanly without them.
- **Not applicable (US-only source modules):** `trader-news` (SEC EDGAR), `trader-analyst` (SEC XBRL), and `trader-pelosi` (US House Clerk) are documented in System Status and excluded from Indian index analysis.

---

## Project Structure

```
backend/
  christo_engine/
    time_utils.py         # IST timezone & NSE/BSE session calendar
    data_provider.py      # Mode A (Yahoo), Mode B (Simulated), Mode C (Stub) + 1m→3m resample
    indicators.py         # EMA, RSI, MACD, honest VWAP, Pivots, S/R, ATR, candles, volume
    analyzer.py           # NIFTY/SENSEX CE/PE/WAIT scenario generator
    risk_engine.py        # Decimal INR risk gatekeeper, exit planner, signal/paper trade store
    backtester.py         # No-look-ahead historical backtester + CSV export
    telegram_alerts.py    # Optional server-side Telegram Bot API client
    http_server.py        # Zero-dependency Python HTTP API server (port 8001)
  fastapi_app.py          # Optional FastAPI wrapper for external deployment
  requirements.txt        # Optional FastAPI/pytest dependencies
tests/
  test_christo_engine.py  # Automated Python unit test suite (18 tests)
server.ts                 # Express server (port 3000) supervising Python backend + Vite
src/                      # React + TypeScript + Tailwind CSS + lightweight-charts UI
reference/                # Unchanged day-trader-skill-main source archive
```

---

## Local Setup & Commands

### Run the full-stack app (Node + Python)
```bash
npm install
npm run dev
```
This starts Express on `http://localhost:3000` and automatically spawns the Python analysis backend on `http://127.0.0.1:8001` (zero `pip install` needed — uses Python 3.11 standard library).

### Run the Python backend standalone
```bash
# Zero-dependency stdlib server:
python3 -m backend.christo_engine.http_server --port 8001

# Or with FastAPI (optional):
pip install -r backend/requirements.txt
uvicorn backend.fastapi_app:app --host 0.0.0.0 --port 8000
```

### Run automated tests & builds
```bash
python3 -m unittest discover -s tests -v
npm run lint
npm run build
```

---

## Optional Telegram Configuration

1. Message `@BotFather` on Telegram to create a bot and get your bot token.
2. Obtain your chat ID using `@userinfobot` or the Telegram `getUpdates` endpoint.
3. Configure **server-side** environment variables (never in frontend code or browser storage):
   ```env
   TELEGRAM_BOT_TOKEN=your_bot_token_here
   TELEGRAM_CHAT_ID=your_numeric_chat_id_here
   ```
4. Restart the server and open **Telegram Alerts** to click **Send Test Notification**.

---

## Free-Tier Deployment Notes

- **Frontend:** Vercel, Netlify, or Cloudflare Pages free tiers serve the built Vite static bundle (`dist/`).
- **Python Backend:** Render Web Service (free tier), Railway (limited trial/credit), or Fly.io can run `uvicorn backend.fastapi_app:app --host 0.0.0.0 --port $PORT` or `python3 -m backend.christo_engine.http_server --host 0.0.0.0 --port $PORT`.
- **Important Free-Tier Limitations:**
  - Free Python hosts typically **sleep after ~15 minutes of inactivity** (30–60s cold start on wake).
  - Do not run continuous high-frequency polling workers on free tiers; this app uses **manual / on-demand refresh** with a 60-second backend cache.
  - Persistent disk storage (`data/journal.json`) on ephemeral free containers resets on restart/redeploy unless attached to a persistent volume or database.
  - Do not assume unlimited free uptime or guaranteed live market data.

---

## Disclaimer

CHRISTO ANALYSE is educational and analytical software. It is **not financial advice**. Paper trading is enabled by default, and no live broker order execution is connected. Index direction alone does not guarantee option contract price movement (theta decay, IV, delta, and spreads apply).
