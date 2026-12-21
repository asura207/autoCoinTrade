/**
 * tests/verify_fail_closed_fixes.mjs
 *
 * 2026-12-10 전수검사 수정 사항 회귀 테스트 (실행 없이 파일 읽기만으로
 * 전수검사한 뒤 수정한 내용):
 * - 데이터 부족 시 통과(fail-open) -> 차단(fail-closed)
 * - 파라미터 단일 원천화 (bot_01 K=0.3, bot_03 1.5%, bot_04 2.0, bot_09 1.5)
 * - 호가 없음 시 차단, BTC 급락 가드, MTF 무검사 차단
 * - bot_10 setup 필드 판별, 트레일링 고점 DB 복원
 * - 주간 로테이션 전원 BLOCK/무거래 시 선출 없음
 * - bot_08 MA20 없음 시 진입 차단
 */
import assert from "node:assert/strict";

const {
  computeRsi,
  computeEma,
  computeMacd,
  computeBtcWaterfallContext,
  buildIndicators,
  evaluateStrategy,
  evaluateSmartExit,
  resolveHeldPeakPrice,
  selectSingleMarketFitChampion,
} = await import("../backend/common/algo_lab_service.mjs");
const { analyzeOrderbookQuality } = await import("../backend/common/execution_quality_service.mjs");
const { DEFAULT_LIVE_LEASE_TTL_SEC } = await import("../backend/common/live_order_guardrail.mjs");

const results = [];
function check(name, fn) {
  fn();
  results.push({ check: name, status: "PASS" });
  console.log(`PASS: ${name}`);
}

// 1. RSI / MACD / EMA 데이터 부족 시 중립값 위장 금지
check("RSI insufficient data returns null, not 50.0", () => {
  assert.equal(computeRsi([100, 101, 102], 14), null);
  assert.equal(computeRsi([], 14), null);
});
check("EMA requires full period", () => {
  assert.deepEqual(computeEma([1, 2, 3], 20), []);
  assert.ok(computeEma(Array.from({ length: 20 }, (_, i) => i + 1), 20).length === 20);
});
check("MACD insufficient data returns nulls, not 0", () => {
  const m = computeMacd([100, 101], 12, 26, 9);
  assert.equal(m.macd, null);
  assert.equal(m.signal, null);
});

// 2. 호가 없음 시 기본 차단, 명시적 허용 시에만 통과
check("Orderbook missing blocks by default", () => {
  const r = analyzeOrderbookQuality(null, 50000, { botId: "bot_01" });
  assert.equal(r.blocked, true);
  assert.equal(r.reason, "NO_ORDERBOOK_DATA_BLOCKED");
});
check("Orderbook missing passes only with explicit allowMissingOrderbook", () => {
  const r = analyzeOrderbookQuality(null, 50000, { botId: "bot_01", allowMissingOrderbook: true });
  assert.equal(r.blocked, false);
});
check("Orderbook invalid top quote blocks by default", () => {
  const r = analyzeOrderbookQuality({ orderbook_units: [{ ask_price: 0, bid_price: 0 }] }, 50000, { botId: "bot_01" });
  assert.equal(r.blocked, true);
});
check("bot_10 Setup A is OBI-enforced, Setup B is not", () => {
  const sellWall = { orderbook_units: [{ ask_price: 100050, bid_price: 100000, ask_size: 50, bid_size: 5 }] };
  assert.equal(analyzeOrderbookQuality(sellWall, 50000, { botId: "bot_10", setup: "A" }).blocked, true);
  assert.equal(analyzeOrderbookQuality(sellWall, 50000, { botId: "bot_10", setup: "B" }).blocked, false);
  assert.equal(analyzeOrderbookQuality(sellWall, 50000, { botId: "bot_08" }).blocked, true);
});

// 3. BTC 급락 가드: 15분봉 없음 시 역추세 진입 보류
check("BTC waterfall context blocks dip when 15m data missing", () => {
  const ctx = computeBtcWaterfallContext({ indicators: {} });
  assert.equal(ctx.isWaterfallDump, true);
});

// 4. bot_01: MA20/m15 없음 시 진입 차단
check("bot_01 blocks entry without MA20 / m15", () => {
  const md = { market: "KRW-BTC", price: 1025, candles: { day: [], m240: [], m60: [], m15: [] } };
  const ind = buildIndicators(md);
  const sig = evaluateStrategy("bot_01", md, ind, [], { isLive: true });
  assert.equal(sig.signal, "HOLD");
});

// 5. 트레일링 고점 DB 복원: peakPrice 미전달 시 highest_price 사용
check("Trailing peak restored from highest_price when peakPrice omitted", () => {
  assert.equal(resolveHeldPeakPrice([{ avg_buy_price: 1000, highest_price: 1120 }], 1050, undefined), 1120);
  assert.equal(resolveHeldPeakPrice([{ avg_buy_price: 1000, highest_price: 0 }], 1050, undefined), 1050);
});
check("bot_02 trailing fires without caller peakPrice", () => {
  // SuperTrend 상승 + ATR 2.5배 트레일링: 고점 1120, 현재가 1050, ATR 20 -> 1120-50=1070 > 1050 이면 SELL
  const ind = {
    m60: { supertrend: { isUp: true }, atr14: 20 },
    m15: {},
  };
  const md = { market: "KRW-ETH", price: 1050 };
  const held = [{ id: 1, avg_buy_price: 1000, highest_price: 1120 }];
  const sig = evaluateStrategy("bot_02", md, ind, held, { isLive: true });
  assert.equal(sig.signal, "SELL");
});

// 6. bot_10 setup 필드 판별
check("bot_10 uses stored setup field, not buy_reason inference", () => {
  const ind = {
    m15: { atr14: 20 },
    kellogg: {
      today_open: 1000, prev_close: 1000, prev_high: 1100, prev_low: 900,
      vwap: 1050, vwap_disparity_pct: -5, lrc: { lower: 900, mid: 1000, upper: 1100, slope: 0 },
      rvol: 1.0, recent_high_20: 1100, recent_low_20: 900,
      cur: { opening_price: 950, high_price: 960, low_price: 940, trade_price: 950 },
      closed: { opening_price: 960, high_price: 970, low_price: 950, trade_price: 960 },
      curBullish: true, closedBullish: true,
    },
  };
  const md = { market: "KRW-SUI", price: 950 };
  // setup=A인데 가격이 VWAP 아래로 떨어졌어도 Setup A 손절(-1.4%)이 적용돼야 한다.
  // 평단 1000 대비 -5%면 Setup A/B 어느 쪽이든 SELL이지만, 판별이 B로 바뀌지 않는지
  // reason으로 확인한다 (Setup A는 -1.4% 손절, Setup B는 전일저가 이탈 또는 -1.3%).
  const heldA = [{ id: 1, avg_buy_price: 1000, setup: "A", buy_reason: "" }];
  const sigA = evaluateStrategy("bot_10", md, ind, heldA, { isLive: true });
  assert.equal(sigA.signal, "SELL");
  assert.ok(String(sigA.reason).includes("Setup A"), `expected Setup A stop, got: ${sigA.reason}`);
});

// 7. 주간 로테이션: 전원 BLOCK 또는 무거래 시 선출 없음
check("Rotation elects no champion when all bots BLOCK", () => {
  const bots = [
    { bot_id: "bot_03", strategy_group_code: "TREND_SWING", weekly_trade_count: 10, total_trades: 50, rotation_score: 5 },
    { bot_id: "bot_10", strategy_group_code: "REVERSAL_GRID", weekly_trade_count: 10, total_trades: 50, rotation_score: 5 },
  ];
  const ctx = { market_regime: "BEAR", recommended_action: "REDUCE_SIZE", regime_bucket: "BEAR", bot_overrides: { bot_03: "BLOCK", bot_10: "BLOCK" } };
  const pick = selectSingleMarketFitChampion(bots, { regimeContext: ctx, minWeeklyTrades: 5 });
  assert.equal(pick.champion, null);
  assert.deepEqual(pick.eligible_bot_ids, []);
});
check("Rotation elects no champion when no trade history at all", () => {
  const bots = [
    { bot_id: "bot_03", strategy_group_code: "TREND_SWING", weekly_trade_count: 0, total_trades: 0, rotation_score: 0 },
    { bot_id: "bot_10", strategy_group_code: "REVERSAL_GRID", weekly_trade_count: 0, total_trades: 0, rotation_score: 0 },
  ];
  const pick = selectSingleMarketFitChampion(bots, { regimeContext: { market_regime: "SIDEWAYS", recommended_action: "NORMAL", regime_bucket: "SIDEWAYS", bot_overrides: {} }, minWeeklyTrades: 5 });
  assert.equal(pick.champion, null);
});
check("Rotation still elects an allowed bot with activity", () => {
  const bots = [
    { bot_id: "bot_03", strategy_group_code: "TREND_SWING", weekly_trade_count: 10, total_trades: 50, rotation_score: 5, nickname: "모멘텀봇" },
    { bot_id: "bot_10", strategy_group_code: "REVERSAL_GRID", weekly_trade_count: 10, total_trades: 50, rotation_score: 6, nickname: "켈로그" },
  ];
  const pick = selectSingleMarketFitChampion(bots, { regimeContext: { market_regime: "BEAR", recommended_action: "REDUCE_SIZE", regime_bucket: "BEAR", bot_overrides: {} }, minWeeklyTrades: 5 });
  assert.ok(pick.champion, "allowed reversal bot must be elected");
});

// 8. bot_08: MA20 없음 시 진입 차단 (gap 999 위장 제거)
check("bot_08 blocks entry without MA20 data", () => {
  const md = { market: "KRW-BTC", price: 1000, candles: { day: [], m240: [], m60: [], m15: [] } };
  const ind = buildIndicators(md);
  const sig = evaluateStrategy("bot_08", md, ind, [], { isLive: true });
  assert.equal(sig.signal, "HOLD");
});

// 9. bot_07: ema60/ema20 null 시 JS null->0 강제변환으로 정배열 통과(fail-open) 및 오청산 방지
check("bot_07 blocks entry when h.ema60 is null (no null->0 fail-open)", () => {
  const ind = {
    m15: {
      ema20: 105,
      ema60: 100,
      rsi: 55,
      curVolRatio: 1.5,
      closedVolRatio: 1.5,
      macdSeries: { macd: [-1, 0.5, 1.5], signal: [0, 0.2, 0.5] },
    },
    m60: {
      ema20: 105,
      ema60: null,
    },
    mtf: { htfStronglyBearish: false },
  };
  const sig = evaluateStrategy("bot_07", { market: "KRW-ETH", price: 110 }, ind, [], { isLive: true, enforceMtf: false });
  assert.equal(sig.signal, "HOLD");
});
check("bot_07 does not false-sell when m15.ema20 is null", () => {
  const ind = {
    m15: {
      ema20: null,
      ema60: 100,
      rsi: 55,
      macdSeries: { macd: [1.0, 1.1, 1.2], signal: [0.5, 0.5, 0.5] },
    },
    m60: { ema20: 105, ema60: 100 },
  };
  const sig = evaluateStrategy("bot_07", { market: "KRW-ETH", price: 105 }, ind, [{ id: 1, avg_buy_price: 100 }], { isLive: true });
  assert.equal(sig.signal, "HOLD");
});

// 10. evaluateSmartExit: bot_10 setup 필드 우선 판별 (Setup A는 ATR 하드손절 적용, Setup B는 예외)
check("evaluateSmartExit respects stored setup field for bot_10", () => {
  const indicators = { m15: { atr14: 10 }, kellogg: { vwap: 1100 } };
  // setup="A", buy_reason="" 이고 avgBuy < vwap 여도 Setup B로 오인해 ATR 하드손절을 건너뛰면 안 된다
  const exitA = evaluateSmartExit({
    botId: "bot_10",
    position: { id: 1, avg_buy_price: 1000, setup: "A", buy_reason: "" },
    currentPrice: 980, // -2.0% <= -1.0%, 980 <= 1000 - 16(984)
    indicators,
    peakPrice: 1000,
    isLive: true,
  });
  assert.equal(exitA?.signal, "SELL");
  assert.equal(exitA?.exitType, "ATR_HARD_STOP");

  // setup="B", buy_reason="" 이고 avgBuy >= vwap 여도 Setup B이므로 ATR 하드손절 예외여야 한다
  const exitB = evaluateSmartExit({
    botId: "bot_10",
    position: { id: 2, avg_buy_price: 1200, setup: "B", buy_reason: "" },
    currentPrice: 1180,
    indicators,
    peakPrice: 1200,
    isLive: true,
  });
  assert.equal(exitB, null);
});

// 11. bot_06: grid_step_2_pct 커스텀 파라미터 반영 검증
check("bot_06 3rd split respects custom grid_step_2_pct - grid_step_1_pct", () => {
  const held = [
    { id: 1, avg_buy_price: 1000, buy_amount:10000, volume:10 },
    { id: 2, avg_buy_price: 980, buy_amount:9800, volume:10 },
  ];
  const ind = { m15: { closedBullish:true, closed:{trade_price:929}, bb: { lower: 900, mid: 1000, upper: 1100 }, rsi: 30 } };
  // step1=2, step2=7 -> 3차 분할은 직전 분할(980) 대비 -5% (931 이하)에서 발동해야 함
  const sigHold = evaluateStrategy("bot_06", { market: "KRW-XRP", price: 955 }, ind, held, {
    params: { grid_market_loss_pct:8, grid_multi_loss_pct:8, grid_step_1_pct: 2.0, grid_step_2_pct: 7.0 },
  });
  assert.equal(sigHold.signal, "HOLD");
  const sigBuy = evaluateStrategy("bot_06", { market: "KRW-XRP", price: 930 }, ind, held, {
    params: { grid_market_loss_pct:8, grid_multi_loss_pct:8, grid_step_1_pct: 2.0, grid_step_2_pct: 7.0 },
  });
  assert.equal(sigBuy.signal, "BUY");
  assert.equal(sigBuy.splitIndex, 3);
});

// 12. D11: bot_01 전일 레인지 0 (prevHigh === prevLow) 시 진입 차단
check("bot_01 blocks entry when previous day range is zero", () => {
  const ind = {
    day: { todayOpen: 1000, prevHigh: 1000, prevLow: 1000, ma20: 950 },
    m15: { volSurge5: 2.0, cur: { opening_price: 1000, high_price: 1005, low_price: 999, trade_price: 1005 }, ema20: 1000, vwap: 1000 },
    mtf: { htfStronglyBearish: false },
  };
  const sig = evaluateStrategy("bot_01", { market: "KRW-BTC", price: 1005 }, ind, [], { isLive: true, enforceMtf: false });
  assert.equal(sig.signal, "HOLD");
});

// 13. D15: evaluateSmartExit ATR 하드손절이 고정 손절보다 느슨해지지 않도록 더 타이트한 손절 적용
check("evaluateSmartExit enforces tighter of ATR stop and fixed stopLossPct", () => {
  // ATR=30 (3%), 1.6*ATR = 48 (952원, -4.8%) vs fixedStop=2.5% (975원) -> 970원(-3.0%)에서 손절 발동해야 함
  const exit = evaluateSmartExit({
    botId: "bot_01",
    position: { id: 1, avg_buy_price: 1000 },
    currentPrice: 970,
    indicators: { m15: { atr14: 30 } },
    peakPrice: 1000,
    isLive: true,
    stopLossPct: 2.5,
  });
  assert.equal(exit?.signal, "SELL");
  assert.equal(exit?.exitType, "ATR_HARD_STOP");
});

// 14. A2: 실전 리스 TTL이 매수 폴링 최대 시간(40초)보다 충분히 긴지 검증
check("DEFAULT_LIVE_LEASE_TTL_SEC exceeds 40s buy polling window", () => {
  assert.ok(DEFAULT_LIVE_LEASE_TTL_SEC >= 60, `expected lease TTL >= 60s, got ${DEFAULT_LIVE_LEASE_TTL_SEC}`);
});

console.log(`\n=== Fail-Closed Fixes: ${results.length}/${results.length} PASS ===`);
