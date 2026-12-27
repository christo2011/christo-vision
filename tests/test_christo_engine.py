"""Automated test suite for CHRISTO ANALYSE Python engine.

Run with:
    python3 -m unittest discover -s tests -v
"""

import os
import tempfile
import unittest

from backend.christo_engine.analyzer import build_analysis
from backend.christo_engine.backtester import run_backtest, trades_to_csv
from backend.christo_engine.data_provider import DataManager, SampleDataAdapter, resample_bars
from backend.christo_engine.indicators import (
    atr_series,
    compute_all_indicators,
    ema_series,
    macd_series,
    rsi_series,
    vwap_series,
)
from backend.christo_engine.risk_engine import SignalAndTradeStore, calculate_position_and_risk, plan_exit
from backend.christo_engine.telegram_alerts import TelegramNotifier


class TestIndicators(unittest.TestCase):
    def test_ema_insufficient_returns_none(self):
        self.assertEqual(ema_series([100.0, 101.0], 20), [None, None])

    def test_ema_exact_sma_seed(self):
        vals = [float(i) for i in range(1, 21)]
        e = ema_series(vals, 20)
        self.assertIsNone(e[18])
        self.assertAlmostEqual(e[19], 10.5, places=6)

    def test_rsi_bounds(self):
        rising = [100.0 + i * 2.0 for i in range(30)]
        r = rsi_series(rising, 14)
        self.assertEqual(r[-1], 100.0)
        falling = [200.0 - i * 2.0 for i in range(30)]
        rf = rsi_series(falling, 14)
        self.assertEqual(rf[-1], 0.0)

    def test_macd_alignment(self):
        closes = [25000.0 + i * 3.0 for i in range(50)]
        m, s, h = macd_series(closes)
        self.assertIsNotNone(m[-1])
        self.assertIsNotNone(s[-1])
        self.assertAlmostEqual(h[-1], m[-1] - s[-1], places=6)

    def test_vwap_refuses_zero_volume(self):
        bars = [{"t": 1766000000 + i * 300, "o": 100, "h": 102, "l": 99, "c": 101, "v": 0} for i in range(20)]
        series, ok = vwap_series(bars)
        self.assertFalse(ok)
        self.assertTrue(all(x is None for x in series))

    def test_atr_positive(self):
        bars = [{"t": i * 300, "o": 100, "h": 105, "l": 95, "c": 102, "v": 1000} for i in range(20)]
        a = atr_series(bars, 14)
        self.assertAlmostEqual(a[-1], 10.0, places=4)


class TestDataModesAndResampling(unittest.TestCase):
    def test_sample_mode_never_labeled_live(self):
        sample = SampleDataAdapter().fetch("NIFTY", "15m")
        self.assertTrue(sample["is_simulated"])
        self.assertFalse(sample["is_live"])
        self.assertIn("SIMULATED", sample["mode_label"])

    def test_mode_c_returns_safe_wait(self):
        dm = DataManager()
        md = dm.get_candles("NIFTY", "15m", mode="mode_c")
        self.assertEqual(md["mode"], "MODE_C_LIVE_UNCONFIGURED")
        self.assertFalse(md["is_live"])
        an = build_analysis(md)
        self.assertEqual(an["direction"], "WAIT")
        self.assertEqual(an["option_bias"], "NONE")

    def test_resample_1m_to_3m(self):
        bars = [
            {"t": 180, "o": 100, "h": 105, "l": 99, "c": 102, "v": 10},
            {"t": 240, "o": 102, "h": 108, "l": 101, "c": 104, "v": 20},
            {"t": 300, "o": 104, "h": 106, "l": 98, "c": 103, "v": 30},
        ]
        out = resample_bars(bars, 180)
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["o"], 100)
        self.assertEqual(out[0]["h"], 108)
        self.assertEqual(out[0]["l"], 98)
        self.assertEqual(out[0]["c"], 103)
        self.assertEqual(out[0]["v"], 60)

    def test_insufficient_bars_safe_wait(self):
        md = SampleDataAdapter().fetch("SENSEX", "15m")
        md["bars"] = md["bars"][:10]
        an = build_analysis(md)
        self.assertEqual(an["direction"], "WAIT")
        self.assertEqual(an["option_bias"], "NONE")


class TestRiskAndSizing(unittest.TestCase):
    def test_valid_buy_sizing(self):
        res = calculate_position_and_risk(
            {
                "capital": 100000,
                "max_risk_pct": 1.0,
                "daily_loss_limit": 3000,
                "daily_loss_used": 0,
                "max_trades_per_day": 3,
                "trades_today": 0,
                "min_reward_risk": 1.5,
                "side": "BUY",
                "entry": 25000,
                "stop_loss": 24900,
                "target": 25200,
                "lot_size": 1,
            }
        )
        self.assertEqual(res["verdict"], "PASS")
        self.assertEqual(res["reward_risk_ratio"], 2.0)
        self.assertEqual(res["quantity"], 4)  # bounded by capital 100000 / 25000 = 4

    def test_blocks_bad_stop_and_low_rr(self):
        res = calculate_position_and_risk(
            {
                "capital": 100000,
                "max_risk_pct": 1.0,
                "daily_loss_limit": 3000,
                "min_reward_risk": 2.0,
                "side": "BUY",
                "entry": 25000,
                "stop_loss": 25100,
                "target": 25150,
            }
        )
        self.assertEqual(res["verdict"], "BLOCK")
        self.assertTrue(any("below entry" in r for r in res["reasons"]))

    def test_blocks_daily_loss_limit(self):
        res = calculate_position_and_risk(
            {
                "capital": 100000,
                "max_risk_pct": 2.0,
                "daily_loss_limit": 1000,
                "daily_loss_used": 900,
                "side": "BUY",
                "entry": 100,
                "stop_loss": 90,
                "target": 120,
                "lot_size": 1,
            }
        )
        self.assertEqual(res["verdict"], "BLOCK")
        self.assertTrue(any("Daily loss limit" in r for r in res["reasons"]))

    def test_exit_planner_atr(self):
        plan = plan_exit(entry=25200, side="BUY", stop_mode="atr", stop_value=1.5, target_r=2.0, atr=40)
        self.assertEqual(plan["stop_loss"], 25140.0)
        self.assertEqual(plan["target_2"], 25320.0)

    def test_duplicate_signal_prevention(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = SignalAndTradeStore(os.path.join(tmp, "j.json"))
            md = SampleDataAdapter().fetch("NIFTY", "15m")
            an = build_analysis(md)
            first = store.record_signal(an)
            second = store.record_signal(an)
            self.assertTrue(first["recorded"])
            self.assertFalse(second["recorded"])
            self.assertTrue(second["duplicate"])


class TestBacktester(unittest.TestCase):
    def test_backtest_runs_without_lookahead_and_exports_csv(self):
        md = SampleDataAdapter().fetch("NIFTY", "15m")
        bt = run_backtest(md, strategy="ema_rsi_trend", capital=100000, risk_pct=1.0, slippage_pct=0.02, cost_per_trade_inr=60.0)
        self.assertTrue(bt["ok"])
        lap = bt["assumptions"]["look_ahead_prevention"].lower()
        self.assertIn("closed candle i", lap)
        self.assertIn("i+1 open", lap)
        csv_text = trades_to_csv(bt["trades"])
        self.assertIn("trade_no,side,entry_time", csv_text)

    def test_backtest_rejects_short_history(self):
        md = SampleDataAdapter().fetch("NIFTY", "15m")
        md["bars"] = md["bars"][:30]
        bt = run_backtest(md)
        self.assertFalse(bt["ok"])


class TestTelegramSafeFailure(unittest.TestCase):
    def test_unconfigured_fails_safely_without_leaking_secrets(self):
        old_tok = os.environ.pop("TELEGRAM_BOT_TOKEN", None)
        old_cid = os.environ.pop("TELEGRAM_CHAT_ID", None)
        try:
            tg = TelegramNotifier()
            self.assertFalse(tg.is_configured())
            st = tg.status()
            self.assertFalse(st["configured"])
            self.assertNotIn("token", "".join(k for k in st.keys() if k == "token"))
            res = tg.send_test()
            self.assertFalse(res["ok"])
            self.assertFalse(res["configured"])
        finally:
            if old_tok is not None:
                os.environ["TELEGRAM_BOT_TOKEN"] = old_tok
            if old_cid is not None:
                os.environ["TELEGRAM_CHAT_ID"] = old_cid


if __name__ == "__main__":
    unittest.main()
