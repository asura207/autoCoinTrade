"""
tests/qa_python_verification.py

autoCoinTrade Python 워커·DB·전략 전수 QA 자동화 유닛 테스트 (격리 임시 DB · 실거래 API 0회 호출)
- 운영 DB(data/auto_coin_trade.db) 및 실계좌 API를 절대 건드리지 않습니다.
- TemporaryDirectory 컨텍스트 종료 시 임시 DB 파일이 자동 삭제됩니다.
"""

import datetime
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT_DIR = Path(__file__).resolve().parent.parent
VENV_DIR = (ROOT_DIR / ".venv").resolve()
VENV_PYTHON = VENV_DIR / "bin" / "python"
if VENV_PYTHON.exists() and Path(sys.prefix).resolve() != VENV_DIR:
    os.execv(str(VENV_PYTHON), [str(VENV_PYTHON), __file__, *sys.argv[1:]])

import numpy as np
import pandas as pd

if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import init_db
import bots
import llm_filter_worker
from agentBot import bot_10_jack_kellogg


class TestPythonQaVerification(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="autocoin-py-qa-")
        self.db_path = os.path.join(self._tmp.name, "qa_py_test.db")
        self._orig_env = {
            "DB_MODE": os.environ.get("DB_MODE"),
            "PG_SYNC_ENABLED": os.environ.get("PG_SYNC_ENABLED"),
            "AUTOCOIN_DB_PATH": os.environ.get("AUTOCOIN_DB_PATH"),
            "DRY_RUN": os.environ.get("DRY_RUN"),
            "LOCAL_PG_HOST": os.environ.get("LOCAL_PG_HOST"),
            "LIVE_EXECUTOR_OWNER": os.environ.get("LIVE_EXECUTOR_OWNER"),
        }
        os.environ["DB_MODE"] = "sqlite"
        os.environ["PG_SYNC_ENABLED"] = "false"
        os.environ["AUTOCOIN_DB_PATH"] = self.db_path
        os.environ["DRY_RUN"] = "True"
        init_db.init_database(self.db_path)

    def tearDown(self):
        for k, v in self._orig_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self._tmp.cleanup()

    def test_01_init_db_sqlite_default_and_pg_sql_conversion(self):
        # Unset DB_MODE must default to SQLite even if LOCAL_PG_HOST is set
        os.environ["DB_MODE"] = ""
        os.environ["PG_SYNC_ENABLED"] = ""
        os.environ["LOCAL_PG_HOST"] = "127.0.0.1"
        self.assertTrue(init_db.is_sqlite_mode())

        # PgConnectionWrapper must strip trailing ';' before appending ON CONFLICT
        wrapper = init_db.PgConnectionWrapper(None)
        converted = wrapper._convert_sql(
            "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?);"
        )
        self.assertNotIn("); ON CONFLICT", converted)
        self.assertTrue(converted.endswith("ON CONFLICT (key) DO NOTHING;"))

        converted_rep = wrapper._convert_sql(
            "INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?);"
        )
        self.assertNotIn("); ON CONFLICT", converted_rep)
        self.assertIn("ON CONFLICT (key) DO UPDATE", converted_rep)

        # Verify buy_reason column exists on bot_positions & paper_bot_positions + news index + accurate bot names
        conn = init_db.get_db_connection(self.db_path)
        try:
            pos_cols = {dict(r)["name"] for r in conn.execute("PRAGMA table_info(bot_positions);").fetchall()}
            paper_pos_cols = {dict(r)["name"] for r in conn.execute("PRAGMA table_info(paper_bot_positions);").fetchall()}
            self.assertIn("buy_reason", pos_cols)
            self.assertIn("buy_reason", paper_pos_cols)

            idx_rows = [dict(r)["name"] for r in conn.execute("PRAGMA index_list(crypto_news);").fetchall()]
            self.assertIn("idx_crypto_news_pubdate", idx_rows)

            bot4 = dict(conn.execute("SELECT name FROM bot_accounts WHERE bot_id = 'bot_04';").fetchone())
            self.assertEqual(bot4["name"], "볼린저 스퀴즈 돌파봇")
        finally:
            conn.close()

    def test_02_decimal_precision_and_no_scientific_notation(self):
        self.assertEqual(bots.round_down_volume_8("0.29"), 0.29)
        self.assertEqual(bots.round_down_volume_8("0.123456789"), 0.12345678)
        self.assertEqual(bots.format_volume_8(0.00005), "0.00005000")
        self.assertNotIn("e", bots.format_volume_8(0.00000001).lower())
        self.assertEqual(bots.round_down_volume_8(float("nan")), 0.0)
        self.assertEqual(bots.round_down_volume_8(-1.5), 0.0)

    def test_03_smart_exit_kst_timestop_and_setup_b_exemption(self):
        # Fresh KST position must NOT trigger Time-Stop on UTC host!
        now_kst = bots._now_kst_str()
        fresh_pos = {
            "avg_buy_price": 100000.0,
            "highest_price": 100000.0,
            "created_at": now_kst,
            "buy_reason": "VB_BREAKOUT",
        }
        res_fresh = bots.evaluate_smart_exit("bot_01", fresh_pos, 100000.0, atr=0.0, rvol=0.2, is_live=False)
        self.assertIsNone(res_fresh)

        # Position opened 3 hours ago in KST box with low RVOL -> triggers Time-Stop in both paper & live mode (2h)
        old_kst = (datetime.datetime.now(bots.KST_TZ) - datetime.timedelta(hours=3)).strftime("%Y-%m-%d %H:%M:%S")
        old_pos = {
            "avg_buy_price": 100000.0,
            "highest_price": 100000.0,
            "created_at": old_kst,
            "buy_reason": "VB_BREAKOUT",
        }
        res_old = bots.evaluate_smart_exit("bot_01", old_pos, 100200.0, atr=0.0, rvol=0.5, is_live=False)
        self.assertIsNotNone(res_old)
        self.assertIn("TIME_STOP", res_old["reason"])
        res_old_live = bots.evaluate_smart_exit("bot_01", old_pos, 100200.0, atr=0.0, rvol=0.5, is_live=True)
        self.assertIsNotNone(res_old_live)
        self.assertIn("TIME_STOP", res_old_live["reason"])

        # bot_10 Setup B must be exempt from ATR_HARD_STOP
        setup_b_pos = {
            "avg_buy_price": 100000.0,
            "highest_price": 100000.0,
            "created_at": now_kst,
            "buy_reason": "[Setup B 반등 1차] LRC 하단 터치",
        }
        res_b = bots.evaluate_smart_exit("bot_10", setup_b_pos, 98000.0, atr=500.0, rvol=0.5, is_live=True)
        self.assertIsNone(res_b)

        # ATR trailing stop must require peak >= +1.0% and stop > avg_buy
        small_peak_pos = {
            "avg_buy_price": 100000.0,
            "highest_price": 100300.0,
            "created_at": now_kst,
            "buy_reason": "VB_BREAKOUT",
        }
        res_small_peak = bots.evaluate_smart_exit("bot_01", small_peak_pos, 99800.0, atr=1000.0, rvol=1.5, is_live=True)
        self.assertIsNone(res_small_peak)

    def test_04_buy_sell_graceful_drain_zerosum_and_handoff_log(self):
        # Seed active & draining bots
        conn = init_db.get_db_connection(self.db_path)
        now_kst = bots._now_kst_str()
        conn.execute(
            """
            INSERT OR IGNORE INTO bots (bot_id, name, nickname, strategy_type, allocation_ratio, allocated_capital, virtual_krw, is_running, is_selected_for_live, updated_at)
            VALUES
              ('bot_01', '변동성 돌파봇', '알파', 'VOLATILITY_BREAKOUT', 0, 100000, 100000, 0, 0, ?),
              ('bot_03', '듀얼 모멘텀봇', '베타', 'DUAL_MOMENTUM', 60, 0, 0, 1, 1, ?),
              ('bot_05', '볼린저 반등봇', '감마', 'BOLLINGER_REVERSAL', 40, 0, 0, 1, 1, ?);
            """,
            (now_kst, now_kst, now_kst),
        )
        conn.execute("UPDATE bot_accounts SET is_selected_for_live = 0, allocation_ratio = 0, allocated_capital = 100000, virtual_krw = 100000 WHERE bot_id = 'bot_01';")
        conn.execute("UPDATE bot_accounts SET is_selected_for_live = 1, allocation_ratio = 60, allocated_capital = 0, virtual_krw = 0 WHERE bot_id = 'bot_03';")
        conn.execute("UPDATE bot_accounts SET is_selected_for_live = 1, allocation_ratio = 40, allocated_capital = 0, virtual_krw = 0 WHERE bot_id = 'bot_05';")
        conn.commit()
        conn.close()

        with patch.object(bots, "is_backend_running", return_value=False), patch.object(
            bots, "get_safe_current_price", return_value=100000.0
        ):
            buy_res = bots.execute_buy_order(
                "bot_01", "KRW-BTC", 50000.0, step_level=1, db_path=self.db_path, buy_reason="[Setup B 반등 1차]"
            )
            self.assertIsNotNone(buy_res)
            self.assertGreater(buy_res["trade_id"], 0)

        conn = init_db.get_db_connection(self.db_path)
        pos_row = dict(conn.execute("SELECT * FROM bot_positions WHERE bot_id = 'bot_01' AND status = 'OPEN';").fetchone())
        self.assertEqual(pos_row["buy_reason"], "[Setup B 반등 1차]")
        conn.close()

        # Sell at +10% (110,000) -> Draining bot_01 hands off remaining cash (50,000) + net proceeds to bot_03(60%) & bot_05(40%) with Zero-Sum!
        with patch.object(bots, "is_backend_running", return_value=False), patch.object(
            bots, "get_safe_current_price", return_value=110000.0
        ):
            sell_res = bots.execute_sell_order(pos_row["id"], reason="QA_DRAIN_EXIT", db_path=self.db_path)
            self.assertIsNotNone(sell_res)

        conn = init_db.get_db_connection(self.db_path)
        try:
            b1 = dict(conn.execute("SELECT virtual_krw, allocated_capital FROM bots WHERE bot_id = 'bot_01';").fetchone())
            b3 = dict(conn.execute("SELECT virtual_krw, allocated_capital FROM bots WHERE bot_id = 'bot_03';").fetchone())
            b5 = dict(conn.execute("SELECT virtual_krw, allocated_capital FROM bots WHERE bot_id = 'bot_05';").fetchone())
            self.assertEqual(b1["virtual_krw"], 0)
            self.assertEqual(b1["allocated_capital"], 0)
            handoff_rows = conn.execute("SELECT * FROM drain_handoff_logs WHERE from_bot_id = 'bot_01';").fetchall()
            self.assertEqual(len(handoff_rows), 1, "drain_handoff_logs must record handoff without pos_dict NameError!")
            expected_total = int(dict(handoff_rows[0])["net_proceeds_krw"])
            self.assertEqual(b3["virtual_krw"] + b5["virtual_krw"], expected_total, "Zero-Sum invariant must hold to 1 KRW!")
        finally:
            conn.close()

    def test_05_zero_active_bots_preserves_cash_and_market_sell_none_price(self):
        # All bots unselected -> draining sell must NOT evaporate cash to 0!
        conn = init_db.get_db_connection(self.db_path)
        now_kst = bots._now_kst_str()
        conn.execute(
            "INSERT OR REPLACE INTO bots (bot_id, name, nickname, strategy_type, allocation_ratio, allocated_capital, virtual_krw, is_running, is_selected_for_live, updated_at) VALUES ('bot_02', '슈퍼트렌드', '슈퍼', 'SUPERTREND_ATR', 0, 50000, 0, 0, 0, ?);",
            (now_kst,),
        )
        conn.execute("UPDATE bot_accounts SET is_selected_for_live = 0, allocation_ratio = 0, allocated_capital = 0, virtual_krw = 0;")
        conn.execute("UPDATE bot_accounts SET allocated_capital = 50000 WHERE bot_id = 'bot_02';")
        conn.execute(
            """
            INSERT INTO bot_positions (bot_id, market, ticker, order_uuid, volume, avg_buy_price, buy_amount, buy_fee, trade_id, highest_price, step_level, status, created_at)
            VALUES ('bot_02', 'KRW-ETH', 'KRW-ETH', 'qa-py-zero-active', '0.01000000', 5000000, 50000, 25, 0, 5000000, 1, 'OPEN', ?);
            """,
            (now_kst,),
        )
        conn.commit()
        pos_id = dict(conn.execute("SELECT id FROM bot_positions WHERE order_uuid = 'qa-py-zero-active';").fetchone())["id"]
        conn.close()

        # Use actual fills when a market sell has no limit price.
        class DummyUpbit:
            def sell_limit_order(self, *args, **kwargs):
                return None

            def sell_market_order(self, ticker, vol):
                return {"uuid": "live-mkt-sell-uuid"}

            def get_order(self, uid):
                return {
                    "uuid": uid,
                    "state": "done",
                    "price": None,
                    "executed_volume": "0.01000000",
                    "paid_fee": "26.0",
                    "trades": [{"funds": "52000", "volume": "0.01"}],
                }

        # 실제 API 키 유무와 무관하게 모의 클라이언트로 실전 실행 주체 검증
        dry_run = patch.object(bots, "is_dry_run", return_value=False)
        self.addCleanup(dry_run.stop)
        dry_run.start()
        # Layer 1 Guardrail 검증: 기본 LIVE_EXECUTOR_OWNER='node' 상태에서는 Python 실전 매도 원천 차단
        os.environ["LIVE_EXECUTOR_OWNER"] = "node"
        with patch.object(bots, "is_backend_running", return_value=False), patch.object(
            bots, "get_upbit_client", return_value=DummyUpbit()
        ), patch.object(bots, "get_safe_current_price", return_value=5200000.0):
            blocked_res = bots.execute_sell_order(pos_id, reason="QA_OWNER_BLOCK", db_path=self.db_path)
            self.assertIsNone(blocked_res, "Python live sell must be hard-blocked when LIVE_EXECUTOR_OWNER=node")

        # 명시적으로 LIVE_EXECUTOR_OWNER='python' 인 경우에만 Python 실전 매도 허용
        os.environ["LIVE_EXECUTOR_OWNER"] = "python"
        with patch.object(bots, "is_backend_running", return_value=False), patch.object(
            bots, "get_upbit_client", return_value=DummyUpbit()
        ), patch.object(bots, "get_safe_current_price", return_value=5200000.0), patch.object(
            bots, "execute_limit_order_with_polling", return_value=None
        ):
            res = bots.execute_sell_order(pos_id, reason="QA_NONE_PRICE", db_path=self.db_path)
            self.assertIsNotNone(res)
            self.assertGreater(res["net_sell_amount"], 50000.0)

        conn = init_db.get_db_connection(self.db_path)
        try:
            b2 = dict(conn.execute("SELECT virtual_krw, allocated_capital FROM bots WHERE bot_id = 'bot_02';").fetchone())
            self.assertGreater(b2["virtual_krw"], 50000, "Cash must be retained when 0 active bots exist (Zero-Sum)")
            self.assertEqual(b2["virtual_krw"], b2["allocated_capital"])
        finally:
            conn.close()

    def test_uncertain_partial_fill(self):
        order = dict(uuid="partial", state="wait", executed_volume="2", trades=[{"funds":"10000","volume":"2"}])
        self.assertFalse(bots._final_fill(order))
        self.assertFalse(bots._final_fill(dict(order, state="done", trades=[])))
        self.assertFalse(bots._final_fill(dict(order, state="done", executed_volume="3")))
        self.assertTrue(bots._final_fill(dict(order, state="cancel")))
        class Exchange:
            def buy_limit_order(self, *args):
                return order
            def cancel_order(self, *args):
                return None
            def get_order(self, *args):
                return order
        with patch.object(bots,"is_dry_run",return_value=True), patch.object(bots.time,"sleep"):
            result = bots.execute_limit_order_with_polling(Exchange(),"bid","KRW-XRP",5000,4,timeout_sec=0)
            self.assertTrue(result["uncertain_timeout"])

    def test_06_bot_10_tz_aware_vwap_rvol_and_zero_div_guard(self):
        idx = pd.date_range("2026-11-19 00:00:00", periods=30, freq="15min", tz="UTC")
        df_15m = pd.DataFrame(
            {
                "open": np.linspace(1000, 1030, 30),
                "high": np.linspace(1005, 1035, 30),
                "low": np.linspace(995, 1025, 30),
                "close": np.linspace(1002, 1032, 30),
                "volume": np.zeros(30),
            },
            index=idx,
        )
        k = bot_10_jack_kellogg.calculate_kellogg_indicators(df_15m, df_day=None, current_price=1032.0)
        self.assertIsNotNone(k)
        self.assertEqual(k["today_open"], 0.0)
        self.assertEqual(k["prev_low"], 0.0)
        self.assertEqual(k["rvol"], 0.0)

        # Guard avg_buy_price = 0 on Setup B 2nd split check (must not raise ZeroDivisionError)
        eval_res = bot_10_jack_kellogg.evaluate_jack_kellogg_strategy(
            k,
            1000.0,
            open_positions=[{"avg_buy_price": 0, "volume": 1.0, "buy_amount": 0, "buy_reason": "[Setup B 반등 1차]"}],
            is_live=True,
        )
        self.assertIn(eval_res["signal"], ("HOLD", "SELL", "BUY"))

        # Setup B tightened -1.3% stop-loss & HIGH_VOLATILITY_SHOCK panic-block verification
        k_dip = {
            "today_open": 1000.0,
            "prev_high": 1020.0,
            "prev_low": 900.0,
            "recent_high_20": 1010.0,
            "vwap": 1000.0,
            "vwap_disparity_pct": -3.0,
            "rvol": 2.0, "cur_rvol": 2.0,
            "cur_open": 965.0,
            "cur_high": 972.0,
            "cur_low": 958.0,
            "cur_close": 970.0,
            "closed_low": 959.0,
            "closed_close": 966.0,
            "cur_bullish": True,
            "lrc": {"lower": 960.0, "mid": 985.0, "upper": 1010.0, "slope": -0.5},
        }
        shock_res = bot_10_jack_kellogg.evaluate_jack_kellogg_strategy(
            k_dip, 970.0, open_positions=[], is_live=True, market_regime="HIGH_VOLATILITY_SHOCK"
        )
        self.assertEqual(shock_res["signal"], "HOLD")
        self.assertIn("HIGH_VOLATILITY_SHOCK", shock_res["reason"])

        bear_res = bot_10_jack_kellogg.evaluate_jack_kellogg_strategy(
            k_dip, 970.0, open_positions=[], is_live=True, market_regime="BEAR"
        )
        self.assertEqual(bear_res["signal"], "BUY")

        # BTC 15m waterfall dump guard & 1-tick dead-cat flicker filter parity check
        wf_block_res = bot_10_jack_kellogg.evaluate_jack_kellogg_strategy(
            k_dip,
            970.0,
            open_positions=[],
            is_live=True,
            market_regime="BEAR",
            btc_waterfall=True,
            btc_waterfall_reason="BTC 15분봉 장대음봉 투매 진행 중(-1.60%)",
        )
        self.assertEqual(wf_block_res["signal"], "HOLD")
        self.assertIn("BTC 급락 칼날 회피", wf_block_res["reason"])

        k_fake_twitch = dict(k_dip)
        k_fake_twitch.update(
            {
                "closed_open": 990.0,
                "closed_close": 966.0,  # -2.42% sharp dump
                "cur_open": 966.0,
                "cur_high": 967.0,
                "cur_low": 965.5,
                "cur_close": 966.5,  # +0.05% tiny 1-tick flicker
                "cur_rvol": 0.08,
            }
        )
        twitch_res = bot_10_jack_kellogg.evaluate_jack_kellogg_strategy(
            k_fake_twitch, 966.5, open_positions=[], is_live=True, market_regime="BEAR"
        )
        self.assertEqual(twitch_res["signal"], "HOLD")
        self.assertIn("칼날회피", twitch_res["reason"])

        # Python stepped breakeven parity (+1.45% peak -> +0.50% triggers +0.55% floor, +1.25% peak -> +0.30% holds)
        be_hold = bots.evaluate_smart_exit(
            "bot_10",
            {"avg_buy_price": 1000.0, "highest_price": 1012.5, "created_at": bots._now_kst_str()},
            1003.0,
            atr=0.0,
            rvol=1.2,
            is_live=True,
        )
        self.assertIsNone(be_hold)
        be_hit = bots.evaluate_smart_exit(
            "bot_10",
            {"avg_buy_price": 1000.0, "highest_price": 1014.5, "created_at": bots._now_kst_str()},
            1005.0,
            atr=0.0,
            rvol=1.2,
            is_live=True,
        )
        self.assertIsNotNone(be_hit)
        self.assertIn("BREAKEVEN_STOP", be_hit["reason"])

        stop_res = bot_10_jack_kellogg.evaluate_jack_kellogg_strategy(
            k_dip,
            986.5,
            open_positions=[{"avg_buy_price": 1000.0, "volume": 1.0, "buy_amount": 1000.0, "buy_reason": "[Setup B 반등 1차]"}],
            is_live=True,
        )
        self.assertEqual(stop_res["signal"], "SELL")
        self.assertIn("-1.3%", stop_res["reason"])

    def test_07_llm_filter_worker_bool_parsing_and_btc_failsafe(self):
        raw_json = json.dumps(
            {
                "sentiment_score": 0.25,
                "market_regime": "BULL",
                "risk_alert": "false",
                "recommended_action": "NORMAL",
                "position_size_multiplier": 1.0,
                "bot_overrides": {"bot_01": "ALLOW"},
                "blacklist_tickers": [],
                "reason": "String false test",
            }
        )
        parsed = llm_filter_worker.parse_and_validate_llm_json(raw_json)
        self.assertIsNotNone(parsed)
        self.assertFalse(parsed["risk_alert"], 'String "false" must parse as False, not bool("false")==True')
        self.assertEqual(parsed["position_size_multiplier"], 1.0)

        # BTC price=0 outage must Fail-Safe to SIDEWAYS / REDUCE_SIZE / 0.5x with trend bots BLOCKED
        fb = llm_filter_worker.make_fallback_regime(
            {"current_price": 0.0, "ma20": 0.0, "is_above_ma20": False, "is_above_ma60_4h": False},
            "OutageTest",
        )
        self.assertEqual(fb["market_regime"], "SIDEWAYS")
        self.assertEqual(fb["recommended_action"], "REDUCE_SIZE")
        self.assertEqual(fb["position_size_multiplier"], 0.5)
        self.assertEqual(fb["bot_overrides"]["bot_01"], "BLOCK")
        self.assertEqual(fb["bot_overrides"]["bot_05"], "ALLOW")

        # Cached fallback must NOT insert duplicate briefing rows
        llm_filter_worker.save_ai_briefings_to_db(
            {"provider": "ollama", "model": "qwen3-news", "is_cached_fallback": True},
            {"provider": "fallback", "model": "mechanical-btc-20ma", "is_cached_fallback": True},
            {"market_regime": "SIDEWAYS", "recommended_action": "NORMAL", "final_position_multiplier": 1.0, "final_bot_overrides": {}, "reason": "cached"},
            {"current_price": 100.0, "ma20": 95.0, "ma60_4h": 95.0},
            [],
            db_path=self.db_path,
            flash_ran=True,
            pro_ran=False,
        )
        conn = init_db.get_db_connection(self.db_path)
        try:
            cnt = dict(conn.execute("SELECT COUNT(*) AS c FROM ai_market_briefings;").fetchone())["c"]
            self.assertEqual(cnt, 0, "Cached fallback must not insert duplicate briefings")
        finally:
            conn.close()

    def test_08_all_10_python_bot_runners_distinct_and_mapped(self):
        import main_orchestrator

        std_ids = [f"bot_{i:02d}" for i in range(1, 11)]
        runners = [bots.BOT_RUNNERS[bid] for bid in std_ids]
        self.assertEqual(len(runners), 10)
        self.assertTrue(all(callable(fn) for fn in runners))
        # Every one of bot_01 .. bot_10 MUST map to its own distinct strategy runner function
        self.assertEqual(len(set(runners)), 10, "All 10 Python bot_01..bot_10 runners must be distinct functions")
        for bid in std_ids:
            self.assertIs(main_orchestrator.BOT_CONFIGS[bid], bots.BOT_RUNNERS[bid])

    def test_10_supertrend_transition_identity(self):
        closes = [1120 - i * 2 for i in range(58)] + [1045, 1065, 1070]
        bars = pd.DataFrame({"close": closes, "high": np.array(closes) + 3,
                             "low": np.array(closes) - 2},
                            index=pd.date_range("2026-12-01", periods=61, freq="h"))
        for size in (59, 60, 61):
            up, flip, line, atr = bots.compute_supertrend_df(bars.iloc[:size])
            self.assertTrue(up)
            self.assertEqual(flip, "2026-12-03 10:00:00")
            self.assertGreater(atr, 0)
            self.assertLess(line, closes[size-1])

    def test_supertrend_signal_volume_and_atr(self):
        closes = [1120 - i * 2 for i in range(58)] + [1045]
        bars = pd.DataFrame({"close": closes, "open": np.array(closes) - 1,
                             "high": np.array(closes) + 3, "low": np.array(closes) - 2,
                             "volume": [1000] * 57 + [3000, 1000]},
                            index=pd.date_range("2026-12-01", periods=59, freq="h"))
        with patch.object(bots, "_run_specialized_single_pos_bot") as worker, \
                patch.object(bots, "_strategy_params", return_value={}), \
                patch.object(bots, "get_cached_ohlcv", return_value=bars):
            bots.run_bot_02_supertrend(None)
            evaluate = worker.call_args.args[2]
            self.assertEqual(evaluate("KRW-X", 1045, None, [])[0], "HOLD")
            bars.loc[bars.index[-1], "volume"] = 3000
            signal, setup, atr, _ = evaluate("KRW-X", 1045, None, [])
            self.assertEqual(signal, "BUY")
            self.assertTrue(setup.startswith("ST60@"))
            self.assertAlmostEqual(atr, bots._wilder_atr(bars, 14).iloc[-2])

    def test_macd_confirmation_and_reversal(self):
        prices = [1000 + i * 2 + (0.5 if i % 2 == 0 else -0.5) if i < 45 else
                  1088 - (i - 44) * 1.9 + (1 if i % 2 == 0 else -1) if i < 63 else
                  1054 + (i - 62) * 2 - (1.5 if i == 65 else 0) for i in range(72)]
        bars = pd.DataFrame({"close": prices, "high": np.array(prices)+2, "low": np.array(prices)-2,
                             "volume": [1100]*68 + [1300]*4})
        hour = pd.DataFrame({"close": [900+3*i for i in range(65)]})
        with patch.object(bots, "_run_specialized_single_pos_bot") as worker, \
                patch.object(bots, "_strategy_params", return_value={}), \
                patch.object(bots, "get_cached_ohlcv") as candles:
            bots.run_bot_07_macd_rsi(None)
            evaluate = worker.call_args.args[2]
            candles.side_effect = [bars.iloc[:-1], hour, bars, hour, hour]
            self.assertEqual(evaluate("KRW-X", prices[-2], None, [])[0], "HOLD")
            self.assertEqual(evaluate("KRW-X", prices[-1], None, [])[0], "BUY")
            bars.loc[70,"close"] = 990
            candles.side_effect = [bars,hour]
            self.assertEqual(evaluate("KRW-X", 990, {"avg_buy_price": 1070}, [])[0], "SELL")

    def test_09_db_wrapper_context_manager_and_bot10_parity(self):
        # Verify SqliteConnectionWrapper supports `with` context manager and column-name access (`market_regime`)
        with init_db.get_db_connection(self.db_path) as conn:
            conn.execute("UPDATE market_regime_filter SET market_regime = 'HIGH_VOLATILITY_SHOCK' WHERE id = 1;")
        with init_db.get_db_connection(self.db_path) as conn2:
            rrow = conn2.execute("SELECT market_regime FROM market_regime_filter ORDER BY id DESC LIMIT 1").fetchone()
            self.assertEqual(dict(rrow).get("market_regime"), "HIGH_VOLATILITY_SHOCK")

        # Verify Setup A block reason distinguishes HIGH_VOLATILITY_SHOCK vs BEAR vs HTF bearish
        k_break = {
            "today_open": 1000.0,
            "prev_high": 1015.0,
            "prev_low": 980.0,
            "recent_high_20": 1015.0,
            "vwap": 1005.0,
            "vwap_disparity_pct": 1.49,
            "rvol": 2.0, "cur_rvol": 2.0,
            "cur_open": 1010.0,
            "cur_high": 1021.0,
            "cur_low": 1009.0,
            "cur_close": 1020.0,
            "closed_low": 1005.0,
            "closed_close": 1010.0,
            "cur_bullish": True,
            "lrc": {"lower": 990.0, "mid": 1015.0, "upper": 1040.0, "slope": 1.5},
        }
        evaluate = bot_10_jack_kellogg.evaluate_jack_kellogg_strategy
        self.assertEqual(evaluate(dict(k_break, cur_rvol=0.1), 1020, [], is_live=True)["signal"], "HOLD")
        for setup, price in (("A",987), ("B",988)):
            pos = dict(setup=setup, avg_buy_price=1000, buy_amount=100000, volume=100, buy_fee=50)
            self.assertEqual(evaluate(k_break, price, [pos], is_live=True)["signal"], "SELL")
        shock_a = bot_10_jack_kellogg.evaluate_jack_kellogg_strategy(
            k_break, 1020.0, open_positions=[], is_live=True, market_regime="HIGH_VOLATILITY_SHOCK"
        )
        self.assertEqual(shock_a["signal"], "HOLD")
        self.assertIn("HIGH_VOLATILITY_SHOCK", shock_a["reason"])
        self.assertNotIn("Setup B 반등만 감시", shock_a["reason"])

        bear_a = bot_10_jack_kellogg.evaluate_jack_kellogg_strategy(
            k_break, 1020.0, open_positions=[], is_live=True, market_regime="BEAR"
        )
        self.assertEqual(bear_a["signal"], "HOLD")
        self.assertIn("BEAR", bear_a["reason"])

        # Verify Setup B prev_low noise guard (near-breakeven slight dip below prev_low should NOT false-trigger before -1.0% PnL)
        k_near_prev_low = dict(k_break, prev_low=1000.0)
        hold_near_be = bot_10_jack_kellogg.evaluate_jack_kellogg_strategy(
            k_near_prev_low,
            998.0,  # -0.8% from avg_buy_price=1006, above -1.0% noise threshold
            open_positions=[{"avg_buy_price": 1006.0, "volume": 1.0, "buy_amount": 1006.0, "buy_reason": "[Setup B 반등 1차]"}],
            is_live=True,
        )
        self.assertEqual(hold_near_be["signal"], "HOLD")


    def test_11_spike_and_bounce_entry_guards(self):
        frame = pd.DataFrame([dict(open=1000, high=1002, low=998, close=1000, volume=1000)] * 40)
        frame.iloc[-2] = [1000, 1013, 999, 1012, 3200]
        with patch.object(bots, "_run_specialized_single_pos_bot") as worker, \
                patch.object(bots, "_strategy_params", return_value={"volume_spike_multiplier": 3}), \
                patch.object(bots, "get_cached_ohlcv", return_value=frame):
            bots.run_bot_09_volume_spike(None)
            spike = worker.call_args.args[2]
            self.assertEqual(spike("KRW-X", 1015, None, [])[0], "HOLD")
            frame.loc[:37, "high"] = 1004
            frame.loc[:37, "low"] = 996
            self.assertEqual(spike("KRW-X", 1015, None, [])[0], "BUY")
            self.assertEqual(spike("KRW-X", 1018, None, [])[0], "HOLD")
            frame.loc[frame.index[-2], "volume"] = 2500
            self.assertEqual(spike("KRW-X", 1015, None, [])[0], "HOLD")
            bots.run_bot_05_bb_reversal(None)
            bounce = worker.call_args.args[2]
            self.assertEqual(bounce("KRW-X", 1015, None, [])[0], "HOLD")
            self.assertEqual(bounce("KRW-X", 1015, {"avg_buy_price": 990}, [])[0], "SELL")


    def test_12_grid_and_momentum_costs(self):
        pos = dict(avg_buy_price=368, buy_amount=349825, buy_fee=174, volume=349825/368)
        self.assertIsNone(bots.evaluate_smart_exit("bot_03", pos, 357, stop_loss_pct=3.5))
        self.assertEqual(bots.evaluate_smart_exit("bot_03", pos, 356, stop_loss_pct=3.5)["signal"], "SELL")
        self.assertGreater(bots._estimated_loss_pct([pos], 353), 4)

    def test_13_reconcile_python_timeout_buy_cancel_and_sell_fills(self):
        conn = init_db.get_db_connection(self.db_path)
        try:
            bots._ensure_py_guardrail_tables(conn)
            now_kst = bots._now_kst_str()
            conn.execute(
                "INSERT OR REPLACE INTO bots (bot_id, name, nickname, strategy_type, allocation_ratio, allocated_capital, virtual_krw, is_running, is_selected_for_live, updated_at) VALUES ('bot_01', '변동성 돌파봇', '알파', 'VOLATILITY_BREAKOUT', 100, 100000, 50000, 1, 1, ?);",
                (now_kst,),
            )
            conn.execute("UPDATE bot_accounts SET virtual_krw = 50000 WHERE bot_id = 'bot_01';")
            now_iso = bots._now_utc_iso()
            # 1) BUY 0-fill cancel -> refund requested_krw
            conn.execute(
                """
                INSERT INTO live_order_intents (intent_id, bot_id, market, side, intent_bucket, requested_krw, status, refunded, created_at, updated_at)
                VALUES ('id-buy-cancel', 'bot_01', 'KRW-BTC', 'BUY', 'bot_01:KRW-BTC:t1:s1', 20000, 'UNKNOWN_TIMEOUT', 0, ?, ?);
                """,
                (now_iso, now_iso),
            )
            # 2) SELL filled -> close position, release closing_lock, credit virtual_krw
            t_cur = conn.execute(
                "INSERT INTO trades (bot_id, market, buy_order_uuid, buy_price, buy_volume, buy_amount, buy_date, status) VALUES ('bot_01', 'KRW-ETH', 'pos-sell-done', 1000, '10', 10000, '2026-12-23 09:00:00', 'HOLDING');"
            )
            tid_done = int(getattr(t_cur.cur, "lastrowid", 0) or 0)
            conn.execute(
                "INSERT INTO bot_positions (bot_id, market, ticker, order_uuid, volume, avg_buy_price, buy_amount, buy_fee, trade_id, highest_price, step_level, status, created_at, closing_lock) VALUES ('bot_01', 'KRW-ETH', 'KRW-ETH', 'pos-sell-done', '10', 1000, 10000, 5, ?, 1100, 1, 'OPEN', '2026-12-23 09:00:00', 1);",
                (tid_done,),
            )
            conn.execute(
                """
                INSERT INTO live_order_intents (intent_id, bot_id, market, side, intent_bucket, requested_volume, target_position_uuid, status, refunded, created_at, updated_at)
                VALUES ('id-sell-done', 'bot_01', 'KRW-ETH', 'SELL', 'sell:pos-sell-done', '10', 'pos-sell-done', 'UNKNOWN_TIMEOUT', 0, ?, ?);
                """,
                (now_iso, now_iso),
            )
            # 3) SELL 0-fill cancel -> release closing_lock only
            t_cur2 = conn.execute(
                "INSERT INTO trades (bot_id, market, buy_order_uuid, buy_price, buy_volume, buy_amount, buy_date, status) VALUES ('bot_01', 'KRW-XRP', 'pos-sell-cancel', 1000, '10', 10000, '2026-12-23 09:00:00', 'HOLDING');"
            )
            tid_cancel = int(getattr(t_cur2.cur, "lastrowid", 0) or 0)
            conn.execute(
                "INSERT INTO bot_positions (bot_id, market, ticker, order_uuid, volume, avg_buy_price, buy_amount, buy_fee, trade_id, highest_price, step_level, status, created_at, closing_lock) VALUES ('bot_01', 'KRW-XRP', 'KRW-XRP', 'pos-sell-cancel', '10', 1000, 10000, 5, ?, 1000, 1, 'OPEN', '2026-12-23 09:00:00', 1);",
                (tid_cancel,),
            )
            conn.execute(
                """
                INSERT INTO live_order_intents (intent_id, bot_id, market, side, intent_bucket, requested_volume, target_position_uuid, status, refunded, created_at, updated_at)
                VALUES ('id-sell-cancel', 'bot_01', 'KRW-XRP', 'SELL', 'sell:pos-sell-cancel', '10', 'pos-sell-cancel', 'UNKNOWN_TIMEOUT', 0, ?, ?);
                """,
                (now_iso, now_iso),
            )
            conn.commit()
        finally:
            conn.close()

        def fake_lookup(ident):
            if ident == "id-buy-cancel":
                return 200, {"uuid": "u-bc", "identifier": ident, "market": "KRW-BTC", "side": "bid", "state": "cancel", "executed_volume": "0", "paid_fee": "0", "trades": [], "trades_count": 0}, None
            if ident == "id-sell-done":
                return 200, {"uuid": "u-sd", "identifier": ident, "market": "KRW-ETH", "side": "ask", "state": "done", "executed_volume": "10", "paid_fee": "5.5", "trades": [{"funds": "11000", "volume": "10"}], "trades_count": 1}, None
            if ident == "id-sell-cancel":
                return 200, {"uuid": "u-sc", "identifier": ident, "market": "KRW-XRP", "side": "ask", "state": "cancel", "executed_volume": "0", "paid_fee": "0", "trades": [], "trades_count": 0}, None
            return 404, {"error": {"name": "order_not_found"}}, None

        with patch.object(bots, "is_python_live_executor_authorized", return_value=True), \
                patch.object(bots, "_py_get_upbit_order_by_identifier", side_effect=fake_lookup):
            res = bots.reconcile_python_unknown_timeout_intents(db_path=self.db_path)

        self.assertEqual(res["confirmed"], 1)
        self.assertEqual(res["refunded"], 2)
        self.assertEqual(res["pending"], 0)
        conn = init_db.get_db_connection(self.db_path)
        try:
            vkrw = int(dict(conn.execute("SELECT virtual_krw FROM bots WHERE bot_id = 'bot_01';").fetchone())["virtual_krw"])
            # 50000 + 20000 (buy cancel refund) + floor(11000 - 5.5) = 80994
            self.assertEqual(vkrw, 80994)
            p_done = dict(conn.execute("SELECT status, closing_lock FROM bot_positions WHERE order_uuid = 'pos-sell-done';").fetchone())
            self.assertEqual((p_done["status"], p_done["closing_lock"]), ("CLOSED", 0))
            p_cancel = dict(conn.execute("SELECT status, closing_lock FROM bot_positions WHERE order_uuid = 'pos-sell-cancel';").fetchone())
            self.assertEqual((p_cancel["status"], p_cancel["closing_lock"]), ("OPEN", 0))
            t_done = dict(conn.execute("SELECT status, sell_order_uuid FROM trades WHERE buy_order_uuid = 'pos-sell-done';").fetchone())
            self.assertEqual((t_done["status"], t_done["sell_order_uuid"]), ("COMPLETED", "u-sd"))
        finally:
            conn.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
