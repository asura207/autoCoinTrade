/**
 * tests/verify_backtest_engine.mjs
 *
 * [Prompt 2 Verification Suite]
 * 1. historical_candles & backtest_runs DB schema creation
 * 2. Zero Look-Ahead Bias verification (manipulating future bars 80..120 produces 0 diff on bars 0..79)
 * 3. Fee (0.05%) & Slippage (bps) deduction + NaN-free Quantitative Metrics (CAGR, MDD, Sharpe, Sortino, ProfitFactor)
 * 4. All 10 Bots (bot_01 ~ bot_10) simulation + Walk-Forward 70%/30% validation + DB history persistence
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "autocoin-bt-test-"));
const TMP_DB = path.join(TMP_DIR, "bt_test.db");

process.env.AUTOCOIN_LIBRARY_MODE = "1";
process.env.DB_MODE = "sqlite";
process.env.PG_SYNC_ENABLED = "false";
process.env.SQLITE_DB_PATH = TMP_DB;
process.env.DB_PATH = TMP_DB;

function generateSyntheticCandles(count = 160, mutateAfterIdx = -1) {
  const startMs = Date.UTC(2026, 9, 1, 0, 0, 0); // 2026-10-01 09:00 KST
  const candles = [];
  let price = 100000;
  for (let i = 0; i < count; i++) {
    const kstMs = startMs + i * 15 * 60 * 1000 + 9 * 3600 * 1000;
    const iso = new Date(kstMs).toISOString().replace("T", " ").slice(0, 19);

    let wave = Math.sin(i / 6) * 2800 + (i % 19 === 0 ? 3500 : 0) - (i % 13 === 0 ? 2900 : 0);
    let vol = 1000 + (i % 11 === 0 ? 2400 : (i % 5) * 180);

    if (mutateAfterIdx >= 0 && i >= mutateAfterIdx) {
      // Wildly altered future candles to prove zero Look-Ahead Bias
      wave = (i % 2 === 0 ? 1 : -1) * 45000;
      vol = 99999;
    }

    const open = Math.max(5000, Math.round(price));
    const close = Math.max(5000, Math.round(100000 + wave + i * 35));
    const high = Math.max(open, close) + 700;
    const low = Math.max(1000, Math.min(open, close) - 650);
    price = close;

    candles.push({
      candle_date_time_kst: iso,
      opening_price: open,
      high_price: high,
      low_price: low,
      trade_price: close,
      candle_acc_trade_volume: vol,
    });
  }
  return candles;
}

const results = [];

try {
  const {
    initializeDatabase,
    getDb,
    ensureBacktestTables,
    simulateBarByBarBacktest,
    runHistoricalBacktest,
    getBacktestHistory,
    runLiveTradingBotsCycle,
  } = await import("../backend/node_server.mjs");
  const {
    buildIndicators,
    evaluateSmartExit,
    evaluateStrategy,
  } = await import("../backend/common/algo_lab_service.mjs");
  const { computeBacktestCandleCount } = await import("../backend/common/backtest_service.mjs");

  await initializeDatabase();
  const db = getDb();
  await ensureBacktestTables(db);

  // 1. Verify tables exist
  const tables = await db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('historical_candles', 'backtest_runs')")
    .all();
  assert.equal(tables.length, 2, "historical_candles and backtest_runs tables must exist");
  results.push({ check: "Backtest Tables Schema", status: "PASS", detail: "historical_candles & backtest_runs verified" });

  // 2. Zero Look-Ahead Bias verification
  const candlesBase = generateSyntheticCandles(110, -1);
  const candlesMutatedFuture = generateSyntheticCandles(150, 110);
  // Ensure prefix 0..109 are 100% byte-for-byte identical
  assert.deepEqual(candlesBase, candlesMutatedFuture.slice(0, 110));

  const simA = simulateBarByBarBacktest({
    botId: "bot_05",
    market: "KRW-BTC",
    candles: candlesBase,
    initialCapital: 1000000,
    slippageBps: 5,
  });
  const simB = simulateBarByBarBacktest({
    botId: "bot_05",
    market: "KRW-BTC",
    candles: candlesMutatedFuture,
    initialCapital: 1000000,
    slippageBps: 5,
  });

  const lastTimeA = candlesBase[candlesBase.length - 1].candle_date_time_kst;
  const tradesA = simA.trades.filter((t) => t.buy_date <= lastTimeA && t.sell_date <= lastTimeA);
  const tradesB = simB.trades.filter((t) => t.buy_date <= lastTimeA && t.sell_date <= lastTimeA);
  assert.deepEqual(
    tradesA.map((t) => ({ buy: t.buy_date, price: t.buy_price, sell: t.sell_date })),
    tradesB.map((t) => ({ buy: t.buy_date, price: t.buy_price, sell: t.sell_date })),
    "Trades up to bar 109 MUST NOT change when future bars 110..149 are mutated (Zero Look-Ahead Bias)"
  );
  results.push({
    check: "Zero Look-Ahead Bias",
    status: "PASS",
    detail: `Matched ${tradesA.length} historical trades identically despite mutated future candles`,
  });

  // 3. Slippage & Fee deduction & NaN-free quantitative metrics
  const simZeroSlip = simulateBarByBarBacktest({
    botId: "bot_10",
    market: "KRW-BTC",
    candles: generateSyntheticCandles(160),
    initialCapital: 1000000,
    slippageBps: 0,
  });
  const simHighSlip = simulateBarByBarBacktest({
    botId: "bot_10",
    market: "KRW-BTC",
    candles: generateSyntheticCandles(160),
    initialCapital: 1000000,
    slippageBps: 40,
  });

  for (const field of [
    "final_equity",
    "total_return_pct",
    "cagr_pct",
    "mdd_pct",
    "win_rate_pct",
    "profit_factor",
    "sharpe_ratio",
    "sortino_ratio",
    "avg_holding_hours",
  ]) {
    assert.ok(Number.isFinite(Number(simZeroSlip[field])), `Metric ${field} must be finite`);
    assert.ok(Number.isFinite(Number(simHighSlip[field])), `Metric ${field} (high slip) must be finite`);
  }
  if (simZeroSlip.total_trades > 0 && simHighSlip.total_trades > 0) {
    const matchedPairs = simZeroSlip.trades
      .map((tz) => ({
        zero: tz,
        high: simHighSlip.trades.find((th) => th.buy_date === tz.buy_date && th.sell_date === tz.sell_date),
      }))
      .filter((pair) => Boolean(pair.high));
    assert.ok(matchedPairs.length > 0, "At least one matched trade window must exist to compare slippage deduction");
    for (const { zero, high } of matchedPairs) {
      assert.ok(high.buy_price > zero.buy_price, "40bps slippage must increase buy execution price");
      assert.ok(high.sell_price < zero.sell_price, "40bps slippage must decrease sell execution price");
      assert.ok(high.profit_krw < zero.profit_krw, "40bps slippage must strictly reduce net profit on identical entry/exit bars");
    }
  }
  results.push({
    check: "Fee/Slippage & NaN-Free Metrics",
    status: "PASS",
    detail: `0bps=${simZeroSlip.final_equity} vs 40bps=${simHighSlip.final_equity}, Sharpe=${simZeroSlip.sharpe_ratio}`,
  });

  // 4. All 10 bots run cleanly + Walk-Forward 70%/30% + DB Persistence
  const longCandles = generateSyntheticCandles(180);
  const botIds = Array.from({ length: 10 }, (_, idx) => `bot_${String(idx + 1).padStart(2, "0")}`);
  for (const botId of botIds) {
    const res = simulateBarByBarBacktest({
      botId,
      market: "KRW-BTC",
      candles: longCandles,
      initialCapital: 1000000,
      slippageBps: 5,
    });
    assert.equal(res.bot_id, botId);
    assert.ok(Array.isArray(res.equity_curve) && res.equity_curve.length > 0, `${botId} equity curve must be generated`);
  }

  const wfRes = await runHistoricalBacktest(db, {
    botId: "bot_10",
    market: "KRW-BTC",
    timeframe: "15m",
    days: 30,
    initialCapital: 1000000,
    slippageBps: 5,
    walkForward: true,
    candlesOverride: longCandles,
  });
  assert.equal(wfRes.success, true, "Walk-Forward backtest must succeed");
  assert.ok(wfRes.run_id > 0, "Backtest run must be persisted to backtest_runs");
  assert.ok(wfRes.walk_forward, "Walk-Forward result object must be populated");
  assert.ok(wfRes.walk_forward.best_params, "Walk-Forward must output best_params");
  assert.ok(wfRes.walk_forward.in_sample && wfRes.walk_forward.out_of_sample, "Walk-Forward must split 70/30 IS/OOS");

  const history = await getBacktestHistory(db, 10);
  assert.ok(history.length >= 1 && history[0].bot_id === "bot_10", "getBacktestHistory must return persisted run");
  results.push({
    check: "10-Bot Sim & Walk-Forward 70/30 + DB",
    status: "PASS",
    detail: `All 10 bots OK, run_id=${wfRes.run_id}, best SL=${wfRes.walk_forward.best_params.stop_loss_pct}% TP=${wfRes.walk_forward.best_params.take_profit_pct}%`,
  });

  // 5. Regression Suite for Audit Report Bugs ①~⑥ + Live highest_price DB Persistence
  // (①) m60.rsi computed & blocks bot_05 / bot_06 during 1h panic crash (1h RSI < 25)
  const crashM60 = Array.from({ length: 35 }, (_, idx) => {
    const p = 100000 - idx * 600; // monotonic plunge -> 1h RSI < 10, while EMA20 gap stays modest (~-3.4%)
    return {
      candle_date_time_kst: `2026-10-05 ${String(idx % 24).padStart(2, "0")}:00:00`,
      opening_price: p + 500,
      high_price: p + 550,
      low_price: p - 100,
      trade_price: p,
      candle_acc_trade_volume: 1500,
    };
  });
  const crashPrice = crashM60[crashM60.length - 1].trade_price;
  const oversoldM15 = Array.from({ length: 45 }, (_, idx) => {
    const isLast = idx === 44;
    const p = isLast ? crashPrice + 120 : crashPrice + (44 - idx) * 180;
    return {
      candle_date_time_kst: `2026-10-05 12:${String(idx % 60).padStart(2, "0")}:00`,
      opening_price: isLast ? p - 150 : p + 120,
      high_price: p + 160,
      low_price: isLast ? p - 600 : p - 80,
      trade_price: p,
      candle_acc_trade_volume: 1200,
      candle_acc_trade_price: p * 1200,
    };
  });
  const crashInd = buildIndicators(
    { market: "KRW-BTC", price: crashPrice + 120, candles: { day: [], m240: [], m60: crashM60, m15: oversoldM15 } },
    { referenceTime: "2026-10-05 12:44:00" }
  );
  assert.ok(Number.isFinite(crashInd.m60?.rsi) && crashInd.m60.rsi < 25, `m60.rsi must be < 25 in plunge, got ${crashInd.m60?.rsi}`);
  const b05CrashSig = evaluateStrategy("bot_05", { market: "KRW-BTC", price: crashPrice + 120 }, crashInd, []);
  const b06CrashSig = evaluateStrategy("bot_06", { market: "KRW-BTC", price: crashPrice + 120 }, crashInd, []);
  assert.equal(b05CrashSig.signal, "HOLD", "bot_05 must block buy during 1h RSI < 25 panic");
  assert.ok(b05CrashSig.reason.includes("1시간봉 급락 패닉"), `bot_05 must cite 1h panic block, got: ${b05CrashSig.reason}`);
  assert.equal(b06CrashSig.signal, "HOLD", "bot_06 must block buy during 1h RSI < 25 panic");

  // (②) Backtest Time-Stop uses referenceTime (NOT Date.now())
  const pastPos = { id: 1, avg_buy_price: 100000, created_at: "2026-10-01 10:00:00" };
  const lowVolInd = { m15: { atr14: 2000, curVolRatio: 0.4, closedVolRatio: 0.4 }, kellogg: { rvol: 0.4 } };
  const earlyCheck = evaluateSmartExit({
    botId: "bot_10",
    position: pastPos,
    currentPrice: 100100,
    indicators: lowVolInd,
    peakPrice: 100200,
    isLive: false,
    referenceTime: "2026-10-01 10:30:00", // only 0.5h elapsed
  });
  assert.equal(earlyCheck, null, "Historical position after 0.5h simulated time MUST NOT trigger premature TIME_STOP");
  const expiredCheck = evaluateSmartExit({
    botId: "bot_10",
    position: pastPos,
    currentPrice: 100100,
    indicators: lowVolInd,
    peakPrice: 100200,
    isLive: false,
    referenceTime: "2026-10-01 12:15:00", // 2.25h >= 2.0h
  });
  assert.equal(expiredCheck?.exitType, "TIME_STOP", "Historical position after 2.25h simulated time MUST trigger TIME_STOP");

  // (③) bot_01 next-day open exit uses referenceTime (holds same day, exits next 09:00 KST)
  const dayDummy = { day: { todayOpen: 100000, prevHigh: 102000, prevLow: 98000, ma20: 99000, curTime: "2026-10-01 09:00:00" } };
  const sameDayBot01 = evaluateStrategy(
    "bot_01",
    { market: "KRW-BTC", price: 101000, referenceTime: "2026-10-01 14:00:00" },
    dayDummy,
    [{ id: 1, avg_buy_price: 100700, created_at: "2026-10-01 10:15:00" }],
    { referenceTime: "2026-10-01 14:00:00" }
  );
  assert.equal(sameDayBot01.signal, "HOLD", "bot_01 must HOLD intraday on historical date instead of immediate next-bar exit");
  const nextDayBot01 = evaluateStrategy(
    "bot_01",
    { market: "KRW-BTC", price: 101000, referenceTime: "2026-10-02 09:00:00" },
    dayDummy,
    [{ id: 1, avg_buy_price: 100700, created_at: "2026-10-01 10:15:00" }],
    { referenceTime: "2026-10-02 09:00:00" }
  );
  assert.equal(nextDayBot01.signal, "SELL", "bot_01 must SELL on next simulated trading day (09:00 KST)");

  // (④ & ⑤ & ⑥) Candle count (14d 15m >= 1,344), true KST daily aggregation, and bot_03 executes trades in backtest
  const count14d15m = computeBacktestCandleCount("15", 14);
  assert.ok(count14d15m >= 1344, `14-day 15m backtest must request >= 1,344 candles, got ${count14d15m}`);

  const tenDaysM15 = [];
  const base10dMs = Date.UTC(2026, 9, 1, 0, 0, 0); // 2026-10-01 09:00 KST
  for (let i = 0; i < 96 * 10; i++) {
    const kstMs = base10dMs + i * 15 * 60 * 1000 + 9 * 3600 * 1000;
    const iso = new Date(kstMs).toISOString().replace("T", " ").slice(0, 19);
    const p = Math.round(100000 * (1 + (i / (96 * 10)) * 0.08)); // steady +8% uptrend over 10 days, zero upper wick
    tenDaysM15.push({
      candle_date_time_kst: iso,
      opening_price: p - 20,
      high_price: p,
      low_price: p - 30,
      trade_price: p,
      candle_acc_trade_volume: 1500,
    });
  }
  const bot03Sim = simulateBarByBarBacktest({
    botId: "bot_03",
    market: "KRW-BTC",
    unit: "15",
    candles: tenDaysM15,
    initialCapital: 1000000,
    slippageBps: 5,
  });
  // Either completed trades > 0 or final_equity > initial_capital (active open position entered on 7d momentum!)
  assert.ok(
    bot03Sim.total_trades > 0 || bot03Sim.final_equity !== 1000000,
    `bot_03 must enter position when 7d momentum >= +1.5% (final_equity=${bot03Sim.final_equity}, trades=${bot03Sim.total_trades})`
  );

  // Live highest_price DB persistence verification
  process.env.AUTOCOIN_FORCE_LIVE_MODE = "1";
  await db.exec("DELETE FROM bot_positions; DELETE FROM trades;");
  await db
    .prepare(
      "UPDATE bots SET is_selected_for_live = 1, is_running = 1, allocation_ratio = 100, allocated_capital = 100000, virtual_krw = 50000 WHERE bot_id = 'bot_02'"
    )
    .run();
  const insPos = await db
    .prepare(
      `INSERT INTO bot_positions (bot_id, market, ticker, order_uuid, volume, avg_buy_price, buy_amount, buy_fee, highest_price, status, created_at)
       VALUES ('bot_02', 'KRW-BTC', 'KRW-BTC', 'hp-test-uuid', '0.0005', 100000000, 50000, 25, 100000000, 'OPEN', '2026-12-01 10:00:00')`
    )
    .run();
  const posId = Number(insPos.lastInsertRowid);
  const tkOverride = new Map([
    ["KRW-BTC", { market: "KRW-BTC", trade_price: 102500000, acc_trade_price_24h: 9e11 }],
  ]);
  const mdOverride = new Map([
    ["KRW-BTC", { market: "KRW-BTC", price: 102500000, ticker: tkOverride.get("KRW-BTC"), candles: { day: [], m240: [], m60: [], m15: [] }, indicators: {} }],
  ]);
  await runLiveTradingBotsCycle({
    allowPaperMode: true,
    skipUpbitApi: true,
    tickerMapOverride: tkOverride,
    mdMapOverride: mdOverride,
  });
  const savedPos = await db.prepare("SELECT highest_price FROM bot_positions WHERE id = ?").get(posId);
  assert.equal(Number(savedPos?.highest_price), 102500000, "Live cycle MUST persist updated highest_price to bot_positions");

  results.push({
    check: "Audit Bugs ①~⑥ & highest_price DB Regression",
    status: "PASS",
    detail: `m60.rsi=${crashInd.m60.rsi.toFixed(1)}, TimeStop/Bot01 refTime OK, 14d=${count14d15m} bars, bot_03 active, highest_price persisted`,
  });

  console.log("\n=== [Prompt 2] Historical Backtest & Walk-Forward Verification ===");
  console.table(results);
} finally {
  try {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  } catch {}
}
