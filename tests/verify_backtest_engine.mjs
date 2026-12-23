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

    let wave = Math.sin(i / 6) * 2400 + (i % 19 === 0 ? 1800 : 0) - (i % 13 === 0 ? 2900 : 0);
    let vol = 1000 + (i % 11 === 0 || i % 13 === 0 ? 2400 : (i % 5) * 180);

    if (mutateAfterIdx >= 0 && i >= mutateAfterIdx) {
      // Wildly altered future candles to prove zero Look-Ahead Bias
      wave = (i % 2 === 0 ? 1 : -1) * 45000;
      vol = 99999;
    }

    const open = Math.max(5000, Math.round(price));
    const close = Math.max(5000, Math.round(100000 + wave + i * 35));
    const high = Math.max(open, close) + 180;
    const low = Math.max(1000, Math.min(open, close) - 350);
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
    executeBotBuyOrder,
    executeBotSellOrder,
    getBots,
    getClientIpForAuth,
  } = await import("../backend/node_server.mjs");
  const {
    buildIndicators,
    evaluateSmartExit,
    evaluateStrategy,
  } = await import("../backend/common/algo_lab_service.mjs");
  const { computeBacktestCandleCount, appendTimeframeBar } = await import("../backend/common/backtest_service.mjs");

  // A partial first hour and a missing 15m candle must not shift later closes.
  const hour = [], fourHours = [];
  for (const [i, time] of ["12:45", "13:00", "13:30", "14:00"].entries()) {
    const bar = { candle_date_time_kst: "2026-10-01 " + time + ":00", opening_price: 10,
      trade_price: 10+i, low_price: 9, high_price: 12+i, candle_acc_trade_volume: 2 };
    appendTimeframeBar(hour, bar, 60);
    appendTimeframeBar(fourHours, bar, 240);
  }
  assert.deepEqual(hour.map(b => b.trade_price), [10, 12, 13]);
  assert.deepEqual(fourHours.map(b => b.candle_acc_trade_volume), [2, 6]);
  assert.equal(fourHours[1].candle_date_time_kst, "2026-10-01 13:00:00");
  assert.equal(fourHours[1].high_price, 15);
  const days = [];
  for (const time of ["08:45", "09:00"]) {
    appendTimeframeBar(days, { ...hour[0], candle_date_time_kst: "2026-10-02 " + time + ":00" }, 1440);
  }
  assert.deepEqual(days.map(d => d.candle_date_time_kst), ["2026-10-01 09:00:00", "2026-10-02 09:00:00"]);

  await initializeDatabase();
  const db = getDb();
  await ensureBacktestTables(db);

  // 1. Verify tables exist
  const tables = await db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('historical_candles', 'backtest_runs')")
    .all();
  assert.equal(tables.length, 2, "historical_candles and backtest_runs tables must exist");
  results.push({ check: "Backtest Tables Schema", status: "PASS", detail: "historical_candles & backtest_runs verified" });

  // 2. Zero Look-Ahead Bias verification (MUST execute >= 1 completed trade — non-vacuous!)
  const candlesBase = generateSyntheticCandles(260, -1);
  const candlesMutatedFuture = generateSyntheticCandles(320, 260);
  // Ensure prefix 0..259 are 100% byte-for-byte identical
  assert.deepEqual(candlesBase, candlesMutatedFuture.slice(0, 260));

  const simA = simulateBarByBarBacktest({
    botId: "bot_10",
    market: "KRW-BTC",
    candles: candlesBase,
    initialCapital: 1000000,
    slippageBps: 5,
  });
  const simB = simulateBarByBarBacktest({
    botId: "bot_10",
    market: "KRW-BTC",
    candles: candlesMutatedFuture,
    initialCapital: 1000000,
    slippageBps: 5,
  });

  const lastTimeA = candlesBase[candlesBase.length - 1].candle_date_time_kst;
  const tradesA = simA.trades.filter((t) => t.buy_date <= lastTimeA && t.sell_date <= lastTimeA);
  const tradesB = simB.trades.filter((t) => t.buy_date <= lastTimeA && t.sell_date <= lastTimeA);
  assert.ok(
    tradesA.length >= 1,
    `Zero Look-Ahead Bias test MUST produce >= 1 completed trade (got ${tradesA.length})`
  );
  assert.deepEqual(
    tradesA.map((t) => ({ buy: t.buy_date, price: t.buy_price, sell: t.sell_date, pnl: t.profit_krw })),
    tradesB.map((t) => ({ buy: t.buy_date, price: t.buy_price, sell: t.sell_date, pnl: t.profit_krw })),
    "Trades up to bar 259 MUST NOT change when future bars 260..319 are mutated (Zero Look-Ahead Bias)"
  );
  results.push({
    check: "Zero Look-Ahead Bias (>=1 Trades)",
    status: "PASS",
    detail: `Matched ${tradesA.length} non-empty historical trades identically despite mutated future candles`,
  });

  // 3. Slippage & Fee deduction & NaN-free quantitative metrics (0bps vs 15bps on identical trade path)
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
    slippageBps: 15,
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
  assert.ok(simZeroSlip.total_trades >= 1 && simHighSlip.total_trades >= 1, "Slippage comparison must execute >= 1 trade");
  assert.ok(
    simHighSlip.final_equity < simZeroSlip.final_equity,
    `15bps slippage final_equity (${simHighSlip.final_equity}) must be strictly lower than 0bps (${simZeroSlip.final_equity})`
  );
  const matchedPairs = simZeroSlip.trades
    .map((tz) => ({
      zero: tz,
      high: simHighSlip.trades.find((th) => th.buy_date === tz.buy_date && th.sell_date === tz.sell_date),
    }))
    .filter((pair) => Boolean(pair.high));
  assert.ok(matchedPairs.length > 0, "At least one matched trade window must exist to compare slippage deduction");
  for (const { zero, high } of matchedPairs) {
    assert.ok(high.buy_price > zero.buy_price, "15bps slippage must increase buy execution price");
    assert.ok(high.sell_price < zero.sell_price, "15bps slippage must decrease sell execution price");
    assert.ok(high.profit_krw < zero.profit_krw, "15bps slippage must strictly reduce net profit on identical entry/exit bars");
  }
  results.push({
    check: "Fee/Slippage & NaN-Free Metrics",
    status: "PASS",
    detail: `0bps=${simZeroSlip.final_equity} > 15bps=${simHighSlip.final_equity}, matchedTrades=${matchedPairs.length}`,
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

  // Prime a dedicated cache and verify that the indicator history is excluded.
  const warmHistory = generateSyntheticCandles(1024 + 96);
  const shortRun = { botId: "bot_08", market: "KRW-TEST", days: 1, unit: "15",
    skipNetwork: true, dayCandles: [], walkForward: false };
  await runHistoricalBacktest(db, {...shortRun, candlesOverride: warmHistory});
  const warmed = await runHistoricalBacktest(db, {...shortRun, walkForward: true});
  assert.equal(warmed.start_date, warmHistory[1024].candle_date_time_kst);
  assert.ok(warmed.walk_forward.out_of_sample);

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
    unit: "15m",
    candles: tenDaysM15,
    initialCapital: 1000000,
    slippageBps: 5,
  });
  assert.equal(bot03Sim.entry_count, bot03Sim.total_trades + bot03Sim.open_count);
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

  // 6. Round-2 Audit Regressions:
  // (A) bot_03 Universe Relative Momentum Ranking (rank > top_n blocks buy; rank <= top_n allows buy)
  const makePeerDays = (gainPct) => {
    const out = [];
    for (let d = 0; d < 12; d++) {
      const dt = new Date(Date.UTC(2026, 8, 22 + d, 0, 0, 0) + 9 * 3600 * 1000).toISOString().slice(0, 10);
      const p = Math.round(10000 * (1 + (d / 11) * (gainPct / 100)));
      out.push({
        candle_date_time_kst: `${dt} 09:00:00`,
        opening_price: p - 10,
        high_price: p + 10,
        low_price: p - 15,
        trade_price: p,
        candle_acc_trade_volume: 1000,
      });
    }
    return out;
  };
  const replay = {
    botId:"bot_03", candles:tenDaysM15, useArenaWindows:true, warmupBars:780,
  };
  const eligible = simulateBarByBarBacktest(replay);
  assert.ok(eligible.entry_count > 0);
  let blocked = 0;
  const filtered = simulateBarByBarBacktest({
    ...replay,
    entryFilter(ind) {
      assert.equal(ind.m15.closes.length,100);
      assert.equal(ind.m60.closes.length,80);
      return false;
    },
    onEntryEvaluation(signal) {
      if (signal.reason === "연구용 진입 필터") blocked++;
    },
  });
  assert.ok(blocked > 0);
  assert.equal(filtered.entry_count,0);
  assert.throws(() => simulateBarByBarBacktest({...replay,unit:"60"}),RangeError);

  const bot03BlockedByPeers = simulateBarByBarBacktest({
    botId: "bot_03",
    market: "KRW-BTC",
    unit: "15",
    candles: tenDaysM15,
    universeDayCandlesMap: {
      "KRW-ETH": makePeerDays(25),
      "KRW-SOL": makePeerDays(22),
      "KRW-XRP": makePeerDays(18),
    },
    initialCapital: 1000000,
    slippageBps: 5,
  });
  assert.equal(bot03BlockedByPeers.relative_momentum_mode, "UNIVERSE_RANKED");
  assert.equal(bot03BlockedByPeers.total_trades, 0, "bot_03 must NOT enter when 3 peers have stronger 7d momentum (rank 4 > top_n 2)");
  assert.equal(bot03BlockedByPeers.final_equity, 1000000, "bot_03 equity must stay untouched when ranked #4");

  const bot03TopPeer = simulateBarByBarBacktest({
    botId: "bot_03",
    market: "KRW-BTC",
    unit: "15",
    candles: tenDaysM15,
    universeDayCandlesMap: {
      "KRW-ETH": makePeerDays(-3),
      "KRW-SOL": makePeerDays(-1),
      "KRW-XRP": makePeerDays(0.5),
    },
    initialCapital: 1000000,
    slippageBps: 5,
  });
  assert.ok(
    bot03TopPeer.total_trades > 0 || bot03TopPeer.final_equity !== 1000000,
    "bot_03 MUST enter when ranked #1 against universe peers"
  );

  // (B) bot_02, bot_07, bot_08 non-zero trade generation on regime-appropriate candles
  // bot_02: downtrend followed by sharp SuperTrend flip up + high volume on 60m bars
  const b02Candles60m = [];
  for (let i = 0; i < 60; i++) {
    const kstMs = Date.UTC(2026, 9, 1, 0, 0, 0) + i * 3600 * 1000 + 9 * 3600 * 1000;
    const iso = new Date(kstMs).toISOString().replace("T", " ").slice(0, 19);
    const p = i < 40 ? 100000 - i * 450 : 82000 + (i - 39) * 1400;
    const vol = i >= 40 && i <= 45 ? 5000 : 1000;
    b02Candles60m.push({
      candle_date_time_kst: iso,
      opening_price: i < 40 ? p + 200 : p - 600,
      high_price: p + 150,
      low_price: p - 700,
      trade_price: p,
      candle_acc_trade_volume: vol,
    });
  }
  const simBot02 = simulateBarByBarBacktest({ botId: "bot_02", market: "KRW-BTC", unit: "60", candles: b02Candles60m });
  assert.ok(simBot02.total_trades > 0 || simBot02.final_equity !== 1000000, "bot_02 must trigger on 1h SuperTrend flip + volume");

  // bot_07: 15m/60m EMA(20>60) bullish alignment + MACD golden cross with realistic two-way RSI 45~65
  const b07M15 = [];
  let p07 = 50000;
  for (let i = 0; i < 310; i++) {
    const kstMs = Date.UTC(2026, 9, 1, 0, 0, 0) + i * 15 * 60 * 1000 + 9 * 3600 * 1000;
    const iso = new Date(kstMs).toISOString().replace("T", " ").slice(0, 19);
    if (i < 265) {
      p07 += i % 2 === 0 ? 110 : -55; // healthy two-way uptrend (RSI ~58, EMA20 > EMA60)
    } else if (i < 282) {
      p07 += i % 2 === 0 ? -95 : 45; // controlled pullback (MACD dips below signal, EMA20 stays > EMA60, RSI ~46)
    } else {
      p07 += i % 2 === 0 ? 135 : -55; // controlled resumption (MACD golden cross while RSI ~55..62)
    }
    const vol = i >= 282 && i <= 298 ? 2200 : 1000;
    b07M15.push({
      candle_date_time_kst: iso,
      opening_price: p07 - 20,
      high_price: p07 + 35,
      low_price: p07 - 35,
      trade_price: p07,
      candle_acc_trade_volume: vol,
    });
  }
  const b07Days = Array.from({length:65},(_,i)=>({
    candle_date_time_kst:new Date(Date.UTC(2026,9,1+i-65,9)).toISOString().slice(0,19),
    trade_price:45000+i*100
  }));
  const simBot07 = simulateBarByBarBacktest({ botId: "bot_07", market: "KRW-BTC", unit: "15", candles: b07M15,dayCandles:b07Days });
  assert.ok(simBot07.total_trades > 0 || simBot07.final_equity !== 1000000, "bot_07 must trigger on EMA(20>60) + MACD golden cross");

  // bot_08: 85 daily candles in 20>60 uptrend + 4h candles pulling back to MA20 with upside room to 20d high
  const b08Days = [];
  for (let d = 0; d < 85; d++) {
    const dt = new Date(Date.UTC(2026, 6, 1 + d, 0, 0, 0) + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const p = 50000 + d * 450; // steady daily uptrend through late Sept -> MA20 > MA60
    b08Days.push({
      candle_date_time_kst: `${dt} 09:00:00`,
      opening_price: p - 200,
      high_price: d === 70 ? 98000 : p + 400, // prior swing high 98,000 leaves ample room above ~85,000 pullback
      low_price: p - 300,
      trade_price: p,
      candle_acc_trade_volume: 1000,
    });
  }
  const b08H4 = [];
  for (let i = 0; i < 80; i++) {
    const kstMs = Date.UTC(2026, 8, 5, 0, 0, 0) + i * 4 * 3600 * 1000 + 9 * 3600 * 1000;
    const iso = new Date(kstMs).toISOString().replace("T", " ").slice(0, 19);
    const baseP = 80000 + i * 90;
    const dip = i >= 68 && i <= 72 ? -650 : 0; // gentle pullback right onto 4h MA20
    const p = baseP + dip;
    b08H4.push({
      candle_date_time_kst: iso,
      opening_price: p - 50,
      high_price: p + 120,
      low_price: p - 120,
      trade_price: p,
      candle_acc_trade_volume: i >= 68 && i <= 72 ? 700 : 1200,
    });
  }
  const simBot08 = simulateBarByBarBacktest({
    botId: "bot_08",
    market: "KRW-BTC",
    unit: "15",
    warmupBars:960,
    useArenaWindows:true,
    candles: b08H4.flatMap(c=>Array.from({length:16},(_,j)=>({
      ...c, candle_acc_trade_volume:c.candle_acc_trade_volume/16,
      candle_date_time_kst:new Date(Date.parse(c.candle_date_time_kst.replace(" ","T")+"Z")+j*900000).toISOString().slice(0,19),
    }))),
    dayCandles: b08Days,
  });
  assert.ok(simBot08.total_trades > 0 || simBot08.final_equity !== 1000000, "bot_08 must trigger on uptrend MA20 pullback");

  // (C) getClientIpForAuth: untrusted external ignores forged CF-Connecting-IP; Docker bridge trusts X-Forwarded-For
  const prevTrustEnv = process.env.TRUST_DOCKER_PROXY;
  process.env.TRUST_DOCKER_PROXY = "false";
  const spoofAttemptIp = getClientIpForAuth({
    socket: { remoteAddress: "203.0.113.50" },
    headers: { "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "8.8.8.8" },
  });
  assert.equal(spoofAttemptIp, "203.0.113.50", "Direct external client MUST NOT spoof CF-Connecting-IP");

  process.env.TRUST_DOCKER_PROXY = "true";
  const dockerClientA = getClientIpForAuth({
    socket: { remoteAddress: "::ffff:172.18.0.4" },
    headers: { "x-forwarded-for": "198.51.100.11" },
  });
  const dockerClientB = getClientIpForAuth({
    socket: { remoteAddress: "::ffff:172.18.0.4" },
    headers: { "x-forwarded-for": "198.51.100.22" },
  });
  assert.equal(dockerClientA, "198.51.100.11", "Docker bridge proxy must forward real client A IP");
  assert.equal(dockerClientB, "198.51.100.22", "Docker bridge proxy must isolate client B IP from client A");
  if (prevTrustEnv === undefined) delete process.env.TRUST_DOCKER_PROXY;
  else process.env.TRUST_DOCKER_PROXY = prevTrustEnv;

  // Verify frontend/server.mjs strips cf-connecting-ip when !trustedHop
  const feServerCode = fs.readFileSync(path.resolve("frontend/server.mjs"), "utf8");
  assert.ok(
    feServerCode.includes('delete headers["cf-connecting-ip"]'),
    "frontend/server.mjs must strip untrusted cf-connecting-ip header"
  );

  // (D) manual-sync zero-balance records status='MANUAL_SYNC' & profit_krw=0 (excluded from COMPLETED realized PnL)
  //     and pre-buy orderable_krw check blocks & refunds before POST /v1/orders
  const origFetch = globalThis.fetch;
  try {
    const cfgDir = path.join(TMP_DIR, "cfg");
    fs.mkdirSync(cfgDir, { recursive: true });
    process.env.UPBIT_ACCESS_KEY = "test_live_ak";
    process.env.UPBIT_SECRET_KEY = "test_live_sk";

    await db.exec("DELETE FROM bot_positions; DELETE FROM trades; DELETE FROM live_order_intents;");
    await db
      .prepare(
        "UPDATE bots SET is_selected_for_live = 1, is_running = 1, allocation_ratio = 100, allocated_capital = 100000, virtual_krw = 50000 WHERE bot_id = 'bot_01'"
      )
      .run();
    const trMs = await db
      .prepare(
        `INSERT INTO trades (bot_id, market, buy_order_uuid, buy_price, buy_volume, buy_amount, buy_date, status)
         VALUES ('bot_01', 'KRW-BTC', 'ms-buy-1', 80000000, '0.0005', 40000, '2026-12-01 09:00:00', 'HOLDING')`
      )
      .run();
    const posMs = await db
      .prepare(
        `INSERT INTO bot_positions (bot_id, market, ticker, order_uuid, volume, avg_buy_price, buy_amount, buy_fee, trade_id, status, created_at)
         VALUES ('bot_01', 'KRW-BTC', 'KRW-BTC', 'ms-buy-1', '0.0005', 80000000, 40000, 20, ?, 'OPEN', '2026-12-01 09:00:00')`
      )
      .run(trMs.lastInsertRowid);

    let postOrdersCount = 0;
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes("/v1/accounts")) {
        // BTC balance is 0 (externally sold), and KRW is only 2,000 KRW (< 20,000 order)
        return new Response(JSON.stringify([{ currency: "KRW", balance: "2000", locked: "0" }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (u.includes("/v1/orderbook")) {
        return new Response(
          JSON.stringify([{ market: "KRW-BTC", orderbook_units: [{ ask_price: 90000000, bid_price: 90000000, ask_size: 5, bid_size: 5 }] }]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (u.includes("/v1/orders") && init?.method === "POST") {
        postOrdersCount++;
      }
      return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
    };

    const bot01Live = (await getBots("live")).find((b) => b.bot_id === "bot_01");
    const posMsRow = await db.prepare("SELECT * FROM bot_positions WHERE id = ?").get(posMs.lastInsertRowid);
    // Sell at 90,000,000 (+12.5% higher than buy_price!) when account has 0 BTC -> must NOT record +5,000 fake realized profit!
    const syncSold = await executeBotSellOrder(bot01Live, posMsRow, 90000000, "TEST_MANUAL_SYNC");
    assert.equal(syncSold, true, "Zero-balance position must cleanly sync-close");
    const syncedTrade = await db.prepare("SELECT status, profit_krw, sell_order_uuid FROM trades WHERE id = ?").get(trMs.lastInsertRowid);
    assert.equal(syncedTrade.status, "MANUAL_SYNC", "Externally closed position must have status MANUAL_SYNC, not COMPLETED");
    assert.equal(Number(syncedTrade.profit_krw), 0, "MANUAL_SYNC must NOT record fake realized profit");
    const completedSum = await db
      .prepare("SELECT COALESCE(SUM(profit_krw), 0) AS s FROM trades WHERE bot_id = 'bot_01' AND status = 'COMPLETED'")
      .get();
    assert.equal(Number(completedSum.s), 0, "COMPLETED realized PnL sum must remain 0 after MANUAL_SYNC");

    // Pre-buy orderable_krw check: virtual_krw=50,000, order=20,000, but Upbit KRW=2,000 -> must abort & refund with 0 POST /v1/orders
    await db
      .prepare(
        "INSERT OR REPLACE INTO market_regime_filter (id, sentiment_score, market_regime, risk_alert, recommended_action, position_size_multiplier, final_risk_alert, final_position_multiplier) VALUES (1, 0.2, 'BULL', 0, 'NORMAL', 1.0, 0, 1.0)"
      )
      .run();
    await db.prepare("UPDATE bots SET allocated_capital = 50000, virtual_krw = 50000 WHERE bot_id = 'bot_01'").run();
    const buyBlockedByRealKrw = await executeBotBuyOrder({ bot_id: "bot_01" }, "KRW-BTC", 20000, 90000000, "test-krw-check", {
      skipDelay: true,
      ignoreCooldown: true,
      ignoreMinInterval: true,
    });
    assert.equal(buyBlockedByRealKrw, false, "Buy must abort when Upbit orderable_krw < reservedKrw");
    assert.equal(postOrdersCount, 0, "POST /v1/orders must NOT be called when Upbit orderable_krw is insufficient");
    const bot01AfterRefund = await db.prepare("SELECT virtual_krw FROM bots WHERE bot_id = 'bot_01'").get();
    assert.equal(Number(bot01AfterRefund.virtual_krw), 50000, "Pre-deducted virtual_krw must be 100% refunded");
  } finally {
    globalThis.fetch = origFetch;
    delete process.env.UPBIT_ACCESS_KEY;
    delete process.env.UPBIT_SECRET_KEY;
  }

  // (E) Legacy min_weekly_trades = 2 -> 5 one-time DB migration check
  await db.prepare("UPDATE auto_rotation_config SET min_weekly_trades = 2 WHERE id = 1").run();
  await db.prepare("DELETE FROM system_settings WHERE key = 'migration_min_weekly_trades_v5'").run();
  await initializeDatabase();
  const migratedRot = await db.prepare("SELECT min_weekly_trades FROM auto_rotation_config WHERE id = 1").get();
  assert.equal(Number(migratedRot.min_weekly_trades), 5, "Legacy min_weekly_trades=2 must migrate to 5");

  results.push({
    check: "Round-2 Audit Regressions (Proxy/ManualSync/KRW/Bot03Rank/Migration)",
    status: "PASS",
    detail: "CF-IP strip, Docker XFF, MANUAL_SYNC 0-PnL, orderable_krw precheck, bot_03 rank, min_trades 2->5",
  });

  console.log("\n=== [Prompt 2] Historical Backtest & Walk-Forward Verification ===");
  console.table(results);
} finally {
  try {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  } catch {}
}
