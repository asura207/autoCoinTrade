import { ensureMonitor, paperWeight, publishScan, readPolicy } from "./operations_monitor.mjs";
/**
 * [Antigravity-Doc] backend/common/algo_lab_service.mjs
 *
 * [파일 역할 및 아키텍처]
 * - 업비트 10대 순수 알고리즘 봇(`bot_01` ~ `bot_10`)의 핵심 엔진이자 상시 가상 경쟁(Arena) 및 주간 로테이션 계산기.
 * - 주요 구성 섹션:
 *   1) 기술적 지표 유틸리티: SMA, Wilder RSI, EMA, MACD, Bollinger Band/Bandwidth, Wilder ATR, SuperTrend, OLS 20봉 선형회귀 채널(LRC ±2σ), Jack Kellogg 4대 지표(VWAP/LRC/RVOL/기준선).
 *   2) 통합 지표 빌더(`buildIndicators`), 윗꼬리/과열 추격매수 차단 필터(`checkUpperWickAndOverextension`), 3단계 스마트 청산(`evaluateSmartExit`).
 *   3) 10대 봇 마스터 메타(`ARENA_BOT_DEFS`), 3대 전략군(추세·스윙 / 변동성·돌파 / 역추세·그리드),
 *      총 평가자산 기준 단일 90% 상한(Single 90% Cap) · 1~3개 차등 균등 배분 · Draining 자금 차감/복원 불변식 엔진.
 *   4) 10대 순수 알고리즘 전략 함수(`STRATEGIES`, `evaluateStrategy`) — LLM/시황 필터를 참조하지 않는 순수 수식·지표 기반.
 *   5) 캔들 TTL 공유 캐시(`buildMarketData`), 가상 체결(`paperBuy`/`paperSell`/`runPaperBot`), 리더보드/주간 챔피언 선출(`evaluateWeeklyStrategyChampions`), 상시 경쟁 사이클(`runArenaCycle`).
 *
 * [주요 의존성]
 * - `./execution_quality_service.mjs`: `analyzeOrderbookQuality` (가상 매수 진입 전 호가 스프레드·깊이 품질 가드).
 * - SQLite/PG 호환 DB 어댑터: `bots`, `paper_trades`, `paper_bot_positions`, `market_regime_filter`, `system_settings`.
 *
 * [수정 시 주의사항]
 * - `evaluateStrategy()`는 실전(`server.mjs`), 가상(`runArenaCycle`), 백테스트(`backtest_service.mjs`) 3곳이 공유하므로
 *   시그니처 변경이나 부작용(전역 상태 변경) 추가를 절대 금지할 것.
 * - 단일 90% 상한(`assertGlobal90CapInvariant`)은 `totalEquityKrw * maxDeployRatio`를 단 1회만 적용해야 하며,
 *   이중 적용(0.9 × 0.9 = 81%)이나 Draining 봇의 `virtual_krw > 0` 유출이 발생하지 않도록 유지할 것.
 */

import { sampleBlocked } from "./blocked_signals.mjs";
import { costHold, lossHold, momentumMaxRatio, sampleEquity } from "./loss_guard.mjs";
import { strategyVersion, currentEntry, setupOf, usedTransition, sampleTrades, admission, ensureStrategyTables, gridState, gridStop, gridBudget, gridLegRatio, gridAddSafe, estimatedLossPct, exitQuote, kst, metrics, registerEntry, setupStats } from "./strategy_risk.mjs";
import { analyzeOrderbookQuality, BREAKOUT_BOT_IDS } from "./execution_quality_service.mjs";

// [Antigravity-Doc] 가상거래(Arena) 및 백테스트 공통 기준 상수 (업비트 원화마켓 수수료 0.05%, 최소주문 5,000원, 봇당 초기 시드 100만 원)
export const PAPER_FEE_RATE = 0.0005;
export const PAPER_MIN_ORDER_KRW = 5000;
export const DEFAULT_PAPER_CAPITAL = 1000000;

/**
 * [Antigravity-Doc] Date 또는 타임스탬프를 Asia/Seoul(KST) `YYYY-MM-DD HH:MM:SS` 문자열로 포맷팅
 */
export function formatKstDateTime(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const map = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
}

/**
 * [Antigravity-Doc] 현재 시각의 KST 문자열(`YYYY-MM-DD HH:MM:SS`) 반환
 */
export function nowKSTString() {
  return formatKstDateTime(new Date());
}

/**
 * [Antigravity-Doc] 업비트 일봉 리셋 기준(09:00 KST) 거래일 문자열(`YYYY-MM-DD`) 산출
 * - 00:00~08:59 KST는 전일 거래일로 귀속되어 `bot_01` 익일 시가 청산 및 당일 VWAP 집계 기준일로 사용된다.
 */
export function tradingDateKST(dateStr) {
  const base = String(dateStr || nowKSTString()).replace("T", " ").slice(0, 19);
  const ms = Date.parse(`${base.replace(" ", "T")}Z`);
  if (Number.isNaN(ms)) return base.slice(0, 10);
  return new Date(ms - 9 * 3600 * 1000).toISOString().slice(0, 10);
}

// ============================================================================
// 1. 기술적 지표 유틸리티
// ============================================================================
/** [Antigravity-Doc] 단순 이동평균(SMA): 최근 period개 값의 산술 평균 (부족 시 null) */
export function computeSma(values, period) {
  if (!values || values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) sum += values[i];
  return sum / period;
}

/** [Antigravity-Doc] Wilder 평활법 기반 RSI 시계열 계산 (초반 period 구간은 null, 하락폭 0이면 100) */
export function computeRsiSeries(closes, period = 14) {
  const out = new Array(closes ? closes.length : 0).fill(null);
  if (!closes || closes.length < period + 1) return out;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += -diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  const calc = () => (avgGain === 0 && avgLoss === 0 ? 50.0 : avgLoss === 0 ? 100.0 : 100.0 - 100.0 / (1.0 + avgGain / avgLoss));
  out[period] = calc();
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = calc();
  }
  return out;
}

/** [Antigravity-Doc] 최신 시점 Wilder RSI 단일값 반환 (데이터 부족 시 중립값 50.0) */
export function computeRsi(closes, period = 14) {
  // 데이터 부족 시 중립값 50.0을 반환하지 않는다 (fail-open 수정):
  // 50.0은 과매도/과열 판정을 모두 통과시켜 패닉 필터까지 무력화했다.
  // 호출처는 null을 '판정 불가'로 취급해 진입을 보류해야 한다.
  const series = computeRsiSeries(closes, period);
  const last = series[series.length - 1];
  return last === null || last === undefined ? null : last;
}

/** [Antigravity-Doc] 지수 이동평균(EMA) 전체 시계열 계산 (평활 계수 k = 2 / (period + 1)) */
export function computeEma(values, period) {
  // 봉 수가 period 미만이면 EMA를 만들지 않는다 (첫 종가 시드는
  // EMA60을 30개 봉으로 계산하는 등 추세 필터를 왜곡했다).
  if (!values || values.length < period) return [];
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const emaArr = [values[0]];
  for (let i = 1; i < values.length; i++) {
    emaArr.push(values[i] * k + emaArr[i - 1] * (1 - k));
  }
  return emaArr;
}

/** [Antigravity-Doc] MACD(fast EMA - slow EMA) 및 Signal(MACD의 signal EMA) 시계열 계산 (`bot_07` 용) */
export function computeMacdSeries(closes, fast = 12, slow = 26, signal = 9) {
  if (!closes || closes.length < slow + signal) return null;
  const fastEma = computeEma(closes, fast);
  const slowEma = computeEma(closes, slow);
  const macd = closes.map((_, i) => fastEma[i] - slowEma[i]);
  const sig = computeEma(macd, signal);
  return { macd, signal: sig };
}

export function computeMacd(closes, fast = 12, slow = 26, signal = 9) {
  const s = computeMacdSeries(closes, fast, slow, signal);
  if (!s) return { macd: null, signal: null, hist: null, isCrossUp: false, isCrossDown: false }; // 데이터 부족 시 0으로 위장하지 않는다
  const n = s.macd.length;
  const cm = s.macd[n - 1];
  const pm = s.macd[n - 2];
  const cs = s.signal[n - 1];
  const ps = s.signal[n - 2];
  return {
    macd: cm,
    signal: cs,
    hist: cm - cs,
    isCrossUp: pm <= ps && cm > cs,
    isCrossDown: pm >= ps && cm < cs,
  };
}

/** [Antigravity-Doc] 볼린저 밴드(모집단 표준편차 σ, 상/중/하단선 및 밴드폭 Bandwidth) 계산 (`bot_04`/`bot_05`/`bot_06` 용) */
export function computeBollinger(closes, period = 20, numStd = 2.0) {
  if (!closes || closes.length < period) return null;
  const win = closes.slice(-period);
  const mid = win.reduce((a, b) => a + b, 0) / period;
  const variance = win.reduce((a, b) => a + (b - mid) * (b - mid), 0) / period;
  const std = Math.sqrt(variance);
  const upper = mid + numStd * std;
  const lower = mid - numStd * std;
  return { mid, upper, lower, std, bandwidth: mid > 0 ? (upper - lower) / mid : 0 };
}

/** [Antigravity-Doc] 볼린저 밴드폭(Bandwidth = (Upper - Lower) / Mid) 시계열 계산 (`bot_04` 스퀴즈 응축 판별용) */
export function computeBandwidthSeries(closes, period = 20, numStd = 2.0) {
  const out = [];
  for (let i = period; i <= closes.length; i++) {
    const bb = computeBollinger(closes.slice(i - period, i), period, numStd);
    out.push(bb ? bb.bandwidth : null);
  }
  return out;
}

/** [Antigravity-Doc] Wilder ATR(Average True Range) 시계열 계산 — True Range = max(H-L, |H-prevC|, |L-prevC|) */
export function computeAtrSeries(candles, period = 14) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (n < period + 1) return out;
  const trs = [null];
  for (let i = 1; i < n; i++) {
    const h = Number(candles[i].high_price);
    const l = Number(candles[i].low_price);
    const pc = Number(candles[i - 1].trade_price);
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  let atr = 0;
  for (let i = 1; i <= period; i++) atr += trs[i];
  atr /= period;
  out[period] = atr;
  for (let i = period + 1; i < n; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

/**
 * [Antigravity-Doc] ATR 기반 SuperTrend 추세 지표 계산 (`bot_02` 및 MTF 필터 공용)
 * - `dir`: +1(상승 추세, 지지선=finalLower) / -1(하락 추세, 저항선=finalUpper)
 * - `flipUpBarsAgo`: 최근 6봉 이내 하락(-1)→상승(+1) 전환이 몇 봉 전에 발생했는지 반환
 */
export function computeSuperTrend(candles, period = 10, multiplier = 3.0) {
  const n = candles.length;
  const atr = computeAtrSeries(candles, period);
  const dir = new Array(n).fill(1);
  const line = new Array(n).fill(null);
  let finalUpper = null;
  let finalLower = null;
  for (let i = 0; i < n; i++) {
    if (atr[i] === null) continue;
    const hl2 = (Number(candles[i].high_price) + Number(candles[i].low_price)) / 2;
    const basicUpper = hl2 + multiplier * atr[i];
    const basicLower = hl2 - multiplier * atr[i];
    const prevClose = i > 0 ? Number(candles[i - 1].trade_price) : Number(candles[i].trade_price);
    const close = Number(candles[i].trade_price);
    const prevUpper = finalUpper;
    const prevLower = finalLower;
    finalUpper = prevUpper === null || basicUpper < prevUpper || prevClose > prevUpper ? basicUpper : prevUpper;
    finalLower = prevLower === null || basicLower > prevLower || prevClose < prevLower ? basicLower : prevLower;
    let d = i > 0 ? dir[i - 1] : 1;
    if (prevUpper !== null && close > prevUpper) d = 1;
    else if (prevLower !== null && close < prevLower) d = -1;
    dir[i] = d;
    line[i] = d === 1 ? finalLower : finalUpper;
  }
  let flipUpBarsAgo = null;
  for (let back = 0; back < Math.min(n - 1, 6); back++) {
    const i = n - 1 - back;
    if (dir[i] === 1 && dir[i - 1] === -1) {
      flipUpBarsAgo = back;
      break;
    }
  }
  return { dir, line, atr, flipTime: flipUpBarsAgo == null ? null : candleKstKey(candles[n-1-flipUpBarsAgo]), flipUpBarsAgo, isUp: dir[n - 1] === 1, lastLine: line[n - 1] };
}

function candleVolumes(candles) {
  return candles.map((c) => Number(c.candle_acc_trade_volume || 0));
}

/** 마지막 N개를 제외한 직전 window 봉의 평균 거래량 */
function avgVolume(candles, excludeLast, window = 20) {
  const vols = candleVolumes(candles);
  const end = vols.length - excludeLast;
  const start = Math.max(0, end - window);
  const slice = vols.slice(start, end);
  if (slice.length === 0) return 0;
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

function candleKstKey(c) {
  return String(c?.candle_date_time_kst || "").replace("T", " ").slice(0, 19);
}

/**
 * [Antigravity-Doc] 20봉 선형 회귀 채널 (Linear Regression Channel, OLS 최소자승법)
 * - 최근 `period`(기본 20)개 종가에 대해 기울기 `slope`, 절편 `intercept`, 현재 중심 추정가 `mid(ŷ_{n-1})`,
 *   잔차 표준편차 `sigma` 기반 상단(+2σ)·하단(-2σ) 채널을 산출한다 (`bot_10` 및 차트 오버레이 공용).
 */
export function computeLinearRegressionChannel(closes, period = 20) {
  if (!closes || closes.length < period) return null;
  const win = closes.slice(-period);
  const n = period;
  const xMean = (n - 1) / 2.0; // 9.5 for n=20
  let ySum = 0;
  for (let i = 0; i < n; i++) ySum += win[i];
  const yMean = ySum / n;

  let numerator = 0;
  let denominator = 0; // (n * (n^2 - 1)) / 12 = 665 for n=20
  for (let i = 0; i < n; i++) {
    const xDiff = i - xMean;
    numerator += xDiff * win[i];
    denominator += xDiff * xDiff;
  }
  const slope = denominator !== 0 ? numerator / denominator : 0;
  const intercept = yMean - slope * xMean;
  const mid = slope * (n - 1) + intercept; // ŷ_(n-1)

  let sumSqErr = 0;
  for (let i = 0; i < n; i++) {
    const fitted = slope * i + intercept;
    const err = win[i] - fitted;
    sumSqErr += err * err;
  }
  const sigma = Math.sqrt(Math.max(0, sumSqErr / n));
  const upper = mid + 2.0 * sigma;
  const lower = mid - 2.0 * sigma;

  return {
    slope,
    intercept,
    mid,
    upper,
    lower,
    sigma,
  };
}

/**
 * [Antigravity-Doc] 잭 켈로그(Jack Kellogg) 4대 핵심 프라이스액션 지표 패키지 (`bot_10` 전용)
 * ① 당일(09:00 KST 이후) 및 롤링 24시간(96봉) VWAP(TP=(H+L+C)/3)과 현재가 이격도(%)
 * ② 20봉 선형 회귀 채널(LRC ±2σ)
 * ③ 상대 거래량 배수(RVOL): 진행 봉과 직전 마감 봉의 20봉 평균 분모를 각각 분리해 자기희석을 방지
 * ④ 4대 기준 가격선(당일 시가, 전일 종가/고가/저가) 및 최근 20봉 고저가
 */
export function calculateKelloggIndicators(m15Candles, dayCandles, currentPrice, referenceTime = null) {
  if (!m15Candles || m15Candles.length < 20) return null;
  const price = Number(currentPrice || m15Candles[m15Candles.length - 1]?.trade_price || 0);

  // 1. 기준 가격선 (당일 시가, 전일 종가, 전일 고가, 전일 저가)
  let today_open = 0;
  let prev_close = 0;
  let prev_high = 0;
  let prev_low = 0;
  if (Array.isArray(dayCandles) && dayCandles.length > 0) {
    const curDay = dayCandles[dayCandles.length - 1];
    today_open = Number(curDay.opening_price || 0);
    if (dayCandles.length >= 2) {
      const prevDay = dayCandles[dayCandles.length - 2];
      prev_close = Number(prevDay.trade_price || curDay.prev_closing_price || today_open);
      prev_high = Number(prevDay.high_price || today_open);
      prev_low = Number(prevDay.low_price || today_open);
    } else {
      prev_close = Number(curDay.prev_closing_price || today_open);
      prev_high = Number(curDay.high_price || today_open);
      prev_low = Number(curDay.low_price || today_open);
    }
  }

  // 2. 당일(09:00 KST) 및 롤링 24시간 VWAP (TP = (H+L+C)/3) — 백테스트 시 기준 봉 시각(referenceTime) 우선 사용
  const resolvedRefTime = referenceTime || m15Candles[m15Candles.length - 1]?.candle_date_time_kst || nowKSTString();
  const tradingDate = tradingDateKST(resolvedRefTime);
  const dayStartKey = `${tradingDate} 09:00:00`;
  let dayVwapSum = 0;
  let dayVolSum = 0;
  let rollVwapSum = 0;
  let rollVolSum = 0;
  const rollCandles = m15Candles.slice(-96);

  for (const c of rollCandles) {
    const h = Number(c.high_price || 0);
    const l = Number(c.low_price || 0);
    const cl = Number(c.trade_price || 0);
    const v = Number(c.candle_acc_trade_volume || 0);
    const tp = (h + l + cl) / 3.0;
    rollVwapSum += tp * v;
    rollVolSum += v;
    if (candleKstKey(c) >= dayStartKey) {
      dayVwapSum += tp * v;
      dayVolSum += v;
    }
  }

  // 거래량이 0이면 VWAP을 현재가로 위장하지 않는다 (이격도 0% 위장 방지).
  // 당일 VWAP이 없으면 롤링 VWAP, 그것도 없으면 null을 반환한다.
  const vwap = (dayVolSum > 0 && dayVwapSum > 0)
    ? (dayVwapSum / dayVolSum)
    : (rollVolSum > 0 ? rollVwapSum / rollVolSum : null);
  const vwap_disparity_pct = vwap > 0 ? ((price - vwap) / vwap) * 100.0 : null;

  // 3. 20봉 선형 회귀 채널 (LRC)
  const closes = m15Candles.map((c) => Number(c.trade_price));
  const lrc = computeLinearRegressionChannel(closes, 20);

  // 4. 상대 거래량 (RVOL) — 직전 완료 캔들 기준과 진행 중 캔들 기준 분모 분리 (자기희석 및 0거래량 Time-Stop 차단 방지)
  const n = m15Candles.length;
  const cur = m15Candles[n - 1];
  const closed = m15Candles[n - 2] || cur;
  const avg20ForCur = avgVolume(m15Candles, 1, 20);
  const avg20ForClosed = avgVolume(m15Candles, 2, 20) || avg20ForCur;
  const curVol = Number(cur.candle_acc_trade_volume || 0);
  const closedVol = Number(closed.candle_acc_trade_volume || 0);
  const curRvol = avg20ForCur > 0 ? curVol / avg20ForCur : 0.0;
  const closedRvol = avg20ForClosed > 0 ? closedVol / avg20ForClosed : 0.0;
  const rvol = Math.max(curRvol, closedRvol);
  const avg20 = avg20ForCur;

  // 최근 20봉 최고가/최저가
  const win20 = m15Candles.slice(-21,-1); // 진행봉은 돌파 기준에서 제외
  const recent_high_20 = Math.max(...win20.map((c) => Number(c.high_price || 0)));
  const recent_low_20 = Math.min(...win20.map((c) => Number(c.low_price || 0)));

  return {
    today_open,
    prev_close,
    prev_high,
    prev_low,
    vwap,
    vwap_disparity_pct,
    lrc,
    rvol,
    curRvol,
    closedRvol,
    avg_volume_20: avg20,
    recent_high_20,
    recent_low_20,
    cur,
    closed,
    curBullish: Number(cur.trade_price) > Number(cur.opening_price),
    closedBullish: Number(closed.trade_price) > Number(closed.opening_price),
  };
}

// ============================================================================
// 2. 지표 패키지 빌더 (한 번 계산해 10개 봇이 공유)
// ============================================================================
/**
 * [Antigravity-Doc] 종목별 통합 지표 패키지 빌더 — 4개 타임프레임(day/m240/m60/m15)을 1회 계산해 10개 봇이 공유
 * - 일봉(MA5/20/60, 7일 모멘텀, 20일 고가), 4시간봉(MA, SuperTrend, 거래량 배수), 1시간봉(EMA20/60, ATR14, SuperTrend),
 *   15분봉(RSI14, BB, 밴드폭, EMA, ATR14, MACD, 당일 VWAP, Kellogg 4대 지표) 및 MTF 상위 추세 합의(`ind.mtf`)를 산출한다.
 */
export function buildIndicators(marketData, options = {}) {
  const price = Number(marketData?.price || 0);
  const cfg = options.params || {};
  const period = (value, fallback) => Number.isInteger(Number(value)) && Number(value)>=2 && Number(value)<=200 ? Number(value) : fallback;
  const lookback = period(cfg.lookback_days, 8);
  const bbPeriod = period(cfg.bb_period, 20);
  const bbStd = Number(cfg.bb_std ?? cfg.bb_stddev ?? 2);
  const atrPeriod = period(cfg.atr_period, 14);
  const day = marketData?.candles?.day || [];
  const m240 = marketData?.candles?.m240 || [];
  const m60 = marketData?.candles?.m60 || [];
  const m15 = marketData?.candles?.m15 || [];
  const refTimeHint = options?.referenceTime || marketData?.referenceTime || null;
  const ind = { price, day: null, m240: null, m60: null, m15: null };

  if (day.length >= 3) {
    const closes = day.map((c) => Number(c.trade_price));
    const cur = day[day.length - 1];
    const prev = day[day.length - 2];
    const base7 = day.length >= lookback ? Number(day[day.length - lookback].trade_price) : null;
    // 최근 완료 일봉의 꼬리 비중으로 기본 K를 최대 ±0.10 조정한다.
    const noise = day.slice(-21,-1).map(c => {
      const range = c.high_price - c.low_price;
      return range > 0 ? 1 - Math.abs(c.trade_price - c.opening_price) / range : NaN;
    }).filter(v => v >= 0 && v <= 1);
    ind.day = {
      noise: noise.length === 20 ? noise.reduce((a,b)=>a+b,0)/20 : 0.5,
      closed: prev,
      closes,
      curTime: cur.candle_date_time_kst || null,
      todayOpen: Number(cur.opening_price),
      prevHigh: Number(prev.high_price),
      prevLow: Number(prev.low_price),
      ma5: computeSma(closes, 5),
      ma20: computeSma(closes, period(cfg.ma_period, 20)),
      ma60: computeSma(closes, 60),
      momentum7dPct: base7 && base7 > 0 && price > 0 ? ((price - base7) / base7) * 100 : null,
      recentHigh20: Math.max(...day.slice(-21, -1).map((c) => Number(c.high_price))),
    };
  }

  if (m240.length >= 20) {
    const closes = m240.map((c) => Number(c.trade_price));
    const lastClosedVol = Number(m240[m240.length - 2]?.candle_acc_trade_volume || 0);
    const avg20 = avgVolume(m240, 2, 20);
    const atr240 = computeAtrSeries(m240, atrPeriod);
    ind.m240 = {
      closed: m240.at(-2),
      currentVolRatio: avg20 > 0 ? Number(m240.at(-1).candle_acc_trade_volume || 0) / avg20 : 0,
      closedAtr: atr240.at(-2),
      atr14: atr240.at(-1) ?? null,
      closes,
      ma5: computeSma(closes, 5),
      ma20: computeSma(closes, 20),
      ma60: computeSma(closes, 60),
      supertrend: m240.length >= 30 ? computeSuperTrend(m240, 10, 3.0) : null,
      volRatio: avg20 > 0 ? Math.max(lastClosedVol, Number(m240[m240.length - 1].candle_acc_trade_volume || 0)) / avg20 : 0,
      lastClosedVolRatio: avg20 > 0 ? lastClosedVol / avg20 : 0,
    };
  }

  if (m60.length >= 30) {
    const closes = m60.map((c) => Number(c.trade_price));
    const ema20Arr = computeEma(closes, 20);
    const ema60Arr = computeEma(closes, 60);
    const ema20 = ema20Arr.length ? ema20Arr : [null];
    const ema60 = ema60Arr.length ? ema60Arr : [null];
    const atr14 = computeAtrSeries(m60, atrPeriod);
    const lastClosedVol = Number(m60[m60.length - 2]?.candle_acc_trade_volume || 0);
    const avg20 = avgVolume(m60, 2, 20);
    ind.m60 = {
      closed: m60.at(-2),
      currentVolRatio: avg20 > 0 ? Number(m60.at(-1).candle_acc_trade_volume || 0) / avg20 : 0,
      closedAtr: atr14.at(-2),
      closedEma20: ema20.at(-2), closedEma60: ema60.at(-2),
      closes,
      rsi: computeRsi(closes, 14),
      ema20: ema20[ema20.length - 1],
      ema60: ema60[ema60.length - 1],
      atr14: atr14[atr14.length - 1],
      supertrend: computeSuperTrend(m60, 10, 3.0),
      volRatio: avg20 > 0 ? Math.max(lastClosedVol, Number(m60[m60.length - 1].candle_acc_trade_volume || 0)) / avg20 : 0,
      lastClosedVolRatio: avg20 > 0 ? lastClosedVol / avg20 : 0,
    };
  }

  if (m15.length >= 40) {
    const closes = m15.map((c) => Number(c.trade_price));
    const rsiSeries = computeRsiSeries(closes, 14);
    const ema20Arr15 = computeEma(closes, 20);
    const ema60Arr15 = computeEma(closes, 60);
    const macdSeries = computeMacdSeries(closes, period(cfg.fast_period,12), period(cfg.slow_period,26), period(cfg.signal_period,9));
    const bandwidthSeries = computeBandwidthSeries(closes, bbPeriod, bbStd);
    const n = m15.length;
    const cur = m15[n - 1];
    const closed = m15[n - 2];
    const avgForClosed = avgVolume(m15, 2, 20);
    const avgForCur = avgVolume(m15, 1, 20);
    const avgPrev5 = avgVolume(m15, 2, 5);
    // 당일(09:00 KST 기준) VWAP: Σ(체결대금) / Σ(체결수량) — 백테스트 시 기준 봉 시각 우선 사용
    const resolvedRefTime = refTimeHint || cur?.candle_date_time_kst || nowKSTString();
    const tradingDate = tradingDateKST(resolvedRefTime);
    const dayStartKey = `${tradingDate} 09:00:00`;
    let vwapAmt = 0;
    let vwapVol = 0;
    for (const c of m15) {
      if (candleKstKey(c) >= dayStartKey) {
        vwapAmt += Number(c.candle_acc_trade_price || 0);
        vwapVol += Number(c.candle_acc_trade_volume || 0);
      }
    }
    const recentRsi = rsiSeries.slice(-3).filter((v) => v !== null && v !== undefined);
    const atr14_15m = computeAtrSeries(m15, atrPeriod);
    // 진행 봉을 제외하고 터치 당시의 밴드와 RSI를 비교한다.
    const closedBand = computeBollinger(closes.slice(0,-1), bbPeriod, bbStd);
    const priorBand = computeBollinger(closes.slice(0,-2), bbPeriod, bbStd);
    const closedRsi = rsiSeries.slice(-4,-1);
    // 신호봉 직전 고점, 신호봉까지 20봉 거래량 가중 평균가.
    const window20 = m15.slice(-21,-1);
    const volume20 = window20.reduce((sum,c)=>sum+Number(c.candle_acc_trade_volume),0);
    const funds20 = window20.reduce((sum,c)=>sum+(Number(c.candle_acc_trade_price) ||
      Number(c.trade_price)*Number(c.candle_acc_trade_volume)),0);
    ind.m15 = {
      priorHigh: Number(m15[n-3].high_price),
      priorHigh20: Math.max(...m15.slice(-22,-2).map(c=>Number(c.high_price))),
      closedVwap20: volume20>0 ? funds20/volume20 : null,
      closedBand,
      priorBand,
      closedEma20: ema20Arr15.at(-2), closedEma60: ema60Arr15.at(-2),
      closedRsi,
      closedTouch: Boolean((closedBand && closed.low_price <= closedBand.lower) ||
        (priorBand && m15[n-3].low_price <= priorBand.lower)),
      closes,
      rsi: rsiSeries[n - 1] ?? null, // 데이터 부족 시 50 중립값으로 진입 판정을 통과시키지 않는다
      rsiMin3: recentRsi.length > 0 ? Math.min(...recentRsi) : null,
      bb: computeBollinger(closes, bbPeriod, bbStd),
      bandwidthSeries,
      ema20: ema20Arr15.length ? ema20Arr15[n - 1] : null,
      ema60: ema60Arr15.length ? ema60Arr15[n - 1] : null,
      closedAtr: atr14_15m.at(-2),
      atr14: atr14_15m[atr14_15m.length - 1] ?? null,
      macdSeries,
      cur,
      closed,
      closedBullish: Number(closed.trade_price) > Number(closed.opening_price),
      curBullish: Number(cur.trade_price) > Number(cur.opening_price),
      closedVolRatio: avgForClosed > 0 ? Number(closed.candle_acc_trade_volume || 0) / avgForClosed : 0,
      curVolRatio: avgForCur > 0 ? Number(cur.candle_acc_trade_volume || 0) / avgForCur : 0,
      volSurge5: avgPrev5 > 0 ? Number(closed.candle_acc_trade_volume || 0) / avgPrev5 : 0,
      vwap: vwapVol > 0 ? vwapAmt / vwapVol : null,
      minLow2: Math.min(Number(cur.low_price), Number(closed.low_price)),
    };
    const kellogg = calculateKelloggIndicators(m15, day, price, resolvedRefTime);
    ind.kellogg = kellogg;
    ind.m15.kellogg = kellogg;
  }
  ind.atr = ind.m15?.atr14 || ind.m60?.atr14 || null;
  const m60Bullish = ind.m60
    ? Boolean(
        (Number.isFinite(ind.m60.ema20) && Number.isFinite(ind.m60.ema60) && ind.m60.ema20 >= ind.m60.ema60) ||
          ind.m60.supertrend?.isUp
      )
    : null;
  const m240Bullish = ind.m240
    ? Boolean((Number.isFinite(ind.m240.ma20) && ind.m240.ma20 > 0 && price >= ind.m240.ma20) || ind.m240.supertrend?.isUp)
    : null;
  const dayBullish = Number.isFinite(ind.day?.ma20) && ind.day.ma20 > 0 ? price >= ind.day.ma20 : null;
  const htfChecks = [m60Bullish, m240Bullish, dayBullish].filter((v) => v !== null);
  // 상위 타임프레임 판정이 하나도 없으면 '상승 정렬'로 간주하지 않는다.
  // htfAlignedUp=null(판정 불가), htfStronglyBearish=true로 두어
  // 추세형 봇의 신규 진입이 데이터 없이 통과하지 않게 한다.
  const htfAlignedUp = htfChecks.length === 0 ? null : htfChecks.some(Boolean);
  const htfStronglyBearish =
    htfChecks.length === 0 ||
    (m60Bullish === false && m240Bullish === false) ||
    (m60Bullish === false && dayBullish === false && ind.m60?.supertrend?.isUp === false);
  ind.mtf = {
    m60Bullish,
    m240Bullish,
    dayBullish,
    htfAlignedUp,
    htfStronglyBearish,
  };
  return ind;
}

/** [Antigravity-Doc] 유니버스 종목 간 7일 상대 모멘텀(`momentum7dPct`) 내림차순 순위표 생성 (`bot_03` 듀얼 모멘텀용) */
export function computeMomentumRanking(marketDataMap, markets) {
  const rows = [];
  for (const m of markets) {
    const md = marketDataMap.get(m);
    if (!md || !md.indicators?.day) continue;
    const mom = md.indicators.day.momentum7dPct;
    if (mom === null || mom === undefined) continue;
    rows.push({ market: m, momPct: mom });
  }
  rows.sort((a, b) => b.momPct - a.momPct);
  const rankMap = {};
  rows.forEach((r, idx) => {
    rankMap[r.market] = { rank: idx + 1, momPct: r.momPct };
  });
  return rankMap;
}

/**
 * [Antigravity-Doc] 돌파형 봇(`bot_01`, `bot_03`, `bot_04`, `bot_09`) 공통 윗꼬리(Bull Trap) & 이격도 과열 방어 필터
 * 1) 윗꼬리 비율 > 45% 또는 종가가 고가 대비 상위 35% 안착 실패 시 가짜 돌파 차단
 * 2) 현재가가 20MA 또는 VWAP 대비 +6.0% 이상 과열 급등 시 추격 매수 차단
 */
export function checkUpperWickAndOverextension(candle, currentPrice, ma20 = null, vwap = null) {
  if (!candle) return { ok: true };
  const high = Number(candle.high_price || candle.trade_price || 0);
  const low = Number(candle.low_price || candle.trade_price || 0);
  const open = Number(candle.opening_price || candle.trade_price || 0);
  const close = Number(candle.trade_price || 0);
  const curPrice = Number(currentPrice || close);
  const totalLen = high - low;

  // 1) 윗꼬리 비율 필터
  if (totalLen > 0) {
    const upperWick = high - Math.max(open, close);
    const upperWickRatio = upperWick / totalLen;
    const topCloseDist = (high - close) / totalLen; // 0이면 최고가 마감, 1이면 최저가 마감

    if (upperWickRatio > 0.45 || topCloseDist > 0.35) {
      return {
        ok: false,
        reason: `가짜 돌파(Bull Trap) 차단: 윗꼬리 ${fmt(upperWickRatio * 100, 1)}% > 45% 또는 상위 35% 안착 실패(${fmt(topCloseDist * 100, 1)}% > 35%)`,
      };
    }
  }

  // 2) 이격도 과열 추격 매수 금지 (+6.0% 초과)
  if (ma20 && Number(ma20) > 0) {
    const maGap = ((curPrice - Number(ma20)) / Number(ma20)) * 100.0;
    if (maGap >= 6.0) {
      return {
        ok: false,
        reason: `이격도 과열 추격매수 금지: 20MA 대비 +${fmt(maGap, 1)}% ≥ +6.0% 급등`,
      };
    }
  }
  if (vwap && Number(vwap) > 0) {
    const vwapGap = ((curPrice - Number(vwap)) / Number(vwap)) * 100.0;
    if (vwapGap >= 6.0) {
      return {
        ok: false,
        reason: `이격도 과열 추격매수 금지: VWAP 대비 +${fmt(vwapGap, 1)}% ≥ +6.0% 급등`,
      };
    }
  }

  return { ok: true };
}

function parseKstTimestampMs(timeStr) {
  if (!timeStr) return NaN;
  const raw = String(timeStr).trim();
  // KST 문자열("YYYY-MM-DD HH:MM:SS")에 타임존 표기가 없으면 명시적으로 +09:00으로 해석하여 서버 TZ 영향 제거
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(raw)) {
    return Date.parse(`${raw.replace(" ", "T")}+09:00`);
  }
  return Date.parse(raw);
}

/**
 * [Antigravity-Doc] 대장주(KRW-BTC) 15분봉 실시간 급락 투매(Falling Knife / Waterfall Dump) 감지기
 * - BTC가 현재 15분봉에서 -1.2% 이하 장대음봉으로 저가권(하위 35% 미만) 투매 진행 중이거나,
 *   직전 봉(-1.0% 이하) + 현재 봉(-0.5% 이하, 저가권 45% 미만) 연속 폭포수 하락 중일 때 역추세 칼날 잡기를 보류한다.
 */
export function computeBtcWaterfallContext(btcMdOrInd) {
  const ind = btcMdOrInd?.indicators || btcMdOrInd || null;
  const cur = ind?.m15?.cur || ind?.kellogg?.cur || null;
  const closed = ind?.m15?.closed || ind?.kellogg?.closed || null;
  if (!cur) {
    // BTC 15분봉이 없으면 급락 여부를 알 수 없으므로, 역추세 진입은 보류한다.
    // 이전에는 isWaterfallDump=false로 반환해 칼날 회피가 꺼졌다.
    return { isWaterfallDump: true, curChangePct: 0, closedChangePct: 0, reason: "BTC 15분봉 데이터 없음 - 급락 여부 확인 불가, 역추세 진입 보류" };
  }
  const curOpen = Number(cur.opening_price || 0);
  const curClose = Number(btcMdOrInd?.price || cur.trade_price || 0);
  const curHigh = Math.max(Number(cur.high_price || curClose), curClose);
  const curLow = Math.min(Number(cur.low_price || curClose), curClose);
  const curRange = curHigh - curLow;
  const curChangePct = curOpen > 0 ? ((curClose - curOpen) / curOpen) * 100.0 : 0;
  const curClosePos = curRange > 0 ? (curClose - curLow) / curRange : 0.5;

  const closedOpen = Number(closed?.opening_price || 0);
  const closedClose = Number(closed?.trade_price || 0);
  const closedChangePct = closedOpen > 0 ? ((closedClose - closedOpen) / closedOpen) * 100.0 : 0;

  const isHeavySingleDump = curChangePct <= -1.2 && curClosePos < 0.35;
  const isConsecutiveWaterfall = closedChangePct <= -1.0 && curChangePct <= -0.5 && curClosePos < 0.45;

  if (isHeavySingleDump || isConsecutiveWaterfall) {
    return {
      isWaterfallDump: true,
      curChangePct,
      closedChangePct,
      reason: isHeavySingleDump
        ? `BTC 15분봉 장대음봉 투매 진행 중(${fmt(curChangePct)}%) · 양봉 진정 확인 대기`
        : `BTC 15분봉 연속 급락 진행 중(직전 ${fmt(closedChangePct)}% → 현재 ${fmt(curChangePct)}%) · 투매 진정 대기`,
    };
  }
  return { isWaterfallDump: false, curChangePct, closedChangePct, reason: "" };
}

/**
 * [Antigravity-Doc] 포지션 또는 진입 시그널이 역추세 과매도 반등(`bot_05` 볼린저 반등 / `bot_10 Setup B`) 유형인지 판별한다.
 * - 시장 동반 급락 시 상관관계가 0.9 이상으로 수렴하므로, 동일 봇이 여러 코인에 동시에 역추세 진입해 연쇄 손절당하는 현상을 방지한다.
 */
export function isDipReversionPositionOrSignal(botId, posOrSig) {
  const normId = normalizeBotId(botId);
  if (normId === "bot_05") return true;
  if (normId === "bot_10") {
    if (String(posOrSig?.setup || "").toUpperCase() === "B") return true;
    const rsn = String(posOrSig?.buy_reason || posOrSig?.reason || "");
    if (rsn.includes("Setup B") || rsn.includes("반등")) return true;
  }
  return false;
}

/**
 * [Antigravity-Doc] 동일 사이클 내 복수 역추세(`Setup B` / `bot_05`) 매수 후보 발생 시 최우선 1종목 선별 점수 산출기
 * - 대장주(`KRW-BTC` > `KRW-ETH`) 유동성 가산점 + 반등 거래량(RVOL) + 현재 양봉 몸통 회복 탄력을 종합 평가한다.
 */
export function scoreDipEntryCandidate(market, ind) {
  const mkt = String(market || "").toUpperCase();
  let score = 0;
  if (mkt === "KRW-BTC") score += 30;
  else if (mkt === "KRW-ETH") score += 15;
  else if (mkt === "KRW-SOL" || mkt === "KRW-XRP") score += 6;

  const k = ind?.kellogg || ind?.m15?.kellogg;
  const rvol = Number(k?.curRvol ?? k?.rvol ?? ind?.m15?.curVolRatio ?? 0);
  if (Number.isFinite(rvol)) score += Math.min(20, rvol * 4);

  const cur = k?.cur || ind?.m15?.cur;
  if (cur && Number(cur.opening_price) > 0) {
    const bodyPct = ((Number(cur.trade_price) - Number(cur.opening_price)) / Number(cur.opening_price)) * 100.0;
    if (Number.isFinite(bodyPct)) score += Math.max(-5, Math.min(15, bodyPct * 10));
  }
  return score;
}

// 단기 수익 잠금과 시간 제한 청산을 먼저 평가한다. 03번은 스윙 추적과 고정 손절을 유지한다.
// [봉 주기, 손절 ATR 배수, 추적 ATR 배수]. 다른 주기의 ATR로 대체하지 않는다.
const exitProfiles = {
  bot_01: ["m15", 1.6, 1.2],
  bot_02: ["m60", 2, 2.5],
  bot_03: ["m240", 2, 2],
  bot_04: ["m15", 1.6, 1.2],
  bot_05: ["m15", 1.5, 1.2],
  bot_06: ["m15", null, 1.2],
  bot_07: ["m15", 1.8, 1.4],
  bot_08: ["m240", 2, 1.8],
  bot_09: ["m15", 1.6, 1.2],
  bot_10: ["m15", 1.6, 1.2],
};

export function evaluateSmartExit({
  botId,
  position,
  currentPrice,
  indicators,
  peakPrice = 0,
  isLive = false,
  stopLossPct = -2.5,
  execution,
  nowMs = null,
  referenceTime = null,
}) {
  const normId = normalizeBotId(botId);
  const curPrice = Number(currentPrice || 0);
  const avgBuy = Number(position.avg_buy_price || 0);
  if (curPrice <= 0 || avgBuy <= 0) return null;

  const pnlPct = pctChange(curPrice, avgBuy);
  const curPeak = Math.max(Number(peakPrice || avgBuy), curPrice);
  const peakPnlPct = pctChange(curPeak, avgBuy);

  // 1. 2단계 계단식 본절·수익잠금 스탑 (Stepped Breakeven Stop — +1.2% 조기 청산 방지 및 보존 수익폭 +0.55%/+0.95% 상향)
  const swing = normId === "bot_03";
  if (swing) {
    const limit = Math.abs(Number(stopLossPct || 2.5));
    const reserve = Math.min(0.25,limit/10);
    const loss = estimatedLossPct([position],curPrice,execution);
    if (loss >= limit-reserve) {
      return {signal:"SELL",exitType:"FIXED_STOP_LOSS",
        reason:`모멘텀 비용 반영 손절 (예상 손실 ${fmt(loss)}%, 한도 ${limit}%, 여유 ${reserve}%p)`};
    }
  }
  if (!swing && peakPnlPct >= 1.95 && pnlPct <= 0.95) {
    return {
      signal: "SELL",
      exitType: "BREAKEVEN_STOP",
      reason: `본절 스탑(Breakeven-Exit): 최고 +${fmt(peakPnlPct)}% 도달 후 +${fmt(pnlPct)}% 상단 수익잠금(+0.95%) 청산`,
    };
  }
  if (!swing && peakPnlPct >= 1.4 && pnlPct <= 0.55) {
    return {
      signal: "SELL",
      exitType: "BREAKEVEN_STOP",
      reason: `본절 스탑(Breakeven-Exit): 최고 +${fmt(peakPnlPct)}% 도달 후 ${pnlPct >= 0 ? "+" : ""}${fmt(pnlPct)}% 수익보존(+0.55%) 청산`,
    };
  }

  // 2. 시간 제한 청산 (Time-Stop) — 백테스트 시 기준 봉 시각(nowMs / referenceTime) 사용
  const timeStopBots = new Set(["bot_01", "bot_04", "bot_05", "bot_09", "bot_10"]);
  if (timeStopBots.has(normId)) {
    const timeStr = position.opened_at || position.created_at;
    if (timeStr) {
      const entryTs = parseKstTimestampMs(timeStr);
      const evalNowMs =
        nowMs !== null && nowMs !== undefined && Number.isFinite(Number(nowMs)) && Number(nowMs) > 0
          ? Number(nowMs)
          : referenceTime
          ? parseKstTimestampMs(referenceTime)
          : Date.now();
      if (!isNaN(entryTs) && !isNaN(evalNowMs)) {
        const holdHours = Math.max(0, evalNowMs - entryTs) / (3600 * 1000);
        const spike = normId === "bot_09";
        const maxHoldHours = spike ? 2 : isLive ? 4.0 : 2.0;

        // +0.5% 이상 순항 중인 수익 포지션은 조기 시간 청산하지 않고 익절 목표까지 유지
        const inBox = pnlPct >= -0.5 && pnlPct <= 0.45;
        const rawRvol = spike ? indicators?.m15?.closedVolRatio :
          indicators?.kellogg?.rvol ??
          indicators?.m15?.curVolRatio ??
          indicators?.m15?.closedVolRatio ??
          null;
        const rvol =
          rawRvol !== null && rawRvol !== undefined && Number.isFinite(Number(rawRvol))
            ? Number(rawRvol)
            : null;

        const support = indicators?.m15;
        const supported = spike && support?.closedEma20 > 0 && support.closed?.trade_price >= support.closedEma20 &&
          curPrice >= support.closedEma20;
        if (holdHours >= maxHoldHours && inBox && rvol !== null && rvol < 1.0 && (!supported || holdHours >= 4)) {
          return {
            signal: "SELL",
            exitType: "TIME_STOP",
            reason: `시간 제한 청산(Time-Exit): ${fmt(holdHours, 1)}h 경과(기준 ${maxHoldHours}h) · 박스권(${fmt(pnlPct)}%) · 거래량 침체(RVOL ${fmt(rvol, 1)}배) 현금 회수`,
          };
        }
      }
    }
  }

  // 3. ATR 기반 동적 트레일링 스탑 (Dynamic ATR Trailing Stop)
  const [baseFrame, hard, trail] = exitProfiles[normId] || exitProfiles.bot_01;
  const frame = normId === "bot_02" ? supertrendFrame(position) : baseFrame;
  const data = indicators?.[frame];
  const atr = Number((normId === "bot_02" || normId === "bot_05")
    ? data?.closedAtr ?? data?.atr14 ?? 0 : data?.atr14 ?? 0);
  if (atr > 0) {
    // 3-1. 진입가 대비 1.6 * ATR 하락 시 손절
    // (분할 그리드 bot_06 및 Jack Kellogg Setup B 2분할 반등 포지션은 자체 분할/기준선 손절을 사용하므로 15m ATR 선손절 제외)
    const setupVal = String(position?.setup || position?.setup_type || "").trim().toUpperCase();
    const buyReasonStr = String(position?.buy_reason || "");
    const vwapRef = Number(indicators?.kellogg?.vwap || 0);
    const inferredBot10Dip = normId === "bot_10" && !setupVal && !buyReasonStr && vwapRef > 0 && avgBuy < vwapRef;
    const isBot10SetupB =
      normId === "bot_10" &&
      (setupVal === "B" ||
        (setupVal !== "A" && (buyReasonStr.includes("반등") || buyReasonStr.includes("Setup B") || inferredBot10Dip)));
    if (normId !== "bot_06" && !isBot10SetupB) {
      // [Antigravity-Doc] 손익비 개선: 하드 손절을 -1.6×ATR로 타이트화하되 노이즈 휩소 방지를 위해 -1.0% 이하일 때만 발동,
      // 또한 ATR이 클 경우 고정 손절(-stopLossPct%)보다 느슨해지지 않도록 더 타이트한 손절선을 적용한다.
      const atrStopPrice = avgBuy - hard * atr;
      const fixedStopPctAbs = Math.abs(Number(stopLossPct || 2.5));
      const fixedStopPrice = avgBuy * (1 - fixedStopPctAbs / 100);
      const hardStopPrice = Math.max(atrStopPrice, fixedStopPrice);
      if (curPrice <= hardStopPrice && pnlPct <= -1.0) {
        return {
          signal: "SELL",
          exitType: "ATR_HARD_STOP",
          reason: `동적 ATR 손절(Hard Stop): 진입가 대비 -${hard}×${frame} ATR(${ko(hard * atr)}원)/고정손절(-${fmt(fixedStopPctAbs, 1)}%) 이탈 (수익률 ${fmt(pnlPct)}%)`,
        };
      }
    }

    // 추적선이 평단가보다 0.55% 이상 높을 때만 추적 청산한다.
    if (peakPnlPct >= (swing ? 3 : 1.4)) {
      const multiplier = isBot10SetupB ? 1.5 : trail;
      const trailingStopPrice = curPeak - multiplier * atr;
      if (trailingStopPrice >= avgBuy * 1.0055 && curPrice <= trailingStopPrice) {
        return {
          signal: "SELL",
          exitType: "ATR_TRAILING_STOP",
          reason: `동적 ATR 트레일링 스탑: 최고가(${ko(curPeak)}) 대비 -${multiplier}×${frame} ATR(${ko(multiplier * atr)}원) 이탈 (수익률 ${fmt(pnlPct)}%)`,
        };
      }
    }
  } else {
    // Fallback: ATR 산출 불가 시 기존 고정 퍼센트 손절
    const fixedStop = -Math.abs(Number(stopLossPct || 2.5));
    if (pnlPct <= fixedStop) {
      return {
        signal: "SELL",
        exitType: "FIXED_STOP_LOSS",
        reason: `고정 손절(Fallback Stop): ${fmt(pnlPct)}% ≤ ${fmt(fixedStop)}%`,
      };
    }
  }

  return null;
}

// ============================================================================
// 3. 10대 알고리즘 봇 마스터 데이터 & 3대 전략군 표준 메타
// ============================================================================
// [Antigravity-Doc] 3대 전략군 표준 순서 및 로테이션 배분 모드별 가중치 테이블
export const STRATEGY_GROUP_ORDER = ["TREND_SWING", "VOLATILITY_BREAKOUT", "REVERSAL_GRID"];

export const ALLOCATION_MODE_WEIGHTS = {
  EQUAL_BY_EQUITY_TIER: [100],
  EQUAL_BY_CAPITAL_TIER: [100],
  SINGLE_MARKET_FIT_100: [100],
  RANK_WEIGHTED_40_35_25: [40, 35, 25],
  RANK_WEIGHTED_40_40_20: [40, 40, 20],
  EQUAL_34_33_33: [34, 33, 33],
};

// ============================================================================
// 3-1. 실시간 업비트 총 평가자산 기준 주간 봇 차등 선정(1~3개 균등 배분),
//      단일 90% 상한 통합, 자동 원금 동기화 충돌 방지 및 교체 봇 자금 차감·복원 엔진
// ============================================================================
// [Antigravity-Doc] 최소 안전 실전 주문액(5,050원), 총자산 구간 경계(40만/70만 원), 단일 최대 투입비율(90%) 상수
export const MIN_LIVE_ORDER_SAFE_KRW = 5050;
export const DEFAULT_CAPITAL_TIER_1_MAX = 400000;
export const DEFAULT_CAPITAL_TIER_2_MAX = 700000;
export const DEFAULT_MAX_DEPLOY_RATIO = 0.9;

/** [Antigravity-Doc] 총자산 구간별 균등 배분 모드 여부 판별 */
export function isEquityTierAllocationMode(mode) {
  return mode === "EQUAL_BY_EQUITY_TIER" || mode === "EQUAL_BY_CAPITAL_TIER";
}

/**
 * [Antigravity-Doc] 0. 실시간 총 평가자산(E_total) 및 단일 90% 상한(globalCapKrw) 해석기
 * - 우선순위: 업비트 실시간 총자산 > DB 캐시 총자산 > 레거시 90% 원금 역산(이중 0.9 적용 원천 방지)
 */
export function resolveTotalEquityAndSingle90Cap({
  liveTotalEquityKrw = null,
  cachedTotalEquityKrw = null,
  legacyAuto90PrincipalKrw = null,
  maxDeployRatio = DEFAULT_MAX_DEPLOY_RATIO,
} = {}) {
  const ratio =
    Number.isFinite(Number(maxDeployRatio)) && Number(maxDeployRatio) > 0 && Number(maxDeployRatio) <= 1
      ? Number(maxDeployRatio)
      : DEFAULT_MAX_DEPLOY_RATIO;

  let totalEquityKrw = 0;
  let source = "NONE";

  if (liveTotalEquityKrw !== null && liveTotalEquityKrw !== undefined && Number.isFinite(Number(liveTotalEquityKrw)) && Number(liveTotalEquityKrw) > 0) {
    totalEquityKrw = Math.floor(Number(liveTotalEquityKrw));
    source = "UPBIT_LIVE_EQUITY";
  } else if (cachedTotalEquityKrw !== null && cachedTotalEquityKrw !== undefined && Number.isFinite(Number(cachedTotalEquityKrw)) && Number(cachedTotalEquityKrw) > 0) {
    totalEquityKrw = Math.floor(Number(cachedTotalEquityKrw));
    source = "CACHED_EQUITY_FALLBACK";
  } else if (legacyAuto90PrincipalKrw !== null && legacyAuto90PrincipalKrw !== undefined && Number.isFinite(Number(legacyAuto90PrincipalKrw)) && Number(legacyAuto90PrincipalKrw) > 0) {
    // 레거시 값이 이미 90%가 곱해진 값이라면 역산하여 원 총자산 복원
    totalEquityKrw = Math.floor(Number(legacyAuto90PrincipalKrw) / ratio);
    source = "LEGACY_PRINCIPAL_INFERRED";
  }

  // 단일 90% 상한 계산 (단 1회만 곱함)
  const globalCapKrw = Math.floor(totalEquityKrw * ratio);
  const minReserveKrw = Math.max(0, totalEquityKrw - globalCapKrw);

  return {
    totalEquityKrw,
    globalCapKrw,
    minReserveKrw,
    maxDeployRatio: ratio,
    source,
  };
}

/**
 * [Antigravity-Doc] 1. 총 평가자산 구간별 주간 실전 선출 봇 개수 결정 (<1만: 0개, ≤40만: 1개, <70만: 2개, ≥70만: 3개)
 */
export function getTargetBotCountByTotalEquity(
  totalEquityKrw,
  { tier1Max = DEFAULT_CAPITAL_TIER_1_MAX, tier2Max = DEFAULT_CAPITAL_TIER_2_MAX } = {}
) {
  const equity = Math.floor(Number(totalEquityKrw) || 0);
  const t1 = Math.max(10000, Math.floor(Number(tier1Max) || DEFAULT_CAPITAL_TIER_1_MAX));
  const t2 = Math.max(t1 + 1, Math.floor(Number(tier2Max) || DEFAULT_CAPITAL_TIER_2_MAX));
  if (equity < 10000) return 0;
  if (equity <= t1) return 1;
  if (equity < t2) return 2;
  return 3;
}

export function getTargetBotCountByPrincipal(principalKrw, options = {}) {
  return getTargetBotCountByTotalEquity(principalKrw, options);
}

export function getCapitalTierSummary(
  totalEquityKrw,
  { tier1Max = DEFAULT_CAPITAL_TIER_1_MAX, tier2Max = DEFAULT_CAPITAL_TIER_2_MAX, maxDeployRatio = DEFAULT_MAX_DEPLOY_RATIO } = {}
) {
  const { totalEquityKrw: safeEquity, globalCapKrw, minReserveKrw, maxDeployRatio: ratio } =
    resolveTotalEquityAndSingle90Cap({ liveTotalEquityKrw: totalEquityKrw, maxDeployRatio });
  const botCount = getTargetBotCountByTotalEquity(safeEquity, { tier1Max, tier2Max });
  const perBotTargetKrw = botCount > 0 ? Math.floor(globalCapKrw / botCount) : 0;
  let tierLabel = "최소 총자산(10,000원) 미달 — 신규 선출 불가";
  if (botCount === 1) {
    tierLabel = `총 평가자산 40만 원 이하 → 1개 봇 (균등 100% / 총자산 ${Math.round(ratio * 100)}% 단일 상한)`;
  } else if (botCount === 2) {
    tierLabel = `총 평가자산 40만 원 초과 ~ 70만 원 미만 → 2개 봇 (균등 50% : 50% / 총자산 ${Math.round(ratio * 100)}% 단일 상한)`;
  } else if (botCount === 3) {
    tierLabel = `총 평가자산 70만 원 이상 → 3개 봇 (균등 33.33%씩 / 총자산 ${Math.round(ratio * 100)}% 단일 상한)`;
  }
  return {
    totalEquityKrw: safeEquity,
    principalKrw: safeEquity,
    globalCapKrw,
    reserveMinKrw: minReserveKrw,
    botCount,
    perBotTargetKrw,
    maxDeployRatio: ratio,
    tierLabel,
  };
}

/**
 * [Antigravity-Doc] 총 투입/배정 자금(`totalUsedCapital`)이 단일 90% 상한(`globalCapKrw`)을 1원도 초과하지 않음을 강제 검증하는 불변식
 * - 위반 시 즉시 `[INVARIANT_VIOLATION]` 예외를 발생시켜 과투입 배포를 원천 차단한다.
 */
export function assertGlobal90CapInvariant({
  totalEquityKrw = null,
  principalKrw = null,
  totalUsedCapital,
  maxDeployRatio = DEFAULT_MAX_DEPLOY_RATIO,
  context = "",
}) {
  const rawEquity = totalEquityKrw !== null && totalEquityKrw !== undefined ? totalEquityKrw : principalKrw;
  const { globalCapKrw, maxDeployRatio: ratio } = resolveTotalEquityAndSingle90Cap({
    liveTotalEquityKrw: rawEquity,
    maxDeployRatio,
  });
  const used = Math.floor(Number(totalUsedCapital) || 0);
  if (used > globalCapKrw) {
    throw new Error(
      `[INVARIANT_VIOLATION]${context ? ` [${context}]` : ""} Total capital (${used}) exceeded single ${Math.round(
        ratio * 100
      )}% cap (${globalCapKrw})`
    );
  }
  return { ok: true, globalCapKrw, totalUsedCapital: used };
}

/**
 * [Antigravity-Doc] 2. 3대 전략군 1위 후보 중 목표 개수(1~3개)만큼 전략군 중복 없이 선출하고 단일 90% 상한을 균등 분배
 */
export function selectTieredEqualChampions(groupChampions, totalEquityKrw, options = {}) {
  const tier1Max = Number(options?.tier1Max || DEFAULT_CAPITAL_TIER_1_MAX);
  const tier2Max = Number(options?.tier2Max || DEFAULT_CAPITAL_TIER_2_MAX);
  const { totalEquityKrw: safeEquity, globalCapKrw } = resolveTotalEquityAndSingle90Cap({
    liveTotalEquityKrw: totalEquityKrw,
    maxDeployRatio: options?.maxDeployRatio,
  });
  const targetCount = getTargetBotCountByTotalEquity(safeEquity, { tier1Max, tier2Max });
  if (targetCount === 0 || !Array.isArray(groupChampions) || groupChampions.length === 0) {
    return { targetCount: 0, totalEquityKrw: safeEquity, globalCapKrw, perBotTargetKrw: 0, elected: [] };
  }

  // 전략군 중복 방지를 위해 그룹별 1위만 추린 뒤 종합 점수(rotation_score) 내림차순 정렬
  const uniqueByGroup = new Map();
  for (const cand of groupChampions) {
    const grp = cand.strategy_group_code || cand.strategy_group || "UNKNOWN";
    const prev = uniqueByGroup.get(grp);
    if (!prev || (cand.rotation_score ?? -Infinity) > (prev.rotation_score ?? -Infinity)) {
      uniqueByGroup.set(grp, cand);
    }
  }

  const ranked = Array.from(uniqueByGroup.values()).sort(
    (a, b) =>
      (b.rotation_score ?? 0) - (a.rotation_score ?? 0) ||
      (b.eval_return_pct ?? 0) - (a.eval_return_pct ?? 0) ||
      String(a.bot_id || "").localeCompare(String(b.bot_id || ""))
  );
  const electedList = ranked.slice(0, Math.min(targetCount, ranked.length));
  const actualCount = electedList.length;

  // 단일 90% 상한(globalCapKrw)을 동일 비율로 분배
  const perBotTargetKrw = actualCount > 0 ? Math.floor(globalCapKrw / actualCount) : 0;
  const equalRatio = actualCount > 0 ? Number((1 / actualCount).toFixed(4)) : 0;
  const equalRatioPct =
    actualCount === 1 ? 100 : actualCount === 2 ? 50 : actualCount === 3 ? 33.33 : Number((100 / actualCount).toFixed(2));

  return {
    targetCount: actualCount,
    totalEquityKrw: safeEquity,
    globalCapKrw,
    perBotTargetKrw,
    elected: electedList.map((bot, idx) => ({
      ...bot,
      champion_rank: idx + 1,
      allocation_ratio: equalRatio,
      recommended_ratio: equalRatioPct,
      target_capital_krw: perBotTargetKrw,
    })),
  };
}

/**
 * [Antigravity-Doc] 내부 공용 배분 불변식 엔진: 단일 90% 상한 + 실계좌 가용 원화 이중 캡 적용
 * - 각 선출 봇의 희망 가용 원화(`perBotTargetKrw - ownLocked - linkedDrainLocked`)를 합산해 가용 한도를 초과하면
 *   비례 축소 및 잔여 1원 단위 보정 후 `assertGlobal90CapInvariant`로 총합 상한 준수를 검증한다.
 */
function _applySingle90CapToElected({
  totalEquityKrw,
  globalCapKrw,
  perBotTargetKrw,
  allBots,
  electedBots,
  drainingAssignments,
  linkedDrainSumBySuccessor,
  actualAvailableKrw,
  maxDeployRatio = DEFAULT_MAX_DEPLOY_RATIO,
}) {
  let totalDrainingLocked = 0;
  for (const d of drainingAssignments) totalDrainingLocked += d.open_locked_krw;

  let totalElectedLocked = 0;
  const botStates = electedBots.map((eb) => {
    const current = allBots.find((b) => b.bot_id === eb.bot_id) || eb;
    const ownLocked = Math.max(0, Math.floor(Number(current.open_locked_krw ?? current.used_capital) || 0));
    const linkedDrainLocked = linkedDrainSumBySuccessor.get(eb.bot_id) || 0;
    totalElectedLocked += ownLocked;

    const desiredVirtualKrw = Math.max(0, perBotTargetKrw - ownLocked - linkedDrainLocked);
    return {
      bot_id: eb.bot_id,
      strategy_group: eb.strategy_group_code || eb.strategy_group,
      allocation_ratio: eb.allocation_ratio,
      target_capital_krw: perBotTargetKrw,
      own_locked_krw: ownLocked,
      linked_drain_locked_krw: linkedDrainLocked,
      desired_virtual_krw: desiredVirtualKrw,
      virtual_krw: desiredVirtualKrw,
    };
  });

  const globalCashHeadroom = Math.max(0, globalCapKrw - totalDrainingLocked - totalElectedLocked);
  const maxAllocatableCash =
    actualAvailableKrw !== null && actualAvailableKrw !== undefined && Number.isFinite(Number(actualAvailableKrw))
      ? Math.min(globalCashHeadroom, Math.max(0, Math.floor(Number(actualAvailableKrw))))
      : globalCashHeadroom;

  const totalDesired = botStates.reduce((acc, b) => acc + b.desired_virtual_krw, 0);

  if (totalDesired > maxAllocatableCash && totalDesired > 0) {
    let allocated = 0;
    for (const b of botStates) {
      b.virtual_krw = Math.floor((b.desired_virtual_krw * maxAllocatableCash) / totalDesired);
      allocated += b.virtual_krw;
    }
    let remainder = maxAllocatableCash - allocated;
    const sortedByGap = [...botStates].sort(
      (a, b) => (b.desired_virtual_krw - b.virtual_krw) - (a.desired_virtual_krw - a.virtual_krw)
    );
    for (const b of sortedByGap) {
      if (remainder <= 0) break;
      if (b.virtual_krw < b.desired_virtual_krw) {
        b.virtual_krw += 1;
        remainder -= 1;
      }
    }
  }

  const totalAllocatedCash = botStates.reduce((acc, b) => acc + b.virtual_krw, 0);
  const totalUsedCapital = totalDrainingLocked + totalElectedLocked + totalAllocatedCash;

  assertGlobal90CapInvariant({
    totalEquityKrw,
    totalUsedCapital,
    maxDeployRatio,
    context: "_applySingle90CapToElected",
  });

  return {
    totalEquityKrw,
    principalKrw: totalEquityKrw,
    globalCapKrw,
    perBotTargetKrw,
    totalDrainingLocked,
    totalElectedLocked,
    totalAllocatedCash,
    totalUsedCapital,
    reservedCashKrw: Math.max(0, totalEquityKrw - totalUsedCapital),
    electedAllocations: botStates.map((b) => ({
      ...b,
      funding_status:
        b.virtual_krw < MIN_LIVE_ORDER_SAFE_KRW &&
        b.own_locked_krw === 0 &&
        (b.linked_drain_locked_krw > 0 || totalDrainingLocked > 0)
          ? "WAITING_CAPITAL_RESTORE"
          : "READY",
    })),
    drainingAssignments,
  };
}

/**
 * [Antigravity-Doc] 3. 주간 로테이션 시 탈락(Draining) 봇의 보유 포지션 잠금액을 후임 봇(1:1 우선 매핑) 한도에서 차감하고
 * 단일 90% 상한 내에서 선출 봇 가용 원화를 산출하는 배분 계산기 (탈락 봇 `virtual_krw = 0` 강제)
 */
export function computeRotationAllocationsWith90Cap({
  totalEquityKrw = null,
  principalKrw = null,
  allBots,
  electedBots,
  actualAvailableKrw = null,
  maxDeployRatio = DEFAULT_MAX_DEPLOY_RATIO,
}) {
  const rawEquity = totalEquityKrw !== null && totalEquityKrw !== undefined ? totalEquityKrw : principalKrw;
  const { totalEquityKrw: safeEquity, globalCapKrw, maxDeployRatio: ratio } = resolveTotalEquityAndSingle90Cap({
    liveTotalEquityKrw: rawEquity,
    maxDeployRatio,
  });
  const electedMap = new Map(electedBots.map((b) => [b.bot_id, b]));
  const perBotTargetKrw =
    electedBots.length > 0 ? Math.floor(globalCapKrw / electedBots.length) : 0;

  const newlyElected = [];
  const drainingBots = [];

  for (const bot of allBots) {
    const isNowElected = electedMap.has(bot.bot_id);
    const wasLive = Number(bot.is_selected_for_live) === 1;
    const locked = Math.max(0, Math.floor(Number(bot.open_locked_krw ?? bot.used_capital) || 0));

    if (isNowElected) {
      if (!wasLive) newlyElected.push(bot);
    } else if (locked > 0) {
      drainingBots.push({ ...bot, open_locked_krw: locked });
    }
  }

  // 3-1. 탈락(Draining) 봇 -> 신규 진입 봇 1:1 우선 매핑
  const usedNewBotIds = new Set();
  const linkedDrainSumBySuccessor = new Map();
  const drainingAssignments = [];

  for (const dBot of drainingBots) {
    const dGroup = dBot.strategy_group_code || dBot.strategy_group || "";
    let successor =
      dBot.replaced_by_bot_id && electedMap.has(dBot.replaced_by_bot_id)
        ? electedMap.get(dBot.replaced_by_bot_id)
        : null;

    if (!successor) {
      successor = newlyElected.find(
        (nb) => (nb.strategy_group_code || nb.strategy_group || "") === dGroup && !usedNewBotIds.has(nb.bot_id)
      );
    }
    if (!successor) {
      successor = newlyElected.find((nb) => !usedNewBotIds.has(nb.bot_id));
    }

    const successorId = successor ? successor.bot_id : null;
    if (successorId) {
      usedNewBotIds.add(successorId);
      linkedDrainSumBySuccessor.set(
        successorId,
        (linkedDrainSumBySuccessor.get(successorId) || 0) + dBot.open_locked_krw
      );
    }

    drainingAssignments.push({
      bot_id: dBot.bot_id,
      open_locked_krw: dBot.open_locked_krw,
      replaced_by_bot_id: successorId,
      virtual_krw: 0, // 탈락 봇 신규 매수 절대 차단
      drain_status: "DRAINING",
    });
  }

  return _applySingle90CapToElected({
    totalEquityKrw: safeEquity,
    globalCapKrw,
    perBotTargetKrw,
    allBots,
    electedBots,
    drainingAssignments,
    linkedDrainSumBySuccessor,
    actualAvailableKrw,
    maxDeployRatio: ratio,
  });
}

/**
 * [Antigravity-Doc] 4. 주중 '총 평가자산 90% 자동 원금 동기화' 전용 통합 정산기
 * - 기존 선출 봇 구성(1~3개)과 Draining 봇의 `virtual_krw = 0` 및 후임 차감 연결을 보존한 채,
 *   변동된 총 평가자산의 단일 90% 상한 내에서만 각 봇의 목표 한도와 가용 원화를 안전하게 재조정한다.
 */
export function reconcileAutoSyncedBudgetsWith90Cap({
  totalEquityKrw,
  allBots,
  actualAvailableKrw = null,
  maxDeployRatio = DEFAULT_MAX_DEPLOY_RATIO,
}) {
  const { totalEquityKrw: safeEquity, globalCapKrw, maxDeployRatio: ratio } = resolveTotalEquityAndSingle90Cap({
    liveTotalEquityKrw: totalEquityKrw,
    maxDeployRatio,
  });

  const electedBots = allBots.filter((b) => Number(b.is_selected_for_live) === 1);
  const perBotTargetKrw =
    electedBots.length > 0 ? Math.floor(globalCapKrw / electedBots.length) : 0;
  const equalRatio =
    electedBots.length > 0 ? Number((1 / electedBots.length).toFixed(4)) : 0;

  const electedMap = new Map(electedBots.map((b) => [b.bot_id, b]));
  const linkedDrainSumBySuccessor = new Map();
  const drainingAssignments = [];

  for (const bot of allBots) {
    const isElected = electedMap.has(bot.bot_id);
    const locked = Math.max(0, Math.floor(Number(bot.open_locked_krw ?? bot.used_capital) || 0));
    if (!isElected && locked > 0) {
      const validSuccessor =
        bot.replaced_by_bot_id && electedMap.has(bot.replaced_by_bot_id)
          ? bot.replaced_by_bot_id
          : null;
      if (validSuccessor) {
        linkedDrainSumBySuccessor.set(
          validSuccessor,
          (linkedDrainSumBySuccessor.get(validSuccessor) || 0) + locked
        );
      }
      drainingAssignments.push({
        bot_id: bot.bot_id,
        open_locked_krw: locked,
        replaced_by_bot_id: validSuccessor,
        virtual_krw: 0,
        drain_status: "DRAINING",
      });
    }
  }

  return _applySingle90CapToElected({
    totalEquityKrw: safeEquity,
    globalCapKrw,
    perBotTargetKrw,
    allBots,
    electedBots: electedBots.map((b) => ({
      ...b,
      allocation_ratio: equalRatio,
      target_capital_krw: perBotTargetKrw,
    })),
    drainingAssignments,
    linkedDrainSumBySuccessor,
    actualAvailableKrw,
    maxDeployRatio: ratio,
  });
}

/**
 * [Antigravity-Doc] 5. Draining(탈락) 봇 포지션 청산 정산 시 회수 자금을 후임/선출 봇으로 자동 복원하는 계산기
 * - 1순위: 직접 교체 연결된 후임 봇(`replaced_by_bot_id`)의 한도 부족분 우선 복원
 * - 2순위: 잔여 복원 풀을 목표 한도 미달 선출 봇들에 부족분 비례 분배
 * - 단일 90% 상한 초과분(익절 초과액)은 계좌 예비비(`surplusToReserveKrw`)로 유보한다.
 */
export function computeDrainSellCapitalRestoration({
  totalEquityKrw = null,
  principalKrw = null,
  drainingBot,
  settledNetKrw,
  remainingDrainingLockedAll,
  electedBotsNow,
  actualAvailableKrw = null,
  maxDeployRatio = DEFAULT_MAX_DEPLOY_RATIO,
}) {
  const rawEquity = totalEquityKrw !== null && totalEquityKrw !== undefined ? totalEquityKrw : principalKrw;
  const { totalEquityKrw: safeEquity, globalCapKrw, maxDeployRatio: ratio } = resolveTotalEquityAndSingle90Cap({
    liveTotalEquityKrw: rawEquity,
    maxDeployRatio,
  });
  const netRecovered = Math.max(0, Math.floor(Number(settledNetKrw) || 0));

  const totalElectedUsed = electedBotsNow.reduce(
    (acc, b) =>
      acc +
      Math.max(0, Math.floor(Number(b.open_locked_krw ?? b.used_capital) || 0)) +
      Math.max(0, Math.floor(Number(b.virtual_krw) || 0)),
    0
  );

  const globalHeadroom = Math.max(
    0,
    globalCapKrw - (Math.max(0, Math.floor(Number(remainingDrainingLockedAll) || 0)) + totalElectedUsed)
  );

  let restorablePool = Math.min(netRecovered, globalHeadroom);
  if (actualAvailableKrw !== null && actualAvailableKrw !== undefined && Number.isFinite(Number(actualAvailableKrw))) {
    restorablePool = Math.min(restorablePool, Math.max(0, Math.floor(Number(actualAvailableKrw))));
  }

  const transfers = [];
  const targetPerBot =
    electedBotsNow.length > 0 ? Math.floor(globalCapKrw / electedBotsNow.length) : 0;

  const getDeficit = (bot) => {
    const target = Math.max(0, Math.floor(Number(bot.target_capital_krw) || targetPerBot));
    const used =
      Math.max(0, Math.floor(Number(bot.open_locked_krw ?? bot.used_capital) || 0)) +
      Math.max(0, Math.floor(Number(bot.virtual_krw) || 0));
    return Math.max(0, target - used);
  };

  // 1순위: 직접 교체 연결된 후임 봇(replaced_by_bot_id) 우선 복원
  if (restorablePool > 0 && drainingBot?.replaced_by_bot_id) {
    const successor = electedBotsNow.find((b) => b.bot_id === drainingBot.replaced_by_bot_id);
    if (successor) {
      const deficit = getDeficit(successor);
      const amount = Math.min(restorablePool, deficit);
      if (amount > 0) {
        transfers.push({ bot_id: successor.bot_id, restored_krw: amount, priority: "DIRECT_SUCCESSOR" });
        restorablePool -= amount;
      }
    }
  }

  // 2순위: 잔여 복원 풀을 목표 한도 미달인 다른 선출 봇들에게 부족분 비례 분배
  if (restorablePool > 0) {
    const transferredMap = new Map(transfers.map((t) => [t.bot_id, t.restored_krw]));
    const needyBots = electedBotsNow
      .map((b) => ({
        bot_id: b.bot_id,
        deficit: Math.max(0, getDeficit(b) - (transferredMap.get(b.bot_id) || 0)),
      }))
      .filter((b) => b.deficit > 0);

    const totalDeficit = needyBots.reduce((acc, b) => acc + b.deficit, 0);
    if (totalDeficit > 0) {
      let distributed = 0;
      const poolToShare = Math.min(restorablePool, totalDeficit);
      for (const nb of needyBots) {
        const share = Math.min(nb.deficit, Math.floor((nb.deficit * poolToShare) / totalDeficit));
        if (share > 0) {
          transfers.push({ bot_id: nb.bot_id, restored_krw: share, priority: "POOL_REBALANCE" });
          distributed += share;
        }
      }
      let rem = poolToShare - distributed;
      if (rem > 0) {
        const addedMap = new Map(transfers.map((t) => [t.bot_id, t.restored_krw]));
        for (const nb of needyBots) {
          if (rem <= 0) break;
          const already = addedMap.get(nb.bot_id) || 0;
          if (already < nb.deficit) {
            const existing = transfers.find((t) => t.bot_id === nb.bot_id);
            if (existing) existing.restored_krw += 1;
            else transfers.push({ bot_id: nb.bot_id, restored_krw: 1, priority: "POOL_REBALANCE" });
            addedMap.set(nb.bot_id, already + 1);
            distributed += 1;
            rem -= 1;
          }
        }
      }
      restorablePool -= distributed;
    }
  }

  const totalRestoredKrw = transfers.reduce((acc, t) => acc + t.restored_krw, 0);
  const surplusToReserveKrw = Math.max(0, netRecovered - totalRestoredKrw);
  const totalUsedAfterKrw =
    Math.max(0, Math.floor(Number(remainingDrainingLockedAll) || 0)) + totalElectedUsed + totalRestoredKrw;

  assertGlobal90CapInvariant({
    totalEquityKrw: safeEquity,
    totalUsedCapital: totalUsedAfterKrw,
    maxDeployRatio: ratio,
    context: "computeDrainSellCapitalRestoration",
  });

  return {
    totalEquityKrw: safeEquity,
    globalCapKrw,
    settledNetKrw: netRecovered,
    totalRestoredKrw,
    surplusToReserveKrw,
    totalUsedAfterKrw,
    transfers,
  };
}

export const STRATEGY_GROUP_META = {
  TREND_SWING: {
    code: "TREND_SWING",
    group: "추세·스윙",
    label: "그룹 A · 추세·스윙형",
    short_label: "추세·스윙",
    badge: "📈 추세·스윙",
    champion_badge: "그룹 A 추세 1위",
    description: "슈퍼트렌드·듀얼모멘텀·MACD·20일선 눌림목 추세 스윙 전략군 (bot_02, bot_03, bot_07, bot_08)",
  },
  VOLATILITY_BREAKOUT: {
    code: "VOLATILITY_BREAKOUT",
    group: "변동성·돌파",
    label: "그룹 B · 변동성·돌파형",
    short_label: "변동성·돌파",
    badge: "⚡ 변동성·돌파",
    champion_badge: "그룹 B 돌파 1위",
    description: "변동성 돌파·BB 스퀴즈·거래량 폭발 모멘텀 스캘핑 특화 전략군 (bot_01, bot_04, bot_09)",
  },
  REVERSAL_GRID: {
    code: "REVERSAL_GRID",
    group: "역추세·그리드",
    label: "그룹 C · 역추세·그리드·올라운더",
    short_label: "역추세·그리드",
    badge: "🔄 역추세·그리드",
    champion_badge: "그룹 C 역추세 1위",
    description: "볼린저 과매도 반등·분할 그리드·VWAP/선형회귀 올라운더 전략군 (bot_05, bot_06, bot_10)",
  },
};

// [Antigravity-Doc] 10대 알고리즘 봇(bot_01 ~ bot_10) 마스터 정의 테이블 (DB 시드, 백테스트 기본 파라미터, UI 메타의 단일 원천)
export const ARENA_BOT_DEFS = [
  {
    bot_id: "bot_01",
    legacy_ids: ["bot_volatility"],
    name: "필터 결합형 변동성 돌파 봇",
    nickname: "돌파봇-알파",
    strategy_type: "VOLATILITY_BREAKOUT",
    strategy_group_code: "VOLATILITY_BREAKOUT",
    strategy_group: "변동성·돌파",
    strategy_sub_label: "변동성 돌파",
    strategy_rule: "BULL ALLOW, SIDEWAYS/휩소 BLOCK",
    description: "장중 단타 / 1일 보유 | 기본 K에 최근 20일 꼬리 비율 반영 · 15분 확정 양봉 돌파 및 추세 확인",
    min_volume_krw: 10000000000,
    stop_loss_pct: 2.5,
    take_profit_pct: 4.5,
    config: { k_value: 0.3, ma_period: 20, volume_multiplier: 1.2, order_ratio: 0.3, max_positions: 2 },
  },
  {
    bot_id: "bot_02",
    legacy_ids: [],
    name: "슈퍼트렌드 & ATR 트레일링 (SuperTrend ATR)",
    nickname: "슈퍼트렌드-ATR",
    strategy_type: "SUPERTREND_ATR",
    strategy_group_code: "TREND_SWING",
    strategy_group: "추세·스윙",
    strategy_sub_label: "ATR 추세추종",
    strategy_rule: "BULL ALLOW, SIDEWAYS/휩소 BLOCK",
    description: "1시간/4시간 SuperTrend 전환봉 거래량과 직전 고점 돌파 또는 확정 양봉 지지 확인 · 2 ATR 및 비용 기준 주문 비중 제한 · 동일 전환 1회",
    min_volume_krw: 8000000000,
    stop_loss_pct: 4.0,
    take_profit_pct: 15.0,
    config: { atr_period: 14, atr_multiplier: 2.5, volume_multiplier: 1.5, order_ratio: 0.3, max_positions: 3 },
  },
  {
    bot_id: "bot_03",
    legacy_ids: ["bot_dual_momentum"],
    name: "듀얼 모멘텀 스윙 봇",
    nickname: "모멘텀봇-베타",
    strategy_type: "DUAL_MOMENTUM",
    strategy_group_code: "TREND_SWING",
    strategy_group: "추세·스윙",
    strategy_sub_label: "듀얼 모멘텀",
    strategy_rule: "BULL ALLOW, SIDEWAYS/휩소 BLOCK",
    description: "상대 모멘텀(상위 2종목) + 절대 모멘텀(+1.5% 이상), 4시간 상승·20선 지지 및 20선 > 60선 확인, 주문 최대 20%, 손실 후 동일 종목 24시간 대기 및 7일 손실 누계 2% 제한",
    min_volume_krw: 15000000000,
    stop_loss_pct: 3.5,
    take_profit_pct: 7.0,
    config: { lookback_days: 8, abs_momentum_threshold_pct: 1.5, top_n: 2, order_ratio: 0.35, max_positions: 2 },
  },
  {
    bot_id: "bot_04",
    legacy_ids: [],
    name: "볼린저 밴드 스퀴즈 돌파 (BB Squeeze VCP)",
    nickname: "스퀴즈봇-델타",
    strategy_type: "BB_SQUEEZE_VCP",
    strategy_group_code: "VOLATILITY_BREAKOUT",
    strategy_group: "변동성·돌파",
    strategy_sub_label: "스퀴즈 VCP 돌파",
    strategy_rule: "BULL ALLOW, 스퀴즈 응축 시 조건부 허용",
    description: "15분봉 상단 돌파 후 밴드폭 확대, 중심선 상승, 돌파 종가 유지 시 매수 | 중심선 이탈 시 청산",
    min_volume_krw: 5000000000,
    stop_loss_pct: 2.5,
    take_profit_pct: 5.0,
    config: { bb_period: 20, bb_std: 2.0, volume_multiplier: 2.0, order_ratio: 0.3, max_positions: 3 },
  },
  {
    bot_id: "bot_05",
    legacy_ids: ["bot_bollinger_reversal"],
    name: "고변동성 볼린저 밴드 역추세 봇",
    nickname: "볼린저봇-감마",
    strategy_type: "BOLLINGER_REVERSAL",
    strategy_group_code: "REVERSAL_GRID",
    strategy_group: "역추세·그리드",
    strategy_sub_label: "볼린저 역추세",
    strategy_rule: "SIDEWAYS/과매도 반등 ALLOW, 패닉 폭락 BLOCK",
    description: "밴드 하단 반등 후 직전 고점 회복, 확정 양봉의 평균 이상 거래량과 상위 35% 종가 확인",
    min_volume_krw: 8000000000,
    stop_loss_pct: 2.0,
    take_profit_pct: 3.5,
    config: { bb_period: 20, bb_std: 2.0, bb_stddev: 2.0, rsi_threshold: 32, candle_unit: "minutes/15", order_krw: 15000, order_ratio: 0.45, max_positions: 2 },
  },
  {
    bot_id: "bot_06",
    legacy_ids: [],
    name: "다단계 분할 매수 그리드 (Dynamic Grid Reversion)",
    nickname: "그리드봇-엡실론",
    strategy_type: "DYNAMIC_GRID",
    strategy_group_code: "REVERSAL_GRID",
    strategy_group: "역추세·그리드",
    strategy_sub_label: "분할 매수 그리드",
    strategy_rule: "SIDEWAYS 박스권 ALLOW, 급락 쇼크 BLOCK",
    description: "1시간 EMA 정배열 및 15분 확정 양봉 종가 지지 확인 후 최대 3분할 매수 · 분할당 10%, 종목 합산 30% 이내",
    min_volume_krw: 5000000000,
    stop_loss_pct: 9.0,
    take_profit_pct: 2.0,
    config: { rsi_entry: 32, grid_step_1_pct: 3.0, grid_step_2_pct: 6.0, max_splits: 3, order_ratio: 0.45, max_positions: 2 },
  },
  {
    bot_id: "bot_07",
    legacy_ids: [],
    name: "MACD + RSI 골든크로스 (MACD Trend)",
    nickname: "MACD봇-제타",
    strategy_type: "MACD_TREND",
    strategy_group_code: "TREND_SWING",
    strategy_group: "추세·스윙",
    strategy_sub_label: "MACD+RSI 추세",
    strategy_rule: "BULL ALLOW, SIDEWAYS/휩소 BLOCK",
    description: "일봉 20선 > 60선 확인 후 15분 MACD 골든크로스 다음 확정봉의 히스토그램 확대와 EMA20 지지 확인 · 지지 이탈 동반 음전 또는 2봉 연속 음전 청산",
    min_volume_krw: 8000000000,
    stop_loss_pct: 2.5,
    take_profit_pct: 5.0,
    config: { fast_period: 12, slow_period: 26, signal_period: 9, rsi_min: 45, rsi_max: 65, order_ratio: 0.3, max_positions: 3 },
  },
  {
    bot_id: "bot_08",
    legacy_ids: [],
    name: "정배열 20일선 눌림목 스윙 (MA20 Pullback)",
    nickname: "눌림목봇-에타",
    strategy_type: "MA20_PULLBACK",
    strategy_group_code: "TREND_SWING",
    strategy_group: "추세·스윙",
    strategy_sub_label: "20일선 눌림목",
    strategy_rule: "상승 눌림/횡보 반등 ALLOW, 급락 쇼크 BLOCK",
    description: "일봉 또는 4시간봉 20선 지지와 1시간 EMA 정배열, 15분 확정 양봉 종가 지지 확인 | 직전 고점 부근 익절",
    min_volume_krw: 10000000000,
    stop_loss_pct: 3.0,
    take_profit_pct: 6.0,
    config: { pullback_band_pct: 1.5, order_ratio: 0.3, max_positions: 3 },
  },
  {
    bot_id: "bot_09",
    legacy_ids: [],
    name: "거래량 폭발 모멘텀 스캘퍼 (Volume Spike Breakout)",
    nickname: "스파이크봇-세타",
    strategy_type: "VOLUME_SPIKE_BREAKOUT",
    strategy_group_code: "VOLATILITY_BREAKOUT",
    strategy_group: "변동성·돌파",
    strategy_sub_label: "거래량 스캘핑",
    strategy_rule: "BULL ALLOW, 거래량 폭발 시 조건부 허용",
    description: "거래량 급증 양봉이 직전 5봉 평균 거래량의 1.5배 이상이면 종가 +0.5%, 20봉 VWAP +2% 이내 진입 | 고점 대비 -1.5% 트레일링 스탑",
    min_volume_krw: 5000000000,
    stop_loss_pct: 2.0,
    take_profit_pct: 8.0,
    config: { volume_spike_multiplier: 1.5, trailing_stop_pct: 1.5, order_ratio: 0.3, max_positions: 3 },
  },
  {
    bot_id: "bot_10",
    legacy_ids: [],
    name: "잭 켈로그 프라이스액션 (Jack Kellogg Price Action)",
    nickname: "잭 켈로그 프라이스액션",
    strategy_type: "JACK_KELLOGG_PRICE_ACTION",
    strategy_group_code: "REVERSAL_GRID",
    strategy_group: "역추세·그리드",
    strategy_sub_label: "VWAP·LRC 올라운더",
    strategy_rule: "VWAP/회귀 채널 멀티 레짐 ALLOW, 패닉 쇼크 BLOCK",
    description: "4대 핵심 지표(VWAP, 20봉 선형회귀 채널 LRC ±2σ, 거래량 폭발 RVOL, 당일시가/전일고저) 기반 돌파 및 과매도 2분할 반등 매매",
    min_volume_krw: 5000000000,
    stop_loss_pct: 1.4,
    take_profit_pct: 5.0,
    config: {
      rvol_breakout_arena: 1.4,
      rvol_breakout_live: 1.4,
      rvol_dip: 1.3,
      vwap_gap_arena: 2.0,
      vwap_gap_live: 2.0,
      max_vwap_breakout_gap_pct: 4.2,
      min_lrc_tp_pct: 1.1,
      setup_b_stop_loss_pct: 1.3,
      setup_b_scale_in_pct: 0.8,
      trailing_stop_pct: 1.0,
      order_ratio: 0.3,
      max_positions: 3,
    },
  },
];

export const ARENA_BOT_IDS = ARENA_BOT_DEFS.map((d) => d.bot_id);
export const LEGACY_BOT_ID_MAP = {};
const BOT_DEF_BY_ID = new Map();
for (const d of ARENA_BOT_DEFS) {
  BOT_DEF_BY_ID.set(d.bot_id, d);
  for (const lid of d.legacy_ids) LEGACY_BOT_ID_MAP[lid] = d.bot_id;
}

/** [Antigravity-Doc] 구버전 봇 ID(`bot_volatility` 등)를 현행 표준 ID(`bot_01` 등)로 정규화 */
export function normalizeBotId(botId) {
  return LEGACY_BOT_ID_MAP[botId] || botId;
}

/** [Antigravity-Doc] 봇 ID에 해당하는 전략군 코드/배지/룰 메타 정보 조회 */
export function getBotStrategyMeta(botId) {
  const normId = normalizeBotId(botId);
  const def = BOT_DEF_BY_ID.get(normId);
  const groupCode = def?.strategy_group_code || "TREND_SWING";
  const gMeta = STRATEGY_GROUP_META[groupCode] || STRATEGY_GROUP_META.TREND_SWING;
  return {
    strategy_group_code: gMeta.code,
    strategy_group: gMeta.group,
    strategy_group_label: gMeta.label,
    strategy_group_badge: gMeta.badge,
    strategy_champion_badge: gMeta.champion_badge,
    strategy_sub_label: def?.strategy_sub_label || "알고리즘",
    strategy_rule: def?.strategy_rule || "",
  };
}

// ============================================================================
// 4. 순수 알고리즘 전략 함수 (LLM / Regime 필터 비참조)
// ============================================================================
const hold = (reason) => ({ signal: "HOLD", reason });
function supertrendFrame(position) {
  return /^ST240@/.test(position?.setup || "") || /ST240@|4시간봉 SuperTrend|SUPERTREND_4H/.test(position?.buy_reason || "") ? "m240" : "m60";
}

const buy = (reason, extra = {}) => ({ signal: "BUY", reason, ...extra });
const sell = (reason, extra = {}) => ({ signal: "SELL", reason, ...extra });
const pctChange = (a, b) => (b > 0 ? ((a - b) / b) * 100 : 0);
const fmt = (n, d = 2) => Number(n).toFixed(d);
// 100원 미만 저가 코인(PEPE 0.00467원 등)은 정수 내림 시 "0"으로 표시되므로 유효숫자 3자리로 표기
const ko = (n) => {
  const v = Number(n || 0);
  if (!Number.isFinite(v) || v === 0) return "0";
  if (Math.abs(v) >= 100 || Number.isInteger(v)) return Math.floor(v).toLocaleString("ko-KR");
  return v.toLocaleString("ko-KR", { maximumSignificantDigits: 3 });
};

// [Antigravity-Doc] 10대 순수 알고리즘 전략 맵 — LLM/시황 필터 없이 오직 캔들·지표 수식으로만 BUY/SELL/HOLD 판정
const STRATEGIES = {
  // [Antigravity-Doc] bot_01 (변동성 돌파): 목표가 = 당일시가 + 전일레인지 × K, 20일선 상회 & 15분 거래량 급증 & 윗꼬리/이격 필터 통과 시 진입, 익일(09시 KST) 시가 청산
  // bot_01: 변동성 돌파
  bot_01({ price, marketData, ind, held, params, options = {} }) {
    const d = ind.day;
    if (!d) return hold("일봉 데이터 부족");
    if (held.length > 0) {
      const refTime =
        options?.referenceTime ||
        marketData?.referenceTime ||
        ind?.m15?.cur?.candle_date_time_kst ||
        d.curTime ||
        nowKSTString();
      const today = tradingDateKST(refTime);
      if (held.some((p) => tradingDateKST(p.created_at || p.opened_at) < today)) {
        return sell("익일 시가 청산 (1일 보유 만기)");
      }
      return hold("보유 중 (목표 수익/익일 시가 청산 대기)");
    }
    const baseK = Number(params.k_value ?? 0.3);
    if (!(baseK > 0 && baseK <= 1)) return hold("K 설정 범위 확인");
    const k = Number(Math.min(1,Math.max(0.01,baseK + ((d.noise ?? 0.5)-0.5)*0.2)).toFixed(3));
    if (!(d.prevHigh > d.prevLow)) return hold("전일 변동폭 0 (목표가 산출 불가)");
    const target = d.todayOpen + (d.prevHigh - d.prevLow) * k;
    const volMult = Number(params.volume_multiplier ?? 1.2);
    // 데이터 부족 시 통과하지 않는다 (이전: m15 없음 -> volOk=true, ma20 없음 -> trendOk=true).
    const volOk = ind.m15 ? ind.m15.volSurge5 >= volMult : false;
    const trendOk = d.ma20 !== null && d.ma20 !== undefined ? price >= d.ma20 : false;
    if (price >= target && price > d.todayOpen && trendOk && volOk) {
      // 윗꼬리 및 이격도 과열 필터 검사
      const m = ind.m15;
      if (!m.closedBullish || !(m.closed?.trade_price >= target) || price < m.closed.opening_price)
        return hold("15분 확정 양봉 돌파 및 지지 대기");
      const closedFilter = checkUpperWickAndOverextension(m.closed, m.closed.trade_price, m.ema20 || d.ma20, m.vwap);
      if (!closedFilter.ok) return hold(closedFilter.reason);
      const filter = checkUpperWickAndOverextension(ind.m15?.cur || ind.m15?.closed, price, ind.m15?.ema20 || d.ma20, ind.m15?.vwap);
      if (!filter.ok) return hold(filter.reason);
      return buy(`변동성 돌파(K=${k}) 목표가 ${ko(target)} 돌파 · 20MA 상회 · 거래량 증가`);
    }
    return hold(`돌파목표 ${ko(target)} 대기 (현재 ${ko(price)})`);
  },

  // [Antigravity-Doc] bot_02 (SuperTrend + ATR 트레일링): 1h/4h SuperTrend 최근 상승 전환 + 거래량 1.4배 이상 돌파 진입, 고점 - 2.5×ATR(14) 이탈 시 청산
  // bot_02: SuperTrend + ATR 트레일링
  bot_02({ price, ind, held, params, options = {} }) {
    const mult = Number(params.atr_multiplier ?? 2.5);
    const volMult = Number(params.volume_multiplier ?? 1.5); // 단일 원천: ARENA 시드 volume_multiplier=1.5
    if (held.length > 0) {
      const frame = ind[supertrendFrame(held[0])];
      const atr = frame?.closedAtr ?? frame?.atr14;
      const peak = Math.max(Number(options.peakPrice || 0), price);
      if (atr && peak > 0 && price <= peak - mult * atr) {
        return sell(`ATR 트레일링 스탑 (고점 ${ko(peak)} - ${mult}×ATR)`);
      }
      return hold("보유 중 (ATR 트레일링 감시)");
    }
    for (const minutes of [60, 240]) {
      const frame = ind["m" + minutes];
      const st = frame?.supertrend;
      const candle = frame?.closed;
      if (!st?.isUp || !st.flipTime || !Number.isInteger(st.flipUpBarsAgo) ||
          st.flipUpBarsAgo < 0 || st.flipUpBarsAgo > (minutes === 60 ? 3 : 2)) continue;
      // A new flip needs its own volume and a breakout above the prior high.
      const fresh = st.flipUpBarsAgo === 0;
      const volume = fresh ? frame.currentVolRatio : frame.lastClosedVolRatio;
      if (!(Number.isFinite(frame.closedAtr) && frame.closedAtr > 0 && volume >= volMult && price > st.lastLine)) continue;
      if (fresh ? !(price > candle?.high_price) :
          !(candle?.trade_price > candle?.opening_price && price >= candle.opening_price &&
            price <= Number(candle.trade_price) + frame.closedAtr)) continue;
      // Budget 0.6% of capital at two ATRs plus 0.25% modeled round-trip costs.
      const riskPct = Math.max(1, 200 * frame.closedAtr / price) + 0.25;
      const ratio = Math.min(normalizedOrderRatio(params), 0.6 / riskPct);
      const setup = `ST${minutes}@${st.flipTime}`;
      return buy(`${minutes/60}시간봉 SuperTrend 상승 전환 · 거래량 ${fmt(volume,1)}배 · ${setup}`,
        {setup, order_ratio:ratio});
    }
    return hold("SuperTrend 상승 전환 + 거래량 돌파 대기");
  },

  // [Antigravity-Doc] bot_03 (듀얼 모멘텀): 7일 상대 모멘텀 상위 top_n & 절대 모멘텀 ≥ +1.5% & 윗꼬리 필터 통과 시 진입, 7일 모멘텀 음전(<0%) 시 청산
  // bot_03: 듀얼 모멘텀
  bot_03({ price, ind, held, params, options = {} }) {
    const info = options.momentumRank?.[options.market];
    if (!info) return hold("모멘텀 순위 산출 대기");
    const absTh = Number(params.abs_momentum_threshold_pct ?? 1.5); // 단일 원천: ARENA 시드 1.5% (폴백 1.2% 불일치 수정)
    const topN = Number(params.top_n ?? 2);
    if (held.length > 0) {
      if (info.momPct < 0) return sell(`모멘텀 이탈 (${Number(params.lookback_days || 8)-1}일 ${fmt(info.momPct)}%)`);
      return hold(`보유 중 (${Number(params.lookback_days || 8)-1}일 모멘텀 ${fmt(info.momPct)}% / ${info.rank}위)`);
    }
    if (info.rank <= topN && info.momPct >= absTh) {
      const m15 = ind?.m15 || options.indicators?.m15;
      const curPrice = Number(price || options.currentPrice || options.price || 0);
      if (m15 && curPrice > 0) {
        const filter = checkUpperWickAndOverextension(m15.cur || m15.closed, curPrice, m15.ema20, m15.vwap);
        if (!filter.ok) return hold(filter.reason);
      }
      const closes = ind?.m240?.closes;
      const last = closes?.at(-2), prev = closes?.at(-3);
      if (!(prev > 0 && last > prev && curPrice >= last))
        return hold("4시간 확정봉 상승 및 종가 유지 대기");
      const {ma20, ma60} = ind.m240;
      if (!(ma60 > 0 && ma20 > ma60 && curPrice >= ma20))
        return hold("4시간 20선이 60선 위에 있고 현재가가 20선 이상일 때 진입");
      const ratio = Math.min(momentumMaxRatio, normalizedOrderRatio(params));
      return buy(`듀얼 모멘텀 ${info.rank}위 (${Number(params.lookback_days || 8)-1}일 +${fmt(info.momPct)}% ≥ +${absTh}%)`, { order_ratio: ratio });
    }
    return hold(`${Number(params.lookback_days || 8)-1}일 모멘텀 ${info.rank}위 (${fmt(info.momPct)}%)`);
  },

  // [Antigravity-Doc] bot_04 (BB 스퀴즈 VCP 돌파): 15m 밴드폭 20봉 최저 응축(≤1.1배) 후 거래량 급증 + 상단 돌파 진입, 중심선 하향 이탈 청산
  // bot_04: 볼린저 스퀴즈 돌파
  bot_04({ price, ind, held, params }) {
    const m = ind.m15;
    if (!m || !m.bb) return hold("15분봉 데이터 부족");
    if (held.length > 0) {
      if (price < m.bb.mid) return sell("볼린저 중심선 이탈 청산");
      return hold("보유 중 (중심선 이탈 감시)");
    }
    const bw = m.bandwidthSeries.slice(0,-2).filter((v) => v !== null);
    if (bw.length < 22) return hold("밴드폭 시계열 부족");
    // 돌파 직전 응축 구간만 사용한다.
    const recent6Min = Math.min(...bw.slice(-7));
    const min20 = Math.min(...bw.slice(-22));
    const squeezed = recent6Min <= min20 * 1.1;
    const volMult = Number(params.volume_multiplier ?? 2.0); // 단일 원천: ARENA 시드 volume_multiplier=2.0 (폴백 1.4 불일치 수정)
    const volRatio = m.closedVolRatio;
    if (squeezed && m.closedBullish && volRatio >= volMult && m.closedBand && m.priorBand &&
        m.closes.at(-3) <= m.priorBand.upper && m.closed.trade_price > m.closedBand.upper && price > m.closedBand.upper) {
      const filter = checkUpperWickAndOverextension(m.closed, price, m.closedBand.mid, m.vwap);
      if (!filter.ok) return hold(filter.reason);
      if (!(m.closedBand.bandwidth > m.priorBand.bandwidth &&
            m.closedBand.mid > m.priorBand.mid && price >= m.closed.trade_price))
        return hold("밴드폭 확장·중심선 상승·돌파 종가 유지 대기");
      if (!(m.closed.trade_price > m.priorHigh20 && m.closedAtr >= price * 0.005))
        return hold("스퀴즈 20봉 전고점 돌파 및 확정 ATR 0.5% 이상 대기");
      return buy(`BB 스퀴즈(밴드폭 ${fmt(recent6Min * 100)}%) 후 거래량 ${fmt(volRatio, 1)}배 상단 돌파`);
    }
    return hold(`스퀴즈 ${squeezed ? "형성" : "미형성"} / 상단 ${ko(m.bb.upper)}`);
  },

  // [Antigravity-Doc] bot_05 (볼린저 역추세 반등): 1h 급락 패닉 차단 + BTC 투매 칼날 회피 + 15m 직전 2봉 저가 BB 하단 터치 + 양봉 복귀 + RSI 반등 및 직전 고점 회복, 보유 중 BB 중심선 도달(+1.2% 이상) 시 회귀 익절
  // bot_05: 볼린저 역추세 반등
  bot_05({ price, ind, held, params, options = {} }) {
    const m = ind.m15;
    if (!m || !m.bb) return hold("15분봉 데이터 부족");
    if (held.length > 0) {
      const totalCost = held.reduce((acc, p) => acc + Number(p.buy_amount || Number(p.volume || 0) * Number(p.avg_buy_price || 0)), 0);
      const totalVol = held.reduce((acc, p) => acc + Number(p.volume || 0), 0);
      const avgBuyPrice = totalVol > 0 ? totalCost / totalVol : Number(held[0].avg_buy_price || 0);
      const pnlPct = avgBuyPrice > 0 ? pctChange(price, avgBuyPrice) : 0;
      if (price >= m.bb.mid && pnlPct >= 1.2) {
        return sell(`볼린저 중심선 회귀 익절 (+${fmt(pnlPct)}%)`);
      }
      return hold("보유 중 (BB 중심선/+3.5% 익절 · ATR 손절 감시)");
    }
    const h = ind.m60;
    if (h && ((Number.isFinite(h.rsi) && h.rsi < 25) || (h.ema20 > 0 && pctChange(price, h.ema20) < -4.0))) {
      return hold(`1시간봉 급락 패닉 차단 (1h RSI ${fmt(h.rsi ?? 0, 1)}, EMA20 이격 ${fmt(h.ema20 > 0 ? pctChange(price, h.ema20) : 0)}%)`);
    }
    const rsiTh = Number(params.rsi_threshold ?? 32);
    const rsi = m.closedRsi;
    if (!m.closedBand || rsi?.length !== 3 || !rsi.every(Number.isFinite)) return hold("확정봉 지표 대기");
    if (options.btcContext?.isWaterfallDump) return hold("[BTC 급락 칼날 회피] " + options.btcContext.reason);
    if (!m.closedTouch || !m.closedBullish || !(m.closed.trade_price > m.closedBand.lower && price > m.closedBand.lower))
      return hold("확정 양봉의 BB 하단 복귀 대기");
    if (Math.min(...rsi) > rsiTh || rsi[2] <= rsi[1]) return hold("확정봉 RSI 과매도 후 상승 전환 대기");
    if (!(h?.closedEma20 > 0 && h.closedEma60 > 0 && h.closes?.length >= 61 && m.priorBand))
      return hold("1시간 확정봉 추세 데이터 대기");
    if (h.closedEma20 < h.closedEma60 && h.closes.at(-2) < h.closedEma20 &&
        m.closedBand.lower < m.priorBand.lower)
      return hold("1시간 하락 추세와 BB 하단 동반 하락");
    if (!(Math.min(price,m.closed.trade_price) > m.priorHigh))
      return hold("반등 후 직전 봉 고점 회복 대기");
    if (!(m.closedAtr > 0 && m.closedVolRatio >= 1))
      return hold("반등 확정봉 평균 거래량 및 ATR 확인 대기");
    const bounce = checkUpperWickAndOverextension(m.closed, price);
    if (!bounce.ok) return hold(bounce.reason);
    return buy(`BB 하단 확정 양봉 복귀 · RSI ${fmt(rsi[1],1)} → ${fmt(rsi[2],1)}`);
  },

  // [Antigravity-Doc] bot_06 (다단계 분할 그리드): 1h 급락 패닉 차단 + RSI ≤ 32 & BB 하단 부근 1차 진입 후 -3.0%/-6.0% 하락 시 최대 3차 분할 매수, 개별 포지션 +2.0% 개별 익절
  // bot_06: 다단계 분할 매수 그리드
  bot_06({ price, ind, held, params, options }) {
    const m = ind.m15;
    const aggregateStop = gridStop(held, price, params, options.execution);
    if (aggregateStop) return sell(aggregateStop,{ sellPositionIds:held.map(p=>p.id) });
    const h = ind.m60;
    const panic = options.btcContext?.isWaterfallDump || (h && (
      (Number.isFinite(h.rsi) && h.rsi < 25) || (h.ema20>0 && pctChange(price,h.ema20)<-4.5) ||
      (h.ema20>0 && h.ema60>h.ema20 && price<h.ema20)));
    const tp = Number(params.take_profit_pct ?? 2.0);
    const maxSplits = Math.min(3, Math.max(1, Number(params.max_splits ?? 3)));
    const rawRatio = Number(params.order_ratio ?? 0.45);
    const normRatio = Math.min(1, rawRatio > 1 ? rawRatio / 100 : (rawRatio > 0 ? rawRatio : 0.45));
    const splitOrderRatio = Math.min(gridLegRatio, normRatio / maxSplits);
    if (held.length > 0) {
      const winners = held.filter((p) => pctChange(price, Number(p.avg_buy_price)) >= tp);
      if (winners.length > 0) {
        return sell(`그리드 개별 익절 (+${tp}% 도달 ${winners.length}건)`, { sellPositionIds: winners.map((p) => p.id) });
      }
      if (panic || (options.btcContext && (!h || !Number.isFinite(h.rsi) || !(h.ema20>0))))
        return hold("그리드 추가 매수 보류 · 급락/하락 추세 또는 데이터 부족");
      const legs = options.cycleCount ?? held.length;
      if (legs < maxSplits) {
        if (!gridAddSafe(held,price,params,options.execution))
          return hold("그리드 추가 매수 보류 · 합산 손절까지 여유 0.5%p 이하 또는 원가 누락");
        if (!m?.closedBullish || !(price >= m.closed.trade_price))
          return hold("그리드 추가 매수 보류 · 확정 양봉과 종가 유지 대기");
        // 분할 기준은 최초 진입가가 아니라 '직전 분할' 평단가다.
        // 이전에는 1차 가격 기준으로 -3%/-6%를 재서, 2차 진입 후 3차 기준이 안 맞았다.
        const sortedHeld = held.slice().sort((a, b) => a.id - b.id);
        const ref = Number(sortedHeld[sortedHeld.length - 1].avg_buy_price);
        const drop = -pctChange(price, ref);
        const step1 = Number(params.grid_step_1_pct ?? 3.0);
        const step2 = Number(params.grid_step_2_pct ?? 6.0);
        const step2Delta = step2 > step1 ? step2 - step1 : step1;
        if (legs === 1 && drop >= step1) {
          return buy(`그리드 2차 분할 매수 (직전 분할 대비 -${fmt(drop)}%)`, { splitIndex: 2, order_ratio: splitOrderRatio });
        }
        if (legs === 2 && drop >= step2Delta) {
          // 직전 분할 대비 step2 - step1 (기본 3%, 누적 약 -6%)에서 3차 분할
          return buy(`그리드 3차 분할 매수 (직전 분할 대비 -${fmt(drop)}%)`, { splitIndex: 3, order_ratio: splitOrderRatio });
        }
      }
      return hold(`그리드 보유 ${held.length}분할`);
    }
    if (!m || !m.bb) return hold("15분봉 데이터 부족");
    if (panic) {
      return hold(`1시간봉 급락 패닉 그리드 진입 차단 (1h RSI ${fmt(h?.rsi ?? 0, 1)})`);
    }
    const rsiEntry = Number(params.rsi_entry ?? 32);
    if (!(h?.closedEma20 >= h?.closedEma60 && h?.closedEma60 > 0 && price >= m.closed?.low_price))
      return hold("그리드 1차 보류 · 1시간 EMA 정배열과 직전 저점 지지 대기");
    if (Number.isFinite(m.rsi) && m.rsi <= rsiEntry && price <= m.bb.lower * 1.005) {
      if (!m.closedBullish || !(price >= m.closed.trade_price))
        return hold("그리드 1차 보류 · 15분 확정 양봉과 종가 유지 대기");
      return buy(`단기 과매도 그리드 1차 진입 (RSI ${fmt(m.rsi, 1)} ≤ ${rsiEntry}, BB 하단 부근)`, {
        splitIndex: 1,
        order_ratio: splitOrderRatio,
      });
    }
    return hold(`과매도 대기 (RSI ${fmt(m.rsi, 1)} / 기준 ≤ ${rsiEntry})`);
  },

  // 15분 골든크로스 다음 확정봉의 히스토그램 확대를 확인한다. 지지선 위의 일시적 음전은 한 봉 더 관찰한다.
  // bot_07: MACD + RSI 골든크로스
  bot_07({ price, ind, held, params }) {
    const m = ind.m15;
    const h = ind.m60;
    if (!m || !m.macdSeries || !h) return hold("15분/60분봉 데이터 부족");
    const { macd, signal } = m.macdSeries;
    const j = macd.length - 2;
    if (j < 1 || ![macd[j-1], signal[j-1], macd[j], signal[j]].every(Number.isFinite)) return hold("MACD 확정봉 부족");
    if (held.length > 0) {
      // A single negative histogram above support is provisional. Recheck even after a missed cross.
      if (macd[j] < signal[j]) {
        if (m.closed?.trade_price < m.closedEma20 || m.closed?.trade_price < h.closedEma20)
          return sell("MACD 음전 및 확정봉 EMA20 지지 이탈");
        if (macd[j-1] < signal[j-1]) return sell("MACD 2봉 연속 음전 청산");
      }
      if ([m.closedEma20,m.closedEma60].every(Number.isFinite) && m.closedEma20 < m.closedEma60)
        return sell("15분 확정봉 EMA 정배열 붕괴 청산");
      return hold("보유 중 (MACD/EMA 감시)");
    }
    const aligned = [m.closedEma20,m.closedEma60,h.closedEma20,h.closedEma60].every(Number.isFinite) &&
      m.closedEma20 > m.closedEma60 && h.closedEma20 > h.closedEma60;
    const aboveHtfEma20 = price >= h.closedEma20;
    if (!(j >= 2 && m.closed?.trade_price >= m.closedEma20 && price >= m.closedEma20))
      return hold("MACD 확정봉 EMA20 회복 및 지지 대기");
    // 미완성 봉은 이미 무효화된 진입을 거르는 용도로만 사용한다.
    const prior = macd[j-1] - signal[j-1];
    const crossUp = [macd[j-2],signal[j-2],macd[j+1],signal[j+1]].every(Number.isFinite) &&
      macd[j-2] <= signal[j-2] && prior > 0 && macd[j]-signal[j] > prior && macd[j+1] > signal[j+1];
    const volOk = m.closedVolRatio >= 1.05;
    const rsi = m.closedRsi?.at(-1);
    const rsiMin = Number(params.rsi_min ?? 45);
    const rsiMax = Number(params.rsi_max ?? 65);
    if (aligned && aboveHtfEma20 && crossUp && volOk && Number.isFinite(rsi) && rsi >= rsiMin && rsi <= rsiMax) {
      if (!(ind.day?.ma60 > 0 && ind.day.ma20 > ind.day.ma60))
        return hold("일봉 20선이 60선 위에 있을 때 진입");
      return buy(`EMA(20>60) 정배열 · 1h지지 · MACD 골든크로스(확대) · RSI ${fmt(rsi, 1)}`);
    }
    return hold(`정배열 ${aligned ? "O" : "X"} / 골든크로스 ${crossUp ? "O" : "X"} / 거래량 ${volOk ? "O" : "X"} / RSI ${fmt(rsi, 1)}`);
  },

  // [Antigravity-Doc] bot_08 (20일선 눌림목 스윙): 동일 주기 상승 추세와 20선 지지 + 거래량 진정 및 확정 양봉 반등 + 직전고점 상승여력(≥1.2%) 확인 시 진입
  // bot_08: 정배열 20일선 눌림목
  bot_08({ price, ind, held, params }) {
    const d = ind.day;
    const h4 = ind.m240;
    if (!d || !h4 || d.ma60 === null || h4.ma60 === null) return hold("일봉/4시간봉 데이터 부족");
    const minTpPct = Number(params.min_tp_pct ?? 1.2);
    const targetHighPrice = d.recentHigh20 ? d.recentHigh20 * 0.995 : 0;
    if (held.length > 0) {
      const totalCost = held.reduce((acc, p) => acc + Number(p.buy_amount || Number(p.volume || 0) * Number(p.avg_buy_price || 0)), 0);
      const totalVol = held.reduce((acc, p) => acc + Number(p.volume || 0), 0);
      const avgBuyPrice = totalVol > 0 ? totalCost / totalVol : Number(held[0].avg_buy_price || 0);
      const pnlPct = avgBuyPrice > 0 ? pctChange(price, avgBuyPrice) : 0;
      if (targetHighPrice > 0 && price >= targetHighPrice && pnlPct >= minTpPct) {
        return sell(`직전 고점 부근 익절 (+${fmt(pnlPct)}%)`);
      }
      return hold("보유 중 (직전 고점 익절 대기)");
    }
    const band = Number(params.pullback_band_pct ?? 1.5);
    const rebound = (frame, requireFast) => {
      const c = frame.closed;
      if (!c || !(frame.ma20 > frame.ma60 && frame.ma60 > 0) || (requireFast && !(frame.ma5 > frame.ma20))) return false;
      return c.trade_price > c.opening_price && c.trade_price >= frame.ma20 &&
        Math.abs(pctChange(c.low_price,frame.ma20)) <= band &&
        price >= frame.ma20 && pctChange(price,frame.ma20) <= band;
    };
    const dayBounce = rebound(d,false);
    const h4Bounce = rebound(h4,true);
    const roomToTargetPct = targetHighPrice > 0 && price > 0 ? ((targetHighPrice - price) / price) * 100 : null;
    const hasUpsideRoom = targetHighPrice > 0 && price < targetHighPrice && roomToTargetPct !== null && roomToTargetPct >= minTpPct;
    const hourly = ind.m60;
    const recent = ind.m15;
    if (!(hourly?.closedEma60 > 0 && hourly.closedEma20 > hourly.closedEma60 &&
          recent?.closedBullish && price >= recent.closed?.trade_price))
      return hold("눌림목 1시간 EMA 정배열과 15분 확정 양봉 종가 지지 대기");
    if ((dayBounce || h4Bounce) && h4.ma20 >= h4.ma60 * 0.985 && h4.lastClosedVolRatio < 1.25 && hasUpsideRoom)
      return buy(`${dayBounce ? "일봉" : "4시간봉"} 상승 추세 · 20선 지지 및 확정 양봉 반등`);
    return hold("동일 주기 상승 추세·20선 지지·확정 양봉 및 목표가 여유 대기");
  },

  // [Antigravity-Doc] bot_09 (거래량 폭발 스캘퍼): 15m 확정 양봉 거래량 20봉 설정 배수 및 5봉 평균 1.5배 이상 + 추격 상한(+0.5%) & 윗꼬리 필터 통과 시 진입, 최고가 대비 -1.5% 트레일링 청산
  // bot_09: 거래량 폭발 모멘텀 스캘퍼
  bot_09({ price, ind, held, params, options = {} }) {
    const trailPct = Number(params.trailing_stop_pct ?? 1.5);
    if (held.length > 0) {
      const totalCost = held.reduce((acc, p) => acc + Number(p.buy_amount || Number(p.volume || 0) * Number(p.avg_buy_price || 0)), 0);
      const totalVol = held.reduce((acc, p) => acc + Number(p.volume || 0), 0);
      const avgBuyPrice = totalVol > 0 ? totalCost / totalVol : Number(held[0].avg_buy_price || 0);
      const peak = Math.max(Number(options.peakPrice || 0), price);
      const peakPnl = avgBuyPrice > 0 ? pctChange(peak, avgBuyPrice) : 0;
      const stop = peak * (1 - trailPct / 100);
      if (avgBuyPrice > 0 && trailPct > 0 && peakPnl >= 1.4 && stop >= avgBuyPrice * 1.0055 && price <= stop) {
        return sell(`고점 대비 -${trailPct}% 트레일링 스탑 (최고 +${fmt(peakPnl)}%)`);
      }
      return hold("보유 중 (트레일링 스탑 감시)");
    }
    const m = ind.m15;
    if (!m) return hold("15분봉 데이터 부족");
    const spike = Number(params.volume_spike_multiplier ?? 1.5); // 단일 원천: ARENA 시드 volume_spike_multiplier=1.5 (폴백 1.4 / README 2.5배 불일치 수정)
    const closedClose = Number(m.closed.trade_price);
    if (m.closedVolRatio >= spike && m.closedBullish && price >= closedClose) {
      const filter = checkUpperWickAndOverextension(m.closed, price, m.ema20, m.vwap);
      if (!filter.ok) return hold(filter.reason);
      if (price > closedClose*1.005 || !(m.closedVwap20>0 && price <= m.closedVwap20*1.02))
        return hold("거래량 급등 후 추격 제한 (종가 +0.5%·20봉 VWAP +2%)");
      if (!(m.volSurge5 >= 1.5))
        return hold("5봉 평균 대비 거래량 1.5배 대기");
      if (!(closedClose > m.priorHigh && m.closedAtr >= price * 0.005 && price <= closedClose + 0.5 * m.closedAtr))
        return hold("급등봉 직전 고점 돌파·확정 ATR 0.5% 이상 및 종가 +0.5 ATR 이내 대기");
      return buy(`15분봉 거래량 ${fmt(m.closedVolRatio, 1)}배 폭발 양봉 마감`);
    }
    return hold(`거래량 ${fmt(m.closedVolRatio, 1)}배 (기준 ${spike}배)`);
  },

  // [Antigravity-Doc] bot_10 (Jack Kellogg 프라이스액션): VWAP/LRC(±2σ)/RVOL/기준선 기반 Setup A(추세 돌파 1분할) & Setup B(과매도 반등 2분할) 멀티 레짐 전략
  // bot_10: 잭 켈로그(Jack Kellogg) 프라이스 액션 & VWAP/선형회귀 모멘텀
  bot_10({ price, ind, held, params, options = {} }) {
    const k = ind.kellogg || ind.m15?.kellogg;
    if (!k || !k.lrc || !k.vwap) return hold("잭 켈로그 4대 지표(VWAP/LRC) 데이터 산출 대기");

    const isLive = Boolean(options.isLive);
    const rawRvolBreakout = (isLive ? params.rvol_breakout_live : params.rvol_breakout_arena) ?? params.rvol_breakout;
    const rvolBreakoutTh = Number.isFinite(Number(rawRvolBreakout))
      ? Number(rawRvolBreakout)
      : 1.4;
    const rvolDipTh = Number.isFinite(Number(params.rvol_dip)) ? Number(params.rvol_dip) : 1.3;
    const rawDipGap = (isLive ? params.vwap_gap_live : params.vwap_gap_arena) ?? params.vwap_gap;
    const dipGapTh = Number.isFinite(Number(rawDipGap))
      ? -Math.abs(Number(rawDipGap))
      : -2.0;
    const trailingPct = Number.isFinite(Number(params.trailing_stop_pct)) ? Number(params.trailing_stop_pct) : 1.0;
    const minLrcTpPct = Number.isFinite(Number(params.min_lrc_tp_pct)) ? Number(params.min_lrc_tp_pct) : 1.1;
    const setupBStopLossPct = Number.isFinite(Number(params.setup_b_stop_loss_pct))
      ? Math.abs(Number(params.setup_b_stop_loss_pct))
      : 1.3;
    const setupBScaleInPct = Number.isFinite(Number(params.setup_b_scale_in_pct))
      ? Math.abs(Number(params.setup_b_scale_in_pct))
      : 0.8;
    const normRegime = String(options.marketRegime || "").trim().toUpperCase();
    const isShockRegime = normRegime === "HIGH_VOLATILITY_SHOCK";

    // ==========================================
    // 1. 보유 포지션 매도 / 익절 / 손절 평가
    // ==========================================
    if (held.length > 0) {
      const totalCost = held.reduce((acc, p) => acc + Number(p.buy_amount || Number(p.volume) * Number(p.avg_buy_price)), 0);
      const totalVol = held.reduce((acc, p) => acc + Number(p.volume), 0);
      const avgBuyPrice = totalVol > 0 ? totalCost / totalVol : Number(held[0].avg_buy_price);
      const totalPnlPct = pctChange(price, avgBuyPrice);
      const estimated = estimatedLossPct(held, price, options.execution);
      const lossPct = Math.max(-totalPnlPct, Number.isFinite(estimated) ? estimated : -totalPnlPct);

      // Setup 판별은 저장된 setup 필드("A"/"B")를 1순위로 본다.
      // 이전에는 buy_reason 문자열("돌파"/"반등")과 가격 위치 추론에만 의존해
      // 레거시·빈 buy_reason 포지션이 오분류됐다 (돌파 포지션이 VWAP 아래로
      // 내려오면 반등으로 바뀌어 Setup A 손절이 안 걸렸다).
      // setup 필드가 없으면 buy_reason, 그 다음에만 가격 위치를 본다.
      // 단, 가격 위치만으로는 판별하지 않는다: setup 정보가 전혀 없으면
      // 양쪽 손절 중 더 보수적인 쪽(Setup B -1.3% / 전일 저가 이탈)을 적용한다.
      const setupOf = (p) => String(p?.setup || p?.setup_type || "").trim().toUpperCase();
      const hasExplicitBreakout = held.some((p) => setupOf(p) === "A" || String(p.buy_reason || "").includes("돌파") || String(p.buy_reason || "").includes("Setup A"));
      const hasExplicitDip = held.some((p) => setupOf(p) === "B" || String(p.buy_reason || "").includes("반등") || String(p.buy_reason || "").includes("Setup B"));
      const hasNoSetupInfo = !hasExplicitBreakout && !hasExplicitDip;
      const isBreakout = hasExplicitBreakout;
      const isDip = hasExplicitDip || hasNoSetupInfo;

      // (1) 기계적 기준선 손절 (Key Level Hard Stop — 손익비 개선: Setup A -1.4%, Setup B -1.3%)
      if (isBreakout) {
        const brokeBelowKeyLevels =
          k.today_open > 0 &&
          k.vwap > 0 &&
          avgBuyPrice >= k.today_open &&
          avgBuyPrice >= k.vwap &&
          price < k.today_open * 0.995 &&
          price < k.vwap * 0.995 &&
          totalPnlPct <= -0.8;
        if (brokeBelowKeyLevels || lossPct >= 1.4) {
          return sell(`[Setup A 손절] 당일시가(${ko(k.today_open)}) 및 VWAP(${ko(k.vwap)}) 동시 이탈 또는 -1.4% 한도 (예상 손실 ${fmt(lossPct)}%)`);
        }
      }

      if (isDip) {
        const brokePrevLow =
          k.prev_low > 0 &&
          avgBuyPrice >= k.prev_low * 1.005 &&
          price < k.prev_low * 0.995 &&
          totalPnlPct <= -1.0;
        if (brokePrevLow) {
          return sell(`[Setup B 손절] 전일 저가(${ko(k.prev_low)}) 하향 이탈 손절 (수익률 ${fmt(totalPnlPct)}%)`);
        }
        if (lossPct >= setupBStopLossPct) {
          return sell(`[Setup B 손절] 비용 반영 -${fmt(setupBStopLossPct, 1)}% 한도 (예상 손실 ${fmt(lossPct)}%)`);
        }
      }

      // setup 정보가 전혀 없는 포지션은 isDip=true로 처리해 위 Setup B 손절이
      // 적용되므로, 이전의 도달 불가(!breakout && !dip) 분기는 제거했다.

      // (2) 선형 회귀 채널 익절 (Take Profit) — 업비트 왕복 수수료(0.1%)·슬리피지를 상회하는 최소 +1.1% 이상 순수익 구간에서만 익절
      if (price >= k.lrc.upper && totalPnlPct >= minLrcTpPct) {
        return sell(`[LRC 상단 익절] +2σ 채널 상단(${ko(k.lrc.upper)}) 도달 전량 익절 (수익률 +${fmt(totalPnlPct)}%)`);
      }
      if (isDip && price >= k.lrc.mid && totalPnlPct >= minLrcTpPct) {
        return sell(`[LRC 중심선 회귀 익절] LRC 중심선(${ko(k.lrc.mid)}) 도달 익절 (수익률 +${fmt(totalPnlPct)}%)`);
      }

      // (3) 대량 거래량 폭발 + 윗꼬리 음봉 (Volume Climax Exhaustion) 청산
      const cur = k.cur;
      const isBearishUpperWick = Number(cur.trade_price) < Number(cur.opening_price) &&
        (Number(cur.high_price) - Number(cur.opening_price)) > Math.abs(Number(cur.opening_price) - Number(cur.trade_price)) * 0.5;
      if (totalPnlPct >= 1.0 && k.rvol >= 2.5 && isBearishUpperWick) {
        return sell(`[거래량 클라이맥스 엑시트] RVOL ${fmt(k.rvol, 1)}배 윗꼬리 음봉 출현 익절 (수익률 +${fmt(totalPnlPct)}%)`);
      }

      // (4) 최고가 대비 -1.0% 트레일링 스탑 (최고 +1.5% 도달 후 수익 반납 방지)
      const peak = Math.max(Number(options.peakPrice || 0), price);
      const peakPnl = pctChange(peak, avgBuyPrice);
      if (peakPnl >= 1.5 && price <= peak * (1 - trailingPct / 100)) {
        return sell(`[트레일링 스탑] 고점 대비 -${trailingPct}% 반락 익절 (수익률 ${totalPnlPct >= 0 ? "+" : ""}${fmt(totalPnlPct)}%)`);
      }

      // (5) Setup B 2차 분할 매수 (Scaling-In): 충격장(HIGH_VOLATILITY_SHOCK) 또는 BTC 급락 투매 중에는 추가 물타기 차단, 평시 -0.8%~-1.3% 전일 저가 지지 반등 시 분할 매수
      if (isDip && held.length === 1 && !isShockRegime) {
        const firstBuyPrice = Number(held[0].avg_buy_price);
        const dropPct = pctChange(price, firstBuyPrice);
        const hasRebound = k.curBullish && price > Number(k.closed.trade_price);
        if (dropPct <= -setupBScaleInPct && lossPct < setupBStopLossPct - 0.15 && hasRebound && (k.prev_low === 0 || price >= k.prev_low)) {
          if (options?.btcContext?.isWaterfallDump) {
            return hold(`[Setup B 2차 보류 · BTC 급락 칼날 회피] ${options.btcContext.reason}`);
          }
          return buy(`[Setup B 2차 분할 매수] 1차 진입가 대비 ${fmt(dropPct)}% 추가 하락 지지 반등 분할 매수 (Scaling-In)`, {
            setup: "B",
            splitIndex: 2,
            order_ratio: 0.15,
          });
        }
      }

      return hold(`잭 켈로그 포지션 감시 중 (수익률 ${fmt(totalPnlPct)}%, LRC ${ko(k.lrc.lower)} ~ ${ko(k.lrc.upper)})`);
    }

    // ==========================================
    // 2. 신규 매수 진입 평가 (Setup A & Setup B)
    // ==========================================
    const maxBreakoutVwapGapPct = Number.isFinite(Number(params.max_vwap_breakout_gap_pct))
      ? Math.abs(Number(params.max_vwap_breakout_gap_pct))
      : 4.2;
    const isBearOnlyRegime = normRegime === "BEAR";
    const isBearOrShockRegime = isBearOnlyRegime || isShockRegime;
    const isHtfBearish = options.enforceMtf !== false && Boolean(ind?.mtf?.htfStronglyBearish);
    const allowSetupA = !isBearOrShockRegime && !isHtfBearish;
    let setupABlockReason = "";

    // Setup A [Breakout Long - 추세 돌파 진입 (약세장/충격장/상위타임프레임 하락추세 및 VWAP 과열·윗꼬리 가짜돌파 차단)]
    const roomToUpperPct = price > 0 ? ((k.lrc.upper - price) / price) * 100 : 0;
    const setupA_trend = (k.today_open > 0 ? price > k.today_open : true) && price > k.vwap;
    const setupA_slope = k.lrc.slope > 0 && price < k.lrc.upper && roomToUpperPct >= minLrcTpPct;
    const setupA_break = (k.recent_high_20 > 0 && price > k.recent_high_20) ||
                         (k.prev_high > 0 && price > k.prev_high);
    const setupA_vol = k.curBullish && k.curRvol >= rvolBreakoutTh;

    if (setupA_trend && setupA_slope && setupA_break && setupA_vol) {
      const vwapGapPct = k.vwap > 0 ? ((price - k.vwap) / k.vwap) * 100 : Number(k.vwap_disparity_pct || 0);
      const wickFilter = checkUpperWickAndOverextension(k.cur || k.closed, price, ind.m15?.ema20 || null, k.vwap);
      if (!allowSetupA) {
        setupABlockReason = isShockRegime
          ? `[Setup A 보류] 충격장(HIGH_VOLATILITY_SHOCK) 돌파·반등 신규 진입 전면 차단`
          : isBearOnlyRegime
          ? `[Setup A 보류] AI 약세장(BEAR) 돌파 추격 차단 · Setup B 반등만 감시`
          : `[Setup A 보류] 상위 타임프레임(1h/4h) 하락 추세 돌파 차단 · Setup B 반등만 감시`;
      } else if (vwapGapPct >= maxBreakoutVwapGapPct) {
        setupABlockReason = `[Setup A 과열 차단] VWAP 대비 +${fmt(vwapGapPct)}% ≥ +${fmt(maxBreakoutVwapGapPct, 1)}% 고점 추격 금지`;
      } else if (!wickFilter.ok) {
        setupABlockReason = `[Setup A 가짜돌파 차단] ${wickFilter.reason}`;
      } else {
        return buy(
          `[Setup A 돌파] VWAP 지지(${ko(k.vwap)}) & 전고점 돌파 · RVOL ${fmt(k.curRvol, 1)}배 · LRC 기울기 +${fmt(k.lrc.slope, 2)}`,
          {
            setup: "A",
            splitIndex: 1,
            order_ratio: 0.3,
          }
        );
      }
    }

    // Setup B [Dip Reversion Long - 과매도 이격 반등 1차 진입]
    // 이미 LRC 중심선(목표 익절선) 이상이거나 기대 회귀 폭이 최소 순익절 기준 미만이면 진입 금지
    const roomToMidPct = price > 0 ? ((k.lrc.mid - price) / price) * 100 : 0;
    const minLow = Math.min(Number(k.cur.low_price || price), Number(k.closed.low_price || price));
    const setupB_dip = k.vwap_disparity_pct <= dipGapTh;
    const setupB_lrc = minLow <= k.lrc.lower * 1.002 && price < k.lrc.mid && roomToMidPct >= minLrcTpPct;
    const setupB_rebound = k.curBullish && price > Number(k.closed.trade_price) &&
      price >= (Number(k.cur.high_price) + Number(k.cur.low_price)) / 2;
    const setupB_vol = k.rvol >= rvolDipTh;

    if (setupB_dip && setupB_lrc && setupB_rebound && setupB_vol) {
      if (!(k.curRvol >= 0.35)) return hold("[Setup B 칼날회피] 현재 봉 거래량 부족");
      if (isShockRegime) {
        return hold(`[Setup B 보류] 충격장(HIGH_VOLATILITY_SHOCK) 패닉 투매 칼날 잡기 차단`);
      }
      if (options?.btcContext?.isWaterfallDump) {
        return hold(`[Setup B 보류 · BTC 급락 칼날 회피] ${options.btcContext.reason}`);
      }
      // 직전 15분봉이 -1.5% 이하 장대음봉 투매였을 때, 새 봉 시작 수초 내 +0.05% 1틱 착시(음봉 거래량 상속)로 매수하는 현상 차단
      const closedOpen = Number(k.closed?.opening_price || 0);
      const closedClose = Number(k.closed?.trade_price || 0);
      const closedChangePct = closedOpen > 0 ? ((closedClose - closedOpen) / closedOpen) * 100.0 : 0;
      if (closedChangePct <= -1.5) {
        const curOpen = Number(k.cur?.opening_price || price);
        const curHigh = Math.max(Number(k.cur?.high_price || price), price);
        const curLow = Math.min(Number(k.cur?.low_price || price), price);
        const curRange = curHigh - curLow;
        const curBodyPct = curOpen > 0 ? ((price - curOpen) / curOpen) * 100.0 : 0;
        const curClosePos = curRange > 0 ? (price - curLow) / curRange : 1.0;
        if (curBodyPct < 0.3 || curClosePos < 0.5) {
          return hold(
            `[Setup B 칼날회피] 직전 장대음봉(${fmt(closedChangePct)}%) 직후 반등 양봉 강도(+${fmt(Math.max(0, curBodyPct))}%)·거래량 확인 대기`
          );
        }
      }
      return buy(
        `[Setup B 반등 1차] LRC 하단(-2σ ${ko(k.lrc.lower)}) 터치 반등 · VWAP 이격 ${fmt(k.vwap_disparity_pct)}% · RVOL ${fmt(k.rvol, 1)}배`,
        {
          setup: "B",
          splitIndex: 1,
          order_ratio: 0.15,
        }
      );
    }

    if (setupABlockReason) {
      return hold(setupABlockReason);
    }

    return hold(
      `잭 켈로그 시그널 대기 (VWAP 이격 ${fmt(k.vwap_disparity_pct)}%, LRC 기울기 ${fmt(k.lrc.slope, 2)}, RVOL ${fmt(k.rvol, 1)}배)`
    );
  },
};

/**
 * [Antigravity-Doc] 10개 봇 공통 전략 평가 엔트리포인트 (순수 수식·기술적 지표 기반, 실전/가상/백테스트 공용)
 * - `mtfTrendBots`(`bot_01`/`02`/`03`/`04`/`07`/`08`/`09`)는 `enforceMtf !== false`일 때 상위 타임프레임(1h/4h)이
 *   강한 하락 추세(`htfStronglyBearish`)면 신규 BUY를 자동 차단하여 역추세 물림을 방지한다.
 * @param {string} botId       bot_01 ~ bot_10 (구버전 ID 자동 정규화)
 * @param {object} marketData  { market, price, ticker, candles: { day, m240, m60, m15 } }
 * @param {object} indicators  buildIndicators(marketData) 결과
 * @param {Array|object|null} position 해당 마켓의 보유 OPEN 포지션(들)
 * @param {object} options     { params, peakPrice, momentumRank, market, isLive, enforceMtf }
 * @returns {{signal: "BUY"|"SELL"|"HOLD", reason: string, splitIndex?: number, sellPositionIds?: number[]}}
 */
/**
 * 보유 포지션의 DB 고점(highest_price) / 평단가에서 트레일링 기준 고점을 복원한다.
 * 호출자가 peakPrice를 안 넘기면 기존 코드는 peak=현재가로 계산해
 * bot_02/09/10 트레일링 스탑이 사실상 무력화됐다.
 * peakPrice가 없거나 현재가보다 낮으면 DB 고점을 사용한다.
 */
export function resolveHeldPeakPrice(heldList, price, peakPriceOpt) {
  let peak = Number(price || 0);
  for (const p of heldList || []) {
    peak = Math.max(peak, Number(p?.highest_price || 0), Number(p?.avg_buy_price || 0));
  }
  const opt = Number(peakPriceOpt);
  if (Number.isFinite(opt) && opt > 0) peak = Math.max(peak, opt);
  return peak;
}

export function evaluateStrategy(botId, marketData, indicators, position, options = {}) {
  const normId = normalizeBotId(botId);
  const fn = STRATEGIES[normId];
  if (!fn) return hold("알 수 없는 봇");
  const price = Number(marketData?.price || 0);
  if (!(price > 0)) return hold("현재가 없음");
  const heldList = Array.isArray(position) ? position : position ? [position] : [];
  // peakPrice 미전달 시 DB 고점으로 복원 (트레일링 무력화 방지)
  if (heldList.length > 0) {
    options = { ...options, peakPrice: resolveHeldPeakPrice(heldList, price, options?.peakPrice) };
  }
  try {
    const resolvedInd =
      indicators ||
      buildIndicators(marketData, { params: options.params, referenceTime: options?.referenceTime || marketData?.referenceTime || null });
    const res = fn({
      price,
      marketData,
      ind: resolvedInd,
      held: heldList,
      params: options.params || {},
      options: { ...options, market: options.market || marketData?.market },
    });
    const mtfTrendBots = new Set(["bot_01", "bot_02", "bot_03", "bot_04", "bot_07", "bot_08", "bot_09"]); // bot_08 추세·스윙군 누락 수정
    if (
      res?.signal === "BUY" &&
      heldList.length === 0 &&
      mtfTrendBots.has(normId) &&
      options?.enforceMtf !== false &&
      resolvedInd?.mtf?.htfStronglyBearish
    ) {
      return hold("MTF 상위 타임프레임(1시간/4시간) 하락 추세 역행 진입 차단");
    }
    return res;
  } catch (err) {
    console.warn(`[evaluateStrategy][${normId}][${options.market || marketData?.market || ""}] 지표 계산 오류:`, err?.message || err);
    return hold(`지표 계산 오류: ${err.message}`);
  }
}

// ============================================================================
// 5. 캔들 캐시 (업비트 Rate Limit 방어: 마켓·주기별 TTL 공유 캐시)
// ============================================================================
// [Antigravity-Doc] 업비트 Rate Limit 방어용 4개 타임프레임별 캔들 조회 스펙 및 TTL 공유 캐시 맵
const CANDLE_UNITS = [
  { key: "day", unit: "days", count: 65, ttlMs: 5 * 60 * 1000 },
  { key: "m240", unit: "minutes/240", count: 65, ttlMs: 2 * 60 * 1000 },
  { key: "m60", unit: "minutes/60", count: 80, ttlMs: 60 * 1000 },
  { key: "m15", unit: "minutes/15", count: 100, ttlMs: 25 * 1000 },
];
export const ARENA_WINDOW = Object.freeze(Object.fromEntries(CANDLE_UNITS.map(({key,count}) => [key,count])));
const candleCache = new Map();

/** [Antigravity-Doc] 마켓·단위별 TTL 캐시 적중 시 즉시 반환하고 만료 시 `fetchCandlesFn` 호출 (실패 시 직전 캐시 폴백) */
async function getCandlesCached(market, spec, fetchCandlesFn) {
  const cacheKey = `${market}|${spec.unit}|${spec.count}`;
  const hit = candleCache.get(cacheKey);
  const nowMs = Date.now();
  if (hit && nowMs - hit.at < spec.ttlMs) return hit.rows;
  let rows = [];
  try {
    rows = await fetchCandlesFn(market, spec.unit, spec.count);
  } catch (err) {
    console.warn(`[CandlesCache][${market}][${spec.unit}] 캔들 조회 실패:`, err?.message || err);
  }
  if (Array.isArray(rows) && rows.length > 0) {
    candleCache.set(cacheKey, { at: nowMs, rows });
    return rows;
  }
  // 조회 실패 시 오래된 캐시를 무한정 재사용하지 않는다.
  // TTL의 3배를 넘긴 stale 캐시는 버리고 빈 배열을 반환해
  // buildIndicators가 데이터 부족으로 진입을 보류하게 한다.
  if (hit && nowMs - hit.at <= spec.ttlMs * 3) return hit.rows;
  return [];
}

/** [Antigravity-Doc] 마켓별 최신 티커 + 4종 캔들(day/m240/m60/m15) + 통합 지표 패키지(`buildIndicators`) 조립 */
// 공통 캐시를 변경하지 않고 봇별 지표를 계산한다.
export async function strategyMarkets(base, botId, params, fetchCandles) {
  if (!["bot_01","bot_02","bot_03","bot_04","bot_05","bot_07"].includes(botId)) return base;
  const result = new Map();
  for (const [market,md] of base) {
    if (!md?.candles) { result.set(market, md); continue; }
    const candles = {...md.candles};
    const unit = botId==="bot_05" ? params.candle_unit || "minutes/15" : "minutes/15";
    const requested = {
      day: Math.max(Number(params.ma_period||0),Number(params.lookback_days||0)),
      m60: Number(params.atr_period||0)+1,
      m15: Math.max(Number(params.bb_period||0)+23, Number(params.slow_period||0)+Number(params.signal_period||0)+2, Number(params.atr_period||0)+1),
    };
    for (const spec of CANDLE_UNITS) {
      const alt = spec.key==="m15" && unit!==spec.unit;
      if (!alt && !(requested[spec.key]>spec.count)) continue;
      if (alt && !/^minutes\/(1|3|5|10|15|30|60|240)$/.test(unit)) { candles.m15=[]; continue; }
      const next = {...spec,unit:alt?unit:spec.unit,count:Math.min(200,Math.max(spec.count,requested[spec.key]||0))};
      candles[spec.key]=await getCandlesCached(market,next,fetchCandles);
    }
    const local={...md,candles};
    local.indicators=buildIndicators(local,{params});
    result.set(market,local);
  }
  return result;
}

export async function buildMarketData(market, ticker, fetchCandlesFn) {
  const candles = {};
  for (const spec of CANDLE_UNITS) {
    candles[spec.key] = await getCandlesCached(market, spec, fetchCandlesFn);
  }
  const price = Number(ticker?.trade_price || 0);
  const md = { market, price, ticker, candles };
  md.indicators = buildIndicators(md);
  return md;
}

// ============================================================================
// 6. 쿨다운 / 트레일링 고점 추적 (인메모리)
// ============================================================================
// [Antigravity-Doc] 가상거래 인메모리 상태: 재진입 쿨다운(cooldownMap), 포지션별 최고가(peakMap), 직전 시세 캐시(lastPriceMap)
const cooldownMap = new Map();
const peakMap = new Map();
let lastPriceMap = new Map();
let lastCycleAt = "";
let lastCycleSummary = "";

/** [Antigravity-Doc] 포지션별 트레일링 스탑 기준 최고가(`peakMap`) 단조 증가 갱신 */
export function updatePeakPrice(key, price, initial = 0) {
  const prev = Number(peakMap.get(key) || initial || 0);
  const next = Math.max(prev, Number(price || 0));
  peakMap.set(key, next);
  return next;
}

// ============================================================================
// 7. DB 스키마 보강 / 10대 봇 시드 / 구버전 봇 ID 마이그레이션
// ============================================================================
async function columnNames(db, table) {
  try {
    const rows = await db.prepare(`SELECT column_name AS name FROM information_schema.columns WHERE table_name = '${table}'`).all();
    return rows.map((r) => r.name);
  } catch {
    return [];
  }
}

async function addColumnSafe(db, table, name, ddl) {
  const cols = await columnNames(db, table);
  if (cols.includes(name)) return;
  try {
    await db.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${name} ${ddl}`);
  } catch (err) {
    if (!/duplicate column/i.test(String(err.message))) {
      console.warn(`[Arena] ALTER TABLE ${table} ADD COLUMN ${name} 실패:`, err.message);
    }
  }
}

/** [Antigravity-Doc] `bots`·`paper_trades`·`paper_bot_positions`·`bot_positions` 테이블의 Arena 확장 컬럼 안전 마이그레이션 */
export async function ensureArenaSchema(db) {
  await ensureStrategyTables(db);
  await ensureMonitor(db);
  const cols = await columnNames(db, "bots");
  const hadSelectionColumn = cols.includes("is_selected_for_live");
  await addColumnSafe(db, "bots", "is_selected_for_live", "INTEGER NOT NULL DEFAULT 0");
  await addColumnSafe(db, "bots", "strategy_group", "TEXT DEFAULT 'TREND_SWING'");
  await addColumnSafe(db, "bots", "paper_initial_capital", `BIGINT NOT NULL DEFAULT ${DEFAULT_PAPER_CAPITAL}`);
  await addColumnSafe(db, "bots", "paper_virtual_krw", `BIGINT NOT NULL DEFAULT ${DEFAULT_PAPER_CAPITAL}`);
  await addColumnSafe(db, "bots", "paper_is_running", "INTEGER NOT NULL DEFAULT 1");
  await addColumnSafe(db, "bots", "paper_peak_equity", `BIGINT NOT NULL DEFAULT ${DEFAULT_PAPER_CAPITAL}`);
  await addColumnSafe(db, "bots", "paper_mdd_pct", "NUMERIC(8,2) NOT NULL DEFAULT 0");
  await addColumnSafe(db, "bots", "paper_status_msg", "TEXT NOT NULL DEFAULT '시그널 대기 중'");
  await addColumnSafe(db, "paper_trades", "buy_reason", "TEXT");
  await addColumnSafe(db, "paper_trades", "sell_reason", "TEXT");
  await addColumnSafe(db, "paper_bot_positions", "buy_reason", "TEXT");
  await addColumnSafe(db, "paper_bot_positions", "highest_price", "DOUBLE PRECISION DEFAULT 0.0");
  await addColumnSafe(db, "bot_positions", "buy_reason", "TEXT");
  await addColumnSafe(db, "bot_positions", "setup", "TEXT");
  await addColumnSafe(db, "paper_bot_positions", "setup", "TEXT");
  return { hadSelectionColumn };
}

/**
 * [Antigravity-Doc] 10대 알고리즘 봇 마스터 시드 및 구버전 봇 ID(`bot_volatility` 등) 원장 일괄 마이그레이션
 * - 기존 사용자 커스텀 파라미터는 보존하고 누락된 신규 키만 기본값으로 보충하며, 모든 봇의 `paper_is_running = 1`을 보장한다.
 */
export async function seedArenaBots(db, { hadSelectionColumn = true } = {}) {
  const now = nowKSTString();
  const existingRows = await db.prepare("SELECT bot_id FROM bots").all();
  const existingBefore = existingRows.map((r) => r.bot_id);
  const isFreshInstall = existingBefore.length === 0;
  const renamed = [];

  const ledgerTables = ["trades", "bot_positions", "paper_trades", "paper_bot_positions"];
  for (const def of ARENA_BOT_DEFS) {
    for (const legacyId of def.legacy_ids) {
      const legacy = await db.prepare("SELECT bot_id FROM bots WHERE bot_id = ?").get(legacyId);
      const already = await db.prepare("SELECT bot_id FROM bots WHERE bot_id = ?").get(def.bot_id);
      if (legacy && !already) {
        await db.prepare("UPDATE bots SET bot_id = ? WHERE bot_id = ?").run(def.bot_id, legacyId);
        renamed.push(def.bot_id);
      } else if (legacy && already) {
        await db.prepare("DELETE FROM bots WHERE bot_id = ?").run(legacyId);
      }
      for (const t of ledgerTables) {
        await db.prepare(`UPDATE ${t} SET bot_id = ? WHERE bot_id = ?`).run(def.bot_id, legacyId);
      }
    }
  }

  const insertBot = db.prepare(`
    INSERT OR IGNORE INTO bots (
      bot_id, name, nickname, strategy_type, strategy_group, description,
      allocation_ratio, allocated_capital, virtual_krw, is_running,
      min_volume_krw, stop_loss_pct, take_profit_pct, config_json,
      last_status_msg, updated_at,
      is_selected_for_live, paper_initial_capital, paper_virtual_krw, paper_is_running,
      paper_peak_equity, paper_mdd_pct, paper_status_msg
    ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, '대기 중', ?, 0, ?, ?, 1, ?, 0, '시그널 대기 중')
  `);
  for (const def of ARENA_BOT_DEFS) {
    await insertBot.run(
      def.bot_id,
      def.name,
      def.nickname,
      def.strategy_type,
      def.strategy_group_code,
      def.description,
      def.min_volume_krw,
      def.stop_loss_pct,
      def.take_profit_pct,
      JSON.stringify(def.config),
      now,
      DEFAULT_PAPER_CAPITAL,
      DEFAULT_PAPER_CAPITAL,
      DEFAULT_PAPER_CAPITAL
    );
  }

  // 비어 있는 설정값은 추천값으로 보충 (사용자 수정값은 보존)
  const fillEmpty = db.prepare(`
    UPDATE bots
    SET nickname = CASE WHEN nickname = '' THEN ? ELSE nickname END,
        description = CASE WHEN description = '' THEN ? ELSE description END,
        min_volume_krw = CASE WHEN min_volume_krw = 0 THEN ? ELSE min_volume_krw END,
        stop_loss_pct = CASE WHEN stop_loss_pct = 0 THEN ? ELSE stop_loss_pct END,
        take_profit_pct = CASE WHEN take_profit_pct = 0 THEN ? ELSE take_profit_pct END
    WHERE bot_id = ?
  `);
  const updateIdentity = db.prepare("UPDATE bots SET name = ?, strategy_type = ?, strategy_group = ?, description = ? WHERE bot_id = ?");
  for (const def of ARENA_BOT_DEFS) {
    await fillEmpty.run(def.nickname, def.description, def.min_volume_krw, def.stop_loss_pct, def.take_profit_pct, def.bot_id);
    await updateIdentity.run(def.name, def.strategy_type, def.strategy_group_code, def.description, def.bot_id);
    // 기존 config_json 에 누락된 신규 파라미터만 기본값으로 보충
    const row = await db.prepare("SELECT config_json FROM bots WHERE bot_id = ?").get(def.bot_id);
    let cfg = {};
    try {
      cfg = JSON.parse(row?.config_json || "{}");
    } catch {}
    let changed = false;
    for (const [k, v] of Object.entries(def.config)) {
      if (cfg[k] === undefined || cfg[k] === null || cfg[k] === "") {
        cfg[k] = v;
        changed = true;
      }
    }
    if (changed) {
      await db.prepare("UPDATE bots SET config_json = ? WHERE bot_id = ?").run(JSON.stringify(cfg), def.bot_id);
    }
  }

  // 가상거래 상시 가동(항상 1) 보장
  await db.prepare("UPDATE bots SET paper_is_running = 1").run();

  // bot_10 잭 켈로그 전략명/별명 및 구 기본 손절값(1.8% -> 1.4%) 안전 마이그레이션 적용
  await db.prepare(`
    UPDATE bots
    SET nickname = '잭 켈로그 프라이스액션',
        name = '잭 켈로그 프라이스액션 (Jack Kellogg Price Action)',
        strategy_type = 'JACK_KELLOGG_PRICE_ACTION',
        min_volume_krw = 5000000000
    WHERE bot_id = 'bot_10' AND (nickname = 'VWAP봇-이오타' OR nickname = '' OR nickname LIKE '%이오타%' OR name LIKE '%RSI%')
  `).run();
  await db.prepare(`
    UPDATE bots
    SET stop_loss_pct = 1.4
    WHERE bot_id = 'bot_10' AND stop_loss_pct IN (1.8, 2.5)
  `).run();

  // 실전 담당 봇 초기 선택 (기존 실전 3대 봇: 돌파봇-알파 40%, 모멘텀봇-베타 40%, 볼린저봇-감마 20%)
  const selectedCountRow = await db.prepare("SELECT COUNT(*) AS cnt FROM bots WHERE is_selected_for_live = 1").get();
  const selectedCount = Number(selectedCountRow?.cnt || 0);
  if (isFreshInstall || !hadSelectionColumn || selectedCount === 0) {
    await db.prepare("UPDATE bots SET is_selected_for_live = 0").run();
    await db.prepare("UPDATE bots SET is_selected_for_live = 1, is_running = 1, allocation_ratio = 40 WHERE bot_id = 'bot_01'").run();
    await db.prepare("UPDATE bots SET is_selected_for_live = 1, is_running = 1, allocation_ratio = 40 WHERE bot_id = 'bot_03'").run();
    await db.prepare("UPDATE bots SET is_selected_for_live = 1, is_running = 1, allocation_ratio = 20 WHERE bot_id = 'bot_05'").run();
  }
  // 미선택 봇은 실전 가동 금지
  await db.prepare("UPDATE bots SET is_running = 0 WHERE is_selected_for_live != 1").run();
  return { isFreshInstall, renamed };
}

// ============================================================================
// 8. 가상 체결 (paper_trades / paper_bot_positions 원장 전용)
// ============================================================================
/** [Antigravity-Doc] 가상거래 가용 현금 계산: `초기시드 + 누적 실현손익 - 현재 OPEN 포지션 매수원금(수수료 포함)` */
async function computePaperCash(db, botId, initial) {
  const pnl = await db
    .prepare("SELECT COALESCE(SUM(profit_krw), 0) AS p FROM paper_trades WHERE bot_id = ? AND status = 'COMPLETED'")
    .get(botId);
  const open = await db
    .prepare("SELECT COALESCE(SUM(buy_amount + buy_fee), 0) AS inv FROM paper_bot_positions WHERE bot_id = ? AND status = 'OPEN'")
    .get(botId);
  return Math.max(0, Math.floor(Number(initial) + Number(pnl?.p || 0) - Number(open?.inv || 0)));
}

/**
 * [Antigravity-Doc] 가상 매수 체결: 호가창 최우선 매도호가(ask1) 또는 전략군별 기본 슬리피지(5~8bps) 및
 * 돌파형 봇 급등 추격 상한(+0.35% 초과 시 미체결 스킵)을 반영하여 실전과의 낙관 편향을 제거한다.
 */
async function paperBuy(db, bot, market, price, budgetKrw, reason, options = {}) {
  const safePrice = Number(price);
  const safeBudget = Number(budgetKrw);
  if (!Number.isFinite(safePrice) || safePrice <= 0 || !Number.isFinite(safeBudget) || safeBudget <= 0) {
    return null;
  }
  const normBotId = normalizeBotId(bot.bot_id);
  const isBreakoutBot = BREAKOUT_BOT_IDS.has(normBotId);
  const candidateOb = options?.orderbook || null;
  const ask1 = Number(candidateOb?.orderbook_units?.[0]?.ask_price || 0);
  let execPrice = safePrice;
  if (ask1 > 0) {
    // 실전 매수 시 +0.35% 상한 지정가 정정 규칙과 동일하게 급등 호가 공백 시 미체결로 간주
    if (isBreakoutBot && ((ask1 - safePrice) / safePrice) * 100 > 0.35) {
      return null;
    }
    execPrice = Math.max(safePrice, ask1);
  } else {
    const defaultSlipBps = isBreakoutBot ? 8 : 5;
    execPrice = Number((safePrice * (1 + defaultSlipBps / 10000)).toFixed(8));
  }

  const buyAmount = Math.floor(safeBudget / (1 + PAPER_FEE_RATE));
  if (!Number.isFinite(buyAmount) || buyAmount < PAPER_MIN_ORDER_KRW) return null;
  const fee = Math.floor(buyAmount * PAPER_FEE_RATE);
  const flooredVol = Math.floor((buyAmount / execPrice) * 1e8) / 1e8;
  if (!Number.isFinite(flooredVol) || flooredVol <= 0) return null;
  const volume = flooredVol.toFixed(8);
  const now = nowKSTString();
  const uuid = `paper-bid-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
  const tr = await db
    .prepare(`
      INSERT INTO paper_trades (bot_id, market, buy_order_uuid, buy_price, buy_volume, buy_amount, buy_date, status, buy_reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'HOLDING', ?)
    `)
    .run(bot.bot_id, market, uuid, execPrice, volume, buyAmount, now, reason);
  const tradeId = Number(tr.lastInsertRowid);
  const pr = await db
    .prepare(`
      INSERT INTO paper_bot_positions (bot_id, market, order_uuid, volume, avg_buy_price, buy_amount, buy_fee, trade_id, highest_price, status, created_at, buy_reason, setup)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?)
    `)
    .run(bot.bot_id, market, uuid, volume, execPrice, buyAmount, fee, tradeId, execPrice, now, reason || null, options?.setup || null);
  await registerEntry(db,{mode:"paper",bot,market,order:uuid,setup:options.setup||null,grid:options.grid});
  return { positionId: Number(pr.lastInsertRowid), tradeId, buyAmount, fee, volume, uuid, execPrice };
}

/** [Antigravity-Doc] 가상 매도 체결: 최우선 매수호가(bid1) 또는 5bps 매도 슬리피지 + 0.05% 수수료 반영 정산 및 15분 쿨다운 등록 */
async function paperSell(db, bot, positions, price, reason, options = {}) {
  const safePrice = Number(price);
  if (!Number.isFinite(safePrice) || safePrice <= 0 || !Array.isArray(positions) || positions.length === 0) {
    return 0;
  }
  const candidateOb = options?.orderbook || null;
  const bid1 = Number(candidateOb?.orderbook_units?.[0]?.bid_price || 0);
  const execSellPrice =
    bid1 > 0 ? Math.min(safePrice, bid1) : Number((safePrice * (1 - 5 / 10000)).toFixed(8));
  const now = nowKSTString();
  const sellUuid = `paper-ask-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
  let totalProfit = 0;
  for (const p of positions) {
    const pVol = Number(p.volume) || 0;
    const buyAmt = Number(p.buy_amount) || 0;
    const buyFee = Number(p.buy_fee) || 0;
    const gross = Math.floor(pVol * execSellPrice);
    const fee = Math.floor(gross * PAPER_FEE_RATE);
    const net = gross - fee;
    const profit = net - buyAmt - buyFee;
    const rawPct = buyAmt > 0 ? (profit / buyAmt) * 100 : 0;
    const profitPct = Number.isFinite(rawPct) ? Number(rawPct.toFixed(2)) : 0;
    const posRes = await db
      .prepare("UPDATE paper_bot_positions SET status = 'CLOSED', closed_at = ? WHERE id = ? AND status = 'OPEN'")
      .run(now, p.id);
    if (!posRes?.changes) {
      peakMap.delete(`paper-${p.id}`);
      continue;
    }
    if (Number.isFinite(profit)) totalProfit += profit;
    await db.prepare(`
      UPDATE paper_trades
      SET sell_order_uuid = ?, sell_price = ?, sell_volume = ?, sell_amount = ?, sell_date = ?,
          profit_krw = ?, profit_pct = ?, status = 'COMPLETED', sell_reason = ?
      WHERE id = ? AND status = 'HOLDING'
    `).run(sellUuid, execSellPrice, String(p.volume), gross, now, profit, profitPct, reason, p.trade_id);
    peakMap.delete(`paper-${p.id}`);
  }
  cooldownMap.set(`${bot.bot_id}|${positions[0].market}`, Date.now());
  if (totalProfit < 0 && positions.some((p) => isDipReversionPositionOrSignal(bot.bot_id, p))) {
    cooldownMap.set(`${bot.bot_id}|__DIP_STOP__`, Date.now());
  }
  return totalProfit;
}

function parseCfg(bot) {
  let cfg = {};
  try {
    cfg = JSON.parse(bot.config_json || "{}");
  } catch {}
  return cfg;
}

function normalizedOrderRatio(cfg, fallback = 0.3) {
  const raw = Number(cfg.order_ratio ?? fallback);
  if (!(raw > 0)) return fallback;
  return Math.min(1, raw > 1 ? raw / 100 : raw);
}

const COOLDOWN_MS = 15 * 60 * 1000;

/**
 * [Antigravity-Doc] 단일 가상 봇의 1사이클 평가 및 가상 체결 실행기 (`paper_trades`/`paper_bot_positions` 전용)
 * - (1) 보유 포지션 청산: 포지션별 독립 고점(`perPosPeak`)으로 3단계 스마트 청산 → 고정 SL/TP → 전략 SELL 시그널 순으로 평가.
 * - (2) 신규/분할 진입: 동일 사이클 매도 마켓 및 15분 쿨다운 마켓 제외, BTC 급락 투매 회피·동시 역추세 1종목 제한·호가 품질 가드 통과 시 가상 매수.
 */
export async function runPaperBot(db, bot, ctx) {
  const { universe, tickerMap, getOrderbook } = ctx;
  const btcContext = computeBtcWaterfallContext(ctx.mdMap.get("KRW-BTC"));
  const cfg = parseCfg(bot);
  const params = {
    ...cfg,
    stop_loss_pct: bot.stop_loss_pct,
    take_profit_pct: bot.take_profit_pct,
  };
  const mdMap = await strategyMarkets(ctx.mdMap,bot.bot_id,params,ctx.fetchCandles);
  const rankMap = bot.bot_id==="bot_03" ? computeMomentumRanking(mdMap,[...mdMap.keys()]) : ctx.rankMap;
  const recent = await db.prepare(`SELECT market,buy_reason,profit_krw,sell_date FROM paper_trades
    WHERE bot_id=? AND status='COMPLETED' AND sell_date>?`).all(bot.bot_id,kst(Date.now()-COOLDOWN_MS));
  const dipStopped = recent.some(t=>Number(t.profit_krw)<0 && isDipReversionPositionOrSignal(bot.bot_id,t));
  const initial = Number(bot.paper_initial_capital || DEFAULT_PAPER_CAPITAL);
  const stopLoss = -Math.abs(Number(bot.stop_loss_pct || 2.5));
  const takeProfit = Math.abs(Number(bot.take_profit_pct || 4.5));
  const minVol = Number(bot.min_volume_krw || 0);
  const maxMarkets = Math.max(1, Number(cfg.max_positions || 3));
  let lastAction = "";
  let firstNote = "";

  // --- (1) 보유 포지션 청산 평가 (공통 손절/익절 + 알고리즘 청산 시그널) ---
  const openPositions = await db
    .prepare("SELECT * FROM paper_bot_positions WHERE bot_id = ? AND status = 'OPEN' ORDER BY id ASC")
    .all(bot.bot_id);
  const byMarket = new Map();
  for (const p of openPositions) {
    if (!byMarket.has(p.market)) byMarket.set(p.market, []);
    byMarket.get(p.market).push(p);
  }

  const soldMarketsThisCycle = new Set();
  for (const [market, group] of byMarket) {
    const md = mdMap.get(market);
    const price = Number(md?.price || tickerMap.get(market)?.trade_price || 0);
    if (!(price > 0)) continue;
    const candidateBook = md?.orderbook || (typeof getOrderbook === "function" ? getOrderbook(market) : null);
    const execution = exitQuote(candidateBook);
    const sellOb = execution.bid ? candidateBook : null;
    const aggregateStop = bot.bot_id==="bot_06" && gridStop(group,price,cfg,execution);
    if (aggregateStop) {
      await paperSell(db,bot,group,price,aggregateStop,{orderbook:sellOb});
      soldMarketsThisCycle.add(market);
      lastAction=aggregateStop;
      continue;
    }
    let groupPeak = 0;
    const perPosPeak = new Map();
    for (const p of group) {
      const dbHigh = Math.max(Number(p.highest_price || 0), Number(p.avg_buy_price || 0));
      const pPeak = updatePeakPrice(`paper-${p.id}`, price, dbHigh);
      if (pPeak > Number(p.highest_price || 0)) {
        try {
          await db
            .prepare("UPDATE paper_bot_positions SET highest_price = ? WHERE id = ? AND status = 'OPEN'")
            .run(pPeak, p.id);
          p.highest_price = pPeak;
        } catch {}
      }
      perPosPeak.set(p.id, pPeak);
      groupPeak = Math.max(groupPeak, pPeak);
    }
    const remaining = [];
    for (const p of group) {
      // 3단계 스마트 청산 유틸리티 — 반드시 개별 포지션 고유 고점(posPeak)을 전달하여 다중 분할(bot_06/bot_10) 즉시 본절 청산 루프 방지
      const smartExit = evaluateSmartExit({
        botId: bot.bot_id,
        position: p,
        currentPrice: price,
        indicators: md?.indicators,
        peakPrice: perPosPeak.get(p.id) || Number(p.avg_buy_price),
        isLive: false,
        stopLossPct: stopLoss,
        execution,
      });
      if (smartExit && smartExit.signal === "SELL") {
        const profit = await paperSell(db, bot, [p], price, smartExit.reason, { orderbook: sellOb });
        soldMarketsThisCycle.add(market);
        lastAction = `[가상매도] ${market} ${smartExit.reason} (${profit >= 0 ? "+" : ""}${ko(profit)}원)`;
        continue;
      }

      const pnl = pctChange(price, Number(p.avg_buy_price));
      if (pnl <= stopLoss) {
        const profit = await paperSell(db, bot, [p], price, `손절(${fmt(pnl)}%)`, { orderbook: sellOb });
        soldMarketsThisCycle.add(market);
        lastAction = `[가상매도] ${market} 손절 (${profit >= 0 ? "+" : ""}${ko(profit)}원)`;
      } else if (pnl >= takeProfit) {
        const profit = await paperSell(db, bot, [p], price, `익절(+${fmt(pnl)}%)`, { orderbook: sellOb });
        soldMarketsThisCycle.add(market);
        lastAction = `[가상매도] ${market} 익절 (+${ko(profit)}원)`;
      } else {
        remaining.push(p);
      }
    }
    if (remaining.length > 0 && md) {
      const normBotId = normalizeBotId(bot.bot_id);
      if ((normBotId === "bot_10" || normBotId === "bot_06") && remaining.length > 1) {
        // 다중 분할 봇(bot_06/bot_10)은 합산 평단가·개별 익절 판정을 위해 동일 종목 그룹 전체 기준으로 평가 (실전 루프와 동일)
        const sig = evaluateStrategy(bot.bot_id, md, md.indicators, remaining, {
          execution,
          params,
          peakPrice: groupPeak,
          momentumRank: rankMap,
          market,
        });
        if (sig.signal === "SELL") {
          const targets = sig.sellPositionIds ? remaining.filter((q) => sig.sellPositionIds.includes(q.id)) : remaining;
          if (targets.length > 0) {
            const profit = await paperSell(db, bot, targets, price, sig.reason, { orderbook: sellOb });
            soldMarketsThisCycle.add(market);
            lastAction = `[가상매도] ${market} ${sig.reason} (${profit >= 0 ? "+" : ""}${ko(profit)}원)`;
          }
        }
      } else {
        // 단일 포지션 봇은 포지션별 고유 고점(perPosPeak)으로 개별 평가 (그룹 최고가 공유 방지)
        for (const p of [...remaining]) {
          const sig = evaluateStrategy(bot.bot_id, md, md.indicators, [p], {
            execution,
            params,
            peakPrice: perPosPeak.get(p.id) || Number(p.avg_buy_price),
            momentumRank: rankMap,
            market,
          });
          if (sig.signal === "SELL") {
            const targets = sig.sellPositionIds ? remaining.filter((q) => sig.sellPositionIds.includes(q.id)) : [p];
            if (targets.length > 0) {
              const profit = await paperSell(db, bot, targets, price, sig.reason, { orderbook: sellOb });
              soldMarketsThisCycle.add(market);
              lastAction = `[가상매도] ${market} ${sig.reason} (${profit >= 0 ? "+" : ""}${ko(profit)}원)`;
            }
          }
        }
      }
    }
  }

  // --- (2) 신규 진입 평가 ---
  let cash = await computePaperCash(db, bot.bot_id, initial);
  const nowHolds = await db
    .prepare("SELECT * FROM paper_bot_positions WHERE bot_id = ? AND status = 'OPEN' ORDER BY id ASC")
    .all(bot.bot_id);
  const heldByMarket = new Map();
  const openDipMarkets = new Set();
  for (const p of nowHolds) {
    if (!heldByMarket.has(p.market)) heldByMarket.set(p.market, []);
    heldByMarket.get(p.market).push(p);
    if (isDipReversionPositionOrSignal(bot.bot_id, p)) {
      openDipMarkets.add(p.market);
    }
  }

  const scan = ctx.scan || {};
  Object.assign(scan,{universe:universe.length,evaluated:0,technical:0,signals:0,aiBlocked:0,orders:0,filled:0});
  let candidates = universe.filter((m) => {
    const tk = tickerMap.get(m);
    return tk && Number(tk.acc_trade_price_24h || 0) >= minVol && mdMap.get(m);
  });
  if (bot.bot_id === "bot_03") {
    candidates = candidates.sort((a, b) => (rankMap[a]?.rank || 99) - (rankMap[b]?.rank || 99));
  } else if (bot.bot_id === "bot_10" || bot.bot_id === "bot_05") {
    // 동반 급락 시 알트코인보다 대장주(KRW-BTC/ETH) 및 반등 거래량·양봉 탄력이 가장 강한 후보를 우선 평가
    candidates = [...candidates].sort(
      (a, b) => scoreDipEntryCandidate(b, mdMap.get(b)?.indicators) - scoreDipEntryCandidate(a, mdMap.get(a)?.indicators)
    );
  }

  scan.candidates = candidates.length;
  const canScaleIn = bot.bot_id === "bot_06" || bot.bot_id === "bot_10";
  const dipStopCdAt = cooldownMap.get(`${bot.bot_id}|__DIP_STOP__`) || 0;
  for (const market of candidates) {
    if (soldMarketsThisCycle.has(market)) continue;
    const held = heldByMarket.get(market) || [];
    if (held.length > 0 && !canScaleIn) continue;
    if (bot.bot_id === "bot_10" && held.length >= 2) continue;
    if (held.length === 0 && heldByMarket.size >= maxMarkets) continue;
    const cdAt = cooldownMap.get(`${bot.bot_id}|${market}`) || 0;
    if (held.length === 0 && (Date.now()-cdAt<COOLDOWN_MS || recent.some(t=>t.market===market))) continue;
    const grid = bot.bot_id==="bot_06" ? await gridState(db,"paper",market,held) : null;
    if (grid && recent.some(t=>t.market===market && t.profit_krw<0)) continue;

    const md = mdMap.get(market);
    scan.evaluated++;
    const sig = evaluateStrategy(bot.bot_id, md, md.indicators, held, {
      execution: bot.bot_id === "bot_10" && held.length ? exitQuote(md.orderbook || getOrderbook?.(market)) : undefined,
      cycleCount:grid?.count,
      params,
      momentumRank: rankMap,
      market,
      isLive: false,
      btcContext,
    });
    if (!firstNote && sig.signal === "HOLD") firstNote = `${market.replace("KRW-", "")}: ${sig.reason}`;
    if (sig.signal !== "BUY") {
      scan.technical++;
      continue;
    }
    scan.signals++;
    const impact = paperWeight(ctx.policy,bot.bot_id,market);
    if (impact.weight===0) scan.aiBlocked++;
    scan.latest = market+" · "+impact.reason;

    // 동시 역추세(Setup B / bot_05) 신규 종목 1개 집중 제한 및 손절 직후 15분 연쇄 진입 방지 (보유 종목의 2차 분할 매수는 허용)
    if (held.length === 0 && isDipReversionPositionOrSignal(bot.bot_id, sig)) {
      if (openDipMarkets.size >= 1 && !openDipMarkets.has(market)) {
        const activeDipMkt = Array.from(openDipMarkets)[0];
        if (!firstNote) {
          firstNote = `${market.replace("KRW-", "")}: [동시 역추세 진입 제한] ${activeDipMkt} 반등 포지션 우선 집중 감시`;
        }
        continue;
      }
      if (dipStopped || (dipStopCdAt > 0 && Date.now() - dipStopCdAt < COOLDOWN_MS)) {
        if (!firstNote) {
          firstNote = `${market.replace("KRW-", "")}: [역추세 연쇄손절 쿨다운] 직전 손절 후 15분 시장 안정 대기`;
        }
        continue;
      }
    }

    let ratio = normalizedOrderRatio(cfg, 0.3);
    if (sig.order_ratio) {
      ratio = Number(sig.order_ratio);
    } else if (bot.bot_id === "bot_06") {
      ratio = ratio / Math.max(1, Number(cfg.max_splits || 3));
    }
    // paperBuy 내부에서 (1 + PAPER_FEE_RATE) 수수료 완충 나눗셈을 1회만 수행하므로 여기서는 원금 상한만 전달
    const budget = Math.min(Math.floor(initial * ratio), Math.floor(cash), grid ? gridBudget(initial,held) : Infinity);
    if (Math.floor(budget / (1 + PAPER_FEE_RATE)) < PAPER_MIN_ORDER_KRW) {
      if (grid) continue; // A different market may still have room.
      break;
    }
    const candidateOb = md?.orderbook || (typeof getOrderbook === "function" ? getOrderbook(market) : null);
    let obQuality;
    if (candidateOb) {
      // 가상거래는 호가가 없을 때 5~8bps 모델 슬리피지로 대체 체결하므로
      // allowMissingOrderbook=true를 명시한다. 실전은 기본값(fail-closed)이다.
      obQuality = analyzeOrderbookQuality(candidateOb, budget, {
        botId: bot.bot_id,
        setup: sig.setup || null,
        allowMissingOrderbook: true,
      });
      if (obQuality.blocked) {
        if (!firstNote) {
          firstNote = `${market.replace("KRW-", "")}: [호가 품질 가드] ${obQuality.reason}`;
        }
        continue;
      }
    }
    if (bot.bot_id === "bot_02" && await usedTransition(db,"paper",market,sig.setup)) {
      firstNote ||= market + " 동일 SuperTrend 전환 이미 체결";
      continue;
    }
    if (grid && held.length && !gridAddSafe(held,md.price,cfg,exitQuote(candidateOb))) {
      firstNote ||= market+" 그리드 매도 호가 기준 손절 여유 부족";
      continue;
    }
    const hold = costHold(bot,obQuality) || await lossHold(db,"paper",bot,market,Date.now(),sig.setup);
    if (hold) {
      firstNote ||= market + " " + hold;
      continue;
    }
    scan.orders++;
    const filled = await paperBuy(db, bot, market, md.price, budget, sig.reason, { grid, orderbook: candidateOb, setup: sig.setup || null });
    if (filled) {
      scan.filled++;
      if (impact.weight!==null) {
        try {
          await db.prepare("INSERT INTO paper_ai_weights (order_uuid,weight,reason,decision_at) VALUES (?,?,?,?)")
            .run(filled.uuid,impact.weight,impact.reason,String(ctx.policy.row.updated_at));
        } catch { console.warn("[AI] 가상 매수 판단 기록 실패"); }
      }
      lastAction = `[가상매수] ${market} ${sig.reason} (${ko(filled.buyAmount)}원)`;
      break;
    }
  }

  return lastAction || (firstNote ? `감시 중 · ${firstNote}` : "시그널 대기 중");
}

// ============================================================================
// 9. 리더보드 / 통계 산출
// ============================================================================
/** [Antigravity-Doc] 단일 봇의 가상거래 누적 평가자산·실현/미실현 손익·수익률·승률·보유 포지션 목록 집계 */
async function computeBotArenaStats(db, bot) {
  const rawInitial = Number(bot.paper_initial_capital || DEFAULT_PAPER_CAPITAL);
  const initial = Number.isFinite(rawInitial) && rawInitial > 0 ? rawInitial : DEFAULT_PAPER_CAPITAL;
  const closed = await db
    .prepare("SELECT profit_krw FROM paper_trades WHERE bot_id = ? AND status = 'COMPLETED'")
    .all(bot.bot_id);
  let realized = 0;
  let wins = 0;
  let loses = 0;
  for (const t of closed) {
    const p = Number(t.profit_krw || 0);
    if (Number.isFinite(p)) realized += p;
    if (p > 0) wins++;
    else if (p < 0) loses++;
  }
  const open = await db
    .prepare("SELECT * FROM paper_bot_positions WHERE bot_id = ? AND status = 'OPEN' ORDER BY id ASC")
    .all(bot.bot_id);
  let openCost = 0;
  let openEval = 0;
  const openList = [];
  for (const p of open) {
    const buyAmt = Number(p.buy_amount || 0);
    const buyFee = Number(p.buy_fee || 0);
    openCost += (Number.isFinite(buyAmt) ? buyAmt : 0) + (Number.isFinite(buyFee) ? buyFee : 0);
    const tk = lastPriceMap.get(p.market);
    const avgBuy = Number(p.avg_buy_price) || 0;
    const cur = Number(tk?.trade_price) > 0 ? Number(tk.trade_price) : avgBuy;
    const pVol = Number(p.volume) || 0;
    const evalKrw = Number.isFinite(pVol * cur) ? Math.floor(pVol * cur) : 0;
    openEval += evalKrw;
    const rawPnlPct = avgBuy > 0 ? pctChange(cur, avgBuy) : 0;
    openList.push({
      id: p.id,
      market: p.market,
      avg_buy_price: avgBuy,
      current_price: cur,
      volume: p.volume,
      buy_amount: buyAmt,
      eval_krw: evalKrw,
      pnl_pct: Number.isFinite(rawPnlPct) ? Number(rawPnlPct.toFixed(2)) : 0,
      created_at: p.created_at,
    });
  }
  const cash = Math.max(0, Math.floor(initial + realized - openCost));
  const evalAssets = cash + openEval;
  const profitKrw = evalAssets - initial;
  const decided = wins + loses;
  const rawProfitRate = initial > 0 ? (profitKrw / initial) * 100 : 0;
  const rawWinRate = decided > 0 ? (wins / decided) * 100 : 0;
  return {
    bot_id: bot.bot_id,
    initial_capital: initial,
    cash_krw: Number.isFinite(cash) ? cash : 0,
    eval_assets_krw: Number.isFinite(evalAssets) ? evalAssets : initial,
    cumulative_profit_krw: Number.isFinite(profitKrw) ? profitKrw : 0,
    profit_rate_pct: Number.isFinite(rawProfitRate) ? Number(rawProfitRate.toFixed(2)) : 0.0,
    realized_profit_krw: Number.isFinite(realized) ? realized : 0,
    unrealized_profit_krw: Number.isFinite(openEval - openCost) ? openEval - openCost : 0,
    win_trades: wins,
    lose_trades: loses,
    total_trades: closed.length,
    win_rate_pct: Number.isFinite(rawWinRate) ? Number(rawWinRate.toFixed(1)) : 0.0,
    open_positions_count: open.length,
    open_positions: openList,
  };
}

function normalizeTimestampForCompare(v) {
  return String(v || "").replace("T", " ").slice(0, 19);
}

/**
 * 3대 전략군(TREND_SWING / VOLATILITY_BREAKOUT / REVERSAL_GRID) 주간 성과 평가 및 그룹별 1위 챔피언 선출
 * - 최근 28일 가상 실현손익 + 보유 포지션 미실현손익 기반 weekly_return_pct 계산
 * - 그룹 내 모든 봇의 28일 거래 횟수가 0회인 경우 Arena 누적 수익률(profit_rate_pct)로 안전 Fallback
 * - rotation_score = eval_return_pct - (|mdd_pct| * 0.5) + (eval_win_rate * 0.05) + (28일거래 >= minWeeklyTrades ? 1.0 : 0.0)
 */
function parseBotOverridesSafe(raw) {
  if (!raw) return {};
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      const val = String(v || "").trim().toUpperCase();
      if (val === "ALLOW" || val === "BLOCK") out[k] = val;
    }
    return out;
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      return parseBotOverridesSafe(JSON.parse(raw));
    } catch {
      return {};
    }
  }
  return {};
}

/** [Antigravity-Doc] `market_regime_filter(id=1)`에서 현재 시황 레짐(BULL/SIDEWAYS/BEAR) 및 봇별 허용/차단 오버라이드 로드 */
export async function readMarketRegimeContext(db, explicitRegime = null) {
  let row = null;
  if (!explicitRegime || (!explicitRegime.market_regime && !explicitRegime.recommended_action)) {
    try {
      row = await db
        .prepare(
          `SELECT market_regime, recommended_action, final_position_multiplier, position_size_multiplier,
                  final_bot_overrides_json, bot_overrides_json, sentiment_score, reason
           FROM market_regime_filter WHERE id = 1`
        )
        .get();
    } catch {
      row = null;
    }
  }
  const src = { ...(row || {}), ...(explicitRegime || {}) };
  const marketRegime = String(src.market_regime || "SIDEWAYS").trim().toUpperCase();
  const recommendedAction = String(src.recommended_action || "NORMAL").trim().toUpperCase();
  const botOverrides = parseBotOverridesSafe(
    src.bot_overrides ?? src.final_bot_overrides_json ?? src.bot_overrides_json
  );
  const multiplier = Number(src.final_position_multiplier ?? src.position_size_multiplier ?? 1.0);
  const isBearOrDefensive =
    marketRegime === "BEAR" ||
    marketRegime === "CRASH" ||
    marketRegime === "HIGH_VOLATILITY_SHOCK" ||
    recommendedAction === "REDUCE_SIZE" ||
    recommendedAction === "HOLD_ALL" ||
    recommendedAction === "HOLD_CASH" ||
    recommendedAction === "HALT_NEW_BUYS" ||
    recommendedAction === "EMERGENCY_CLOSE_ALL";
  const regimeBucket = isBearOrDefensive ? "BEAR" : marketRegime === "BULL" ? "BULL" : "SIDEWAYS";

  return {
    market_regime: marketRegime,
    recommended_action: recommendedAction,
    regime_bucket: regimeBucket,
    position_multiplier: Number.isFinite(multiplier) ? multiplier : 1.0,
    sentiment_score: Number(src.sentiment_score || 0),
    bot_overrides: botOverrides,
    reason: String(src.reason || ""),
  };
}

/**
 * [Antigravity-Doc] `SINGLE_MARKET_FIT_100` 모드 전용: 현재 시황 레짐(BULL/SIDEWAYS/BEAR)과 봇별 오버라이드에 맞춰
 * 9단계 우선순위 티어로 최적 단일 봇 1개를 선출한다.
 */
export function selectSingleMarketFitChampion(enrichedBots = [], { regimeContext, minWeeklyTrades = 2 } = {}) {
  const ctx = regimeContext || {
    market_regime: "SIDEWAYS",
    recommended_action: "NORMAL",
    regime_bucket: "SIDEWAYS",
    bot_overrides: {},
  };
  const overrides = ctx.bot_overrides || {};
  const hasExplicitOverrides = Object.keys(overrides).length > 0;
  const bucket = ctx.regime_bucket || "SIDEWAYS";

  const isRegimeAllowed = (b) => {
    if (hasExplicitOverrides && overrides[b.bot_id]) {
      return overrides[b.bot_id] !== "BLOCK";
    }
    if (bucket === "BEAR") {
      return b.strategy_group_code === "REVERSAL_GRID" || b.bot_id === "bot_08";
    }
    return true;
  };

  const isPreferredGroup = (b) => {
    if (bucket === "BEAR") return b.strategy_group_code === "REVERSAL_GRID";
    if (bucket === "SIDEWAYS") return b.strategy_group_code === "REVERSAL_GRID" || b.bot_id === "bot_08";
    return true; // BULL: 추세·돌파·역추세 전 전략군 실력순 경쟁
  };

  const meetsMinTrades = (b) => (minWeeklyTrades <= 0 ? true : Number(b.weekly_trade_count || 0) >= minWeeklyTrades);
  const hasAnyActivity = (b) => Number(b.weekly_trade_count || 0) > 0 || Number(b.total_trades || 0) > 0;

  const tiers = [
    (b) => isRegimeAllowed(b) && isPreferredGroup(b) && meetsMinTrades(b),
    (b) => isRegimeAllowed(b) && isPreferredGroup(b) && hasAnyActivity(b),
    (b) => isRegimeAllowed(b) && meetsMinTrades(b),
    (b) => isRegimeAllowed(b) && hasAnyActivity(b),
    // 모든 단계가 isRegimeAllowed와 거래 이력(hasAnyActivity)을 요구한다.
    // 이전의 마지막 단계들(isPreferredGroup만, () => true)은 AI BLOCK
    // 판정을 우회해 챔피언을 반드시 선출했다. 이제 전원 BLOCK이거나
    // 거래 이력이 전혀 없으면 선출 없음(null)을 반환한다.
  ];

  let pool = [];
  for (const pred of tiers) {
    const matched = enrichedBots.filter(pred);
    if (matched.length > 0) {
      pool = matched;
      break;
    }
  }
  if (pool.length === 0) {
    return { champion: null, eligible_bot_ids: [], reason: `[${ctx.market_regime}/${ctx.recommended_action}] 적격 봇 없음 - 성과 기준 미달 또는 시장 제한으로 실전 선출 보류`, regime_context: ctx };
  }

  pool.sort(
    (a, b) =>
      Number(b.rotation_score || 0) - Number(a.rotation_score || 0) ||
      Number(b.eval_return_pct || 0) - Number(a.eval_return_pct || 0) ||
      Number(b.profit_rate_pct || 0) - Number(a.profit_rate_pct || 0) ||
      Number(b.weekly_trade_count || 0) - Number(a.weekly_trade_count || 0) ||
      (b.bot_id === "bot_10" ? 1 : 0) - (a.bot_id === "bot_10" ? 1 : 0) ||
      a.bot_id.localeCompare(b.bot_id)
  );

  const winner = pool[0] || null;
  const regimeLabel =
    bucket === "BEAR" ? "약세/방어장" : bucket === "BULL" ? "상승장" : "횡보장";
  const reason = winner
    ? `[${ctx.market_regime}/${ctx.recommended_action}] ${regimeLabel} 적합 전략 1위 '${winner.nickname || winner.bot_id}'(${winner.strategy_group}) 단독 선출 (점수 ${winner.rotation_score >= 0 ? "+" : ""}${winner.rotation_score}, ${winner.evaluation_window_days}일 수익 ${winner.weekly_return_pct}%, MDD ${winner.mdd_pct}%, 기간 거래 ${winner.weekly_trade_count}건)`
    : "선출 가능한 봇이 없습니다.";

  return { champion: winner, eligible_bot_ids: pool.map((b) => b.bot_id), reason, regime_context: ctx };
}

/**
 * [Antigravity-Doc] 주간 3대 전략군(추세·스윙 / 변동성·돌파 / 역추세·그리드) 1위 챔피언 선출 및 실전 비중 산정기
 * - 최근 28일 롤링(ROLLING_28D) 가상 성과를 기본 평가하되, 그룹 내 28일 거래가 0건이면 누적 Arena 성적으로 자동 폴백.
 * - `rotation_score = eval_return_pct - |mdd_pct| * 0.5 + eval_win_rate * 0.05 + (최소거래 충족 시 +1.0)`
 * - 배분 모드(`EQUAL_BY_EQUITY_TIER`, `SINGLE_MARKET_FIT_100`, `RANK_WEIGHTED_*`)에 따라 최종 실전 선출 봇과 목표 자본을 계산한다.
 */
export async function evaluateWeeklyStrategyChampions(db, options = {}) {
  const rawMinTrades = options.minWeeklyTrades !== undefined ? Number(options.minWeeklyTrades) : 5;
  const minWeeklyTrades = Number.isFinite(rawMinTrades) ? Math.max(0, Math.floor(rawMinTrades)) : 5;
  const evaluationDays = Math.max(7, Math.min(90, Math.floor(Number(options.evaluationDays ?? options.windowDays ?? 28))));
  const allocationMode = ALLOCATION_MODE_WEIGHTS[options.allocationMode]
    ? options.allocationMode
    : "EQUAL_BY_EQUITY_TIER";
  const isSingleMarketFitMode = allocationMode === "SINGLE_MARKET_FIT_100";
  const isCapitalTierMode = isEquityTierAllocationMode(allocationMode);
  const weights = ALLOCATION_MODE_WEIGHTS[allocationMode];
  const evaluationTime = Date.now();
  const cutoffWindow = kst(evaluationTime - evaluationDays * 86400000);
  const evaluatedAt = kst(evaluationTime);

  const tier1Max = Number(options.tier1Max || DEFAULT_CAPITAL_TIER_1_MAX);
  const tier2Max = Number(options.tier2Max || DEFAULT_CAPITAL_TIER_2_MAX);
  const maxDeployRatio =
    Number.isFinite(Number(options.maxDeployRatio)) && Number(options.maxDeployRatio) > 0 && Number(options.maxDeployRatio) <= 1
      ? Number(options.maxDeployRatio)
      : DEFAULT_MAX_DEPLOY_RATIO;

  let cachedEquity = null;
  let legacyCap = null;
  try {
    const eqRow = await db.prepare("SELECT value FROM system_settings WHERE key = 'last_synced_total_equity_krw'").get();
    if (eqRow && Number(eqRow.value) > 0) cachedEquity = Number(eqRow.value);
    const capRow = await db.prepare("SELECT value FROM system_settings WHERE key = 'total_capital'").get();
    if (capRow && Number(capRow.value) > 0) legacyCap = Number(capRow.value);
  } catch {}
  const resolvedEquityObj = resolveTotalEquityAndSingle90Cap({
    liveTotalEquityKrw: options.totalEquityKrw ?? options.principalKrw ?? null,
    cachedTotalEquityKrw: cachedEquity,
    legacyAuto90PrincipalKrw: legacyCap,
    maxDeployRatio,
  });
  const resolvedPrincipalKrw = resolvedEquityObj.totalEquityKrw;

  const bots = await db.prepare("SELECT * FROM bots ORDER BY bot_id ASC").all();
  const allPaperTrades = await db
    .prepare(`SELECT t.bot_id,t.status,t.buy_date,t.sell_date,t.profit_krw,t.buy_reason,e.version,e.setup,e.config_snapshot,
       p.market,p.volume,p.avg_buy_price,p.buy_amount,p.buy_fee
       FROM paper_trades t JOIN strategy_entries e ON e.mode='paper' AND e.order_uuid=t.buy_order_uuid AND e.bot_id=t.bot_id AND e.market=t.market
       LEFT JOIN paper_bot_positions p ON p.order_uuid=t.buy_order_uuid AND p.status='OPEN' AND p.bot_id=t.bot_id AND p.market=t.market AND t.status='HOLDING'
       ORDER BY t.sell_date,t.id`)
    .all();

  const tradesByBot = new Map();
  for (const tr of allPaperTrades) {
    const bid = normalizeBotId(tr.bot_id);
    if (!tradesByBot.has(bid)) tradesByBot.set(bid, []);
    tradesByBot.get(bid).push(tr);
  }

  const enrichedBots = [];
  for (const bot of bots) {
    const s = await computeBotArenaStats(db, bot);
    const meta = getBotStrategyMeta(bot.bot_id);
    const rawMdd = Number(bot.paper_mdd_pct);
    const mddPct = Number((Number.isFinite(rawMdd) ? rawMdd : 0).toFixed(2));
    const botTrades = (tradesByBot.get(bot.bot_id) || []).filter(t=>currentEntry(bot,t));
    const floating = {A:0,B:0,other:0};
    const jack = bot.bot_id==="bot_10";
    const missingMarks = new Set();

    let realizedBeforeWindow = 0;
    let weeklyRealized = 0;
    let weeklyWins = 0;
    let weeklyLosses = 0;
    let weeklyTradeCount = 0;
    const windowCompletedTrades = [];

    for (const tr of botTrades) {
      if (jack && tr.status==="HOLDING") {
        const key=setupOf(tr);
        const ticker=lastPriceMap.get(tr.market);
        const price=Number(ticker?.trade_price);
        const markTime=Number(ticker?.updated_at_ms || ticker?.timestamp);
        if (!(price>0 && tr.volume>0 && tr.buy_amount>0) || !Number.isFinite(price) ||
            (markTime>0 && evaluationTime-markTime>120000)) {
          missingMarks.add(key);
        } else {
          // 호가 없는 가상 청산과 동일하게 매도 슬리피지 5bp 및 양방향 수수료를 반영한다.
          const gross=Math.floor(Number((price*0.9995).toFixed(8))*Number(tr.volume));
          floating[key]+=gross-Math.floor(gross*PAPER_FEE_RATE)-Number(tr.buy_amount)-Number(tr.buy_fee||0);
        }
      } else if (tr.market) {
        const price=Number(lastPriceMap.get(tr.market)?.trade_price)||Number(tr.avg_buy_price);
        floating.other+=Math.floor(price*Number(tr.volume))-Number(tr.buy_amount)-Number(tr.buy_fee||0);
      }
      if (tr.status!=="COMPLETED" && tr.status!=="CLOSED") continue;
      const buyTs = normalizeTimestampForCompare(tr.buy_date);
      const sellTs = normalizeTimestampForCompare(tr.sell_date);
      // 청산 시각이나 손익이 없는 기록은 Setup 실적으로 인정하지 않는다.
      if (jack && (!sellTs || sellTs>evaluatedAt || sellTs<buyTs || tr.profit_krw==null ||
          !Number.isFinite(Number(tr.profit_krw)) || !Number.isFinite(Date.parse(sellTs.replace(" ","T")+"+09:00")))) continue;
      const closeTs = sellTs || buyTs;
      const pnl = Number.isFinite(Number(tr.profit_krw)) ? Number(tr.profit_krw) : 0;
      if (closeTs && closeTs >= cutoffWindow) {
        weeklyTradeCount++;
        weeklyRealized += pnl;
        windowCompletedTrades.push({ ...tr, closeTs, pnl });
        if (pnl > 0) weeklyWins++;
        else if (pnl < 0) weeklyLosses++;
      } else {
        realizedBeforeWindow += pnl;
      }
    }

    const safeInitialCap = Math.max(1, Number(s.initial_capital || DEFAULT_PAPER_CAPITAL));
    // 과거 누적 손실로 자본이 0 이하로 내려가도 분모가 1원으로 폭축해 수익률이 +100,000% 폭발하는 이상치 방어
    const baselineEquity = Math.max(Math.floor(safeInitialCap * 0.1), safeInitialCap + realizedBeforeWindow);
    const unrealizedPnl = floating.A+floating.B+floating.other;
    const weeklyTotalPnl = weeklyRealized + unrealizedPnl;
    const rawWeeklyRet = baselineEquity > 0 ? (weeklyTotalPnl / baselineEquity) * 100 : 0;
    const weeklyReturnPct = Number.isFinite(rawWeeklyRet) ? Number(rawWeeklyRet.toFixed(2)) : 0.0;
    const weeklyDecided = weeklyWins + weeklyLosses;
    const weeklyWinRate = weeklyDecided > 0 ? Number(((weeklyWins / weeklyDecided) * 100).toFixed(1)) : 0.0;

    // 평가 기간과 동일한 시간 창의 자산곡선 기준 기간 일치 MDD(period_mdd_pct) 산출
    windowCompletedTrades.sort((a, b) => a.closeTs.localeCompare(b.closeTs));
    let runningEq = baselineEquity;
    let windowPeakEq = baselineEquity;
    let periodMddPct = 0;
    for (const wt of windowCompletedTrades) {
      runningEq += wt.pnl;
      if (runningEq > windowPeakEq) windowPeakEq = runningEq;
      const dd = windowPeakEq > 0 ? ((windowPeakEq - runningEq) / windowPeakEq) * 100 : 0;
      if (dd > periodMddPct) periodMddPct = dd;
    }
    const endEqWithUnrealized = runningEq + unrealizedPnl;
    if (endEqWithUnrealized > windowPeakEq) windowPeakEq = endEqWithUnrealized;
    const curDd = windowPeakEq > 0 ? ((windowPeakEq - endEqWithUnrealized) / windowPeakEq) * 100 : 0;
    if (curDd > periodMddPct) periodMddPct = curDd;
    if (!jack) periodMddPct = Number(periodMddPct.toFixed(2));
    // 누적 Arena MDD는 이전 로직도 포함하므로 실전 심사는 현행 버전의 곡선만 사용한다.
    enrichedBots.push({
      ...s,
      name: bot.name,
      nickname: bot.nickname,
      strategy_type: bot.strategy_type,
      ...meta,
      description: bot.description,
      is_selected_for_live: Number(bot.is_selected_for_live || 0),
      allocation_ratio: Number(bot.allocation_ratio || 0),
      is_running: Number(bot.is_running || 0),
      paper_is_running: Number(bot.paper_is_running ?? 1),
      mdd_pct: mddPct,
      period_mdd_pct: periodMddPct,
      version: bot.bot_id==="bot_10" ? null : strategyVersion(bot),
      sample: metrics(windowCompletedTrades,baselineEquity),
      setups: jack ? setupStats(windowCompletedTrades,safeInitialCap,parseCfg(bot),floating,bot,missingMarks) : null,
      missing_marks: [...missingMarks],
      evaluation_window_days: evaluationDays,
      last_signal_text: bot.paper_status_msg || "시그널 대기 중",
      weekly_realized_krw: Math.floor(weeklyRealized),
      weekly_unrealized_krw: Math.floor(unrealizedPnl),
      weekly_total_pnl_krw: Math.floor(weeklyTotalPnl),
      weekly_return_pct: weeklyReturnPct,
      weekly_trade_count: weeklyTradeCount,
      weekly_win_trades: weeklyWins,
      weekly_lose_trades: weeklyLosses,
      weekly_win_rate: weeklyWinRate,
    });
  }

  const groups = {};
  const champions = [];

  for (const gCode of STRATEGY_GROUP_ORDER) {
    const gMeta = STRATEGY_GROUP_META[gCode];
    const gBots = enrichedBots.filter((b) => b.strategy_group_code === gCode);
    const totalGroupWeeklyTrades = gBots.reduce((sum, b) => sum + b.weekly_trade_count, 0);
    const useFallback = totalGroupWeeklyTrades === 0;
    const basis = useFallback ? "ARENA_CUMULATIVE_FALLBACK" : `ROLLING_${evaluationDays}D`;

    for (const b of gBots) {
      const rawEvalReturnPct = useFallback ? b.profit_rate_pct : b.weekly_return_pct;
      const evalWinRatePct = useFallback ? b.win_rate_pct : b.weekly_win_rate;
      const evalMddPct = useFallback ? b.mdd_pct : b.period_mdd_pct;
      const minTradeMet = !useFallback && b.weekly_trade_count >= minWeeklyTrades;
      const sampleConfidence =
        useFallback || minWeeklyTrades <= 0
          ? 1.0
          : Math.min(1.0, b.weekly_trade_count / minWeeklyTrades);
      const weightedReturnPct = rawEvalReturnPct > 0 ? rawEvalReturnPct * sampleConfidence : rawEvalReturnPct;
      const tradeBonus = minTradeMet ? 1.0 : 0.0;
      const rawScore = weightedReturnPct - Math.abs(evalMddPct) * 0.5 + evalWinRatePct * 0.05 + tradeBonus;
      b.eval_return_pct = Number.isFinite(rawEvalReturnPct) ? rawEvalReturnPct : 0;
      b.eval_mdd_pct = Number.isFinite(evalMddPct) ? evalMddPct : 0;
      b.sample_confidence = Number(sampleConfidence.toFixed(2));
      b.eval_win_rate_pct = Number.isFinite(evalWinRatePct) ? evalWinRatePct : 0;
      b.min_trade_bonus = tradeBonus;
      b.rotation_score = Number.isFinite(rawScore) ? Number(rawScore.toFixed(3)) : 0;
      b.evaluation_basis = basis;
      // 미달 Setup 손실이 통과 Setup의 선출 순위까지 낮추지 않도록 분리한다.
      if (b.setups) {
        const winner=Object.entries(b.setups).filter(([,v])=>v.passed).sort(([,x],[,y])=>y.score-x.score)[0];
        b.ranked_setup=winner?.[0]??null;
        const best=winner?.[1];
        if (best) {
          b.rotation_score=Number(best.score.toFixed(3));
          b.eval_return_pct=best.ret;
          b.eval_win_rate_pct=best.win_pct;
          b.eval_mdd_pct=best.mdd;
        }
      }
      b.hold_reasons = admission.reasons(b);
      b.live_eligible = b.hold_reasons.length === 0;
    }

    gBots.sort(
      (a, b) =>
        b.rotation_score - a.rotation_score ||
        b.eval_return_pct - a.eval_return_pct ||
        b.profit_rate_pct - a.profit_rate_pct ||
        b.weekly_trade_count - a.weekly_trade_count ||
        a.bot_id.localeCompare(b.bot_id)
    );

    gBots.forEach((b, idx) => {
      b.group_rank = idx + 1;
      b.is_group_champion = false;
      b.champion_rank = null;
      b.recommended_ratio = 0;
    });

    const champion = gBots.find(b=>b.live_eligible);
    if (champion) {
      champion.is_group_champion = true;
      champions.push(champion);
    }

    groups[gCode] = {
      ...gMeta,
      evaluation_basis: basis,
      total_weekly_trades: totalGroupWeeklyTrades,
      champion: champion || null,
      candidates: gBots,
    };
  }

  let singleSelectionReason = null;
  let singleEligibleBotIds = [];
  let marketRegimeContext = null;
  if (isSingleMarketFitMode) {
    marketRegimeContext = await readMarketRegimeContext(db, options.marketRegime);
    const singlePick = selectSingleMarketFitChampion(enrichedBots.filter(b=>b.live_eligible), {
      regimeContext: marketRegimeContext,
      minWeeklyTrades,
    });
    champions.length = 0;
    if (singlePick.champion) {
      champions.push(singlePick.champion);
    }
    singleSelectionReason = singlePick.reason;
    singleEligibleBotIds = singlePick.eligible_bot_ids || [];
  }

  champions.sort(
    (a, b) =>
      b.rotation_score - a.rotation_score ||
      b.eval_return_pct - a.eval_return_pct ||
      b.profit_rate_pct - a.profit_rate_pct ||
      a.bot_id.localeCompare(b.bot_id)
  );

  const tierInfo = getCapitalTierSummary(resolvedPrincipalKrw, { tier1Max, tier2Max, maxDeployRatio });
  let activeTierBotCount = champions.length;
  let perBotTargetKrw = 0;

  if (isCapitalTierMode) {
    const tiered = selectTieredEqualChampions(champions, resolvedPrincipalKrw > 0 ? resolvedPrincipalKrw : 1000000, {
      tier1Max,
      tier2Max,
      maxDeployRatio,
    });
    const electedIds = new Set(tiered.elected.map((e) => e.bot_id));
    const electedLookup = new Map(tiered.elected.map((e) => [e.bot_id, e]));
    champions.length = 0;
    for (const eb of tiered.elected) {
      champions.push(eb);
    }
    for (const b of enrichedBots) {
      if (electedIds.has(b.bot_id)) {
        const matched = electedLookup.get(b.bot_id);
        b.champion_rank = matched.champion_rank;
        b.recommended_ratio = matched.recommended_ratio;
        b.target_capital_krw = matched.target_capital_krw;
      } else {
        b.champion_rank = null;
        b.recommended_ratio = 0;
        b.target_capital_krw = 0;
      }
    }
    activeTierBotCount = tiered.targetCount;
    perBotTargetKrw = tiered.perBotTargetKrw;
  } else {
    let assignedTotal = 0;
    champions.forEach((champ, idx) => {
      let assignedRatio = 0;
      if (champions.length === 1) {
        assignedRatio = 100;
      } else if (idx === champions.length - 1) {
        assignedRatio = Math.max(0, 100 - assignedTotal);
      } else if (champions.length === 2) {
        assignedRatio = idx === 0 ? 55 : 45;
      } else {
        assignedRatio = weights[idx] ?? Math.floor(100 / Math.max(1, champions.length));
      }
      assignedTotal += assignedRatio;
      champ.champion_rank = idx + 1;
      champ.recommended_ratio = assignedRatio;
    });
    activeTierBotCount = champions.length;
    perBotTargetKrw =
      champions.length > 0 && tierInfo.globalCapKrw > 0 ? Math.floor(tierInfo.globalCapKrw / champions.length) : 0;
  }

  const byBotId = {};
  for (const b of enrichedBots) {
    byBotId[b.bot_id] = b;
  }

  return {
    evaluated_at: evaluatedAt,
    cutoff_7d: kst(Date.now()-7*86400000),
    cutoff_28d: kst(Date.now()-28*86400000),
    cutoff_window: cutoffWindow,
    evaluation_days: evaluationDays,
    allocation_mode: allocationMode,
    is_single_bot_mode: isSingleMarketFitMode || activeTierBotCount === 1,
    is_capital_tier_mode: isCapitalTierMode,
    principal_krw: tierInfo.principalKrw,
    global_cap_krw: tierInfo.globalCapKrw,
    reserve_min_krw: tierInfo.reserveMinKrw,
    active_tier_bot_count: activeTierBotCount,
    per_bot_target_krw: perBotTargetKrw,
    tier_label: tierInfo.tierLabel,
    market_regime_context: marketRegimeContext,
    selection_reason: singleSelectionReason,
    single_eligible_bot_ids: singleEligibleBotIds,
    min_weekly_trades: minWeeklyTrades,
    bots: enrichedBots,
    by_bot_id: byBotId,
    groups,
    champions,
  };
}

/** [Antigravity-Doc] 10대 알고리즘 봇 가상거래 수익률 순위표(1~10위) 조회 */
export async function getArenaLeaderboard(db, options = {}) {
  let evalConfig = options;
  if (!options.allocationMode) {
    try {
      const cfg = await db.prepare("SELECT allocation_mode, min_weekly_trades FROM auto_rotation_config WHERE id = 1").get();
      if (cfg) {
        evalConfig = {
          allocationMode: cfg.allocation_mode || "RANK_WEIGHTED_40_35_25",
          minWeeklyTrades: Number(cfg.min_weekly_trades ?? 5), // 단일 원천: 기본 5건 (2건 폴백 불일치 수정)
        };
      }
    } catch {
      // auto_rotation_config 초기화 전 fallback
    }
  }
  const evaluation = await evaluateWeeklyStrategyChampions(db, evalConfig);
  const rows = [...evaluation.bots];
  rows.sort(
    (a, b) =>
      b.profit_rate_pct - a.profit_rate_pct ||
      b.realized_profit_krw - a.realized_profit_krw ||
      a.bot_id.localeCompare(b.bot_id)
  );
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });
  return rows;
}

/** [Antigravity-Doc] 가상거래 체결 이력(`paper_trades`) 최근 최대 500건 조회 (특정 봇 필터 지원) */
export async function getArenaTrades(db, botId = null, limit = 100) {
  const lim = Math.max(1, Math.min(500, Number(limit) || 100));
  const base = `
    SELECT t.*, b.nickname AS nickname, b.name AS bot_name
    FROM paper_trades t
    LEFT JOIN bots b ON b.bot_id = t.bot_id
  `;
  if (botId && botId !== "all") {
    return await db.prepare(`${base} WHERE t.bot_id = ? ORDER BY t.id DESC LIMIT ?`).all(normalizeBotId(botId), lim);
  }
  return await db.prepare(`${base} ORDER BY t.id DESC LIMIT ?`).all(lim);
}

/** [Antigravity-Doc] 10대 봇 가상거래 잔액·최고평가자산·누적 MDD·상태 메시지를 `bots` 테이블에 영속화 */
async function persistArenaStats(db, statusMap) {
  const bots = await db.prepare("SELECT * FROM bots").all();
  const upd = db.prepare(
    "UPDATE bots SET paper_virtual_krw = ?, paper_peak_equity = ?, paper_mdd_pct = ?, paper_status_msg = ?, paper_is_running = 1 WHERE bot_id = ?"
  );
  for (const bot of bots) {
    const s = await computeBotArenaStats(db, bot);
    const peak = Math.max(Number(bot.paper_peak_equity || s.initial_capital), s.eval_assets_krw);
    const dd = peak > 0 ? ((peak - s.eval_assets_krw) / peak) * 100 : 0;
    const mdd = Math.max(Number(bot.paper_mdd_pct || 0), dd);
    await upd.run(s.cash_krw, Math.floor(peak), Number(mdd.toFixed(4)), statusMap?.[bot.bot_id] || bot.paper_status_msg, bot.bot_id);
  }
}

// ============================================================================
// 10. 상시 가상 경쟁 사이클 (실전 AI 제한 제외, 공통 손실 방어 적용)
// ============================================================================
/**
 * [Antigravity-Doc] 10대 순수 알고리즘 상시 가상 경쟁(Arena) 메인 사이클 (실전 AI 제한 제외, 공통 손실 방어 적용)
 * - 거래대금 상위 유니버스 + 현재 OPEN 포지션 마켓의 시세·4종 캔들·지표·7일 모멘텀 순위를 1회 일괄 계산해
 *   10개 봇이 공유하며, 각 봇 실행 후 `persistArenaStats`로 DB 통계를 갱신한다.
 * @param {object} db   SQLite/PG DB 어댑터
 * @param {object} deps `{ getUniverse, fetchTickersMap, fetchCandles, getOrderbook }`
 */
export async function runArenaCycle(db, deps) {
  const universe = (await deps.getUniverse()).slice();
  const heldRows = await db
    .prepare("SELECT DISTINCT market FROM paper_bot_positions WHERE status = 'OPEN'")
    .all();
  const heldMarkets = heldRows.map((r) => r.market);
  const tracking = await db.prepare(`SELECT market FROM trades WHERE status='HOLDING' OR sell_date>=?
    UNION SELECT market FROM paper_trades WHERE sell_date>=?
    UNION SELECT market FROM blocked_signals WHERE at_ms>=?`).all(kst(Date.now()-242*60000),kst(Date.now()-242*60000),Date.now()-242*60000);
  const markets = [...new Set([...universe,...heldMarkets])];
  const sampleMarkets=[...new Set([...markets,...tracking.map(t=>t.market)])];
  const tickerMap = await deps.fetchTickersMap(sampleMarkets);
  if (!tickerMap || tickerMap.size === 0) {
    lastCycleSummary = "업비트 시세 조회 실패 - 다음 사이클 재시도";
    return { ok: false, message: lastCycleSummary };
  }
  lastPriceMap = tickerMap;
  for (const mode of ["live","paper"]) {
    await sampleEquity(db,mode,tickerMap).catch(e=>console.warn("[Equity guard]",mode,e.message));
  }
  await sampleBlocked(db,tickerMap).catch(e=>console.warn("[Blocked samples]",e.message));
  await sampleTrades(db,tickerMap).catch(e=>console.warn("[Strategy samples]",e.message));

  const mdMap = new Map();
  for (const m of markets) {
    const tk = tickerMap.get(m);
    if (!tk) continue;
    mdMap.set(m, await buildMarketData(m, tk, deps.fetchCandles));
  }
  const rankMap = computeMomentumRanking(mdMap, markets);

  const bots = await db.prepare("SELECT * FROM bots WHERE paper_is_running = 1 ORDER BY bot_id ASC").all();
  const statusMap = {};
  const scans = {};
  const snapshot = await readPolicy(db).catch(()=>null);
  for (const bot of bots) {
    try {
      const policy = snapshot?.expires>Date.now() ? snapshot : null;
      const scan = scans[bot.bot_id] = {};
      statusMap[bot.bot_id] = await runPaperBot(db, bot, {
        policy, scan,
        mdMap,
        universe,
        rankMap,
        tickerMap,
        fetchCandles: deps.fetchCandles,
        getOrderbook: deps?.getOrderbook,
      });
    } catch (err) {
      scans[bot.bot_id] = {status:"평가 오류"};
      statusMap[bot.bot_id] = `사이클 오류: ${err.message}`;
    }
  }
  for (const [id,scan] of Object.entries(scans)) {
    scan.status ||= (scan.evaluated || scan.filled || statusMap[id]?.startsWith("[가상매도]")) ? statusMap[id]
      : scan.candidates ? "보유 한도·보유 종목·쿨다운 확인" : "거래대금 또는 시세 조건 미충족";
  }
  publishScan(db,scans);
  await persistArenaStats(db, statusMap);
  lastCycleAt = nowKSTString();
  lastCycleSummary = `${bots.length}개 봇 평가 완료 (${universe.length}개 종목)`;
  return { ok: true, message: lastCycleSummary };
}

/** [Antigravity-Doc] 가상거래(Arena) 최근 실행 시각 및 요약 문자열 반환 */
export function getArenaStatus() {
  return { last_cycle_at: lastCycleAt, last_cycle_summary: lastCycleSummary };
}

/** [Antigravity-Doc] 가상거래 원장(`paper_trades`, `paper_bot_positions`) 및 봇별 가상 시드(100만 원) 초기화 — 실전 원장은 미접촉 */
export async function resetArena(db) {
  publishScan(db,{});
  await db.exec("DELETE FROM paper_trades; DELETE FROM paper_bot_positions; DELETE FROM paper_ai_weights; DELETE FROM daily_equity_guard WHERE mode='paper';");
  await db.prepare(`
    UPDATE bots
    SET paper_initial_capital = ${DEFAULT_PAPER_CAPITAL},
        paper_virtual_krw = ${DEFAULT_PAPER_CAPITAL},
        paper_peak_equity = ${DEFAULT_PAPER_CAPITAL},
        paper_mdd_pct = 0,
        paper_is_running = 1,
        paper_status_msg = '가상거래 초기화 완료 (100만원 시드 순수 알고리즘 경쟁 재시작)'
  `).run();
  await db.exec("DELETE FROM strategy_entries WHERE mode='paper'; DELETE FROM exit_observations WHERE mode='paper';");
  cooldownMap.clear();
  peakMap.clear();
}
