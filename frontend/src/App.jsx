/**
 * [Antigravity-Doc] autoCoinTrade 프론트엔드 메인 React 애플리케이션 (App.jsx)
 *
 * ■ 전체 아키텍처
 *   - 단일 진입점 SPA 구조로 초기 설정 마법사(Setup Wizard), 일일 입장 코드 게이트(Gate Auth),
 *     5대 핵심 메뉴 탭(거래현황/trades, 가상 Arena/arena·algo-lab, 통계/stats, 뉴스·AI/news, 설정/settings)
 *     및 각종 모달(알림, 변경이력, 백테스트, 캔들+타점 마커 차트)을 통합 관리한다.
 *   - 파일 상단부(L1~L1436)에는 전역 fetch 인터셉터, 금액/날짜 포맷터, 자금 배분 프리뷰 계산기,
 *     10대 봇 전략군 메타 상수, 장세/AI 게이트웨이 판정 헬퍼, SVG 차트 컴포넌트,
 *     SSE 마크다운 정제기(`sanitizeBriefingMarkdown`) 및 마크다운 렌더러를 배치한다.
 *   - 파일 하단부(`export default function App()`)에는 상태/Ref 선언, 콜백/핸들러/useEffect 훅,
 *     조건부 초기 게이트 렌더링, 메인 대시보드 JSX 마크업을 순차 배치한다.
 *
 * ■ 필수 불변 규칙
 *   1. TDZ(Temporal Dead Zone) 방어: `useEffect` 내부에서 참조하는 모든 `useCallback` / 상태 / 헬퍼는
 *      반드시 해당 `useEffect` 선언보다 상단에 위치해야 하며, Hook 선언 순서를 임의로 변경하면 안 된다.
 *   2. 상대경로 API 호출 규칙: `API_BASE = ""`를 유지해 모든 백엔드 요청을 `"/api/..."` 상대경로로 호출함으로써
 *      Nginx/Vite 리버스 프록시 및 동일 출처(same-origin) HttpOnly 인증 쿠키 전송을 보장한다.
 */
import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";

// [Antigravity-Doc] 동일 출처 상대경로 API 호출 기준점 ("" 유지 → "/api/..." 형태로 호출)
const API_BASE = "";

/**
 * [Antigravity-Doc] 전역 401 미인증 응답 처리 콜백 및 window.fetch 래핑 인터셉터
 * - 동일 출처 `/api/*` 요청에 `credentials: "same-origin"`을 자동 주입해 HttpOnly 세션 쿠키를 동반한다.
 * - 인증 검증/세션/로그아웃 API 외의 요청에서 401 응답이 수신되면 클라이언트 스토리지 인증 플래그를 즉시 파기하고
 *   `onApiUnauthorizedHandler`를 호출해 로그인 게이트 화면으로 안전하게 되돌린다.
 */
let onApiUnauthorizedHandler = null;
if (typeof window !== "undefined" && !window.__autoCoinFetchWrapped) {
  window.__autoCoinFetchWrapped = true;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const urlStr = typeof input === "string" ? input : input?.url || "";
    const isSameOriginApi =
      urlStr.startsWith("/api/") ||
      (typeof window.location?.origin === "string" && urlStr.startsWith(`${window.location.origin}/api/`));
    const nextInit = isSameOriginApi ? { credentials: "same-origin", ...init } : init;
    const resp = await nativeFetch(input, nextInit);
    if (
      isSameOriginApi &&
      resp.status === 401 &&
      !urlStr.includes("/api/auth/verify") &&
      !urlStr.includes("/api/auth/session") &&
      !urlStr.includes("/api/auth/logout")
    ) {
      try {
        sessionStorage.removeItem("autoCoinTrade_auth");
        localStorage.removeItem("autoCoinTrade_auth");
        sessionStorage.removeItem("autoCoinTrade_auth_date");
        localStorage.removeItem("autoCoinTrade_auth_date");
      } catch {}
      if (typeof onApiUnauthorizedHandler === "function") {
        onApiUnauthorizedHandler();
      }
    }
    return resp;
  };
}

/**
 * [Antigravity-Doc] 숫자를 원화(KRW) 표기 문자열로 포맷한다 (소수점 이하 버림 + 천 단위 콤마 + "원").
 * @param {number|string|null|undefined} val - 변환할 원화 금액
 * @returns {string} 포맷된 원화 문자열 (유효하지 않으면 빈 문자열)
 */
function formatKRW(val) {
  if (val === null || val === undefined || val === "") return "";
  const cleaned = String(val).replace(/,/g, "");
  const num = Number(cleaned);
  if (Number.isNaN(num)) return "";
  return `${Math.floor(num).toLocaleString("ko-KR")}원`;
}

/**
 * [Antigravity-Doc] 코인 개당 단가(KRW)를 가격대별 유효 소수점(>=100원: 최대 2자리, >=1원: 최대 4자리, <1원: 최대 8자리)으로 포맷한다.
 * - KRW-PEPE(0.00464원), KRW-SHIB 등 1원 미만 코인이 `0원` 또는 `0.005원`으로 뭉개지는 현상을 방지한다.
 */
function formatCoinUnitPrice(val) {
  if (val === null || val === undefined || val === "") return "0";
  const num = Number(String(val).replace(/,/g, ""));
  if (!Number.isFinite(num) || num === 0) return "0";
  const abs = Math.abs(num);
  if (abs >= 100) return num.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
  if (abs >= 1) return num.toLocaleString("ko-KR", { maximumFractionDigits: 4 });
  return num.toLocaleString("ko-KR", { maximumFractionDigits: 8 });
}

/**
 * [Antigravity-Doc] 입력 필드 표시용 천 단위 콤마 포맷터 (음수 부호 "-" 입력 중간 상태 허용).
 * @param {number|string|null|undefined} val - 숫자 또는 문자열 입력값
 * @returns {string} 콤마가 적용된 정수 문자열
 */
function formatWithCommas(val) {
  if (val === null || val === undefined || val === "") return "";
  const str = String(val).replace(/,/g, "").trim();
  if (str === "" || str === "-") return str;
  const num = Number(str);
  if (Number.isNaN(num)) return "";
  return Math.floor(num).toLocaleString("ko-KR");
}

/**
 * [Antigravity-Doc] 사용자 텍스트 입력에서 숫자/음수 부호만 추출해 정수로 파싱한다.
 * @param {string|number|null|undefined} val - 원본 입력값
 * @returns {number|string} 파싱된 정수 또는 유효하지 않을 경우 빈 문자열("")
 */
function parseNumericInput(val) {
  if (val === null || val === undefined) return "";
  const cleaned = String(val).replace(/[^0-9-]/g, "");
  if (cleaned === "" || cleaned === "-") return "";
  const num = Number(cleaned);
  return Number.isNaN(num) ? "" : Math.floor(num);
}

/**
 * [Antigravity-Doc] ISO/타임스탬프 문자열을 한국 표준시(Asia/Seoul, YYYY-MM-DD HH:mm:ss)로 변환한다.
 * - 이미 KST 로컬 포맷("YYYY-MM-DD HH:mm:ss")으로 내려온 값은 재변환 없이 앞 19자리만 반환한다.
 * @param {string|number|Date} val - 원본 일시 값
 * @returns {string} KST 포맷 문자열 (빈 값이면 "-")
 */
function formatDateTimeKST(val) {
  if (!val) return "-";
  try {
    const raw = String(val).trim();
    if (!raw.includes("Z") && !raw.includes("+") && raw.includes(" ") && raw.length >= 19) {
      return raw.slice(0, 19);
    }
    const d = new Date(raw);
    if (!isNaN(d.getTime())) {
      const formatter = new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });
      const parts = formatter.formatToParts(d);
      const map = {};
      for (const p of parts) map[p.type] = p.value;
      return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
    }
  } catch {}
  return String(val).replace("T", " ").slice(0, 19);
}

/**
 * [Antigravity-Doc] 선택된 실전 봇들의 자금 배분 프리뷰 계산기 (보유 매수원금 보호 + Water-filling 분배)
 * - 이미 포지션을 보유 중인 봇(`used > share`)은 보유 원금만큼 배정액을 우선 고정(lock)하고,
 *   남은 가용 풀(remainingPool)을 나머지 봇의 비중(`ratio`)대로 반복 재분배한다.
 * - 절사(Math.floor)로 발생한 잔여 원화(remainder)는 비중이 가장 높은 봇에 귀속시켜 1원 오차를 제거한다.
 * @param {number} rawTotalCapital - 총 운영 원금 (업비트 실계좌 90% 등)
 * @param {Array<object>} botsList - 배분 대상 봇 목록
 * @param {Record<string, number>} ratiosMap - 봇 ID별 배분 비율(%) 맵
 * @returns {{flooredTotal: number, totalUsed: number, totalAllocated: number, totalVirtual: number, byBot: object}}
 */
function computeAllocationPreview(rawTotalCapital, botsList, ratiosMap) {
  const flooredTotal = Math.max(0, Math.floor(Number(rawTotalCapital || 0)));
  const items = (botsList || []).map((b) => {
    const used = Math.floor(
      Number(
        b.used_capital !== undefined
          ? b.used_capital
          : (b.open_positions || []).reduce((acc, p) => acc + Number(p.buy_amount || 0), 0)
      )
    );
    const ratio = Math.max(
      0,
      Number(ratiosMap && ratiosMap[b.bot_id] !== undefined ? ratiosMap[b.bot_id] || 0 : b.allocation_ratio || 0)
    );
    return {
      bot_id: b.bot_id,
      used,
      ratio,
      allocated: 0,
      virtual_krw: 0,
      locked: false,
    };
  });

  const totalUsed = items.reduce((acc, it) => acc + it.used, 0);
  if (flooredTotal <= 0) {
    const byBot = {};
    for (const it of items) {
      byBot[it.bot_id] = { used: it.used, allocated: 0, virtual_krw: 0, ratio: it.ratio };
    }
    return { flooredTotal: 0, totalUsed, totalAllocated: 0, totalVirtual: 0, byBot };
  }

  const totalRatio = Number(items.reduce((acc, it) => acc + it.ratio, 0).toFixed(4));
  const targetPool =
    totalRatio >= 99.99
      ? flooredTotal
      : Math.max(totalUsed, Math.floor(flooredTotal * (totalRatio / 100.0)));

  while (true) {
    const unlocked = items.filter((it) => !it.locked);
    if (unlocked.length === 0) break;

    const lockedAllocatedSum = items
      .filter((it) => it.locked)
      .reduce((acc, it) => acc + it.allocated, 0);
    const remainingPool = Math.max(0, targetPool - lockedAllocatedSum);
    const unlockedRatioSum = unlocked.reduce((acc, it) => acc + it.ratio, 0);

    let anyNewlyLocked = false;
    for (const it of unlocked) {
      const share =
        unlockedRatioSum > 0
          ? Math.floor((remainingPool * it.ratio) / unlockedRatioSum)
          : Math.floor(remainingPool / unlocked.length);
      if (it.used > share) {
        it.allocated = it.used;
        it.virtual_krw = 0;
        it.locked = true;
        anyNewlyLocked = true;
      }
    }

    if (!anyNewlyLocked) {
      let distributed = 0;
      for (const it of unlocked) {
        const share =
          unlockedRatioSum > 0
            ? Math.floor((remainingPool * it.ratio) / unlockedRatioSum)
            : 0;
        it.allocated = share;
        distributed += share;
      }
      const remainder = remainingPool - distributed;
      if (remainder > 0 && unlockedRatioSum > 0) {
        const candidates = [...unlocked]
          .filter((it) => it.ratio > 0)
          .sort((a, b) => b.ratio - a.ratio);
        if (candidates.length > 0) {
          candidates[0].allocated += remainder;
        }
      }
      for (const it of unlocked) {
        it.virtual_krw = Math.max(0, it.allocated - it.used);
        it.locked = true;
      }
      break;
    }
  }

  const byBot = {};
  for (const it of items) {
    byBot[it.bot_id] = {
      used: it.used,
      allocated: it.allocated,
      virtual_krw: it.virtual_krw,
      ratio: it.ratio,
    };
  }

  return {
    flooredTotal,
    totalUsed,
    totalAllocated: items.reduce((acc, it) => acc + it.allocated, 0),
    totalVirtual: items.reduce((acc, it) => acc + it.virtual_krw, 0),
    byBot,
  };
}

/**
 * [Antigravity-Doc] 손익 금액을 한국 금융 표준 색상(수익 빨강 `.pnl-profit`, 손실 파랑 `.pnl-loss`, 보합 `.pnl-Zero`)으로 렌더링한다.
 * @param {number|string} val - 실현/평가 손익(KRW)
 * @returns {JSX.Element} 색상이 적용된 손익 배지 span
 */
function renderColoredProfit(val) {
  const num = Number(val || 0);
  const truncated = Math.trunc(Number.isFinite(num) ? num : 0);
  if (truncated > 0) {
    return <span className="pnl-profit">+{truncated.toLocaleString("ko-KR")}원</span>;
  }
  if (truncated < 0) {
    return <span className="pnl-loss">{truncated.toLocaleString("ko-KR")}원</span>;
  }
  return <span className="pnl-Zero">0원</span>;
}

// [Antigravity-Doc] 시스템 전체 10대 매매 알고리즘 봇 ID 표준 목록 (순서 고정)
const ALL_BOT_IDS_UI = [
  "bot_01",
  "bot_02",
  "bot_03",
  "bot_04",
  "bot_05",
  "bot_06",
  "bot_07",
  "bot_08",
  "bot_09",
  "bot_10",
];

// [Antigravity-Doc] 10대 봇 ID → UI 뱃지/차트/테이블용 단축 한글명 매핑 테이블
const BOT_SHORT_LABELS_UI = {
  bot_01: "변동성돌파",
  bot_02: "슈퍼트렌드",
  bot_03: "듀얼모멘텀",
  bot_04: "스퀴즈돌파",
  bot_05: "볼린저역추세",
  bot_06: "분할그리드",
  bot_07: "MACD+RSI",
  bot_08: "20선눌림목",
  bot_09: "거래량폭발",
  bot_10: "잭켈로그",
};

// [Antigravity-Doc] 구버전 AI 제어 JSON(bot_overrides)의 레거시 봇 별칭을 표준 bot_01~10 ID로 정규화하는 매핑
const LEGACY_BOT_OVERRIDE_ALIAS_UI = {
  bot_vb: "bot_01",
  bot_volatility: "bot_01",
  bot_momentum: "bot_03",
  bot_dual_momentum: "bot_03",
  bot_bb: "bot_05",
  bot_bollinger_reversal: "bot_05",
};

// [Antigravity-Doc] 3대 전략군(그룹 A 추세·스윙 / 그룹 B 변동성·돌파 / 그룹 C 역추세·그리드) 노출 순서
const STRATEGY_GROUP_ORDER_UI = ["TREND_SWING", "VOLATILITY_BREAKOUT", "REVERSAL_GRID"];

// [Antigravity-Doc] 3대 전략군별 UI 표시 메타데이터 (라벨, 아이콘, 장세 적합도, 테마 컬러)
const STRATEGY_GROUP_META_UI = {
  TREND_SWING: {
    code: "TREND_SWING",
    group: "추세·스윙",
    title: "그룹 A · 추세·스윙형 (TREND_SWING)",
    championLabel: "그룹 A 추세 1위",
    icon: "📈",
    regimeFit: "추세·스윙형 특화 · 상승 추세 및 정배열 눌림목 대응",
    detailDesc:
      "슈퍼트렌드 ATR 추세추종(bot_02), 듀얼 모멘텀(bot_03), MACD+RSI 추세(bot_07), 20일선 정배열 눌림목(bot_08)이 속한 그룹 A 추세·스윙 전략군입니다.",
    color: "#a5b4fc",
    bg: "rgba(99, 102, 241, 0.2)",
    border: "rgba(129, 140, 248, 0.48)",
    sectionBg: "linear-gradient(135deg, rgba(99, 102, 241, 0.08), rgba(15, 23, 42, 0.72))",
    sectionBorder: "rgba(129, 140, 248, 0.34)",
  },
  VOLATILITY_BREAKOUT: {
    code: "VOLATILITY_BREAKOUT",
    group: "변동성·돌파",
    title: "그룹 B · 변동성·돌파형 (VOLATILITY_BREAKOUT)",
    championLabel: "그룹 B 돌파 1위",
    icon: "⚡",
    regimeFit: "변동성·돌파형 특화 · 응축 스퀴즈 & 거래량 폭발 급등 포착",
    detailDesc:
      "변동성 돌파(bot_01), 볼린저 밴드 스퀴즈 VCP 돌파(bot_04), 거래량 폭발 모멘텀 스캘퍼(bot_09)가 속한 그룹 B 변동성·돌파 전략군입니다.",
    color: "#fbbf24",
    bg: "rgba(245, 158, 11, 0.18)",
    border: "rgba(251, 191, 36, 0.48)",
    sectionBg: "linear-gradient(135deg, rgba(245, 158, 11, 0.08), rgba(15, 23, 42, 0.72))",
    sectionBorder: "rgba(251, 191, 36, 0.34)",
  },
  REVERSAL_GRID: {
    code: "REVERSAL_GRID",
    group: "역추세·그리드",
    title: "그룹 C · 역추세·그리드·올라운더 (REVERSAL_GRID)",
    championLabel: "그룹 C 역추세 1위",
    icon: "🔄",
    regimeFit: "역추세·그리드형 특화 · 박스권 분할·과매도 반등·VWAP 올라운더",
    detailDesc:
      "볼린저 밴드 역추세(bot_05), 다단계 분할 매수 그리드(bot_06), 잭 켈로그 VWAP/LRC 올라운더(bot_10)가 속한 그룹 C 역추세·그리드 전략군입니다.",
    color: "#5eead4",
    bg: "rgba(20, 184, 166, 0.16)",
    border: "rgba(45, 212, 191, 0.45)",
    sectionBg: "linear-gradient(135deg, rgba(20, 184, 166, 0.08), rgba(15, 23, 42, 0.72))",
    sectionBorder: "rgba(45, 212, 191, 0.34)",
  },
};

// [Antigravity-Doc] 10대 봇 개별 전략군 소속 코드(groupCode), 세부 전략명(subType), 장세 적합성(marketFit) 매핑
const BOT_STRATEGY_META_UI = {
  bot_01: { groupCode: "VOLATILITY_BREAKOUT", subType: "변동성 돌파", marketFit: "BULL 장중 돌파 · 횡보/휩소 BLOCK" },
  bot_02: { groupCode: "TREND_SWING", subType: "ATR 추세추종", marketFit: "BULL 중기 추세 · 횡보/휩소 BLOCK" },
  bot_03: { groupCode: "TREND_SWING", subType: "듀얼 모멘텀", marketFit: "BULL 주도주 스윙 · 횡보/휩소 BLOCK" },
  bot_04: { groupCode: "VOLATILITY_BREAKOUT", subType: "스퀴즈 VCP 돌파", marketFit: "BULL·응축 돌파 · 스퀴즈 시 조건부 ALLOW" },
  bot_05: { groupCode: "REVERSAL_GRID", subType: "볼린저 역추세", marketFit: "SIDEWAYS 과매도 반등 · 패닉 폭락 BLOCK" },
  bot_06: { groupCode: "REVERSAL_GRID", subType: "분할 매수 그리드", marketFit: "SIDEWAYS 박스권 분할 · 급락 쇼크 BLOCK" },
  bot_07: { groupCode: "TREND_SWING", subType: "MACD+RSI 추세", marketFit: "BULL 정배열 추세 · 횡보/휩소 BLOCK" },
  bot_08: { groupCode: "TREND_SWING", subType: "20일선 눌림목", marketFit: "상승 눌림·횡보 반등 · 급락 쇼크 BLOCK" },
  bot_09: { groupCode: "VOLATILITY_BREAKOUT", subType: "거래량 스캘핑", marketFit: "BULL·거래량 폭발 · 조건부 ALLOW" },
  bot_10: { groupCode: "REVERSAL_GRID", subType: "VWAP·LRC 올라운더", marketFit: "멀티 레짐(돌파+반등) · 패닉 쇼크 BLOCK" },
};

/**
 * [Antigravity-Doc] 봇 ID 또는 봇 객체로부터 통합 전략군 메타정보(색상, 그룹명, 세부유형, 장세적합성)를 해석한다.
 * - 레거시 별칭 정규화 및 백엔드 응답 필드(`strategy_group_code`, `strategy_group`) 폴백을 지원한다.
 * @param {string|object} botOrId - 봇 ID 문자열 또는 봇 상태 객체
 * @returns {object} 통합 전략군 UI 메타 객체
 */
function getBotStrategyMeta(botOrId) {
  const rawId = typeof botOrId === "string" ? botOrId : botOrId?.bot_id;
  const botId = LEGACY_BOT_OVERRIDE_ALIAS_UI[rawId] || rawId;
  const botMeta = BOT_STRATEGY_META_UI[botId];
  let groupCode = botMeta?.groupCode;
  if (!groupCode && typeof botOrId === "object" && botOrId) {
    if (botOrId.strategy_group_code && STRATEGY_GROUP_META_UI[botOrId.strategy_group_code]) {
      groupCode = botOrId.strategy_group_code;
    } else if (botOrId.strategy_group && STRATEGY_GROUP_META_UI[botOrId.strategy_group]) {
      groupCode = botOrId.strategy_group;
    } else if (String(botOrId.strategy_group || "").includes("역추세") || String(botOrId.strategy_group || "").includes("그리드")) {
      groupCode = "REVERSAL_GRID";
    } else if (String(botOrId.strategy_group || "").includes("변동성") || String(botOrId.strategy_group || "").includes("돌파")) {
      groupCode = "VOLATILITY_BREAKOUT";
    } else if (String(botOrId.strategy_group || "").includes("추세") || String(botOrId.strategy_group || "").includes("스윙")) {
      groupCode = "TREND_SWING";
    }
  }
  const groupMeta = STRATEGY_GROUP_META_UI[groupCode] || STRATEGY_GROUP_META_UI.TREND_SWING;
  return {
    botId,
    groupCode: groupMeta.code,
    group: groupMeta.group,
    groupTitle: groupMeta.title,
    championLabel: groupMeta.championLabel,
    icon: groupMeta.icon,
    color: groupMeta.color,
    bg: groupMeta.bg,
    border: groupMeta.border,
    sectionBg: groupMeta.sectionBg,
    sectionBorder: groupMeta.sectionBorder,
    detailDesc: groupMeta.detailDesc,
    subType: (typeof botOrId === "object" && botOrId?.strategy_sub_label) || botMeta?.subType || "알고리즘",
    marketFit: (typeof botOrId === "object" && botOrId?.strategy_rule) || botMeta?.marketFit || groupMeta.regimeFit,
  };
}

/**
 * [Antigravity-Doc] 봇의 전략군(추세·스윙 / 변동성·돌파 / 역추세·그리드) 및 선택적 세부전략 배지를 렌더링한다.
 * @param {string|object} botOrId - 봇 ID 또는 봇 객체
 * @param {{showSubType?: boolean, compact?: boolean}} [options] - 세부 전략명 표시 여부 및 컴팩트 모드
 * @returns {JSX.Element} 전략군 배지 요소
 */
function renderStrategyGroupBadge(botOrId, { showSubType = false, compact = false } = {}) {
  const meta = getBotStrategyMeta(botOrId);
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "4px",
        flexWrap: "wrap",
      }}
      title={`${meta.groupTitle} · ${meta.subType} (${meta.marketFit})`}
    >
      <span
        style={{
          fontSize: compact ? "10.5px" : "11px",
          padding: compact ? "2px 6px" : "2px 8px",
          borderRadius: "5px",
          fontWeight: 700,
          background: meta.bg,
          color: meta.color,
          border: `1px solid ${meta.border}`,
          whiteSpace: "nowrap",
        }}
      >
        {meta.icon} {meta.group}
      </span>
      {showSubType && (
        <span
          style={{
            fontSize: compact ? "10px" : "10.5px",
            padding: compact ? "2px 6px" : "2px 7px",
            borderRadius: "5px",
            fontWeight: 600,
            background: "rgba(148, 163, 184, 0.14)",
            color: "#cbd5e1",
            border: "1px solid rgba(148, 163, 184, 0.28)",
            whiteSpace: "nowrap",
          }}
        >
          {meta.subType}
        </span>
      )}
    </span>
  );
}

/**
 * [Antigravity-Doc] AI 장세 필터 객체(`regime_filter`)에서 10대 봇별 진입 허용/차단(`ALLOW`/`BLOCK`) 맵을 안전하게 파싱한다.
 * - 문자열 JSON 또는 객체 형태를 모두 지원하며 누락된 봇은 기본값 `"ALLOW"`로 채운다.
 * @param {object|null} rf - 백엔드 `regime_filter` 페이로드
 * @returns {Record<string, "ALLOW"|"BLOCK">} 10대 봇별 스위치 상태 맵
 */
function parseRegimeBotOverrides(rf) {
  const result = {};
  for (const id of ALL_BOT_IDS_UI) result[id] = "ALLOW";
  if (!rf || typeof rf !== "object") return result;

  let raw = rf.final_bot_overrides || rf.final_bot_overrides_json || rf.bot_overrides_json || rf.bot_overrides;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = null;
    }
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      const mappedKey = LEGACY_BOT_OVERRIDE_ALIAS_UI[k] || k;
      if (mappedKey in result) {
        result[mappedKey] = String(v || "ALLOW").toUpperCase() === "BLOCK" ? "BLOCK" : "ALLOW";
      }
    }
  }
  return result;
}

/**
 * [Antigravity-Doc] AI 장세 필터에서 매수 금지 블랙리스트 티커 배열(예: `["KRW-XXX"]`)을 파싱한다.
 * @param {object|null} rf - 백엔드 `regime_filter` 페이로드
 * @returns {string[]} 정제된 블랙리스트 마켓 코드 목록
 */
function parseRegimeBlacklist(rf) {
  if (!rf || typeof rf !== "object") return [];
  let raw = rf.blacklist_tickers !== undefined ? rf.blacklist_tickers : rf.blacklist_tickers_json;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = [];
    }
  }
  if (!Array.isArray(raw)) return [];
  return raw.map((t) => String(t || "").trim()).filter(Boolean);
}

/**
 * [Antigravity-Doc] 시장 장세 코드(`BULL`, `BEAR`, `HIGH_VOLATILITY_SHOCK`, `SIDEWAYS`)에 대응하는
 * 한글 라벨 및 UI 배지 스타일(색상/배경/테두리)을 반환한다.
 * @param {string} regime - 시장 체제 코드
 * @returns {{code: string, label: string, color: string, bg: string, border: string}}
 */
function getMarketRegimeMeta(regime) {
  const key = String(regime || "SIDEWAYS").trim().toUpperCase();
  if (key === "BULL") {
    return {
      code: "BULL",
      label: "BULL (상승 추세장)",
      color: "#4ade80",
      bg: "rgba(34, 197, 94, 0.16)",
      border: "rgba(34, 197, 94, 0.4)",
    };
  }
  if (key === "BEAR") {
    return {
      code: "BEAR",
      label: "BEAR (하락 방어장)",
      color: "#f87171",
      bg: "rgba(239, 68, 68, 0.18)",
      border: "rgba(239, 68, 68, 0.45)",
    };
  }
  if (key === "HIGH_VOLATILITY_SHOCK") {
    return {
      code: "HIGH_VOLATILITY_SHOCK",
      label: "HIGH_VOLATILITY_SHOCK (돌발 악재)",
      color: "#fca5a5",
      bg: "rgba(239, 68, 68, 0.25)",
      border: "rgba(239, 68, 68, 0.6)",
    };
  }
  return {
    code: key || "SIDEWAYS",
    label: key === "SIDEWAYS" ? "SIDEWAYS (박스권 횡보장)" : key || "SIDEWAYS",
    color: "#facc15",
    bg: "rgba(234, 179, 8, 0.16)",
    border: "rgba(234, 179, 8, 0.4)",
  };
}

/**
 * [Antigravity-Doc] 특정 봇에 대한 AI 게이트웨이 최종 진입 판정(허용/보류/차단)과 비중(%), 툴팁 사유를 계산한다.
 * - 글로벌 리스크 경보(`final_risk_alert`, `HALT_NEW_BUYS`, `EMERGENCY_CLOSE_ALL`, 비중 0%) 또는
 *   개별 봇 오버라이드(`BLOCK`) 시 신규 매수만 보류하며 기존 보유 포지션 익절/손절 감시는 유지됨을 안내한다.
 * @param {object|null} rf - `regime_filter` 객체
 * @param {string} botId - 대상 봇 ID
 * @returns {object} 배지 표시 문구, 허용 여부, 스타일 정보
 */
function getBotGatewayBadgeInfo(rf, botId) {
  const overrides = parseRegimeBotOverrides(rf);
  const overrideState = overrides[botId] || "ALLOW";
  const multRaw =
    rf && rf.final_position_multiplier !== undefined && rf.final_position_multiplier !== null
      ? Number(rf.final_position_multiplier)
      : 1.0;
  const mult = Number.isFinite(multRaw) ? multRaw : 1.0;
  const multPct = Math.round(mult * 100);
  const action = String(rf?.recommended_action || rf?.final_recommended_action || "NORMAL").toUpperCase();
  const isRiskAlert = Number(rf?.final_risk_alert || 0) === 1;
  const isGlobalHalt = isRiskAlert || action === "HALT_NEW_BUYS" || action === "EMERGENCY_CLOSE_ALL" || mult <= 0;
  const isBlocked = isGlobalHalt || overrideState === "BLOCK";
  const regimeCode = String(rf?.market_regime || rf?.regime_status || "SIDEWAYS").toUpperCase();

  if (isBlocked) {
    return {
      allowed: false,
      overrideState,
      multPct,
      shortText: isGlobalHalt ? "🟡 AI 진입차단" : "🟡 AI 진입보류",
      badgeText: "🟡 AI 신규진입 일시보류 (장세 불일치 · 보유물량 익절/손절 감시중)",
      detailReason: isGlobalHalt
        ? `전체 리스크 경보(${action}, 비중 ${multPct}%)로 신규 매수 일시 차단 · 기존 보유 포지션 익절/손절/트레일링 스탑 정상 감시중`
        : `${regimeCode} 장세 대응 봇 스위치(${botId}: BLOCK) 적용 · 신규 매수만 보류하고 기존 보유 포지션은 고유 알고리즘으로 안전 청산 감시중`,
      color: "#fde047",
      bg: "rgba(234, 179, 8, 0.16)",
      border: "rgba(234, 179, 8, 0.45)",
    };
  }
  return {
    allowed: true,
    overrideState,
    multPct,
    shortText: `🟢 AI 허용 (${multPct}%)`,
    badgeText: `🟢 AI 신규매수 허용 (비중 ${multPct}%)`,
    detailReason: `${regimeCode} 장세에서 ${botId} 신규 매수 진입 허용 (최종 투자 비중 ${multPct}%)`,
    color: "#4ade80",
    bg: "rgba(34, 197, 94, 0.16)",
    border: "rgba(34, 197, 94, 0.4)",
  };
}

/**
 * [Antigravity-Doc] 통계 선 그래프 컴포넌트 (`ProfitLineChart`, 요구사항 10, 11)
 * - 2026.10.01 기준일 이후의 일간/주간/월간 누적 차익 시계열을 가로 스크롤 가능한 SVG 꺾은선 그래프로 렌더링한다.
 * - 데이터 변경 시 우측 최신 시점으로 자동 스크롤되며, 0원 기준선·최대/최소값 축 라벨·체결 유무별 마커 색상을 표시한다.
 */
function ProfitLineChart({ series, periodLabel, selectedLabel = null, onSelectPoint = null }) {
  const scrollContainerRef = useRef(null);

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollLeft = scrollContainerRef.current.scrollWidth;
    }
  }, [series, periodLabel]);

  if (!series || series.length === 0) {
    return (
      <div style={{ padding: "40px", textAlign: "center", color: "#94a3b8" }}>
        2026.10.01 이후 집계된 차익 데이터가 없습니다.
      </div>
    );
  }

  const padLeft = 85;
  const padRight = 35;
  const padTop = 45;
  const padBottom = 45;
  const minPointGap = 72;
  const width = Math.max(860, padLeft + padRight + Math.max(0, series.length - 1) * minPointGap);
  const height = 285;

  const getPointValue = (d) => (d.has_trade === false ? 0 : Number(d.cumulative_profit ?? d.profit ?? 0));
  const values = series.map(getPointValue);
  const minVal = Math.min(0, ...values);
  const maxVal = Math.max(0, ...values);
  const isAllZero = maxVal === 0 && minVal === 0;
  const rawRange = isAllZero ? 1 : maxVal - minVal;
  // 상하단에 15% 여유를 주어 데이터 포인트 텍스트가 SVG 경계나 축과 겹치지 않게 함
  const range = isAllZero ? 1 : rawRange * 1.25;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const points = series.map((item, idx) => {
    const val = getPointValue(item);
    const x =
      series.length === 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (series.length - 1)) * plotW;
    const y = isAllZero
      ? padTop + plotH / 2
      : padTop + plotH - ((val - minVal) / range) * plotH - (isAllZero ? 0 : plotH * 0.1);
    return { x, y, displayValue: val, ...item };
  });

  const polylinePoints = points.map((p) => `${p.x},${p.y}`).join(" ");
  const zeroY = isAllZero
    ? padTop + plotH / 2
    : padTop + plotH - ((0 - minVal) / range) * plotH - (isAllZero ? 0 : plotH * 0.1);
  const showMaxLabel = maxVal > 0 && Math.abs(zeroY - padTop) >= 20;
  const showMinLabel = minVal < 0 && Math.abs(padTop + plotH - zeroY) >= 20;

  return (
    <div>
      <div ref={scrollContainerRef} style={{ width: "100%", overflowX: "auto", paddingBottom: "4px" }}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{
            width: series.length > 12 ? `${width}px` : "100%",
            height: series.length > 12 ? `${height}px` : "auto",
            minWidth: "560px",
            display: "block",
          }}
        >
          {/* 기준선 (0원) */}
          <line
            x1={padLeft}
            y1={zeroY}
            x2={width - padRight}
            y2={zeroY}
            stroke="#334155"
            strokeDasharray="4 4"
            strokeWidth="1"
          />
          <text
            x={padLeft - 12}
            y={zeroY + 4}
            textAnchor="end"
            fill="#94a3b8"
            fontSize="11"
          >
            0원
          </text>
          {showMaxLabel && (
            <text
              x={padLeft - 12}
              y={padTop + 4}
              textAnchor="end"
              fill="#94a3b8"
              fontSize="11"
            >
              +{Math.floor(maxVal).toLocaleString()}원
            </text>
          )}
          {showMinLabel && (
            <text
              x={padLeft - 12}
              y={padTop + plotH + 4}
              textAnchor="end"
              fill="#94a3b8"
              fontSize="11"
            >
              {Math.floor(minVal).toLocaleString()}원
            </text>
          )}

          {/* 선 그래프 */}
          <polyline
            fill="none"
            stroke="#6366f1"
            strokeWidth="3"
            points={polylinePoints}
          />

          {/* 데이터 포인트 및 라벨 */}
          {points.map((pt, i) => {
            const val = pt.displayValue;
            const dayProfit = Math.trunc(Number(pt.profit || 0));
            const hasTrade = Boolean(pt.has_trade);
            const isSelected = Boolean(selectedLabel && pt.label === selectedLabel);
            const isPositive = val > 0;
            const isNegative = val < 0;
            const dotColor = !hasTrade
              ? "#64748b"
              : isPositive
              ? "#ef4444"
              : isNegative
              ? "#3b82f6"
              : "#e2e8f0";
            const dotRadius = isSelected ? 7 : hasTrade ? 5.5 : 3.5;
            const textColor = isSelected ? "#38bdf8" : !hasTrade ? "#94a3b8" : "#f8fafc";
            const textWeight = hasTrade || isSelected ? "700" : "500";
            const tooltipText = hasTrade
              ? `${pt.label}: 당일 ${dayProfit > 0 ? "+" : ""}${dayProfit.toLocaleString()}원 / 누적 ${Math.floor(val).toLocaleString()}원${onSelectPoint ? " (클릭하여 하단 일일 수익 게시물 열람)" : ""}`
              : `${pt.label}: 0원 (거래 없음)${onSelectPoint ? " (클릭하여 하단 게시물 위치 이동)" : ""}`;

            return (
              <g
                key={pt.label + i}
                style={{ cursor: "pointer" }}
                onClick={() => {
                  if (typeof onSelectPoint === "function") {
                    onSelectPoint(pt.label);
                  }
                }}
              >
                <title>{tooltipText}</title>
                {isSelected && (
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={dotRadius + 4.5}
                    fill="rgba(56, 189, 248, 0.18)"
                    stroke="#38bdf8"
                    strokeWidth="1.5"
                  />
                )}
                <circle cx={pt.x} cy={pt.y} r={dotRadius} fill={dotColor} stroke="#0b0f19" strokeWidth="2" />
                <text
                  x={pt.x}
                  y={Math.max(18, pt.y - 10)}
                  textAnchor="middle"
                  fill={textColor}
                  fontSize="11"
                  fontWeight={textWeight}
                >
                  {Math.floor(val).toLocaleString()}원
                </text>
                <text
                  x={pt.x}
                  y={height - 14}
                  textAnchor="middle"
                  fill={isSelected ? "#38bdf8" : "#94a3b8"}
                  fontWeight={isSelected ? "700" : "400"}
                  fontSize="11"
                >
                  {pt.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "6px", textAlign: "right" }}>
        * 통계 시작 기준일: 2026.10.01 ({periodLabel} 차익 추이 · 거래 없는 날은 0원 표기
        {onSelectPoint ? " · 포인트 클릭 시 하단 일일 수익 게시물 연동" : ""})
      </div>
    </div>
  );
}

/**
 * [Antigravity-Doc] 일일 수익 게시판 컴포넌트 (`DailyProfitBoard`)
 * - 일간 차익 추이 선 그래프 하단에 최신 일자순(역순) 게시물 목록 형태로 일일 실현 수익 및 누적 차익을 표출한다.
 * - 전체/거래일만/수익일/손실일 필터, 10건 단위 페이지네이션, 게시물 클릭 시 당일 청산 거래 상세 아코디언 열람을 지원한다.
 */
function DailyProfitBoard({ dailySeries = [], mode = "live", selectedDateSignal = null, onOpenTradeChart = null }) {
  const PAGE_SIZE = 10;
  const [filterType, setFilterType] = useState("all"); // "all" | "traded" | "profit" | "loss"
  const [page, setPage] = useState(1);
  const [expandedDate, setExpandedDate] = useState(null);
  const boardContainerRef = useRef(null);

  const todayKstStr = useMemo(() => {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Seoul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
    } catch {
      return new Date().toISOString().slice(0, 10);
    }
  }, []);

  const getWeekdayKor = (dateStr) => {
    const parts = String(dateStr || "").slice(0, 10).split("-").map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return "";
    const [y, m, d] = parts;
    const dayIdx = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return ["일", "월", "화", "수", "목", "금", "토"][dayIdx] || "";
  };

  // 최신 일자가 최상단 게시물로 오도록 역순 정렬
  const reversedList = useMemo(() => {
    if (!Array.isArray(dailySeries)) return [];
    return [...dailySeries].reverse();
  }, [dailySeries]);

  const summary = useMemo(() => {
    const totalDays = reversedList.length;
    let tradedDays = 0;
    let profitDays = 0;
    let lossDays = 0;
    let flatTradedDays = 0;
    let totalRealizedProfit = 0;

    for (const item of reversedList) {
      const p = Math.trunc(Number(item?.profit || 0));
      const hasTrade = Boolean(item?.has_trade);
      totalRealizedProfit += p;
      if (hasTrade) {
        tradedDays += 1;
        if (p > 0) profitDays += 1;
        else if (p < 0) lossDays += 1;
        else flatTradedDays += 1;
      }
    }

    const avgTradedProfit = tradedDays > 0 ? Math.trunc(totalRealizedProfit / tradedDays) : 0;
    const latestCumulative =
      reversedList.length > 0 ? Math.trunc(Number(reversedList[0]?.cumulative_profit ?? totalRealizedProfit)) : 0;

    return {
      totalDays,
      tradedDays,
      profitDays,
      lossDays,
      flatTradedDays,
      avgTradedProfit,
      latestCumulative,
    };
  }, [reversedList]);

  const filteredList = useMemo(() => {
    if (filterType === "traded") {
      return reversedList.filter((d) => Boolean(d.has_trade));
    }
    if (filterType === "profit") {
      return reversedList.filter((d) => Boolean(d.has_trade) && Number(d.profit || 0) > 0);
    }
    if (filterType === "loss") {
      return reversedList.filter((d) => Boolean(d.has_trade) && Number(d.profit || 0) < 0);
    }
    return reversedList;
  }, [reversedList, filterType]);

  const totalPages = Math.max(1, Math.ceil(filteredList.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);

  useEffect(() => {
    setPage(1);
    setExpandedDate(null);
  }, [mode]);

  // 상단 일간 선 그래프 포인트 클릭 시 해당 일자 게시물로 자동 이동 및 본문 펼침
  useEffect(() => {
    if (!selectedDateSignal?.date || reversedList.length === 0) return;
    const targetDate = selectedDateSignal.date;
    const idxInFiltered = filteredList.findIndex((d) => d.label === targetDate);
    if (idxInFiltered >= 0) {
      setPage(Math.floor(idxInFiltered / PAGE_SIZE) + 1);
      setExpandedDate(targetDate);
    } else {
      const idxInAll = reversedList.findIndex((d) => d.label === targetDate);
      if (idxInAll >= 0) {
        setFilterType("all");
        setPage(Math.floor(idxInAll / PAGE_SIZE) + 1);
        setExpandedDate(targetDate);
      }
    }
    if (boardContainerRef.current) {
      boardContainerRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [selectedDateSignal, reversedList, filteredList]);

  const pagedItems = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredList.slice(start, start + PAGE_SIZE);
  }, [filteredList, currentPage]);

  const handleFilterChange = (nextFilter) => {
    setFilterType(nextFilter);
    setPage(1);
  };

  return (
    <div
      ref={boardContainerRef}
      style={{
        borderTop: "1px solid rgba(255, 255, 255, 0.08)",
        marginTop: "20px",
        paddingTop: "20px",
      }}
    >
      {/* 게시판 상단 헤더 및 필터 바 */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
          marginBottom: "14px",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <h4 style={{ margin: 0, fontSize: "15.5px", fontWeight: 700, color: "#f8fafc" }}>
              📋 일일 수익 게시판 (Daily Profit Posts)
            </h4>
            <span
              style={{
                fontSize: "11px",
                padding: "2px 8px",
                borderRadius: "12px",
                background: mode === "live" ? "rgba(239, 68, 68, 0.18)" : "rgba(16, 185, 129, 0.18)",
                color: mode === "live" ? "#fca5a5" : "#6ee7b7",
                border: `1px solid ${mode === "live" ? "rgba(239, 68, 68, 0.4)" : "rgba(16, 185, 129, 0.4)"}`,
                fontWeight: 700,
              }}
            >
              {mode === "live" ? "⚡ 실계좌 일일 정산" : "🏆 가상 아레나 일일 정산"}
            </span>
          </div>
          <p style={{ margin: "4px 0 0 0", fontSize: "12px", color: "#94a3b8" }}>
            일자별 실현 수익을 최신 게시물 순으로 확인하며, 게시물을 클릭하면 당일 청산 체결 상세 내역이 펼쳐집니다.
          </p>
        </div>

        {/* 게시물 분류 필터 버튼 그룹 */}
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {[
            { key: "all", label: `전체 (${summary.totalDays})` },
            { key: "traded", label: `거래일만 (${summary.tradedDays})` },
            { key: "profit", label: `수익일 (${summary.profitDays})` },
            { key: "loss", label: `손실일 (${summary.lossDays})` },
          ].map((tab) => {
            const active = filterType === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                className={active ? "btn btn-primary" : "btn btn-outline"}
                onClick={() => handleFilterChange(tab.key)}
                style={{
                  padding: "5px 11px",
                  fontSize: "12px",
                  fontWeight: active ? 700 : 500,
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 일일 수익 요약 지표 바 */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
          gap: "10px",
          marginBottom: "14px",
        }}
      >
        <div
          style={{
            background: "rgba(15, 23, 42, 0.55)",
            border: "1px solid rgba(255, 255, 255, 0.06)",
            borderRadius: "10px",
            padding: "10px 14px",
          }}
        >
          <div style={{ fontSize: "11.5px", color: "#94a3b8", marginBottom: "4px" }}>집계 일수 / 체결 발생일</div>
          <div style={{ fontSize: "14px", fontWeight: 700, color: "#f8fafc" }}>
            총 {summary.totalDays}일 중 <span style={{ color: "#38bdf8" }}>{summary.tradedDays}일</span> 체결
          </div>
        </div>
        <div
          style={{
            background: "rgba(15, 23, 42, 0.55)",
            border: "1px solid rgba(255, 255, 255, 0.06)",
            borderRadius: "10px",
            padding: "10px 14px",
          }}
        >
          <div style={{ fontSize: "11.5px", color: "#94a3b8", marginBottom: "4px" }}>수익 마감일 / 손실 마감일</div>
          <div style={{ fontSize: "14px", fontWeight: 700 }}>
            <span className="pnl-profit">{summary.profitDays}일 수익</span>
            <span style={{ color: "#475569", margin: "0 6px" }}>/</span>
            <span className="pnl-loss">{summary.lossDays}일 손실</span>
          </div>
        </div>
        <div
          style={{
            background: "rgba(15, 23, 42, 0.55)",
            border: "1px solid rgba(255, 255, 255, 0.06)",
            borderRadius: "10px",
            padding: "10px 14px",
          }}
        >
          <div style={{ fontSize: "11.5px", color: "#94a3b8", marginBottom: "4px" }}>거래일 평균 일일 수익</div>
          <div style={{ fontSize: "14px", fontWeight: 700 }}>{renderColoredProfit(summary.avgTradedProfit)}</div>
        </div>
        <div
          style={{
            background: "rgba(15, 23, 42, 0.55)",
            border: "1px solid rgba(255, 255, 255, 0.06)",
            borderRadius: "10px",
            padding: "10px 14px",
          }}
        >
          <div style={{ fontSize: "11.5px", color: "#94a3b8", marginBottom: "4px" }}>기간 총 누적 실현 수익</div>
          <div style={{ fontSize: "14px", fontWeight: 700 }}>{renderColoredProfit(summary.latestCumulative)}</div>
        </div>
      </div>

      {/* 게시물 목록 테이블 */}
      <div className="table-container">
        <table className="board-table">
          <thead>
            <tr>
              <th style={{ width: "62px", textAlign: "center" }}>번호</th>
              <th style={{ width: "148px" }}>기준 일자</th>
              <th>일일 수익 게시물 제목</th>
              <th style={{ width: "130px", textAlign: "center" }}>체결 / 승패</th>
              <th style={{ width: "145px", textAlign: "right" }}>일일 수익 (당일)</th>
              <th style={{ width: "145px", textAlign: "right" }}>누적 차익</th>
            </tr>
          </thead>
          <tbody>
            {pagedItems.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", padding: "32px", color: "#94a3b8" }}>
                  선택한 조건에 해당하는 일일 수익 게시물이 없습니다.
                </td>
              </tr>
            ) : (
              pagedItems.map((day, idx) => {
                const postNo = filteredList.length - ((currentPage - 1) * PAGE_SIZE + idx);
                const dateStr = String(day.label || "");
                const weekday = getWeekdayKor(dateStr);
                const [, mm = "", dd = ""] = dateStr.split("-");
                const isToday = dateStr === todayKstStr;
                const hasTrade = Boolean(day.has_trade);
                const dayProfit = Math.trunc(Number(day.profit || 0));
                const cumProfit = Math.trunc(Number(day.cumulative_profit || 0));
                const tradeCount = Number(day.trade_count || 0);
                const winCount = Number(day.win_count || 0);
                const loseCount = Number(day.lose_count || 0);
                const flatCount = Number(day.flat_count || 0);
                const buyAmount = Math.trunc(Number(day.buy_amount || 0));
                const sellAmount = Math.trunc(Number(day.sell_amount || 0));
                const profitPct = Number(day.profit_pct || 0);
                const markets = Array.isArray(day.markets) ? day.markets : [];
                const tradeItems = Array.isArray(day.items) ? day.items : [];
                const isExpanded = expandedDate === dateStr;

                const isPositive = hasTrade && dayProfit > 0;
                const isNegative = hasTrade && dayProfit < 0;

                const statusBadge = !hasTrade
                  ? {
                      text: "거래없음",
                      bg: "rgba(100, 116, 139, 0.2)",
                      color: "#94a3b8",
                      border: "rgba(100, 116, 139, 0.35)",
                    }
                  : isPositive
                  ? {
                      text: "▲ 수익마감",
                      bg: "rgba(239, 68, 68, 0.16)",
                      color: "#fca5a5",
                      border: "rgba(239, 68, 68, 0.4)",
                    }
                  : isNegative
                  ? {
                      text: "▼ 손실마감",
                      bg: "rgba(59, 130, 246, 0.16)",
                      color: "#93c5fd",
                      border: "rgba(59, 130, 246, 0.4)",
                    }
                  : {
                      text: "- 보합마감",
                      bg: "rgba(148, 163, 184, 0.2)",
                      color: "#e2e8f0",
                      border: "rgba(148, 163, 184, 0.35)",
                    };

                const marketSummaryText =
                  markets.length > 1
                    ? `${markets[0]} 외 ${markets.length - 1}종`
                    : markets.length === 1
                    ? markets[0]
                    : "";

                const postTitle = hasTrade
                  ? `${mm}월 ${dd}일 일일 매매 수익 정산 (${dayProfit > 0 ? "+" : ""}${dayProfit.toLocaleString("ko-KR")}원)`
                  : `${mm}월 ${dd}일 청산 체결 내역 없음 (일일 수익 0원)`;

                return (
                  <React.Fragment key={`daily-post-${dateStr}`}>
                    <tr
                      onClick={() => setExpandedDate(isExpanded ? null : dateStr)}
                      style={{
                        cursor: "pointer",
                        background: isExpanded
                          ? "rgba(56, 189, 248, 0.08)"
                          : isToday
                          ? "rgba(99, 102, 241, 0.05)"
                          : undefined,
                      }}
                    >
                      <td style={{ textAlign: "center", color: "#94a3b8", fontSize: "12px", fontWeight: 600 }}>
                        {postNo}
                      </td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                          <span style={{ fontWeight: 700, color: "#f8fafc", fontSize: "13px" }}>
                            {dateStr}
                            {weekday ? ` (${weekday})` : ""}
                          </span>
                          {isToday && (
                            <span
                              style={{
                                fontSize: "10px",
                                padding: "1px 6px",
                                borderRadius: "8px",
                                background: "rgba(99, 102, 241, 0.25)",
                                color: "#c7d2fe",
                                border: "1px solid rgba(99, 102, 241, 0.45)",
                                fontWeight: 700,
                              }}
                            >
                              오늘
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "10px",
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                            <span
                              style={{
                                fontSize: "11px",
                                padding: "2px 8px",
                                borderRadius: "6px",
                                background: statusBadge.bg,
                                color: statusBadge.color,
                                border: `1px solid ${statusBadge.border}`,
                                fontWeight: 700,
                                whiteSpace: "nowrap",
                              }}
                            >
                              {statusBadge.text}
                            </span>
                            <span
                              style={{
                                fontWeight: hasTrade ? 700 : 500,
                                color: hasTrade ? "#f1f5f9" : "#94a3b8",
                                fontSize: "13px",
                              }}
                            >
                              {postTitle}
                            </span>
                            {hasTrade && marketSummaryText && (
                              <span
                                style={{
                                  fontSize: "11.5px",
                                  color: "#38bdf8",
                                  background: "rgba(56, 189, 248, 0.1)",
                                  padding: "1px 7px",
                                  borderRadius: "10px",
                                }}
                              >
                                {marketSummaryText}
                              </span>
                            )}
                          </div>
                          <span style={{ fontSize: "11.5px", color: isExpanded ? "#38bdf8" : "#64748b", whiteSpace: "nowrap" }}>
                            {isExpanded ? "▾ 접기" : "▸ 열기"}
                          </span>
                        </div>
                      </td>
                      <td style={{ textAlign: "center" }}>
                        {hasTrade ? (
                          tradeCount > 0 ? (
                            <div style={{ fontSize: "12.5px" }}>
                              <strong style={{ color: "#f8fafc" }}>{tradeCount}건</strong>{" "}
                              <span style={{ color: "#94a3b8", fontSize: "11.5px" }}>
                                ({winCount}승 {loseCount}패)
                              </span>
                            </div>
                          ) : (
                            <span style={{ fontSize: "12px", color: "#cbd5e1" }}>체결 완료</span>
                          )
                        ) : (
                          <span style={{ color: "#64748b" }}>-</span>
                        )}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <div style={{ fontWeight: 700 }}>{renderColoredProfit(dayProfit)}</div>
                        {hasTrade && buyAmount > 0 && (
                          <div
                            style={{
                              fontSize: "11px",
                              marginTop: "2px",
                              fontWeight: 600,
                              color: profitPct > 0 ? "#ef4444" : profitPct < 0 ? "#3b82f6" : "#94a3b8",
                            }}
                          >
                            {profitPct > 0 ? `+${profitPct.toFixed(2)}%` : `${profitPct.toFixed(2)}%`}
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: "right", fontWeight: 700 }}>{renderColoredProfit(cumProfit)}</td>
                    </tr>

                    {/* 게시물 본문 상세 펼침 영역 */}
                    {isExpanded && (
                      <tr>
                        <td
                          colSpan={6}
                          style={{
                            background: "rgba(11, 15, 25, 0.72)",
                            padding: "16px 18px",
                            borderBottom: "1px solid rgba(56, 189, 248, 0.25)",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              flexWrap: "wrap",
                              gap: "8px",
                              marginBottom: "12px",
                            }}
                          >
                            <div style={{ fontSize: "14px", fontWeight: 700, color: "#f8fafc" }}>
                              📄 {dateStr} {weekday ? `(${weekday})` : ""} 일일 수익 게시물 상세 내역
                            </div>
                            <button
                              type="button"
                              className="btn btn-outline"
                              onClick={() => setExpandedDate(null)}
                              style={{ padding: "3px 10px", fontSize: "11.5px" }}
                            >
                              ✕ 닫기
                            </button>
                          </div>

                          {/* 게시물 본문 상단 4대 요약 카드 */}
                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
                              gap: "10px",
                              marginBottom: hasTrade && tradeItems.length > 0 ? "14px" : "4px",
                            }}
                          >
                            <div
                              style={{
                                background: "rgba(30, 41, 59, 0.55)",
                                borderRadius: "8px",
                                padding: "10px 12px",
                                border: "1px solid rgba(255, 255, 255, 0.06)",
                              }}
                            >
                              <div style={{ fontSize: "11px", color: "#94a3b8", marginBottom: "4px" }}>당일 실현 수익</div>
                              <div style={{ fontSize: "14px", fontWeight: 700 }}>
                                {renderColoredProfit(dayProfit)}
                                {hasTrade && buyAmount > 0 && (
                                  <span
                                    style={{
                                      marginLeft: "6px",
                                      fontSize: "11.5px",
                                      color: profitPct > 0 ? "#ef4444" : profitPct < 0 ? "#3b82f6" : "#94a3b8",
                                    }}
                                  >
                                    ({profitPct > 0 ? `+${profitPct.toFixed(2)}%` : `${profitPct.toFixed(2)}%`})
                                  </span>
                                )}
                              </div>
                            </div>

                            <div
                              style={{
                                background: "rgba(30, 41, 59, 0.55)",
                                borderRadius: "8px",
                                padding: "10px 12px",
                                border: "1px solid rgba(255, 255, 255, 0.06)",
                              }}
                            >
                              <div style={{ fontSize: "11px", color: "#94a3b8", marginBottom: "4px" }}>
                                청산 매수원금 → 매도정산금
                              </div>
                              <div style={{ fontSize: "12.5px", fontWeight: 700, color: "#e2e8f0" }}>
                                {buyAmount > 0
                                  ? `${buyAmount.toLocaleString("ko-KR")}원 → ${sellAmount.toLocaleString("ko-KR")}원`
                                  : "-"}
                              </div>
                            </div>

                            <div
                              style={{
                                background: "rgba(30, 41, 59, 0.55)",
                                borderRadius: "8px",
                                padding: "10px 12px",
                                border: "1px solid rgba(255, 255, 255, 0.06)",
                              }}
                            >
                              <div style={{ fontSize: "11px", color: "#94a3b8", marginBottom: "4px" }}>당일 청산 성적</div>
                              <div style={{ fontSize: "13px", fontWeight: 700, color: "#f8fafc" }}>
                                {hasTrade
                                  ? `${tradeCount}건 (${winCount}승 ${loseCount}패${flatCount > 0 ? ` ${flatCount}무` : ""})`
                                  : "청산 거래 없음 (0건)"}
                              </div>
                            </div>

                            <div
                              style={{
                                background: "rgba(30, 41, 59, 0.55)",
                                borderRadius: "8px",
                                padding: "10px 12px",
                                border: "1px solid rgba(255, 255, 255, 0.06)",
                              }}
                            >
                              <div style={{ fontSize: "11px", color: "#94a3b8", marginBottom: "4px" }}>당일 마감 누적 차익</div>
                              <div style={{ fontSize: "14px", fontWeight: 700 }}>{renderColoredProfit(cumProfit)}</div>
                            </div>
                          </div>

                          {/* 당일 개별 청산 체결 내역 리스트 */}
                          {!hasTrade ? (
                            <div
                              style={{
                                padding: "12px 14px",
                                borderRadius: "8px",
                                background: "rgba(15, 23, 42, 0.6)",
                                color: "#94a3b8",
                                fontSize: "12.5px",
                              }}
                            >
                              해당 일자({dateStr})에는 매도(청산) 완료된 거래가 없어 일일 수익이 0원으로 기록되었습니다.
                            </div>
                          ) : tradeItems.length > 0 ? (
                            <div style={{ overflowX: "auto" }}>
                              <table
                                style={{
                                  width: "100%",
                                  borderCollapse: "collapse",
                                  fontSize: "12.5px",
                                  background: "rgba(15, 23, 42, 0.55)",
                                  borderRadius: "8px",
                                }}
                              >
                                <thead>
                                  <tr
                                    style={{
                                      background: "rgba(30, 41, 59, 0.85)",
                                      borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
                                    }}
                                  >
                                    <th style={{ padding: "8px 10px", textAlign: "left", color: "#94a3b8" }}>청산 시각</th>
                                    <th style={{ padding: "8px 10px", textAlign: "left", color: "#94a3b8" }}>담당 봇</th>
                                    <th style={{ padding: "8px 10px", textAlign: "left", color: "#94a3b8" }}>마켓</th>
                                    <th style={{ padding: "8px 10px", textAlign: "right", color: "#94a3b8" }}>매수 금액 (단가)</th>
                                    <th style={{ padding: "8px 10px", textAlign: "right", color: "#94a3b8" }}>매도 금액 (단가)</th>
                                    <th style={{ padding: "8px 10px", textAlign: "right", color: "#94a3b8" }}>실현 손익</th>
                                    <th style={{ padding: "8px 10px", textAlign: "left", color: "#94a3b8" }}>청산 사유</th>
                                    {onOpenTradeChart && (
                                      <th style={{ padding: "8px 10px", textAlign: "center", color: "#94a3b8" }}>타점</th>
                                    )}
                                  </tr>
                                </thead>
                                <tbody>
                                  {tradeItems.map((tr, tIdx) => (
                                    <tr
                                      key={`daily-tr-${dateStr}-${tr.id || tIdx}`}
                                      style={{ borderBottom: "1px solid rgba(255, 255, 255, 0.05)" }}
                                    >
                                      <td style={{ padding: "8px 10px", color: "#cbd5e1", whiteSpace: "nowrap" }}>
                                        {String(tr.sell_date || tr.buy_date || "-").slice(11, 19) ||
                                          String(tr.sell_date || "-").slice(0, 19)}
                                      </td>
                                      <td style={{ padding: "8px 10px", fontWeight: 700, color: "#f8fafc" }}>
                                        {tr.bot_nickname || BOT_SHORT_LABELS_UI[tr.bot_id] || tr.bot_id}
                                      </td>
                                      <td style={{ padding: "8px 10px", fontWeight: 700, color: "#38bdf8" }}>{tr.market}</td>
                                      <td style={{ padding: "8px 10px", textAlign: "right", color: "#cbd5e1" }}>
                                        <div>{formatKRW(tr.buy_amount)}</div>
                                        <div style={{ fontSize: "11px", color: "#64748b" }}>
                                          {formatCoinUnitPrice(tr.buy_price)}원
                                        </div>
                                      </td>
                                      <td style={{ padding: "8px 10px", textAlign: "right", color: "#cbd5e1" }}>
                                        <div>{formatKRW(tr.sell_amount)}</div>
                                        <div style={{ fontSize: "11px", color: "#64748b" }}>
                                          {formatCoinUnitPrice(tr.sell_price)}원
                                        </div>
                                      </td>
                                      <td style={{ padding: "8px 10px", textAlign: "right", fontWeight: 700 }}>
                                        <div>{renderColoredProfit(tr.profit_krw)}</div>
                                        <div
                                          style={{
                                            fontSize: "11px",
                                            color:
                                              Number(tr.profit_pct) > 0
                                                ? "#ef4444"
                                                : Number(tr.profit_pct) < 0
                                                ? "#3b82f6"
                                                : "#94a3b8",
                                          }}
                                        >
                                          {Number(tr.profit_pct) > 0 ? `+${tr.profit_pct}%` : `${tr.profit_pct}%`}
                                        </div>
                                      </td>
                                      <td style={{ padding: "8px 10px", color: "#94a3b8", fontSize: "11.5px" }}>
                                        {tr.sell_reason || "-"}
                                      </td>
                                      {onOpenTradeChart && (
                                        <td style={{ padding: "8px 10px", textAlign: "center" }}>
                                          <button
                                            type="button"
                                            className="btn btn-outline"
                                            style={{ padding: "3px 8px", fontSize: "11px" }}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onOpenTradeChart({
                                                market: tr.market || "KRW-BTC",
                                                bot_id: tr.bot_id || "all",
                                                mode,
                                                unit: 15,
                                              });
                                            }}
                                          >
                                            📈 차트
                                          </button>
                                        </td>
                                      )}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                              {tradeCount > tradeItems.length && (
                                <div style={{ fontSize: "11.5px", color: "#94a3b8", marginTop: "6px", textAlign: "right" }}>
                                  * 당일 총 {tradeCount}건 중 최근 {tradeItems.length}건을 표시합니다. 전체 원장은 하단 거래 내역 게시판에서 확인할 수 있습니다.
                                </div>
                              )}
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* 일일 수익 게시판 페이지네이션 바 (10건 단위) */}
      {totalPages > 1 && (
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            gap: "6px",
            marginTop: "16px",
            flexWrap: "wrap",
          }}
        >
          <button
            type="button"
            className="btn btn-outline"
            disabled={currentPage <= 1}
            onClick={() => setPage(1)}
            style={{ padding: "5px 10px", fontSize: "12px" }}
          >
            « 처음
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={currentPage <= 1}
            onClick={() => setPage((prev) => Math.max(1, prev - 1))}
            style={{ padding: "5px 11px", fontSize: "12px" }}
          >
            ‹ 이전
          </button>

          {(() => {
            const pages = [];
            const maxButtons = 7;
            let start = Math.max(1, currentPage - Math.floor(maxButtons / 2));
            let end = Math.min(totalPages, start + maxButtons - 1);
            if (end - start + 1 < maxButtons) {
              start = Math.max(1, end - maxButtons + 1);
            }
            for (let p = start; p <= end; p++) {
              pages.push(
                <button
                  key={`daily-board-p-${p}`}
                  type="button"
                  className={p === currentPage ? "btn btn-primary" : "btn btn-outline"}
                  onClick={() => setPage(p)}
                  style={{
                    padding: "5px 11px",
                    fontSize: "12px",
                    minWidth: "32px",
                    fontWeight: p === currentPage ? 700 : 500,
                  }}
                >
                  {p}
                </button>
              );
            }
            return pages;
          })()}

          <button
            type="button"
            className="btn btn-outline"
            disabled={currentPage >= totalPages}
            onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
            style={{ padding: "5px 11px", fontSize: "12px" }}
          >
            다음 ›
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={currentPage >= totalPages}
            onClick={() => setPage(totalPages)}
            style={{ padding: "5px 10px", fontSize: "12px" }}
          >
            끝 »
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * [Antigravity-Doc] 차익 추이 선 그래프 + 하단 일일 수익 게시물 영역 통합 섹션 (`ProfitTrendSection`)
 * - 상단에는 선택된 기간(일간/주간/월간) 차익 추이 선 그래프를 표시하고,
 *   하단에는 일일 수익을 게시물 목록·상세 펼침 형태로 열람할 수 있는 `DailyProfitBoard`를 연동 배치한다.
 */
function ProfitTrendSection({
  chartSeries,
  dailySeries,
  periodLabel,
  statsPeriodTab,
  statsModeTab,
  onOpenTradeChart,
}) {
  const [selectedDateSignal, setSelectedDateSignal] = useState(null);

  const handleSelectChartPoint = (label) => {
    if (statsPeriodTab === "daily" && label) {
      setSelectedDateSignal({ date: label, seq: Date.now() });
    }
  };

  return (
    <div className="card">
      <h3 style={{ fontSize: "16px", fontWeight: 700, marginBottom: "14px" }}>
        {periodLabel} 차익 추이 선 그래프 (시작일: 2026.10.01)
      </h3>
      <ProfitLineChart
        series={chartSeries}
        periodLabel={periodLabel}
        selectedLabel={statsPeriodTab === "daily" ? selectedDateSignal?.date || null : null}
        onSelectPoint={statsPeriodTab === "daily" ? handleSelectChartPoint : null}
      />
      <DailyProfitBoard
        dailySeries={dailySeries}
        mode={statsModeTab}
        selectedDateSignal={selectedDateSignal}
        onOpenTradeChart={onOpenTradeChart}
      />
    </div>
  );
}

/**
 * [Antigravity-Doc] 월별 보유 자산 및 증감 추이 인터랙티브 차트 컴포넌트 (`MonthlyAssetGrowthChart`)
 * - 매달 1일 시점 평가자산 vs 현재/말일 시점 평가자산을 그룹 막대 SVG 그래프로 비교한다.
 * - 상단 월간 순증감률 뱃지, 호버 하이라이트, 수동 동기화 버튼 및 월별 변동 원장 테이블을 함께 표출한다.
 */
function MonthlyAssetGrowthChart({ history, currentMonth, onRefresh, loading }) {
  const scrollRef = useRef(null);
  const [hoveredMonth, setHoveredMonth] = useState(null);

  const dataList = useMemo(() => {
    if (!history || history.length === 0) {
      if (currentMonth) return [currentMonth];
      return [];
    }
    return history;
  }, [history, currentMonth]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
    }
  }, [dataList]);

  if (!dataList || dataList.length === 0) {
    return (
      <div style={{ padding: "30px", textAlign: "center", color: "#94a3b8" }}>
        기록된 월별 보유 자산 데이터가 없습니다.
      </div>
    );
  }

  const padLeft = 85;
  const padRight = 40;
  const padTop = 75;
  const padBottom = 50;
  const groupWidth = 156;
  const barWidth = 36;
  const barGap = 12;
  const width = Math.max(820, padLeft + padRight + dataList.length * groupWidth);
  const height = 320;

  const allBalances = dataList.flatMap((d) => [
    Number(d.month_start_balance || 0),
    Number(d.current_balance || 0),
  ]);
  const rawMax = Math.max(...allBalances, 10000);
  const maxVal = Math.ceil(rawMax * 1.35);
  const plotH = height - padTop - padBottom;

  const getY = (val) => {
    const ratio = Math.max(0, Math.min(1, val / maxVal));
    return padTop + plotH - ratio * plotH;
  };

  const formatShortKRW = (num) => {
    if (num >= 100000000) return `${(num / 100000000).toFixed(1)}억`;
    if (num >= 10000) return `${Math.floor(num / 10000).toLocaleString()}만`;
    return `${Math.floor(num).toLocaleString()}원`;
  };

  const yTicks = [0, maxVal * 0.33, maxVal * 0.66, maxVal];

  return (
    <div style={{ marginTop: "10px" }}>
      <div
        ref={scrollRef}
        style={{
          width: "100%",
          overflowX: "auto",
          paddingBottom: "8px",
          background: "rgba(11, 15, 25, 0.4)",
          borderRadius: "12px",
          border: "1px solid rgba(255, 255, 255, 0.05)",
        }}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{
            width: dataList.length > 5 ? `${width}px` : "100%",
            height: "auto",
            minWidth: "600px",
            display: "block",
          }}
        >
          {/* Y축 그리드 및 레이블 */}
          {yTicks.map((tick, idx) => {
            const yPos = getY(tick);
            return (
              <g key={`ytick-${idx}`}>
                <line
                  x1={padLeft}
                  x2={width - padRight}
                  y1={yPos}
                  y2={yPos}
                  stroke={idx === 0 ? "rgba(255, 255, 255, 0.15)" : "rgba(255, 255, 255, 0.05)"}
                  strokeDasharray={idx === 0 ? "none" : "3,3"}
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 10}
                  y={yPos + 4}
                  textAnchor="end"
                  fill="#94a3b8"
                  fontSize="11"
                  fontFamily="sans-serif"
                >
                  {formatShortKRW(tick)}
                </text>
              </g>
            );
          })}

          {/* 월별 막대 그룹 */}
          {dataList.map((item, idx) => {
            const groupCenterX = padLeft + idx * groupWidth + groupWidth / 2;
            const startBal = Number(item.month_start_balance || 0);
            const curBal = Number(item.current_balance || 0);
            const diffAmt = Number(item.diff_amount || curBal - startBal);
            const diffRate = Number(item.diff_rate || 0);
            const isInc = diffAmt > 0;
            const isDec = diffAmt < 0;

            const startBarX = groupCenterX - barWidth - barGap / 2;
            const startBarY = getY(startBal);
            const startBarH = padTop + plotH - startBarY;

            const curBarX = groupCenterX + barGap / 2;
            const curBarY = getY(curBal);
            const curBarH = padTop + plotH - curBarY;

            const topBarY = Math.min(startBarY, curBarY);
            // 막대 상단 금액 텍스트(barY - 8)와 수익 뱃지 간 최소 12px 이상의 여백을 확보하여 겹침 방지
            const badgeY = Math.max(28, topBarY - 40);
            const isHovered = hoveredMonth === item.year_month;

            return (
              <g
                key={item.year_month}
                onMouseEnter={() => setHoveredMonth(item.year_month)}
                onMouseLeave={() => setHoveredMonth(null)}
                style={{ cursor: "pointer" }}
              >
                {/* 배경 호버 하이라이트 영역 */}
                {isHovered && (
                  <rect
                    x={groupCenterX - groupWidth / 2 + 4}
                    y={16}
                    width={groupWidth - 8}
                    height={height - 24}
                    rx="8"
                    fill="rgba(56, 189, 248, 0.06)"
                    stroke="rgba(56, 189, 248, 0.25)"
                    strokeWidth="1"
                  />
                )}

                {/* 1일 시작 자산 막대 (슬레이트 블루) */}
                <rect
                  x={startBarX}
                  y={startBarY}
                  width={barWidth}
                  height={Math.max(2, startBarH)}
                  rx="4"
                  fill="url(#startBalGrad)"
                  opacity={isHovered ? 1 : 0.85}
                />
                <text
                  x={startBarX + barWidth / 2}
                  y={startBarY - 8}
                  textAnchor="middle"
                  fill="#94a3b8"
                  fontSize="10"
                  fontWeight="600"
                >
                  {formatShortKRW(startBal)}
                </text>

                {/* 현재/말일 자산 막대 (한국 금융 표준: 증가 레드 #ef4444, 감소 블루 #3b82f6) */}
                <rect
                  x={curBarX}
                  y={curBarY}
                  width={barWidth}
                  height={Math.max(2, curBarH)}
                  rx="4"
                  fill={isInc ? "url(#curBalIncGrad)" : isDec ? "url(#curBalDecGrad)" : "url(#curBalFlatGrad)"}
                  opacity={isHovered ? 1 : 0.95}
                />
                <text
                  x={curBarX + barWidth / 2}
                  y={curBarY - 8}
                  textAnchor="middle"
                  fill={isInc ? "#ef4444" : isDec ? "#3b82f6" : "#e2e8f0"}
                  fontSize="10.5"
                  fontWeight="700"
                >
                  {formatShortKRW(curBal)}
                </text>

                {/* 상단 증감 뱃지 태그 (수익 표기영역 - 막대 금액 글자와 충분한 간격 유지) */}
                <g transform={`translate(${groupCenterX}, ${badgeY})`}>
                  <rect
                    x="-44"
                    y="-11"
                    width="88"
                    height="22"
                    rx="11"
                    fill={isInc ? "rgba(239, 68, 68, 0.22)" : isDec ? "rgba(59, 130, 246, 0.22)" : "rgba(148, 163, 184, 0.2)"}
                    stroke={isInc ? "#ef4444" : isDec ? "#3b82f6" : "#94a3b8"}
                    strokeWidth="1.2"
                  />
                  <text
                    x="0"
                    y="0"
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={isInc ? "#fca5a5" : isDec ? "#93c5fd" : "#cbd5e1"}
                    fontSize="10"
                    fontWeight="800"
                  >
                    {isInc ? `▲ +${diffRate.toFixed(1)}%` : isDec ? `▼ ${diffRate.toFixed(1)}%` : "- 0.0%"}
                  </text>
                </g>

                {/* X축 연월 라벨 */}
                <text
                  x={groupCenterX}
                  y={height - 20}
                  textAnchor="middle"
                  fill={isHovered ? "#38bdf8" : "#cbd5e1"}
                  fontSize="12"
                  fontWeight={isHovered ? "800" : "600"}
                >
                  {item.year_month}
                </text>
                <text
                  x={groupCenterX}
                  y={height - 6}
                  textAnchor="middle"
                  fill="#64748b"
                  fontSize="10"
                >
                  {item.year_month === currentMonth?.year_month ? "(진행중)" : "(마감)"}
                </text>
              </g>
            );
          })}

          {/* 그라데이션 정의 */}
          <defs>
            <linearGradient id="startBalGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#64748b" />
              <stop offset="100%" stopColor="#334155" />
            </linearGradient>
            <linearGradient id="curBalIncGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ef4444" />
              <stop offset="100%" stopColor="#b91c1c" />
            </linearGradient>
            <linearGradient id="curBalDecGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3b82f6" />
              <stop offset="100%" stopColor="#1d4ed8" />
            </linearGradient>
            <linearGradient id="curBalFlatGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#94a3b8" />
              <stop offset="100%" stopColor="#475569" />
            </linearGradient>
          </defs>
        </svg>
      </div>

      {/* 범례 (Legend) */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "10px",
          marginTop: "12px",
          padding: "8px 12px",
          background: "rgba(15, 23, 42, 0.5)",
          borderRadius: "8px",
          fontSize: "12px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "16px", flexWrap: "wrap" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
            <span style={{ width: "12px", height: "12px", background: "#64748b", borderRadius: "3px", display: "inline-block" }} />
            <span style={{ color: "#cbd5e1" }}>1일 시점 평가자산</span>
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
            <span style={{ width: "12px", height: "12px", background: "#ef4444", borderRadius: "3px", display: "inline-block" }} />
            <span style={{ color: "#cbd5e1" }}>현재/말일 자산 (자산 증가)</span>
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
            <span style={{ width: "12px", height: "12px", background: "#3b82f6", borderRadius: "3px", display: "inline-block" }} />
            <span style={{ color: "#cbd5e1" }}>현재/말일 자산 (자산 감소)</span>
          </span>
        </div>
        {onRefresh && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={onRefresh}
            disabled={loading}
            style={{ padding: "4px 10px", fontSize: "11.5px" }}
          >
            {loading ? "동기화 중..." : "🔄 자산 스냅샷 동기화"}
          </button>
        )}
      </div>

      {/* 월별 보유 자산 변동 원장 테이블 */}
      <div style={{ marginTop: "14px", overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12.5px" }}>
          <thead>
            <tr style={{ background: "rgba(30, 41, 59, 0.8)", borderBottom: "1px solid rgba(255, 255, 255, 0.1)" }}>
              <th style={{ padding: "8px 10px", textAlign: "left", color: "#94a3b8" }}>기준 연월</th>
              <th style={{ padding: "8px 10px", textAlign: "right", color: "#94a3b8" }}>1일 시점 자산</th>
              <th style={{ padding: "8px 10px", textAlign: "right", color: "#94a3b8" }}>현재/말일 자산</th>
              <th style={{ padding: "8px 10px", textAlign: "right", color: "#94a3b8" }}>원화 잔고</th>
              <th style={{ padding: "8px 10px", textAlign: "right", color: "#94a3b8" }}>코인 평가액</th>
              <th style={{ padding: "8px 10px", textAlign: "right", color: "#94a3b8" }}>월간 증감액</th>
              <th style={{ padding: "8px 10px", textAlign: "right", color: "#94a3b8" }}>증감률</th>
              <th style={{ padding: "8px 10px", textAlign: "center", color: "#94a3b8" }}>증감 상태</th>
            </tr>
          </thead>
          <tbody>
            {dataList.map((row) => {
              const diff = Number(row.diff_amount || 0);
              const rate = Number(row.diff_rate || 0);
              const isInc = diff > 0;
              const isDec = diff < 0;
              return (
                <tr
                  key={row.year_month}
                  style={{
                    borderBottom: "1px solid rgba(255, 255, 255, 0.05)",
                    background: row.year_month === currentMonth?.year_month ? "rgba(56, 189, 248, 0.05)" : "transparent",
                  }}
                >
                  <td style={{ padding: "8px 10px", fontWeight: "700", color: "#f8fafc" }}>
                    {row.year_month}
                    {row.year_month === currentMonth?.year_month && (
                      <span style={{ marginLeft: "6px", fontSize: "11px", color: "#38bdf8" }}>(이번달)</span>
                    )}
                  </td>
                  <td style={{ padding: "8px 10px", textAlign: "right", color: "#cbd5e1" }}>
                    {Math.floor(Number(row.month_start_balance || 0)).toLocaleString("ko-KR")}원
                  </td>
                  <td style={{ padding: "8px 10px", textAlign: "right", fontWeight: "700", color: "#f8fafc" }}>
                    {Math.floor(Number(row.current_balance || 0)).toLocaleString("ko-KR")}원
                  </td>
                  <td style={{ padding: "8px 10px", textAlign: "right", color: "#94a3b8" }}>
                    {Math.floor(Number(row.krw_balance || 0)).toLocaleString("ko-KR")}원
                  </td>
                  <td style={{ padding: "8px 10px", textAlign: "right", color: "#94a3b8" }}>
                    {Math.floor(Number(row.coin_eval_balance || 0)).toLocaleString("ko-KR")}원
                  </td>
                  <td
                    style={{
                      padding: "8px 10px",
                      textAlign: "right",
                      fontWeight: "700",
                      color: isInc ? "#ef4444" : isDec ? "#3b82f6" : "#94a3b8",
                    }}
                  >
                    {isInc ? "+" : ""}
                    {Math.trunc(diff).toLocaleString("ko-KR")}원
                  </td>
                  <td
                    style={{
                      padding: "8px 10px",
                      textAlign: "right",
                      fontWeight: "700",
                      color: isInc ? "#ef4444" : isDec ? "#3b82f6" : "#94a3b8",
                    }}
                  >
                    {isInc ? "+" : ""}
                    {rate.toFixed(2)}%
                  </td>
                  <td style={{ padding: "8px 10px", textAlign: "center" }}>
                    <span
                      style={{
                        padding: "2px 8px",
                        borderRadius: "6px",
                        fontSize: "11px",
                        fontWeight: "700",
                        background: isInc
                          ? "rgba(239, 68, 68, 0.15)"
                          : isDec
                          ? "rgba(59, 130, 246, 0.15)"
                          : "rgba(148, 163, 184, 0.15)",
                        color: isInc ? "#ef4444" : isDec ? "#3b82f6" : "#94a3b8",
                        border: `1px solid ${isInc ? "rgba(239, 68, 68, 0.35)" : isDec ? "rgba(59, 130, 246, 0.35)" : "rgba(148, 163, 184, 0.3)"}`,
                      }}
                    >
                      {isInc ? "▲ 금액 증가" : isDec ? "▼ 금액 감소" : "- 보합 유지"}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * [Antigravity-Doc] AI 브리핑 텍스트 조각이 봇 제어용 JSON 페이로드인지 판별한다.
 * - `bot_overrides` 키가 포함되거나 핵심 제어 키(`market_regime`, `recommended_action` 등)가 2개 이상이면 true.
 * @param {string} text - 검사할 텍스트 조각
 * @returns {boolean} 제어 JSON 여부
 */
function isControlJsonSnippet(text) {
  if (!text || typeof text !== "string") return false;
  const hasBotOverrides = text.includes('"bot_overrides"') || text.includes("bot_overrides");
  const hasRegime = text.includes('"market_regime"');
  const hasAction = text.includes('"recommended_action"');
  const hasSentiment = text.includes('"sentiment_score"');
  const hasMult = text.includes('"position_size_multiplier"');
  const hasRisk = text.includes('"risk_alert"');
  const hitCount = [hasBotOverrides, hasRegime, hasAction, hasSentiment, hasMult, hasRisk].filter(Boolean).length;
  return hasBotOverrides || hitCount >= 2;
}

/**
 * [Antigravity-Doc] SSE 스트리밍/저장된 AI 브리핑 마크다운에서 시스템 제어용 JSON 블록을 제거해 사람 친화적 텍스트로 정제한다.
 * - 1단계: 닫힌 ```json ... ``` 제어 블록 제거
 * - 2단계: 스트리밍 도중 아직 닫히지 않은 미완성 제어 JSON 블록 숨김 처리 (`isReceivingControlJson = true`)
 * - 3단계: 코드 펜스 없이 본문 말미에 붙은 원시 JSON 객체 제거
 * - 4단계: 제어 JSON 직전의 안내 헤더 및 잔여 구분선(`---`) 정리
 * @param {string} content - 원본 AI 마크다운 문자열
 * @param {boolean} [isStreaming=false] - 현재 SSE 스트리밍 수신 중 여부
 * @returns {{cleanedText: string, isReceivingControlJson: boolean}} 정제된 마크다운과 제어 JSON 수신 상태
 */
function sanitizeBriefingMarkdown(content, isStreaming = false) {
  if (!content || typeof content !== "string") {
    return { cleanedText: "", isReceivingControlJson: false };
  }
  let cleaned = content;
  let isReceivingControlJson = false;

  // 1) 닫힌 JSON 제어 코드 블록 제거
  cleaned = cleaned.replace(/```(?:json)?\s*([\s\S]*?)```/gi, (full, body) => {
    return isControlJsonSnippet(body) ? "" : full;
  });

  // 2) 미완성/잘린 JSON 제어 코드 블록 제거 (스트리밍 중 제어 JSON 출력 구간 포함)
  cleaned = cleaned.replace(/```(?:json)?\s*([\s\S]*)$/i, (full, body) => {
    const trimmedBody = String(body || "").trim();
    if (
      !trimmedBody ||
      trimmedBody.startsWith("{") ||
      isControlJsonSnippet(trimmedBody) ||
      (isStreaming && /^```json/i.test(full.trim()))
    ) {
      isReceivingControlJson = true;
      return "";
    }
    return full;
  });

  // 3) 코드 펜스 없이 본문 끝에 붙은 원시 제어 JSON 객체 제거
  const trailingRawJsonMatch = cleaned.match(
    /\n\s*(\{\s*"(?:sentiment_score|market_regime|risk_alert|recommended_action|bot_overrides)"[\s\S]*)$/
  );
  if (trailingRawJsonMatch && isControlJsonSnippet(trailingRawJsonMatch[1])) {
    isReceivingControlJson = true;
    cleaned = cleaned.slice(0, trailingRawJsonMatch.index);
  }

  // 4) 제어 JSON 블록 앞의 안내 헤더 및 끝 구분선 정리
  cleaned = cleaned
    .replace(/###\s*\[?(?:구조화|JSON\s*제어).*$/gim, "")
    .replace(/(?:\r?\n\s*---\s*)+$/g, "")
    .trim();

  return { cleanedText: cleaned, isReceivingControlJson };
}

/**
 * [Antigravity-Doc] AI 시황/뉴스 브리핑 전용 경량 마크다운 렌더러 컴포넌트
 * - `sanitizeBriefingMarkdown`으로 제어 JSON을 실시간 필터링한 뒤 제목(#~###), 불릿 리스트, 코드블록, 인라인 강조(**bold**, `code`)를 렌더링한다.
 * - 스트리밍 중(`isStreaming=true`)에는 깜빡이는 커서와 제어 파라미터 반영 안내를 표시한다.
 * @param {{content: string, isStreaming?: boolean}} props
 */
function MarkdownViewer({ content, isStreaming = false }) {
  if (!content) return null;
  const { cleanedText, isReceivingControlJson } = sanitizeBriefingMarkdown(content, isStreaming);
  if (!cleanedText && !isReceivingControlJson) return null;

  const lines = cleanedText.split("\n");
  const elements = [];
  let currentList = [];
  let inCodeBlock = false;
  let codeBlockLines = [];

  const flushList = () => {
    if (currentList.length > 0) {
      elements.push(
        <ul key={`ul-${elements.length}`} style={{ margin: "8px 0 12px 20px", paddingLeft: "10px", lineHeight: "1.7" }}>
          {currentList.map((item, idx) => (
            <li key={idx} style={{ marginBottom: "4px", color: "#e2e8f0" }}>{renderFormattedText(item)}</li>
          ))}
        </ul>
      );
      currentList = [];
    }
  };

  const flushCodeBlock = () => {
    if (codeBlockLines.length > 0) {
      elements.push(
        <pre
          key={`pre-${elements.length}`}
          style={{
            margin: "8px 0 12px",
            padding: "10px 12px",
            borderRadius: "6px",
            background: "rgba(15, 23, 42, 0.85)",
            border: "1px solid rgba(148, 163, 184, 0.2)",
            overflowX: "auto",
            fontSize: "12px",
            lineHeight: "1.55",
            color: "#cbd5e1",
          }}
        >
          <code>{codeBlockLines.join("\n")}</code>
        </pre>
      );
      codeBlockLines = [];
    }
  };

  const renderFormattedText = (text) => {
    const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return parts.map((part, i) => {
      if (part.startsWith("**") && part.endsWith("**")) {
        return <strong key={i} style={{ color: "#38bdf8", fontWeight: 700 }}>{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith("`") && part.endsWith("`")) {
        return (
          <code
            key={i}
            style={{
              background: "rgba(99, 102, 241, 0.16)",
              color: "#e0e7ff",
              padding: "1px 5px",
              borderRadius: "4px",
              fontSize: "12px",
              fontFamily: "monospace",
            }}
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      return part;
    });
  };

  lines.forEach((rawLine, index) => {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      flushList();
      if (inCodeBlock) {
        flushCodeBlock();
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      return;
    }

    if (inCodeBlock) {
      codeBlockLines.push(rawLine);
      return;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      currentList.push(line.replace(/^\s*[-*]\s+/, ""));
      return;
    }
    flushList();

    if (trimmed === "---" || trimmed === "***") {
      elements.push(
        <hr
          key={index}
          style={{ border: "none", borderTop: "1px solid rgba(255, 255, 255, 0.08)", margin: "12px 0" }}
        />
      );
    } else if (trimmed.startsWith("### ")) {
      elements.push(
        <h4 key={index} style={{ fontSize: "15px", fontWeight: 700, color: "#cbd5e1", margin: "14px 0 6px" }}>
          {renderFormattedText(trimmed.slice(4))}
        </h4>
      );
    } else if (trimmed.startsWith("## ")) {
      elements.push(
        <h3 key={index} style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc", margin: "18px 0 8px", borderBottom: "1px solid rgba(255,255,255,0.08)", paddingBottom: "6px" }}>
          {renderFormattedText(trimmed.slice(3))}
        </h3>
      );
    } else if (trimmed.startsWith("# ")) {
      elements.push(
        <h2 key={index} style={{ fontSize: "18px", fontWeight: 800, color: "#38bdf8", margin: "20px 0 10px" }}>
          {renderFormattedText(trimmed.slice(2))}
        </h2>
      );
    } else if (trimmed.length === 0) {
      elements.push(<div key={index} style={{ height: "6px" }} />);
    } else {
      elements.push(
        <p key={index} style={{ margin: "4px 0", lineHeight: "1.65", color: "#cbd5e1" }}>
          {renderFormattedText(line)}
        </p>
      );
    }
  });

  flushList();
  flushCodeBlock();
  return (
    <div style={{ fontSize: "13.5px", color: "#e2e8f0" }}>
      {elements}
      {isStreaming && isReceivingControlJson && (
        <div style={{ marginTop: "8px", fontSize: "12px", color: "#94a3b8" }}>
          ⚙️ 10대 봇 AI 게이트웨이 제어 파라미터 반영 중...
        </div>
      )}
      {isStreaming && (
        <span
          style={{
            display: "inline-block",
            width: "3px",
            height: "14px",
            backgroundColor: "#38bdf8",
            marginLeft: "4px",
            verticalAlign: "middle",
            animation: "cursorBlink 0.8s infinite",
          }}
        />
      )}
    </div>
  );
}

/**
 * [Antigravity-Doc] 한국 표준시(KST) 기준 오늘 날짜 문자열(`YYYY-MM-DD`)을 반환한다.
 * - 일일 입장 코드 인증 만료 기준일 비교에 사용된다.
 * @returns {string} KST 기준 `YYYY-MM-DD`
 */
function getTodayKSTDateString() {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    const kst = new Date(Date.now() + 9 * 3600 * 1000);
    return kst.toISOString().slice(0, 10);
  }
}

/**
 * [Antigravity-Doc] 클라이언트 스토리지에 저장된 일일 입장 게이트 인증이 오늘(KST) 유효한지 검증한다.
 * - 날짜가 다르거나 인증 플래그가 없으면 즉시 스토리지를 초기화하고 false를 반환한다.
 * @returns {boolean} 당일 유효 인증 여부
 */
function isDailyGateAuthValid() {
  const today = getTodayKSTDateString();
  const hasAuth =
    sessionStorage.getItem("autoCoinTrade_auth") === "true" ||
    localStorage.getItem("autoCoinTrade_auth") === "true";
  const savedDate =
    localStorage.getItem("autoCoinTrade_auth_date") ||
    sessionStorage.getItem("autoCoinTrade_auth_date") ||
    "";
  if (!hasAuth || savedDate !== today) {
    sessionStorage.removeItem("autoCoinTrade_auth");
    localStorage.removeItem("autoCoinTrade_auth");
    sessionStorage.removeItem("autoCoinTrade_auth_date");
    localStorage.removeItem("autoCoinTrade_auth_date");
    return false;
  }
  return true;
}

/**
 * [Antigravity-Doc] 프로젝트 변경 이력(`history.md`) 모달용 경량 마크다운 → HTML 변환기
 * - HTML 이스케이프 후 테이블(`| ... |`), 제목(`#`~`###`), 인용구(`>`), 다단계 리스트, 인라인 볼드/코드/이탤릭을 변환한다.
 * @param {string} md - 원본 마크다운 문자열
 * @returns {string} 렌더링용 HTML 문자열
 */
function renderSimpleMarkdown(md) {
  if (!md) return "";
  const lines = md.split(/\r?\n/);
  const out = [];
  let inTable = false;
  let tableHeader = [];
  let tableRows = [];

  const flushTable = () => {
    if (inTable) {
      out.push(
        `<table class="history-table"><thead><tr>${tableHeader
          .map((th) => `<th>${th}</th>`)
          .join("")}</tr></thead><tbody>${tableRows
          .map((row) => `<tr>${row.map((td) => `<td>${td}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`
      );
      inTable = false;
      tableHeader = [];
      tableRows = [];
    }
  };

  const inlineFormat = (text) => {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      const cells = trimmed
        .slice(1, -1)
        .split("|")
        .map((c) => inlineFormat(c.trim()));
      if (cells.every((c) => /^:?-+:?$/.test(c.replace(/&lt;|&gt;/g, "")))) {
        continue;
      }
      if (!inTable) {
        inTable = true;
        tableHeader = cells;
      } else {
        tableRows.push(cells);
      }
      continue;
    } else {
      flushTable();
    }

    if (!trimmed) {
      out.push("<div style='height: 8px;'></div>");
      continue;
    }

    if (trimmed.startsWith("### ")) {
      out.push(`<h3>${inlineFormat(trimmed.slice(4))}</h3>`);
    } else if (trimmed.startsWith("## ")) {
      out.push(`<h2>${inlineFormat(trimmed.slice(3))}</h2>`);
    } else if (trimmed.startsWith("# ")) {
      out.push(`<h1>${inlineFormat(trimmed.slice(2))}</h1>`);
    } else if (trimmed.startsWith("> ")) {
      out.push(`<blockquote>${inlineFormat(trimmed.slice(2))}</blockquote>`);
    } else if (trimmed.startsWith("---")) {
      out.push("<hr style='border:none; border-top:1px solid rgba(255,255,255,0.1); margin:16px 0;' />");
    } else if (/^ {4,}-\s/.test(rawLine)) {
      out.push(`<div style='padding-left:48px; margin:2px 0; color:#64748b;'>▪ ${inlineFormat(rawLine.replace(/^ {4,}-\s/, ""))}</div>`);
    } else if (/^ {2,3}-\s/.test(rawLine)) {
      out.push(`<div style='padding-left:32px; margin:2px 0; color:#94a3b8;'>◦ ${inlineFormat(rawLine.replace(/^ {2,3}-\s/, ""))}</div>`);
    } else if (trimmed.startsWith("- ")) {
      out.push(`<div style='padding-left:16px; margin:3px 0;'>• ${inlineFormat(trimmed.slice(2))}</div>`);
    } else {
      out.push(`<p style='margin: 4px 0;'>${inlineFormat(trimmed)}</p>`);
    }
  }
  flushTable();

  return out.join("\n");
}

/**
 * [Antigravity-Doc] autoCoinTrade 메인 루트 컴포넌트 (`App`)
 * - 인증 게이트, 초기 설치 마법사, 실시간 대시보드(거래현황/가상 Arena/통계/뉴스·AI/설정) 및 모달 상태를 통합 관리한다.
 */
export default function App() {
  // [Antigravity-Doc] 1) 입장 코드 인증 상태 (백엔드 HttpOnly 서명 쿠키 세션 검증 + KST 날짜 만료)
  const [authenticated, setAuthenticated] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [entryCodeInput, setEntryCodeInput] = useState("");
  const [gateError, setGateError] = useState("");

  // [Antigravity-Doc] 프로젝트 버전 및 변경 이력(history.md) 모달 상태
  const [appVersion, setAppVersion] = useState("0.0.36");
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyContent, setHistoryContent] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);

  // [Antigravity-Doc] 1-1) 초기 설정 마법사 (Setup Wizard) 진행 및 5단계 온보딩 상태
  const [setupConfigured, setSetupConfigured] = useState(true);
  const [setupChecking, setSetupChecking] = useState(true);
  const [showSetupWizard, setShowSetupWizard] = useState(false);
  const [wizardStep, setWizardStep] = useState(1);
  const [wizardMaxStep, setWizardMaxStep] = useState(1);
  const [wizardStepError, setWizardStepError] = useState("");
  const [showWizardEntryCode, setShowWizardEntryCode] = useState(false);

  // [Antigravity-Doc] 초기 설정 마법사 5단계 폼 입력 데이터 (보안·모드, DB, 업비트 API, AI·알림, 최종 설치)
  const [wizardForm, setWizardForm] = useState({
    entryCode: "",
    tradeMode: "paper",
    initialCapital: 10000000,
    isDocker: false,
    dbType: "sqlite",
    dbConfig: {
      host: "127.0.0.1",
      port: 5432,
      database: "coin_trader",
      user: "coin_trader",
      password: "",
      hasDefaultPassword: false,
    },
    upbitAccessKey: "",
    upbitSecretKey: "",
    skipUpbit: false,
    geminiApiKey: "",
    useLocalOllamaNews: false,
    ollamaBaseUrl: "http://host.docker.internal:11434",
    ollamaNewsModel: "qwen3-news",
    telegramBotToken: "",
    telegramChatId: "",
    discordWebhookUrl: "",
  });

  const [dbTestState, setDbTestState] = useState({ loading: false, passed: false, result: null, error: null });
  const [keysTestState, setKeysTestState] = useState({ loading: false, passed: false, result: null, error: null });
  const [aiTestState, setAiTestState] = useState({ loading: false, passed: false, result: null, error: null });
  const [installState, setInstallState] = useState({
    installing: false,
    progress: 0,
    currentStepIndex: 0,
    error: null,
  });

  /**
   * [Antigravity-Doc] 초기 설치(Setup Wizard) 완료 여부 및 현재 환경 설정 요약을 백엔드에서 조회한다.
   * - 미설정(`is_configured === false`) 시 자동으로 Step 1부터 단계별 초기 설정 마법사를 연다.
   */
  const fetchSetupStatus = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/setup/status`);
      if (resp.ok) {
        const data = await resp.json();
        const configured = Boolean(data.is_configured);
        setSetupConfigured(configured);
        setShowSetupWizard(!configured);
        if (!configured) {
          setWizardStep(1);
          setWizardMaxStep(1);
        }
        if (data.version) {
          setAppVersion(data.version);
        }
        if (data.current_env) {
          const envDbCfg = data.current_env.db_config || {};
          const envOllama = data.current_env.ollama_config || {};
          setWizardForm((prev) => ({
            ...prev,
            isDocker: Boolean(data.current_env.is_docker),
            tradeMode: data.current_env.trade_mode || "paper",
            initialCapital: data.current_env.initial_capital || 10000000,
            dbType: data.current_env.db_mode === "postgres_hybrid" ? "server" : "sqlite",
            dbConfig: {
              ...prev.dbConfig,
              host: envDbCfg.host || prev.dbConfig.host,
              port: envDbCfg.port || prev.dbConfig.port,
              database: envDbCfg.database || prev.dbConfig.database,
              user: envDbCfg.user || prev.dbConfig.user,
              hasDefaultPassword: Boolean(envDbCfg.has_default_password),
            },
            useLocalOllamaNews: Boolean(envOllama.use_local_ollama_news),
            ollamaBaseUrl: envOllama.ollama_base_url || prev.ollamaBaseUrl,
            ollamaNewsModel: envOllama.ollama_news_model || prev.ollamaNewsModel,
          }));
        }
      }
    } catch (err) {
      console.warn("Setup status fetch error:", err.message);
    } finally {
      setSetupChecking(false);
    }
  }, []);

  /**
   * [Antigravity-Doc] 버전 변경 이력(`history.md`) 모달을 열고, 캐시된 내용이 없으면 `/api/version/history`에서 로드한다.
   */
  const openHistoryModal = useCallback(async () => {
    setHistoryModalOpen(true);
    if (!historyContent) {
      setHistoryLoading(true);
      try {
        const resp = await fetch(`${API_BASE}/api/version/history`);
        const data = await resp.json();
        if (data && data.history) {
          setHistoryContent(data.history);
        } else {
          setHistoryContent("버전 변경 이력(history.md)을 불러올 수 없습니다.");
        }
      } catch (err) {
        setHistoryContent(`버전 변경 이력 로드 오류: ${err.message}`);
      } finally {
        setHistoryLoading(false);
      }
    }
  }, [historyContent]);

  /**
   * [Antigravity-Doc] 마운트 시 전역 401 미인증 핸들러를 등록해 세션 만료 시 즉시 로그인 게이트로 전환한다.
   * - 언마운트 시 핸들러 참조를 null로 해제해 메모리 누수를 방지한다.
   */
  useEffect(() => {
    onApiUnauthorizedHandler = () => {
      setAuthenticated(false);
      setEntryCodeInput("");
      setGateError("인증 세션이 만료되었거나 무효화되었습니다. 입장 코드를 다시 입력해주세요.");
    };
    return () => {
      onApiUnauthorizedHandler = null;
    };
  }, []);

  /**
   * [Antigravity-Doc] 앱 최초 마운트 시 초기 설정 상태(`/api/setup/status`), HttpOnly 인증 세션(`/api/auth/session`),
   * 현재 앱 버전(`/api/version`)을 병렬 조회해 초기 화면 분기(마법사 / 게이트 / 대시보드)를 결정한다.
   */
  useEffect(() => {
    fetchSetupStatus();
    fetch(`${API_BASE}/api/auth/session`)
      .then((r) => r.json())
      .then((data) => {
        if (data && data.authenticated) {
          const today = getTodayKSTDateString();
          sessionStorage.setItem("autoCoinTrade_auth", "true");
          localStorage.setItem("autoCoinTrade_auth", "true");
          sessionStorage.setItem("autoCoinTrade_auth_date", today);
          localStorage.setItem("autoCoinTrade_auth_date", today);
          setAuthenticated(true);
        } else {
          sessionStorage.removeItem("autoCoinTrade_auth");
          localStorage.removeItem("autoCoinTrade_auth");
          sessionStorage.removeItem("autoCoinTrade_auth_date");
          localStorage.removeItem("autoCoinTrade_auth_date");
          setAuthenticated(false);
        }
      })
      .catch(() => setAuthenticated(false))
      .finally(() => setAuthChecking(false));

    fetch(`${API_BASE}/api/version`)
      .then((r) => r.json())
      .then((data) => {
        if (data && data.version) {
          setAppVersion(data.version);
        }
      })
      .catch(() => {});
  }, [fetchSetupStatus]);

  /**
   * [Antigravity-Doc] 초기 설정 마법사 Step 2: 입력된 PostgreSQL 서버 접속 정보로 DB 연결 테스트(`/api/setup/test-db`)를 수행한다.
   */
  const handleTestDbConnection = async () => {
    setWizardStepError("");
    setDbTestState({ loading: true, passed: false, result: null, error: null });
    try {
      const resp = await fetch(`${API_BASE}/api/setup/test-db`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(wizardForm.dbConfig),
      });
      const data = await resp.json();
      if (data.ok) {
        setDbTestState({ loading: false, passed: true, result: data.message, error: null });
      } else {
        setDbTestState({ loading: false, passed: false, result: null, error: data.error || "DB 서버에 연결할 수 없습니다." });
      }
    } catch (err) {
      setDbTestState({ loading: false, passed: false, result: null, error: `네트워크 오류: ${err.message}` });
    }
  };

  /**
   * [Antigravity-Doc] 초기 설정 마법사 Step 3: 업비트 Open API 키 유효성을 `/api/setup/test-keys`로 검증한다.
   */
  const handleTestApiKeys = async () => {
    setWizardStepError("");
    setKeysTestState({ loading: true, passed: false, result: null, error: null });
    try {
      const resp = await fetch(`${API_BASE}/api/setup/test-keys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          upbit_access_key: wizardForm.upbitAccessKey,
          upbit_secret_key: wizardForm.upbitSecretKey,
          skip_upbit: wizardForm.skipUpbit,
          only_upbit: true,
        }),
      });
      const data = await resp.json();
      if (data.ok) {
        setKeysTestState({
          loading: false,
          passed: true,
          result: data.upbit?.message || "업비트 Open API 연동 성공",
          error: null,
        });
      } else {
        setKeysTestState({
          loading: false,
          passed: false,
          result: null,
          error: data.upbit?.error || "업비트 API 키 검증에 실패했습니다.",
        });
      }
    } catch (err) {
      setKeysTestState({ loading: false, passed: false, result: null, error: `네트워크 오류: ${err.message}` });
    }
  };

  /**
   * [Antigravity-Doc] 초기 설정 마법사 Step 4: Gemini API, 로컬 Ollama 서버, Telegram 봇 토큰을 `/api/setup/test-ai`로 검증한다.
   */
  const handleTestAiAndNotify = async () => {
    setWizardStepError("");
    setAiTestState({ loading: true, passed: false, result: null, error: null });
    try {
      const resp = await fetch(`${API_BASE}/api/setup/test-ai`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gemini_api_key: wizardForm.geminiApiKey,
          use_local_ollama_news: wizardForm.useLocalOllamaNews,
          ollama_base_url: wizardForm.ollamaBaseUrl,
          ollama_news_model: wizardForm.ollamaNewsModel,
          telegram_bot_token: wizardForm.telegramBotToken,
        }),
      });
      const data = await resp.json();
      if (data.ok) {
        const summaryParts = [];
        if (data.gemini && !data.gemini.skipped) summaryParts.push(data.gemini.message);
        if (data.ollama && !data.ollama.skipped) summaryParts.push(data.ollama.message);
        if (data.telegram && !data.telegram.skipped) summaryParts.push(data.telegram.message);
        setAiTestState({
          loading: false,
          passed: true,
          result: summaryParts.length > 0 ? summaryParts.join(" · ") : "AI/알림 기본 구성 확인 완료",
          error: null,
        });
      } else {
        const errs = [];
        if (data.gemini && !data.gemini.ok) errs.push(`[Gemini] ${data.gemini.error}`);
        if (data.ollama && !data.ollama.ok) errs.push(`[Ollama] ${data.ollama.error}`);
        if (data.telegram && !data.telegram.ok) errs.push(`[Telegram] ${data.telegram.error}`);
        setAiTestState({
          loading: false,
          passed: false,
          result: null,
          error: errs.join(" / ") || "AI 또는 알림 연동 확인에 실패했습니다.",
        });
      }
    } catch (err) {
      setAiTestState({ loading: false, passed: false, result: null, error: `네트워크 오류: ${err.message}` });
    }
  };

  /**
   * [Antigravity-Doc] 초기 설정 마법사 단계 이동 가드 — 이미 통과한 단계로만 직접 이동 허용 (건너뛰기 차단)
   */
  const handleGoToWizardStep = (targetStep) => {
    if (installState.installing) return;
    if (targetStep <= wizardMaxStep) {
      setWizardStepError("");
      setWizardStep(targetStep);
    }
  };

  /**
   * [Antigravity-Doc] 초기 설정 마법사 현재 단계의 필수 항목을 검증하고 통과 시에만 다음 단계로 전진시킨다.
   */
  const handleNextWizardStep = () => {
    setWizardStepError("");

    if (wizardStep === 1) {
      const code = wizardForm.entryCode.trim();
      if (code.length < 4) {
        setWizardStepError("보안을 위해 웹 대시보드 입장 코드는 최소 4자 이상 입력해주세요.");
        return;
      }
      if (!Number.isFinite(Number(wizardForm.initialCapital)) || Number(wizardForm.initialCapital) < 100000) {
        setWizardStepError("초기 운용 시드는 최소 100,000원 이상으로 설정해주세요.");
        return;
      }
    } else if (wizardStep === 2) {
      if (wizardForm.dbType === "server") {
        if (!wizardForm.dbConfig.host.trim() || !wizardForm.dbConfig.database.trim() || !wizardForm.dbConfig.user.trim()) {
          setWizardStepError("PostgreSQL 호스트, 데이터베이스명, 계정 ID를 모두 입력해주세요.");
          return;
        }
        if (!dbTestState.passed) {
          setWizardStepError("PostgreSQL 서버 연동 모드는 먼저 [🔌 DB 서버 연결 테스트]를 통과해야 다음 단계로 진행할 수 있습니다.");
          return;
        }
      }
    } else if (wizardStep === 3) {
      const isLive = wizardForm.tradeMode === "live";
      if (isLive) {
        if (!wizardForm.upbitAccessKey.trim() || !wizardForm.upbitSecretKey.trim()) {
          setWizardStepError("실거래 모드에서는 업비트 Access Key와 Secret Key 입력이 필수입니다.");
          return;
        }
        if (!keysTestState.passed) {
          setWizardStepError("실거래 안전을 위해 먼저 [🔑 업비트 API 연동 테스트]를 실행하여 계좌 연결을 확인해주세요.");
          return;
        }
      } else if (!wizardForm.skipUpbit) {
        if (!wizardForm.upbitAccessKey.trim() || !wizardForm.upbitSecretKey.trim()) {
          setWizardStepError("업비트 API 키를 입력하거나, 모의투자만 먼저 시작하려면 '업비트 키 나중에 등록(건너뛰기)'을 선택해주세요.");
          return;
        }
        if (!keysTestState.passed) {
          setWizardStepError("입력하신 업비트 API 키의 정상 여부를 [🔑 업비트 API 연동 테스트]로 먼저 확인해주세요.");
          return;
        }
      }
    } else if (wizardStep === 4) {
      if (wizardForm.useLocalOllamaNews) {
        if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(wizardForm.ollamaBaseUrl.trim())) {
          setWizardStepError("로컬 Ollama 사용 시 유효한 서버 URL(예: http://host.docker.internal:11434)을 입력해주세요.");
          return;
        }
        if (!wizardForm.ollamaNewsModel.trim()) {
          setWizardStepError("사용할 로컬 Ollama 모델명(예: qwen3-news)을 입력해주세요.");
          return;
        }
      }
      const hasTgToken = Boolean(wizardForm.telegramBotToken.trim());
      const hasTgChat = Boolean(wizardForm.telegramChatId.trim());
      if (hasTgToken !== hasTgChat) {
        setWizardStepError("Telegram 알림을 연동하려면 Bot Token과 Chat ID를 모두 입력해주세요. (미사용 시 둘 다 비워두세요)");
        return;
      }
    }

    const next = Math.min(5, wizardStep + 1);
    setWizardStep(next);
    setWizardMaxStep((prev) => Math.max(prev, next));
  };

  /**
   * [Antigravity-Doc] 초기 설정 마법사 Step 5: 입력한 전체 설정을 `/api/setup/complete`에 저장하고 설치 진행률 UI를 갱신한 뒤
   * 당일 인증 세션을 활성화하고 메인 대시보드 초기 데이터를 즉시 로드한다.
   */
  const handleCompleteSetup = async () => {
    setWizardStepError("");
    setInstallState({ installing: true, progress: 15, currentStepIndex: 0, error: null });

    try {
      await new Promise((r) => setTimeout(r, 350));
      setInstallState((prev) => ({ ...prev, progress: 35, currentStepIndex: 1 }));

      const resp = await fetch(`${API_BASE}/api/setup/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entry_code: wizardForm.entryCode.trim(),
          trade_mode: wizardForm.tradeMode,
          initial_capital: wizardForm.initialCapital,
          db_type: wizardForm.dbType,
          db_config: wizardForm.dbConfig,
          upbit_access_key: wizardForm.upbitAccessKey.trim(),
          upbit_secret_key: wizardForm.upbitSecretKey.trim(),
          skip_upbit: wizardForm.tradeMode === "live" ? false : wizardForm.skipUpbit,
          gemini_api_key: wizardForm.geminiApiKey.trim(),
          use_local_ollama_news: wizardForm.useLocalOllamaNews,
          ollama_base_url: wizardForm.ollamaBaseUrl.trim(),
          ollama_news_model: wizardForm.ollamaNewsModel.trim(),
          telegram_bot_token: wizardForm.telegramBotToken.trim(),
          telegram_chat_id: wizardForm.telegramChatId.trim(),
          discord_webhook_url: wizardForm.discordWebhookUrl.trim(),
        }),
      });

      setInstallState((prev) => ({ ...prev, progress: 65, currentStepIndex: 2 }));
      await new Promise((r) => setTimeout(r, 350));
      setInstallState((prev) => ({ ...prev, progress: 85, currentStepIndex: 3 }));

      const data = await resp.json();
      if (resp.ok && data.ok) {
        setInstallState((prev) => ({ ...prev, progress: 100, currentStepIndex: 4 }));
        await new Promise((r) => setTimeout(r, 450));

        const today = getTodayKSTDateString();
        sessionStorage.setItem("autoCoinTrade_auth", "true");
        localStorage.setItem("autoCoinTrade_auth", "true");
        sessionStorage.setItem("autoCoinTrade_auth_date", today);
        localStorage.setItem("autoCoinTrade_auth_date", today);

        setAuthenticated(true);
        setSetupConfigured(true);
        setShowSetupWizard(false);
        setInstallState({ installing: false, progress: 0, currentStepIndex: 0, error: null });

        fetchOverviewAndBots(true);
        fetchUpbitStatus();
        fetchTradeMode();
        fetchEntryCode();
      } else {
        setInstallState((prev) => ({
          ...prev,
          installing: false,
          error: data.message || "설치 진행 중 오류가 발생했습니다.",
        }));
      }
    } catch (err) {
      setInstallState((prev) => ({
        ...prev,
        installing: false,
        error: `서버 통신 오류: ${err.message}`,
      }));
    }
  };

  // [Antigravity-Doc] 2) 좌측 네비게이션 메뉴 상태 (trades: 실제거래 | arena: 가상경쟁 | stats: 통계 | news: 뉴스·AI | settings: 설정)
  const [activeMenu, setActiveMenu] = useState(() => {
    const saved =
      sessionStorage.getItem("autoCoinTrade_menu") ||
      localStorage.getItem("autoCoinTrade_menu") ||
      "trades";
    return saved === "algo-lab" ? "arena" : saved;
  });

  // [Antigravity-Doc] 3) 업비트 Open API / WebSocket 통신 상태 (초록: 정상 / 노랑: 지연 / 빨강: 불가 + 지연시간·사유 툴팁)
  const [upbitStatus, setUpbitStatus] = useState({
    status: "green",
    label: "정상통신",
    latency_ms: 45,
    reason: "업비트 Open API 통신 상태 확인 중...",
    checked_at: "",
  });

  // [Antigravity-Doc] 4) 실전 봇 목록, 선택된 봇 ID, 거래내역(20건 페이징), 기간별 통계(일간/주간/월간) 상태 그룹
  const [bots, setBots] = useState([]);
  const [selectedBotId, setSelectedBotId] = useState(() => {
    const saved =
      sessionStorage.getItem("autoCoinTrade_bot") ||
      localStorage.getItem("autoCoinTrade_bot") ||
      "bot_01";
    if (saved === "bot_volatility") return "bot_01";
    if (saved === "bot_dual_momentum") return "bot_03";
    if (saved === "bot_bollinger_reversal") return "bot_05";
    return saved;
  });
  const [trades, setTrades] = useState([]);
  // 실시간 매매(실제거래 현황) 거래 내역 게시판 페이징 상태 (한 페이지 20건 고정)
  const [tradePage, setTradePage] = useState(1);
  const [tradeLimit] = useState(20);
  const [tradeTotal, setTradeTotal] = useState(0);
  const [tradeTotalPages, setTradeTotalPages] = useState(1);
  const [tradeLoading, setTradeLoading] = useState(false);
  const tradePageRef = useRef(1);
  const [stats, setStats] = useState({
    start_date: "2026.10.01",
    daily: [],
    weekly: [],
    monthly: [],
    coin_ranking: [],
    monthly_assets: null,
  });
  const [statsPeriodTab, setStatsPeriodTab] = useState(() => {
    return (
      sessionStorage.getItem("autoCoinTrade_statsTab") ||
      localStorage.getItem("autoCoinTrade_statsTab") ||
      "daily"
    );
  });

  // [Antigravity-Doc] 5) 설정 화면용 상태 그룹 (총 운용 원금, 봇별 배분 비율, 봇 설정 폼, 업비트 실계좌 조회 결과, 입장 코드 관리)
  const [totalCapitalInput, setTotalCapitalInput] = useState("");
  const [ratioInputs, setRatioInputs] = useState({});
  const [botEditForms, setBotEditForms] = useState({});
  const [upbitAccount, setUpbitAccount] = useState({
    loading: false,
    success: false,
    krw_balance: null,
    orderable_krw: null,
    total_buy_krw: null,
    total_eval_krw: null,
    total_asset_krw: null,
    eval_profit_krw: null,
    eval_profit_pct: null,
    krw_locked: null,
    krw_total: null,
    message: "",
    checked_at: "",
  });
  const fileInputRef = useRef(null);

  // 입장 코드 관리 상태 (기본: stock)
  const [entryCodeSetting, setEntryCodeSetting] = useState("");
  const [newEntryCodeInput, setNewEntryCodeInput] = useState("");
  const [newEntryCodeConfirm, setNewEntryCodeConfirm] = useState("");
  const [entryCodeMsg, setEntryCodeMsg] = useState(null);
  const [entryCodeLoading, setEntryCodeLoading] = useState(false);
  const [showEntryCode, setShowEntryCode] = useState(false);

  // [Antigravity-Doc] 6) 공용 알림 모달, 잔고 0원 경고 플래그 및 5중 실전 중복 주문 가드레일 상태 그룹
  const [modalInfo, setModalInfo] = useState({
    open: false,
    title: "",
    message: "",
    type: "info",
  });
  const [zeroBalanceAlerted, setZeroBalanceAlerted] = useState(false);

  // 6-1) 5중 실전 중복 주문 가드레일 상태 & 비상 정지 모달 추적 ref
  const [guardrailStatus, setGuardrailStatus] = useState(null);
  const [guardrailResetLoading, setGuardrailResetLoading] = useState(false);
  const guardrailAlertedAtRef = useRef("");

  // [Antigravity-Doc] 7) 듀얼 AI 마켓 브리핑, 장세 레짐 게이트웨이, Gemini 일일 쿼터, SSE 타이핑 스트리밍, 로컬 Ollama 및 주간 봇 선출 상태 그룹
  const [aiBriefing, setAiBriefing] = useState({
    has_key: false,
    masked_key: "",
    latest: null,
    last_trigger_type: "MANUAL",
  });
  const [regimeFilter, setRegimeFilter] = useState(null);
  const [geminiQuota, setGeminiQuota] = useState({
    daily_total_limit: 20,
    auto_reserved_count: 6,
    manual_limit: 14,
    manual_used: 0,
    auto_used: 0,
    remaining_calls: 14,
    schedule_hours: [0, 4, 8, 12, 16, 20],
    next_scheduled_at: "",
  });
  const [geminiQuotaNotice, setGeminiQuotaNotice] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiKeyInput, setAiKeyInput] = useState("");
  const [showAiKeyConfig, setShowAiKeyConfig] = useState(false);
  const [isAiBriefingExpanded, setIsAiBriefingExpanded] = useState(false);

  // 실시간 스트리밍 & 한 글자씩 타이핑(Typewriter) 상태
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [streamingMeta, setStreamingMeta] = useState(null);
  const typewriterQueueRef = useRef("");
  const typingTimerRef = useRef(null);
  const isStreamDoneRef = useRef(false);
  const isAiBusyRef = useRef(false);
  const activeStreamAbortControllerRef = useRef(null);

  // 7-0) 로컬 Ollama(qwen3-news) 30분 단기 엔진 상태 & 설정 폼
  const [ollamaStatus, setOllamaStatus] = useState({
    enabled: true,
    url: "http://192.168.0.100:11434",
    reachable: false,
    model: "qwen3-news",
    latency_ms: 0,
  });
  const [ollamaForm, setOllamaForm] = useState({
    use_local_ollama_news: true,
    ollama_base_url: "http://192.168.0.100:11434",
    ollama_news_model: "qwen3-news",
    ollama_timeout_ms: 120000,
  });
  const [ollamaSaving, setOllamaSaving] = useState(false);
  const [ollamaSaveMsg, setOllamaSaveMsg] = useState(null);

  // 7-1) AI 주간 봇 자동 추천 & 편성 상태 (1주일 주기)
  const [weeklyBotSelection, setWeeklyBotSelection] = useState({
    has_selection: false,
    last_run: null,
    next_scheduled_run: null,
    days_remaining: 7,
    selection: null,
  });
  const [weeklyBotLoading, setWeeklyBotLoading] = useState(false);
  const [isWeeklyBotExpanded, setIsWeeklyBotExpanded] = useState(true);

  // [Antigravity-Doc] 8~10) 뉴스 피드(50건 페이징/검색), 뉴스 기반 AI SSE 스트리밍, 웹푸시(ServiceWorker/VAPID) 및 Ref 상태 그룹
  const [newsList, setNewsList] = useState([]);
  const [newsTotal, setNewsTotal] = useState(0);
  const [newsPage, setNewsPage] = useState(1);
  const [newsTotalPages, setNewsTotalPages] = useState(1);
  const [newsKeyword, setNewsKeyword] = useState("");
  const [newsStartDate, setNewsStartDate] = useState("");
  const [newsEndDate, setNewsEndDate] = useState("");
  const [newsLoading, setNewsLoading] = useState(false);
  const [newsRefreshing, setNewsRefreshing] = useState(false);
  const [newsNotice, setNewsNotice] = useState("");

  // 9) 뉴스 기반 AI 종합 판단 및 실시간 스트리밍 상태 (요구사항: 접을 수 있는 영역, 한 글자씩 스트리밍 타이핑)
  const [isNewsAiExpanded, setIsNewsAiExpanded] = useState(true);
  const [newsAiLoading, setNewsAiLoading] = useState(false);
  const [isNewsStreaming, setIsNewsStreaming] = useState(false);
  const [newsStreamingText, setNewsStreamingText] = useState("");
  const [newsStreamingMeta, setNewsStreamingMeta] = useState(null);
  const [newsAiBriefing, setNewsAiBriefing] = useState({
    has_key: false,
    masked_key: "",
    latest: null,
    last_trigger_type: "MANUAL",
  });
  const newsTypewriterQueueRef = useRef("");
  const newsTypingTimerRef = useRef(null);
  const isNewsStreamDoneRef = useRef(false);
  const isNewsAiBusyRef = useRef(false);
  const activeNewsStreamAbortControllerRef = useRef(null);

  // 10) 웹푸시(Web Push) 알림 상태
  const [notificationPermission, setNotificationPermission] = useState(
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "default"
  );
  const [isPushSubscribed, setIsPushSubscribed] = useState(false);
  const [pushToast, setPushToast] = useState({ show: false, title: "", message: "" });
  const lastBriefingIdRef = useRef(null);
  const lastPushNotifiedTimeRef = useRef(0);
  const pushToastTimerRef = useRef(null);
  const newsNoticeTimerRef = useRef(null);
  const newsFilterRef = useRef({ keyword: "", startDate: "", endDate: "" });
  const isLiveConfigDirtyRef = useRef(false);

  /**
   * [Antigravity-Doc] 뉴스 검색/날짜 필터 변경 시 최신 필터 값을 ref에 동기화해 폴링·비동기 콜백에서 stale closure를 방지한다.
   */
  useEffect(() => {
    newsFilterRef.current = {
      keyword: newsKeyword,
      startDate: newsStartDate,
      endDate: newsEndDate,
    };
  }, [newsKeyword, newsStartDate, newsEndDate]);

  /**
   * [Antigravity-Doc] 뉴스 AI SSE 스트리밍 버퍼(`newsTypewriterQueueRef`)를 18ms 간격으로 1~4글자씩 꺼내 타자기 효과를 연출한다.
   * - 큐가 비고 스트림 종료 플래그가 true가 되면 인터벌을 해제하고 `isNewsStreaming`을 false로 전환한다.
   */
  useEffect(() => {
    if (!isNewsStreaming) {
      if (newsTypingTimerRef.current) clearInterval(newsTypingTimerRef.current);
      return;
    }

    newsTypingTimerRef.current = setInterval(() => {
      if (newsTypewriterQueueRef.current.length > 0) {
        const qLen = newsTypewriterQueueRef.current.length;
        const take = qLen > 80 ? 4 : qLen > 30 ? 2 : 1;
        const nextChars = newsTypewriterQueueRef.current.slice(0, take);
        newsTypewriterQueueRef.current = newsTypewriterQueueRef.current.slice(take);
        setNewsStreamingText((prev) => prev + nextChars);
      } else if (isNewsStreamDoneRef.current) {
        clearInterval(newsTypingTimerRef.current);
        setIsNewsStreaming(false);
      }
    }, 18);

    return () => {
      if (newsTypingTimerRef.current) clearInterval(newsTypingTimerRef.current);
    };
  }, [isNewsStreaming]);

  /**
   * [Antigravity-Doc] 메인 시황 AI SSE 스트리밍 버퍼(`typewriterQueueRef`)를 18ms 간격으로 소비해 부드러운 타이핑 출력을 제공한다.
   */
  useEffect(() => {
    if (!isStreaming) {
      if (typingTimerRef.current) clearInterval(typingTimerRef.current);
      return;
    }

    typingTimerRef.current = setInterval(() => {
      if (typewriterQueueRef.current.length > 0) {
        const qLen = typewriterQueueRef.current.length;
        // 큐 크기에 따라 1~4글자씩 꺼내어 지연 없이 부드럽게 한 글자씩 타이핑
        const take = qLen > 80 ? 4 : qLen > 30 ? 2 : 1;
        const nextChars = typewriterQueueRef.current.slice(0, take);
        typewriterQueueRef.current = typewriterQueueRef.current.slice(take);
        setStreamingText((prev) => prev + nextChars);
      } else if (isStreamDoneRef.current) {
        clearInterval(typingTimerRef.current);
        setIsStreaming(false);
      }
    }, 18);

    return () => {
      if (typingTimerRef.current) clearInterval(typingTimerRef.current);
    };
  }, [isStreaming]);

  /**
   * [Antigravity-Doc] 컴포넌트 언마운트 시 진행 중인 모든 SSE `AbortController` 요청과 토스트/알림 타이머를 일괄 정리한다.
   */
  useEffect(() => {
    return () => {
      if (activeStreamAbortControllerRef.current) {
        activeStreamAbortControllerRef.current.abort();
      }
      if (activeNewsStreamAbortControllerRef.current) {
        activeNewsStreamAbortControllerRef.current.abort();
      }
      if (pushToastTimerRef.current) {
        clearTimeout(pushToastTimerRef.current);
      }
      if (newsNoticeTimerRef.current) {
        clearTimeout(newsNoticeTimerRef.current);
      }
    };
  }, []);

  // [Antigravity-Doc] 공용 알림 모달 열기/닫기 헬퍼
  const showModal = (title, message, type = "info") => {
    setModalInfo({ open: true, title, message, type });
  };

  const closeModal = () => {
    setModalInfo((prev) => ({ ...prev, open: false }));
  };

  /**
   * [Antigravity-Doc] 버전별 변경 이력(`history.md`)을 마크다운 HTML로 렌더링하는 모달 뷰 함수
   */
  const renderHistoryModal = () => {
    if (!historyModalOpen) return null;
    return (
      <div className="modal-backdrop" onClick={() => setHistoryModalOpen(false)}>
        <div className="history-modal-box" onClick={(e) => e.stopPropagation()}>
          <div className="history-modal-header">
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span style={{ fontSize: "20px" }}>📜</span>
              <div>
                <strong style={{ fontSize: "16px", color: "#f8fafc" }}>
                  autoCoinTrade 프로젝트 변경 이력 (History)
                </strong>
                <span
                  className="version-pill-badge"
                  style={{ marginLeft: "10px", fontSize: "11px" }}
                >
                  현재 v{appVersion}
                </span>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-outline"
              style={{ padding: "4px 10px", fontSize: "12px" }}
              onClick={() => setHistoryModalOpen(false)}
            >
              닫기 ✕
            </button>
          </div>
          <div className="history-modal-body">
            {historyLoading ? (
              <div style={{ padding: "40px", textAlign: "center", color: "#94a3b8" }}>
                ⏳ 버전 변경 내역(history.md)을 불러오는 중입니다...
              </div>
            ) : (
              <div
                dangerouslySetInnerHTML={{
                  __html: renderSimpleMarkdown(historyContent),
                }}
              />
            )}
          </div>
          <div
            style={{
              padding: "12px 24px",
              borderTop: "1px solid rgba(255, 255, 255, 0.08)",
              background: "rgba(15, 23, 42, 0.95)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontSize: "12px",
              color: "#64748b",
              flexWrap: "wrap",
              gap: "10px",
            }}
          >
            <span>* 별다른 언급이 없다면 git commit 1건당 0.0.X 증가 규칙이 유지됩니다.</span>
            <button
              type="button"
              className="btn btn-primary"
              style={{ padding: "6px 16px", fontSize: "12.5px" }}
              onClick={() => setHistoryModalOpen(false)}
            >
              확인 완료
            </button>
          </div>
        </div>
      </div>
    );
  };

  /**
   * [Antigravity-Doc] Web Audio API 오실레이터로 짧은 2음 상승 알림 차임(587Hz → 880Hz)을 재생한다.
   */
  const playNotificationChime = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.onended = () => {
        try {
          ctx.close();
        } catch {}
      };
      osc.start();
      osc.stop(ctx.currentTime + 0.5);
    } catch (e) {}
  }, []);

  /**
   * [Antigravity-Doc] URL-safe Base64 문자열(VAPID 공개키)을 PushManager 구독용 `Uint8Array`로 디코딩한다.
   */
  const urlBase64ToUint8Array = (base64String) => {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  };

  /**
   * [Antigravity-Doc] 브라우저 알림 권한을 확인/요청하고 Service Worker(`/sw.js`) 등록 및 VAPID Web Push 구독을 서버에 등록한다.
   * @param {boolean} [promptUser=false] - 권한이 default일 때 사용자 권한 팝업을 띄울지 여부
   */
  const registerAndSubscribePush = useCallback(async (promptUser = false) => {
    if (!("Notification" in window)) {
      if (promptUser) {
        showModal("알림 미지원", "현재 브라우저는 웹 알림(Web Push)을 지원하지 않습니다.", "warning");
      }
      return false;
    }

    let perm = Notification.permission;
    if (perm === "default" && promptUser) {
      try {
        perm = await Notification.requestPermission();
        setNotificationPermission(perm);
      } catch (e) {
        console.warn("Permission request failed:", e);
      }
    }

    if (perm !== "granted") {
      if (promptUser && perm === "denied") {
        showModal(
          "웹푸시 권한 차단됨",
          "브라우저 설정에서 알림 권한이 차단되어 있습니다. 주소창 좌측 사이트 설정(자물쇠 아이콘)에서 알림을 허용으로 변경해주세요.",
          "warning"
        );
      }
      return false;
    }

    setNotificationPermission("granted");

    if ("serviceWorker" in navigator) {
      try {
        const registration = await navigator.serviceWorker.register("/sw.js");
        await navigator.serviceWorker.ready;

        if ("PushManager" in window && registration.pushManager) {
          try {
            const vapidResp = await fetch(`${API_BASE}/api/push/vapid-public-key`);
            if (vapidResp.ok) {
              const { publicKey } = await vapidResp.json();
              if (publicKey) {
                let subscription = await registration.pushManager.getSubscription();
                if (!subscription) {
                  subscription = await registration.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlBase64ToUint8Array(publicKey),
                  });
                }
                await fetch(`${API_BASE}/api/push/subscribe`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    subscription: subscription.toJSON(),
                    userAgent: navigator.userAgent,
                  }),
                });
                setIsPushSubscribed(true);
              }
            }
          } catch (e) {
            console.warn("PushManager subscription warning:", e);
          }
        }
        return true;
      } catch (swErr) {
        console.warn("ServiceWorker registration warning:", swErr);
      }
    }
    return true;
  }, []);

  /**
   * [Antigravity-Doc] 통합 웹푸시 알림 발송기 (2초 중복 방지 + 차임 사운드 + 5초 인앱 토스트 + ServiceWorker/OS Notification)
   */
  const showWebPushNotification = useCallback(
    async (title = "AI 뉴스 분석 완료", body = "ai 분석이 완료되었습니다", options = {}) => {
      // 중복 방지 (최근 2초 이내 동일 알림 방지)
      const now = Date.now();
      if (now - lastPushNotifiedTimeRef.current < 2000 && options.tag === "ai-news-analysis-done") {
        return;
      }
      lastPushNotifiedTimeRef.current = now;

      // 1. 소리 알림
      playNotificationChime();

      // 2. 인앱 토스트 팝업 (5초)
      setPushToast({
        show: true,
        title,
        message: body,
      });
      if (pushToastTimerRef.current) clearTimeout(pushToastTimerRef.current);
      pushToastTimerRef.current = setTimeout(() => {
        setPushToast((prev) => ({ ...prev, show: false }));
        pushToastTimerRef.current = null;
      }, 5000);

      // 3. 브라우저 OS 알림 발송
      if (!("Notification" in window) || Notification.permission !== "granted") {
        return;
      }

      const notifOptions = {
        body,
        icon: "/coin-icon.svg",
        badge: "/coin-icon.svg",
        tag: options.tag || "ai-news-analysis-done",
        renotify: true,
        data: {
          url: "/?menu=news",
          timestamp: now,
          ...options.data,
        },
        ...options,
      };

      // Service Worker showNotification 우선 시도 (백그라운드/모바일 최적화)
      if ("serviceWorker" in navigator) {
        try {
          const reg = await navigator.serviceWorker.ready;
          if (reg && reg.showNotification) {
            await reg.showNotification(title, notifOptions);
            return;
          }
        } catch (e) {
          console.warn("SW showNotification error, falling back:", e);
        }
      }

      // 일반 Notification 인스턴스 폴백
      try {
        const notif = new Notification(title, notifOptions);
        notif.onclick = () => {
          window.focus();
          setActiveMenu("news");
          notif.close();
        };
      } catch (e) {
        console.warn("Desktop Notification constructor error:", e);
      }
    },
    [playNotificationChime]
  );

  // 10) 거래 모드 상태 (가상거래 모의투자 'paper' vs 실거래 'live')
  const [tradeMode, setTradeMode] = useState({
    mode: "live",
    is_live: true,
    has_keys: true,
    loading: false,
    message: "",
  });

  /**
   * [Antigravity-Doc] 현재 거래 실행 모드(`paper` vs `live`) 및 업비트 키 보유 여부를 `/api/trade-mode`에서 조회한다.
   */
  const fetchTradeMode = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/trade-mode`);
      if (!resp.ok) return;
      const data = await resp.json();
      setTradeMode((prev) => ({
        ...prev,
        mode: data.mode || "live",
        is_live: !!data.is_live,
        has_keys: !!data.has_keys,
        message: data.message || "",
      }));
    } catch {}
  }, []);

  /**
   * [Antigravity-Doc] 설정 화면 표시용 입장 코드 마스킹 상태를 `/api/settings/entry-code`에서 조회한다.
   */
  const fetchEntryCode = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/settings/entry-code`);
      if (!resp.ok) return;
      const data = await resp.json();
      if (data.success && data.configured) {
        setEntryCodeSetting(data.masked || "••••••••");
      }
    } catch (err) {
      console.warn("Failed to fetch entry code status:", err);
    }
  }, []);

  /**
   * [Antigravity-Doc] 가상거래(`paper`) ↔ 실거래(`live`) 모드 전환 핸들러
   * - 사용자 확인 후 `/api/trade-mode`를 갱신하고 봇 현황·거래내역·통계·아레나 데이터를 새 모드로 재조회한다.
   */
  const handleToggleTradeMode = async (targetMode) => {
    const nextMode = targetMode || (tradeMode.mode === "live" ? "paper" : "live");
    const confirmMsg =
      nextMode === "live"
        ? "⚠️ [실거래 모드]로 전환하시겠습니까?\n실제 업비트 계좌의 자금으로 실제 매수/매도 주문이 전송됩니다."
        : "🧪 [가상거래(모의투자) 모드]로 전환하시겠습니까?\n실제 코인 시세와 호가를 바탕으로 모의 체결이 이루어지며, 실제 계좌 잔고는 소진되지 않습니다.";
    if (!window.confirm(confirmMsg)) return;

    setTradeMode((prev) => ({ ...prev, loading: true }));
    try {
      const resp = await fetch(`${API_BASE}/api/trade-mode`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: nextMode }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        setTradeMode((prev) => ({
          ...prev,
          mode: data.mode,
          is_live: data.mode === "live" && prev.has_keys,
          loading: false,
          message: data.message,
        }));
        showModal(
          data.mode === "live" ? "⚡ 실거래 모드 전환 완료" : "🧪 가상거래 모드 전환 완료",
          data.message,
          data.mode === "live" ? "warning" : "info"
        );
        fetchOverviewAndBots(false, data.mode);
        fetchTrades(selectedBotId, data.mode);
        fetchStatistics(data.mode);
        fetchAlgoLabModels();
      } else {
        alert(data.message || "모드 변경에 실패했습니다.");
        setTradeMode((prev) => ({ ...prev, loading: false }));
      }
    } catch (err) {
      alert("모드 변경 중 통신 오류가 발생했습니다: " + err.message);
      setTradeMode((prev) => ({ ...prev, loading: false }));
    }
  };

  // 11) 가상거래(Paper Trading) 전용 초기화 상태 및 핸들러
  const [paperResetLoading, setPaperResetLoading] = useState(false);

  /**
   * [Antigravity-Doc] 가상거래 원장(`paper_trades`) 및 10대 아레나 모델 초기 자금(100만 원)을 일괄 초기화한다.
   * - 실거래 계좌·원장에는 일절 영향을 주지 않는다.
   */
  const handleResetPaperTrades = async () => {
    const confirmMsg =
      "⚠️ [가상거래 초기화]\n가상거래 체결 이력(paper_trades)과 가상 포지션을 모두 삭제하고,\n알고리즘 검증소 모델(100만 원)을 초기화하여 처음부터 다시 거래를 시작하시겠습니까?\n\n* 실제 계좌의 거래 내역과 잔고에는 일절 영향을 주지 않습니다.";
    if (!window.confirm(confirmMsg)) return;

    setPaperResetLoading(true);
    try {
      const resp = await fetch(`${API_BASE}/api/paper-trades/reset`, { method: "POST" });
      const data = await resp.json();
      if (resp.ok && data.success) {
        showModal("가상거래 초기화 완료", data.message, "success");
        await fetchOverviewAndBots(false, "paper");
        await fetchTrades(selectedBotId, "paper");
        await fetchStatistics("paper");
        await fetchAlgoLabModels();
        await fetchAlgoLabTrades(selectedAlgoModelId);
      } else {
        showModal("초기화 실패", data.message || "오류가 발생했습니다.", "danger");
      }
    } catch (err) {
      showModal("오류", `초기화 요청 중 오류: ${err.message}`, "danger");
    } finally {
      setPaperResetLoading(false);
    }
  };

  // [Antigravity-Doc] 12~13) 10대 알고리즘 상시 가상 경쟁(Arena), 실전 봇(1~3개) 배분, 주간 자동 로테이션 및 통계 원장 페이징 상태 그룹
  const [algoModels, setAlgoModels] = useState([]);
  const [algoTrades, setAlgoTrades] = useState([]);
  const [selectedAlgoModelId, setSelectedAlgoModelId] = useState("all");
  const [algoLabLoading, setAlgoLabLoading] = useState(false);
  const [algoLabCycleRunning, setAlgoLabCycleRunning] = useState(false);
  const [algoLabLastUpdated, setAlgoLabLastUpdated] = useState("");
  const [arenaStatusInfo, setArenaStatusInfo] = useState({ last_cycle_at: "", last_cycle_summary: "" });

  // 13) 설정 화면: 실전 담당 봇(1~3개) 선택 및 동적 투자금 배분 상태 + 주간 자동 로테이션 상태
  const [selectedLiveBotIds, setSelectedLiveBotIds] = useState(["bot_01", "bot_03", "bot_05"]);
  const [savedLiveBotIds, setSavedLiveBotIds] = useState(["bot_01", "bot_03", "bot_05"]);
  const [isLiveConfigDirty, setIsLiveConfigDirty] = useState(false);
  useEffect(() => {
    isLiveConfigDirtyRef.current = isLiveConfigDirty;
  }, [isLiveConfigDirty]);
  const [liveAllocRatios, setLiveAllocRatios] = useState({ bot_01: 40, bot_03: 40, bot_05: 20 });
  const [savingLiveBots, setSavingLiveBots] = useState(false);
  const [liveBotGroupFilter, setLiveBotGroupFilter] = useState("ALL"); // 'ALL' | 'TREND_SWING' | 'VOLATILITY_BREAKOUT' | 'REVERSAL_GRID'
  const [liveBotViewMode, setLiveBotViewMode] = useState("group"); // 'group' | 'rank'
  const [arenaGroupFilter, setArenaGroupFilter] = useState("ALL"); // 'ALL' | 'TREND_SWING' | 'VOLATILITY_BREAKOUT' | 'REVERSAL_GRID'
  const [rotationStatus, setRotationStatus] = useState(null);
  const [rotationConfigDraft, setRotationConfigDraft] = useState({
    is_enabled: 1,
    rotation_day_of_week: 1,
    rotation_hour_kst: 9,
    allocation_mode: "EQUAL_BY_EQUITY_TIER",
    min_weekly_trades: 2,
  });
  const [rotationSaving, setRotationSaving] = useState(false);
  const [rotationExecuting, setRotationExecuting] = useState(false);
  const [forceDrainClosingId, setForceDrainClosingId] = useState(null);
  const [statsModeTab, setStatsModeTab] = useState("live"); // 'live' | 'paper'
  // 통계 메뉴 최하단 실제 거래내역 페이징 상태 (한 페이지 50건 고정, 실거래 전용)
  const [statsTrades, setStatsTrades] = useState([]);
  const [statsTradePage, setStatsTradePage] = useState(1);
  const [statsTradeLimit] = useState(50);
  const [statsTradeTotal, setStatsTradeTotal] = useState(0);
  const [statsTradeTotalPages, setStatsTradeTotalPages] = useState(1);
  const [statsTradeFilterBot, setStatsTradeFilterBot] = useState("all");
  const [statsTradeLoading, setStatsTradeLoading] = useState(false);

  /**
   * [Antigravity-Doc] 10대 알고리즘 가상 경쟁(Arena) 리더보드 및 상시 사이클 상태를 `/api/arena/leaderboard`에서 조회한다.
   */
  const fetchAlgoLabModels = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/arena/leaderboard`);
      if (!resp.ok) return;
      const data = await resp.json();
      const list = Array.isArray(data.leaderboard) ? data.leaderboard : Array.isArray(data.models) ? data.models : [];
      setAlgoModels(list);
      setAlgoLabLastUpdated(data.updated_at || "");
      if (data.status) {
        setArenaStatusInfo(data.status);
      }
    } catch {}
  }, []);

  /**
   * [Antigravity-Doc] 주간 전략별 1위 봇 자동 로테이션 설정·챔피언 프리뷰·Graceful Drain 현황을 `/api/rotation/status`에서 조회한다.
   */
  const fetchRotationStatus = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/rotation/status`);
      if (!resp.ok) return;
      const data = await resp.json();
      if (data && data.success) {
        setRotationStatus(data);
        if (data.config) {
          setRotationConfigDraft({
            is_enabled: Number(data.config.is_enabled ?? 1),
            rotation_day_of_week: Number(data.config.rotation_day_of_week ?? 1),
            rotation_hour_kst: Number(data.config.rotation_hour_kst ?? 9),
            allocation_mode: data.config.allocation_mode || "RANK_WEIGHTED_40_35_25",
            min_weekly_trades: Number(data.config.min_weekly_trades ?? 2),
          });
        }
      }
    } catch {}
  }, []);

  /**
   * [Antigravity-Doc] 주간 자동 로테이션 스케줄/배분모드/최소거래횟수 설정을 `/api/rotation/config`에 저장한다.
   */
  const handleSaveRotationConfig = async (overrideDraft = null) => {
    const payload = overrideDraft || rotationConfigDraft;
    setRotationSaving(true);
    try {
      const resp = await fetch(`${API_BASE}/api/rotation/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        setRotationStatus(data);
        if (data.config) {
          setRotationConfigDraft({
            is_enabled: Number(data.config.is_enabled ?? 1),
            rotation_day_of_week: Number(data.config.rotation_day_of_week ?? 1),
            rotation_hour_kst: Number(data.config.rotation_hour_kst ?? 9),
            allocation_mode: data.config.allocation_mode || "RANK_WEIGHTED_40_35_25",
            min_weekly_trades: Number(data.config.min_weekly_trades ?? 2),
          });
        }
        await fetchAlgoLabModels();
        showModal("주간 자동 로테이션 설정 저장", data.message || "설정이 저장되었습니다.", "success");
      } else {
        showModal("설정 저장 실패", data.detail || data.message || "오류가 발생했습니다.", "error");
      }
    } catch (err) {
      showModal("통신 오류", err.message, "error");
    } finally {
      setRotationSaving(false);
    }
  };

  /**
   * [Antigravity-Doc] 3대 전략군별 주간 1위 봇 3개를 즉시 실전 배치(`/api/rotation/execute-now`)하고
   * 기존 봇의 미매도 포지션은 Graceful Drain 보호 모드로 전환한 뒤 UI 상태를 동기화한다.
   */
  const handleExecuteRotationNow = async () => {
    if (
      !window.confirm(
        "3대 전략군(추세·스윙 / 변동성·돌파 / 역추세·그리드)별 주간 1위 봇 3개를 즉시 선출하여 실전 거래 봇으로 교체 및 자금 리밸런싱하시겠습니까?\n(기존 봇이 보유 중인 미매도 코인은 강제 손절 없이 Graceful Drain으로 안전 청산됩니다)"
      )
    ) {
      return;
    }
    setRotationExecuting(true);
    try {
      const resp = await fetch(`${API_BASE}/api/rotation/execute-now`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        const selectedBots = data.apply_result?.selected_bots || [];
        if (selectedBots.length > 0) {
          const nextIds = selectedBots.map((b) => b.bot_id);
          const nextRatios = {};
          selectedBots.forEach((b) => {
            nextRatios[b.bot_id] = Math.round(Number(b.allocation_ratio || 0) * 100);
          });
          setSelectedLiveBotIds(nextIds);
          setSavedLiveBotIds(nextIds);
          setLiveAllocRatios(nextRatios);
          setIsLiveConfigDirty(false);
        }
        if (data.status) {
          setRotationStatus(data.status);
        } else {
          await fetchRotationStatus();
        }
        await fetchAlgoLabModels();
        await fetchOverviewAndBots(true);

        const champLines = (data.elected_bots || [])
          .map(
            (c) =>
              `• [${c.strategy_group}] ${c.nickname} (${c.allocation_ratio_pct}%) — 7일 ${c.weekly_return_pct >= 0 ? "+" : ""}${c.weekly_return_pct}% / 종합점수 ${c.rotation_score}`
          )
          .join("\n");
        const drainCnt = Number(data.apply_result?.draining_positions_count || 0);
        const reclaimedKrw = Math.floor(Number(data.apply_result?.reclaimed_virtual_krw || 0));
        showModal(
          "🏆 전략별 1위 봇 실전 자동 배치 완료",
          `${champLines}\n\n• 보호된 미매도 포지션(Graceful Drain): ${drainCnt}건\n• 즉시 회수·이관된 가용 원화: ${reclaimedKrw.toLocaleString("ko-KR")}원`,
          "success"
        );
      } else {
        showModal("전략별 로테이션 실행 실패", data.detail || data.message || "실전 배치에 실패했습니다.", "error");
      }
    } catch (err) {
      showModal("통신 오류", err.message, "error");
    } finally {
      setRotationExecuting(false);
    }
  };

  /**
   * [Antigravity-Doc] Graceful Drain 대기 중인 특정 미매도 포지션을 수동 시장가 청산하고 회수 원화를 후임 봇으로 즉시 복원한다.
   */
  const handleForceDrainClose = async (pos) => {
    if (!pos) return;
    const confirmText =
      `⚠️ [수동 즉시 청산 후 자금 복원]\n\n` +
      `• 대상 봇: ${pos.nickname || pos.bot_id} (${pos.bot_id})\n` +
      `• 대상 종목: ${pos.market} (수량 ${Number(pos.volume || 0).toFixed(6)}개)\n` +
      `• 묶인 매수 원금: ${Math.floor(Number(pos.buy_amount || 0)).toLocaleString("ko-KR")}원\n` +
      `• 경과 시간: ${Number(pos.elapsed_hours || 0).toFixed(1)}시간${pos.replaced_by_bot_id ? `\n• 자금 복원 후임 봇: ${pos.replaced_by_bot_id}` : ""}\n\n` +
      `해당 포지션의 본인 수량만 즉시 시장가 매도하고 회수 원화를 후임 봇에 자동 복원하시겠습니까?`;
    if (!window.confirm(confirmText)) return;

    setForceDrainClosingId(pos.position_id || pos.order_uuid);
    try {
      const resp = await fetch(`${API_BASE}/api/rotation/force-drain-close`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          position_id: pos.position_id,
          order_uuid: pos.order_uuid,
          bot_id: pos.bot_id,
          reason: "수동 즉시 청산 후 자금 복원",
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        if (data.status) setRotationStatus(data.status);
        else await fetchRotationStatus();
        await fetchOverviewAndBots(false, "live");
        await fetchTrades(selectedBotId, "live", 1);
        showModal("수동 청산 및 자금 복원 완료", data.message || "청산 및 자금 복원이 완료되었습니다.", "success");
      } else {
        showModal("수동 청산 실패", data.detail || data.message || "청산 처리에 실패했습니다.", "error");
      }
    } catch (err) {
      showModal("통신 오류", err.message, "error");
    } finally {
      setForceDrainClosingId(null);
    }
  };

  /**
   * [Antigravity-Doc] 가상 Arena 체결 일지(`paper_trades`) 최근 80건을 모델 필터에 맞춰 `/api/arena/trades`에서 조회한다.
   */
  const fetchAlgoLabTrades = useCallback(async (modelId = null) => {
    try {
      const targetId = modelId !== undefined && modelId !== null ? modelId : selectedAlgoModelId;
      const url =
        targetId && targetId !== "all"
          ? `${API_BASE}/api/arena/trades?bot_id=${encodeURIComponent(targetId)}&limit=80`
          : `${API_BASE}/api/arena/trades?limit=80`;
      const resp = await fetch(url);
      if (!resp.ok) return;
      const data = await resp.json();
      if (data.success && Array.isArray(data.trades)) {
        setAlgoTrades(data.trades);
      }
    } catch {}
  }, [selectedAlgoModelId]);

  /**
   * [Antigravity-Doc] 가상 Arena 전용 원장 및 10대 봇 가상 시드(100만 원)를 `/api/arena/reset`으로 초기화한다.
   */
  const handleResetAlgoLab = async () => {
    if (!window.confirm("가상거래 전용 원장(paper_trades)과 10대 알고리즘 가상 경쟁을 초기화하시겠습니까?\n(각 봇의 초기 투자자금이 100만 원으로 재설정되고 모든 가상 거래 내역이 삭제된 후 처음부터 다시 경쟁합니다)")) {
      return;
    }
    setAlgoLabLoading(true);
    try {
      const resp = await fetch(`${API_BASE}/api/arena/reset`, { method: "POST" });
      const data = await resp.json();
      if (resp.ok && data.success) {
        await fetchAlgoLabModels();
        await fetchAlgoLabTrades(selectedAlgoModelId);
        showModal("가상거래 경쟁 초기화 완료", data.message, "success");
      } else {
        alert(data.message || "초기화에 실패했습니다.");
      }
    } catch (err) {
      alert("초기화 중 오류: " + err.message);
    } finally {
      setAlgoLabLoading(false);
    }
  };

  /**
   * [Antigravity-Doc] 10대 알고리즘 가상 시뮬레이션 1사이클을 `/api/arena/run-cycle`로 수동 즉시 실행한다.
   */
  const handleRunAlgoLabCycle = async () => {
    setAlgoLabCycleRunning(true);
    try {
      const resp = await fetch(`${API_BASE}/api/arena/run-cycle`, { method: "POST" });
      const data = await resp.json();
      if (resp.ok && data.success) {
        await fetchAlgoLabModels();
        await fetchAlgoLabTrades(selectedAlgoModelId);
        showModal("가상 시뮬레이션 완료", "10대 알고리즘 순수 시뮬레이션 1사이클이 즉시 실행되었습니다.", "success");
      }
    } catch (err) {
      console.warn("Run cycle error:", err);
    } finally {
      setAlgoLabCycleRunning(false);
    }
  };

  /**
   * [Antigravity-Doc] 설정 화면에서 실전 담당 봇 선택을 토글한다 (최소 1개 ~ 최대 3개 제한).
   * - 구성 변경 시 합계가 정확히 100%가 되도록 비율을 자동 균등 재배분하고 `isLiveConfigDirty`를 활성화한다.
   */
  const handleToggleLiveBotSelection = (botId) => {
    setSelectedLiveBotIds((prev) => {
      const validBotList = (algoModels.length > 0 ? algoModels : bots).map((b) => b.bot_id);
      const sanitized = validBotList.length > 0 ? prev.filter((id) => validBotList.includes(id)) : [...prev];

      const isAlready = sanitized.includes(botId);
      let next;
      if (isAlready) {
        if (sanitized.length <= 1) {
          showModal("실전 봇 선택 제한", "실제 거래 담당 봇은 최소 1개 이상 선택해야 합니다.", "warning");
          return sanitized;
        }
        next = sanitized.filter((id) => id !== botId);
      } else {
        if (sanitized.length >= 3) {
          showModal(
            "실전 봇 선택 제한 (최대 3개)",
            "실제 거래 담당 봇은 최대 3개까지만 선택할 수 있습니다.\n기존에 선택된 봇 하나를 클릭하여 해제한 뒤 새로운 봇을 선택해주세요.",
            "warning"
          );
          return sanitized;
        }
        next = [...sanitized, botId];
      }

      // 봇 구성이 변경되었으므로 비율을 자동 재배분(합계 100%)하고 dirty 플래그를 세웁니다.
      const count = next.length;
      const base = Math.floor(100 / count);
      const rem = 100 - base * count;
      const nextRatios = {};
      next.forEach((id, idx) => {
        nextRatios[id] = idx === 0 ? base + rem : base;
      });
      setLiveAllocRatios(nextRatios);
      setIsLiveConfigDirty(true);
      return next;
    });
  };

  /**
   * [Antigravity-Doc] 실전 봇 투자 비중 슬라이더/입력 변경 시 나머지 봇 비율을 비례 재조정해 총합 100%를 항상 유지한다.
   */
  const handleLiveRatioChange = (changedBotId, newRawVal) => {
    const val = Math.max(0, Math.min(100, Math.round(Number(newRawVal) || 0)));
    setIsLiveConfigDirty(true);

    setLiveAllocRatios((prev) => {
      const ids = selectedLiveBotIds;
      if (ids.length <= 1) {
        return { [changedBotId]: 100 };
      }
      if (ids.length === 2) {
        const otherId = ids.find((id) => id !== changedBotId);
        return {
          [changedBotId]: val,
          [otherId]: 100 - val,
        };
      }
      if (ids.length === 3) {
        const others = ids.filter((id) => id !== changedBotId);
        const [botB, botC] = others;
        const rem = 100 - val;
        const oldB = Number(prev[botB] ?? 0);
        const oldC = Number(prev[botC] ?? 0);
        const oldSum = oldB + oldC;

        let newB, newC;
        if (oldSum > 0) {
          newB = Math.round(rem * (oldB / oldSum));
          newC = rem - newB;
          if (newB < 0) {
            newB = 0;
            newC = rem;
          } else if (newC < 0) {
            newC = 0;
            newB = rem;
          }
        } else {
          newB = Math.floor(rem / 2);
          newC = rem - newB;
        }

        return {
          ...prev,
          [changedBotId]: val,
          [botB]: newB,
          [botC]: newC,
        };
      }
      return { ...prev, [changedBotId]: val };
    });
  };

  /**
   * [Antigravity-Doc] 선택된 실전 봇(1~3개)에 투자 비중 100%를 정수 N등분(나머지는 첫 번째 봇에 가산)한다.
   */
  const handleDistributeEvenly = () => {
    const count = selectedLiveBotIds.length;
    if (count === 0) return;
    const base = Math.floor(100 / count);
    const rem = 100 - base * count;
    const nextRatios = {};
    selectedLiveBotIds.forEach((id, idx) => {
      nextRatios[id] = idx === 0 ? base + rem : base;
    });
    setLiveAllocRatios(nextRatios);
    setIsLiveConfigDirty(true);
  };

  /**
   * [Antigravity-Doc] 선택된 실전 봇(1~3개)과 배분 비율을 `PUT /api/settings/live-bots`로 저장한다.
   * - 총 운용 원금은 업비트 실계좌 총자산의 90%를 자동 산출하며, 교체 제외된 봇의 미매도 포지션은 Graceful Drain 안내로 표시한다.
   */
  const handleSaveLiveBotsAllocation = async (e) => {
    if (e) e.preventDefault();
    if (selectedLiveBotIds.length < 1 || selectedLiveBotIds.length > 3) {
      showModal("설정 오류", "실제 거래 담당 봇은 1개 ~ 3개 사이로 선택해야 합니다.", "warning");
      return;
    }
    const ratioSum = selectedLiveBotIds.reduce((acc, id) => acc + Number(liveAllocRatios[id] || 0), 0);
    if (Math.abs(ratioSum - 100) > 0.1) {
      showModal("비율 설정 오류", `선택된 실전 봇들의 투자 비율 합계는 정확히 100%여야 합니다. (현재 ${ratioSum.toFixed(1)}%)`, "danger");
      return;
    }
    // 요구사항: 총 실전 운영 원금은 수동 입력이 아닌 실제 upbit 실계좌 잔고의 90% 자동 산출
    const liveAsset = Number(upbitAccount?.total_asset_krw ?? upbitAccount?.krw_total ?? upbitAccount?.krw_balance ?? 0);
    const dynamicCapital = Math.floor(liveAsset * 0.9);
    const fallbackCapital = Math.floor(parseNumericInput(totalCapitalInput) || 0);
    const numericCapital = dynamicCapital > 0 ? dynamicCapital : fallbackCapital;

    if (!(numericCapital > 0)) {
      showModal("원금 설정 오류", "업비트 실계좌 잔고를 확인할 수 없거나 잔고가 0원 이하입니다.", "danger");
      return;
    }

    setSavingLiveBots(true);
    try {
      const payload = {
        total_capital: numericCapital,
        selected_bots: selectedLiveBotIds.map((id) => ({
          bot_id: id,
          allocation_ratio: Number(((liveAllocRatios[id] || 0) / 100).toFixed(4)),
        })),
      };
      const resp = await fetch(`${API_BASE}/api/settings/live-bots`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        setSavedLiveBotIds([...selectedLiveBotIds]);
        setIsLiveConfigDirty(false);
        await fetchOverviewAndBots(false, "live");
        await fetchAlgoLabModels();
        const drainSummary =
          Array.isArray(data.draining_bots) && data.draining_bots.length > 0
            ? `\n\n🛡️ 포지션 보호(Graceful Drain) 모드 활성:\n${data.draining_bots
                .map((d) => `- ${d.nickname || d.bot_id} [${getBotStrategyMeta(d).group}]: 보유 포지션 ${Math.floor(Number(d.used_capital || 0)).toLocaleString("ko-KR")}원 (강제 매도 없이 고유 청산 로직으로 안전 마무리)`)
                .join("\n")}`
            : "";
        showModal(
          "실전 봇 및 투자금 설정 저장 완료",
          `${data.message}\n총 운용 원금: ${numericCapital.toLocaleString("ko-KR")}원 (실계좌 잔고 90% 자동 적용)\n선택된 실전 봇: ${data.selected_bots?.map((b) => `${b.nickname || b.bot_id} [${getBotStrategyMeta(b).group}]`).join(", ")}${drainSummary}`,
          "success"
        );
      } else {
        showModal("저장 실패", data.detail || data.message || "요청 처리에 실패했습니다.", "danger");
      }
    } catch (err) {
      showModal("통신 오류", `설정 저장 중 오류: ${err.message}`, "danger");
    } finally {
      setSavingLiveBots(false);
    }
  };

  /**
   * [Antigravity-Doc] 30분 단기 뉴스·시황 AI 분석 엔진(로컬 Ollama / Gemini Flash Fallback / 기계적 안전모드)의
   * 현재 활성 상태 배지 메타정보(색상, 라벨, 툴팁)를 우선순위에 따라 판별한다.
   */
  const getShortTermAiEngineMeta = useCallback((latestRecord = null, streamMetaObj = null, regimeObj = null) => {
    const defaultOllamaModel = ollamaStatus?.model || "qwen3-news";
    const isEnabled = Boolean(ollamaStatus?.enabled);
    const isReachable = Boolean(ollamaStatus?.reachable);

    const streamProvider = streamMetaObj?.provider || "";
    const streamModel = streamMetaObj?.model || "";
    const regimeProvider = regimeObj?.flash_provider || "";
    const regimeModel = regimeObj?.flash_model || "";
    const latestProvider = latestRecord?.provider || "";
    const latestModel = latestRecord?.model || "";

    const activeProvider =
      streamProvider ||
      regimeProvider ||
      (latestModel && !String(latestModel).includes("pro") ? latestProvider : "");
    const activeModel =
      streamModel ||
      regimeModel ||
      (latestModel && !String(latestModel).includes("pro") ? latestModel : "");

    if (activeProvider === "ollama") {
      const m = activeModel || defaultOllamaModel;
      return {
        isOllama: true,
        provider: "ollama",
        model: m,
        badgeText: `🟢 로컬 Ollama (${m})`,
        bg: "rgba(16, 185, 129, 0.18)",
        color: "#34d399",
        border: "rgba(16, 185, 129, 0.45)",
        tooltip: `최근 30분 분석 모델: 로컬 Ollama ${m} (${ollamaStatus?.url || ""}${
          ollamaStatus?.latency_ms ? ` · ${ollamaStatus.latency_ms}ms` : ""
        })`,
      };
    }

    if (activeProvider === "fallback") {
      const m = activeModel || "mechanical-btc-20ma";
      return {
        isOllama: false,
        provider: "fallback",
        model: m,
        badgeText: `🟠 기계적 안전모드 (${m})`,
        bg: "rgba(249, 115, 22, 0.18)",
        color: "#fb923c",
        border: "rgba(249, 115, 22, 0.45)",
        tooltip: `최근 30분 분석: BTC 20MA/60MA 기계적 안전모드 (${m})`,
      };
    }

    if (activeProvider === "gemini" || activeProvider === "openai") {
      const m = activeModel || "Gemini Flash";
      return {
        isOllama: false,
        provider: activeProvider,
        model: m,
        badgeText: `🟡 Gemini Flash (${m})`,
        bg: "rgba(234, 179, 8, 0.18)",
        color: "#facc15",
        border: "rgba(234, 179, 8, 0.45)",
        tooltip: `최근 30분 분석 모델: ${m} (백업 엔진)`,
      };
    }

    if (isEnabled && isReachable) {
      return {
        isOllama: true,
        provider: "ollama",
        model: defaultOllamaModel,
        badgeText: `🟢 로컬 Ollama (${defaultOllamaModel})`,
        bg: "rgba(16, 185, 129, 0.18)",
        color: "#34d399",
        border: "rgba(16, 185, 129, 0.45)",
        tooltip: `맥북 프로 로컬 Ollama(${ollamaStatus?.url || ""}) 1순위 연동 중${
          ollamaStatus?.latency_ms ? ` · ${ollamaStatus.latency_ms}ms` : ""
        } · API 비용 0원`,
      };
    }

    return {
      isOllama: false,
      provider: "gemini",
      model: "Gemini Flash",
      badgeText: "🟡 Gemini Flash (Fallback)",
      bg: "rgba(234, 179, 8, 0.18)",
      color: "#facc15",
      border: "rgba(234, 179, 8, 0.45)",
      tooltip: isEnabled
        ? `로컬 Ollama(${ollamaStatus?.url || ""}) 미응답 -> Gemini Flash 백업 엔진 자동 전환 모드`
        : "로컬 Ollama 비활성화 -> Gemini Flash 백업 엔진 사용 중",
    };
  }, [ollamaStatus]);

  /**
   * [Antigravity-Doc] 로컬 Ollama 연동 설정 및 헬스체크 결과를 `/api/settings/ollama`에서 조회한다.
   */
  const fetchOllamaSettings = useCallback(async (forceRefresh = false) => {
    try {
      const resp = await fetch(`${API_BASE}/api/settings/ollama${forceRefresh ? "?refresh=1" : ""}`);
      if (resp.ok) {
        const data = await resp.json();
        if (data.ollama) {
          setOllamaStatus(data.ollama);
        }
        setOllamaForm({
          use_local_ollama_news: Boolean(data.use_local_ollama_news),
          ollama_base_url: data.ollama_base_url || "http://192.168.0.100:11434",
          ollama_news_model: data.ollama_news_model || "qwen3-news",
          ollama_timeout_ms: Number(data.ollama_timeout_ms || 120000),
        });
      }
    } catch (err) {
      console.warn("Failed to fetch Ollama settings:", err);
    }
  }, []);

  /**
   * [Antigravity-Doc] 로컬 Ollama 활성화 여부, 서버 URL, 모델명, 타임아웃 설정을 `PUT /api/settings/ollama`에 저장한다.
   */
  const handleSaveOllamaSettings = async (e) => {
    if (e) e.preventDefault();
    setOllamaSaving(true);
    setOllamaSaveMsg(null);
    try {
      const resp = await fetch(`${API_BASE}/api/settings/ollama`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          use_local_ollama_news: Boolean(ollamaForm.use_local_ollama_news),
          ollama_base_url: String(ollamaForm.ollama_base_url || "").trim(),
          ollama_news_model: String(ollamaForm.ollama_news_model || "").trim(),
          ollama_timeout_ms: Number(ollamaForm.ollama_timeout_ms || 120000),
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        if (data.ollama) {
          setOllamaStatus(data.ollama);
        }
        setOllamaForm({
          use_local_ollama_news: Boolean(data.use_local_ollama_news),
          ollama_base_url: data.ollama_base_url,
          ollama_news_model: data.ollama_news_model,
          ollama_timeout_ms: Number(data.ollama_timeout_ms || 120000),
        });
        setOllamaSaveMsg({
          type: data.use_local_ollama_news && !data.ollama?.reachable ? "warning" : "success",
          text: data.message || "로컬 Ollama 설정이 저장되었습니다.",
        });
      } else {
        setOllamaSaveMsg({
          type: "danger",
          text: data.message || "로컬 Ollama 설정 저장에 실패했습니다.",
        });
      }
    } catch (err) {
      setOllamaSaveMsg({
        type: "danger",
        text: `설정 저장 오류: ${err.message}`,
      });
    } finally {
      setOllamaSaving(false);
    }
  };

  // ------------------------------------------------------------------
  // [고도화 2] 히스토리컬 캔들 백테스팅 & Walk-Forward 검증 모달 상태 및 핸들러
  // ------------------------------------------------------------------
  const [backtestModalOpen, setBacktestModalOpen] = useState(false);
  const [backtestForm, setBacktestForm] = useState({
    bot_id: "bot_10",
    market: "KRW-BTC",
    timeframe: "15m",
    days: 30,
    initial_capital: 1000000,
    slippage_bps: 5,
    walk_forward: true,
  });
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [backtestResult, setBacktestResult] = useState(null);
  const [backtestHistory, setBacktestHistory] = useState([]);
  const [backtestApplying, setBacktestApplying] = useState(false);

  // [Antigravity-Doc] 백테스트 모달 실행 폼, 결과, 최근 이력 조회 및 최적 파라미터 원클릭 적용 핸들러 그룹
  const fetchBacktestHistory = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/backtest/history?limit=15`);
      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data.history)) {
          setBacktestHistory(data.history);
        }
      }
    } catch {}
  }, []);

  const handleOpenBacktestModal = useCallback(
    (defaultBotId = null) => {
      if (defaultBotId && defaultBotId !== "all") {
        setBacktestForm((prev) => ({ ...prev, bot_id: defaultBotId }));
      }
      setBacktestModalOpen(true);
      fetchBacktestHistory();
    },
    [fetchBacktestHistory]
  );

  const handleRunBacktest = async (e) => {
    if (e) e.preventDefault();
    setBacktestLoading(true);
    try {
      const resp = await fetch(`${API_BASE}/api/backtest/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(backtestForm),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        setBacktestResult(data);
        fetchBacktestHistory();
      } else {
        showModal("백테스트 실행 실패", data.message || "백테스트 중 오류가 발생했습니다.", "danger");
      }
    } catch (err) {
      showModal("백테스트 통신 오류", err.message, "danger");
    } finally {
      setBacktestLoading(false);
    }
  };

  const handleApplyBacktestParams = async (targetBotId, paramsToApply) => {
    if (!targetBotId || !paramsToApply) return;
    setBacktestApplying(true);
    try {
      const resp = await fetch(`${API_BASE}/api/backtest/apply-params`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bot_id: targetBotId,
          params: paramsToApply,
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        await fetchOverviewAndBots(false);
        await fetchAlgoLabModels();
        showModal("백테스트 파라미터 적용 완료", data.message, "success");
      } else {
        showModal("파라미터 적용 실패", data.message || "적용 중 오류가 발생했습니다.", "danger");
      }
    } catch (err) {
      showModal("통신 오류", err.message, "danger");
    } finally {
      setBacktestApplying(false);
    }
  };

  // ------------------------------------------------------------------
  // [고도화 4-A] 인터랙티브 캔들스틱 + VWAP/LRC/20MA + BUY/SELL 타점 차트 모달 상태 및 핸들러
  // ------------------------------------------------------------------
  const [chartModalOpen, setChartModalOpen] = useState(false);
  const [chartQuery, setChartQuery] = useState({
    market: "KRW-BTC",
    bot_id: "all",
    mode: "live",
    unit: 15,
    count: 72,
  });
  const [chartData, setChartData] = useState({
    candles: [],
    markers: [],
    loading: false,
  });
  const [hoveredCandleIdx, setHoveredCandleIdx] = useState(null);

  /**
   * [Antigravity-Doc] 캔들스틱(OHLCV) + 기술지표(VWAP/LRC/20MA) + BUY/SELL 체결 타점 마커 데이터를 `/api/chart/trade-markers`에서 조회한다.
   */
  const fetchTradeMarkerChart = useCallback(async (override = {}) => {
    setChartData((prev) => ({ ...prev, loading: true }));
    try {
      const mkt = override.market || chartQuery.market || "KRW-BTC";
      const bId = override.bot_id || chartQuery.bot_id || "all";
      const md = override.mode || chartQuery.mode || "live";
      const un = Number(override.unit || chartQuery.unit || 15);
      const cnt = Number(override.count || chartQuery.count || 72);
      const qs = new URLSearchParams({
        market: mkt,
        bot_id: bId,
        mode: md,
        unit: String(un),
        count: String(cnt),
      });
      const resp = await fetch(`${API_BASE}/api/chart/trade-markers?${qs.toString()}`);
      if (resp.ok) {
        const data = await resp.json();
        setChartData({
          candles: Array.isArray(data.candles) ? data.candles : [],
          markers: Array.isArray(data.markers) ? data.markers : [],
          loading: false,
        });
      } else {
        setChartData((prev) => ({ ...prev, loading: false }));
      }
    } catch {
      setChartData((prev) => ({ ...prev, loading: false }));
    }
  }, [chartQuery.market, chartQuery.bot_id, chartQuery.mode, chartQuery.unit, chartQuery.count]);

  /**
   * [Antigravity-Doc] 특정 마켓/봇/모드/타임프레임 조건으로 인터랙티브 타점 차트 모달을 열고 즉시 데이터를 로드한다.
   */
  const openTradeMarkerChart = useCallback(
    ({ market = "KRW-BTC", bot_id = "all", mode = "live", unit = 15 } = {}) => {
      const next = {
        market: market || "KRW-BTC",
        bot_id: bot_id || "all",
        mode: mode || "live",
        unit: Number(unit || 15),
        count: 72,
      };
      setChartQuery(next);
      setHoveredCandleIdx(null);
      setChartModalOpen(true);
      fetchTradeMarkerChart(next);
    },
    [fetchTradeMarkerChart]
  );

  // ------------------------------------------------------------------
  // [고도화 4-B] 멀티채널 실시간 알림 허브 (Telegram · Discord · WebPush) 설정 상태 및 핸들러
  // ------------------------------------------------------------------
  const [notifForm, setNotifForm] = useState({
    telegram_enabled: false,
    telegram_bot_token: "",
    telegram_bot_token_masked: "",
    telegram_chat_id: "",
    discord_enabled: false,
    discord_webhook_url: "",
    discord_webhook_url_masked: "",
    webpush_enabled: true,
    notify_on_trade: true,
    notify_on_risk: true,
    notify_on_daily_report: true,
  });
  const [notifSaving, setNotifSaving] = useState(false);
  const [notifTesting, setNotifTesting] = useState(false);
  const [notifMsg, setNotifMsg] = useState(null);

  /**
   * [Antigravity-Doc] 멀티채널 알림 허브(Telegram · Discord · WebPush) 설정 및 마스킹 키를 `/api/settings/notifications`에서 조회한다.
   */
  const fetchNotificationSettings = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/settings/notifications`);
      if (resp.ok) {
        const data = await resp.json();
        if (data.settings) {
          setNotifForm((prev) => ({
            ...prev,
            ...data.settings,
            telegram_bot_token: "",
            discord_webhook_url: "",
          }));
        }
      }
    } catch {}
  }, []);

  /**
   * [Antigravity-Doc] 멀티채널 알림 허브 설정을 `PUT /api/settings/notifications`로 저장한다 (토큰/웹훅은 백엔드 AES-256-GCM 암호화).
   */
  const handleSaveNotificationSettings = async (e) => {
    if (e) e.preventDefault();
    setNotifSaving(true);
    setNotifMsg(null);
    try {
      const payload = {
        telegram_enabled: Boolean(notifForm.telegram_enabled),
        telegram_chat_id: String(notifForm.telegram_chat_id || "").trim(),
        discord_enabled: Boolean(notifForm.discord_enabled),
        webpush_enabled: Boolean(notifForm.webpush_enabled),
        notify_on_trade: Boolean(notifForm.notify_on_trade),
        notify_on_risk: Boolean(notifForm.notify_on_risk),
        notify_on_daily_report: Boolean(notifForm.notify_on_daily_report),
      };
      if (String(notifForm.telegram_bot_token || "").trim()) {
        payload.telegram_bot_token = String(notifForm.telegram_bot_token).trim();
      }
      if (String(notifForm.discord_webhook_url || "").trim()) {
        payload.discord_webhook_url = String(notifForm.discord_webhook_url).trim();
      }
      const resp = await fetch(`${API_BASE}/api/settings/notifications`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        if (data.settings) {
          setNotifForm((prev) => ({
            ...prev,
            ...data.settings,
            telegram_bot_token: "",
            discord_webhook_url: "",
          }));
        }
        setNotifMsg({
          type: "success",
          text: data.message || "멀티채널 알림 설정이 AES-256-GCM 암호화 저장되었습니다.",
        });
      } else {
        setNotifMsg({
          type: "danger",
          text: data.message || "알림 설정 저장에 실패했습니다.",
        });
      }
    } catch (err) {
      setNotifMsg({
        type: "danger",
        text: `알림 설정 저장 오류: ${err.message}`,
      });
    } finally {
      setNotifSaving(false);
    }
  };

  /**
   * [Antigravity-Doc] 설정된 모든 활성 채널(Telegram · Discord · WebPush)로 연동 테스트 알림을 즉시 발송한다.
   */
  const handleTestMultiChannelNotification = async () => {
    setNotifTesting(true);
    setNotifMsg(null);
    try {
      const resp = await fetch(`${API_BASE}/api/settings/notifications/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bot_id: selectedBotId || "bot_10",
          market: "KRW-BTC",
          message: "autoCoinTrade 멀티채널 실시간 알림(Telegram · Discord · WebPush) 연동 테스트 발송입니다.",
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        showWebPushNotification("🔔 멀티채널 알림 테스트", "Telegram · Discord · WebPush 테스트 알림이 발송되었습니다.", {
          tag: `multi-channel-test-${Date.now()}`,
        });
        const ch = data.result?.channels || {};
        const tgStatus = ch.telegram?.sent ? "Telegram 성공" : `Telegram(${ch.telegram?.reason || "미전송"})`;
        const dcStatus = ch.discord?.sent ? "Discord 성공" : `Discord(${ch.discord?.reason || "미전송"})`;
        const wpStatus = ch.webpush?.sent ? `WebPush(${ch.webpush?.count ?? 0}명)` : "WebPush(인앱 표시)";
        setNotifMsg({
          type: "success",
          text: `${data.message} [${tgStatus} · ${dcStatus} · ${wpStatus}]`,
        });
      } else {
        setNotifMsg({
          type: "danger",
          text: data.message || "테스트 알림 발송에 실패했습니다.",
        });
      }
    } catch (err) {
      setNotifMsg({
        type: "danger",
        text: `테스트 발송 오류: ${err.message}`,
      });
    } finally {
      setNotifTesting(false);
    }
  };

  /**
   * [Antigravity-Doc] 최신 듀얼 AI 마켓 브리핑, 장세 레짐 필터, Gemini 쿼터 및 Ollama 상태를 `/api/ai/briefing`에서 조회한다.
   * - 스트리밍 진행 중(`isAiBusyRef.current === true`)일 때 백그라운드 silent 폴링 덮어쓰기를 방지한다.
   */
  const fetchAiBriefing = async (silent = false) => {
    if (silent && isAiBusyRef.current) return;
    try {
      const resp = await fetch(`${API_BASE}/api/ai/briefing`);
      if (resp.ok) {
        const data = await resp.json();
        setAiBriefing(data);
        if (data.regime_filter) {
          setRegimeFilter(data.regime_filter);
        }
        if (data.quota) {
          setGeminiQuota(data.quota);
        }
        if (data.ollama) {
          setOllamaStatus(data.ollama);
        }
      }
    } catch (err) {
      if (!silent) {
        console.error("Failed to fetch AI briefing:", err);
      }
    }
  };

  /**
   * [Antigravity-Doc] 최신 뉴스 기반 AI 브리핑을 `/api/ai/news-briefing`에서 조회하고, 신규 자동 분석 ID 감지 시 웹푸시 알림을 발송한다.
   */
  const fetchNewsAiBriefing = async (silent = false) => {
    if (silent && isNewsAiBusyRef.current) return;
    try {
      const resp = await fetch(`${API_BASE}/api/ai/news-briefing`);
      if (resp.ok) {
        const data = await resp.json();
        setNewsAiBriefing(data);
        if (data.quota) {
          setGeminiQuota(data.quota);
        }
        if (data.ollama) {
          setOllamaStatus(data.ollama);
        }
        if (data.latest?.id) {
          if (lastBriefingIdRef.current !== null && Number(data.latest.id) > Number(lastBriefingIdRef.current)) {
            showWebPushNotification("AI 뉴스 분석 완료", "ai 분석이 완료되었습니다", {
              tag: `news-auto-${data.latest.id}`,
            });
          }
          lastBriefingIdRef.current = Number(data.latest.id);
        }
      }
    } catch (err) {
      if (!silent) {
        console.warn("Failed to fetch news AI briefing:", err);
      }
    }
  };

  /**
   * [Antigravity-Doc] AI 주간 최적 봇 편성 현황 및 다음 자동 실행 일정을 `/api/ai/weekly-bot-selection`에서 조회한다.
   */
  const fetchWeeklyBotSelection = async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/ai/weekly-bot-selection`);
      if (resp.ok) {
        const data = await resp.json();
        setWeeklyBotSelection(data);
      }
    } catch (err) {
      console.warn("Failed to fetch weekly bot selection:", err);
    }
  };

  /**
   * [Antigravity-Doc] AI 주간 최적 봇 평가 및 실전 자동 편성(`/api/ai/weekly-bot-selection/run`)을 수동 트리거한다.
   */
  const triggerWeeklyBotSelection = async () => {
    setWeeklyBotLoading(true);
    try {
      const resp = await fetch(`${API_BASE}/api/ai/weekly-bot-selection/run`, { method: "POST" });
      const data = await resp.json();
      if (resp.ok && data.success) {
        await fetchWeeklyBotSelection();
        await fetchOverviewAndBots(true);
        const medals = ["🥇", "🥈", "🥉"];
        const botLines = (Array.isArray(data.selected_bots) ? data.selected_bots : [])
          .map((b, idx) => {
            const pct = Number(b?.allocation_ratio || 0) <= 1 ? Number(b?.allocation_ratio || 0) * 100 : Number(b?.allocation_ratio || 0);
            return `${medals[idx] || "•"} ${idx + 1}위: ${b?.nickname || b?.bot_id || ""} (${pct.toFixed(0)}%)`;
          })
          .join("\n");
        showModal(
          "AI 주간 봇 자동 편성 완료",
          `매주 일요일 09:00 기점 최적 봇이 실전 매매 담당으로 자동 세팅되었습니다.\n\n` +
            `${botLines || "선출된 봇 정보가 반영되었습니다."}\n\n` +
            `전략: ${data.portfolio_strategy || "방어형 포트폴리오"}`,
          "success"
        );
      } else {
        showModal("AI 주간 봇 평가 실패", data.error || data.message || "평가 실행 중 오류가 발생했습니다.", "danger");
      }
    } catch (err) {
      showModal("통신 오류", `AI 주간 봇 평가 실행 실패: ${err.message}`, "danger");
    } finally {
      setWeeklyBotLoading(false);
    }
  };

  /**
   * [Antigravity-Doc] 실시간 AI 시황 분석 SSE 스트리밍(`/api/ai/stream-analyze`) 요청 핸들러
   * - 로컬 Ollama 미연결 시 Gemini 무료 일일 잔여 쿼터를 사전 점검하고, 기존 진행 중 스트림은 `AbortController`로 취소한다.
   * - SSE 블록(`meta`, `chunk`, `done`, `error`)을 파싱해 `typewriterQueueRef`로 흘려보내며 장세 레짐 필터와 쿼터를 실시간 갱신한다.
   */
  const triggerAiAnalysis = async () => {
    const canUseLocalOllama = Boolean(ollamaStatus?.enabled && ollamaStatus?.reachable);
    if (!canUseLocalOllama && geminiQuota && Number(geminiQuota.remaining_calls) <= 0) {
      showModal(
        "무료 API 호출 한도 안내",
        "금일 무료 api 호출 한도에 도달했습니다. 내일 다시 시도해주세요",
        "warning"
      );
      return;
    }

    setIsAiBriefingExpanded(true);
    setAiLoading(true);
    isAiBusyRef.current = true;
    setAiError("");
    setStreamingText("");
    setStreamingMeta(null);
    typewriterQueueRef.current = "";
    isStreamDoneRef.current = false;

    if (activeStreamAbortControllerRef.current) {
      activeStreamAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    activeStreamAbortControllerRef.current = controller;

    try {
      const resp = await fetch(`${API_BASE}/api/ai/stream-analyze`, {
        method: "POST",
        signal: controller.signal,
      });

      if (!resp.ok) {
        let errMsg = `분석 요청 실패 (HTTP ${resp.status})`;
        let isQuotaExceeded = resp.status === 429;
        try {
          const errData = await resp.json();
          errMsg = errData.message || errMsg;
          if (errData.quota) {
            setGeminiQuota(errData.quota);
          }
          if (errData.error === "DAILY_QUOTA_EXCEEDED" || resp.status === 429) {
            isQuotaExceeded = true;
          } else if (errData.error === "NO_API_KEY") {
            setShowAiKeyConfig(true);
          }
        } catch {}

        setAiLoading(false);
        isAiBusyRef.current = false;

        if (isQuotaExceeded) {
          showModal(
            "무료 API 호출 한도 안내",
            "금일 무료 api 호출 한도에 도달했습니다. 내일 다시 시도해주세요",
            "warning"
          );
          return;
        }

        setAiError(errMsg);
        return;
      }

      setIsStreaming(true);
      setAiLoading(false);

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      let capturedMeta = null;

      const processAiSseBlock = (block) => {
        const trimmed = String(block || "").trim();
        if (!trimmed.startsWith("data:")) return;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) return;
        try {
          const data = JSON.parse(jsonStr);
          if (data.type === "meta") {
            capturedMeta = data;
            setStreamingMeta(data);
            if (data.regime_filter) {
              setRegimeFilter(data.regime_filter);
            }
            if (data.quota) {
              setGeminiQuota(data.quota);
              setGeminiQuotaNotice(
                `금일 자동 분석 예약(${data.quota.auto_reserved_count}건) 제외 남은 무료 API 호출 건수: ${data.quota.remaining_calls}건 (일일 수동 한도 ${data.quota.manual_limit}건 중 ${data.quota.manual_used}건 사용)`
              );
            }
          } else if (data.type === "chunk" && data.text) {
            typewriterQueueRef.current += data.text;
          } else if (data.type === "done") {
            isStreamDoneRef.current = true;
            isAiBusyRef.current = false;
            if (data.quota) {
              setGeminiQuota(data.quota);
              setGeminiQuotaNotice(
                `금일 자동 분석 예약(${data.quota.auto_reserved_count}건) 제외 남은 무료 API 호출 건수: ${data.quota.remaining_calls}건 (일일 수동 한도 ${data.quota.manual_limit}건 중 ${data.quota.manual_used}건 사용)`
              );
            }
            const nextRegimeFilter = data.regime_filter || capturedMeta?.regime_filter || null;
            if (nextRegimeFilter) {
              setRegimeFilter(nextRegimeFilter);
            }
            setAiBriefing((prev) => ({
              ...prev,
              last_trigger_type: data.trigger_type || "MANUAL",
              quota: data.quota || prev.quota,
              regime_filter: nextRegimeFilter || prev.regime_filter,
              latest: {
                id: data.id,
                provider: data.provider || capturedMeta?.provider || "gemini",
                model: data.model,
                btc_price: capturedMeta?.btc_price,
                btc_daily_20ma: capturedMeta?.btc_daily_20ma,
                btc_4h_60ma: capturedMeta?.btc_4h_60ma,
                regime_status: capturedMeta?.regime_status,
                briefing_text: data.full_text,
                created_at: data.created_at,
              },
            }));
          } else if (data.type === "error") {
            setAiError(data.message || "스트리밍 중 오류가 발생했습니다.");
            isStreamDoneRef.current = true;
            isAiBusyRef.current = false;
          }
        } catch {}
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          sseBuffer += decoder.decode();
          break;
        }

        sseBuffer += decoder.decode(value, { stream: true });
        const blocks = sseBuffer.split(/\r?\n\r?\n/);
        sseBuffer = blocks.pop() || "";
        for (const block of blocks) {
          processAiSseBlock(block);
        }
      }
      if (sseBuffer.trim()) {
        for (const remBlock of sseBuffer.split(/\r?\n\r?\n/)) {
          processAiSseBlock(remBlock);
        }
      }

      isStreamDoneRef.current = true;
      isAiBusyRef.current = false;
      activeStreamAbortControllerRef.current = null;
    } catch (err) {
      if (err?.name === "AbortError") {
        isStreamDoneRef.current = true;
        setIsStreaming(false);
        setAiLoading(false);
        isAiBusyRef.current = false;
        return;
      }
      setAiError(`서버 연결 오류: ${err.message}`);
      setIsStreaming(false);
      setAiLoading(false);
      isAiBusyRef.current = false;
      activeStreamAbortControllerRef.current = null;
    }
  };

  /**
   * [Antigravity-Doc] 사용자가 입력한 Gemini API 키를 `/api/ai/save-key`로 저장하고 마스킹 상태와 쿼터를 갱신한다.
   */
  const handleSaveAiKey = async () => {
    if (!aiKeyInput.trim()) {
      setAiError("Gemini API 키를 입력해주세요.");
      return;
    }
    setAiLoading(true);
    setAiError("");
    try {
      const resp = await fetch(`${API_BASE}/api/ai/save-key`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gemini_api_key: aiKeyInput.trim() }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        setAiBriefing((prev) => ({
          ...prev,
          has_key: data.has_key,
          masked_key: data.masked_key,
        }));
        if (data.quota) {
          setGeminiQuota(data.quota);
        }
        setAiKeyInput("");
        setShowAiKeyConfig(false);
        showModal(
          "Gemini API 키 저장 완료",
          "Gemini API 키가 config/upbit_config.json에 성공적으로 저장되었습니다. 이제 [AI 시황 분석 요청]을 실행하실 수 있습니다.",
          "success"
        );
      } else {
        setAiError("API 키 저장에 실패했습니다.");
      }
    } catch (err) {
      setAiError(`저장 중 오류: ${err.message}`);
    } finally {
      setAiLoading(false);
    }
  };

  /**
   * [Antigravity-Doc] 입장 코드 검증(`/api/auth/verify`) 핸들러: 성공 시 HttpOnly 세션 쿠키가 발급되며 당일 KST 인증 날짜를 저장한다.
   */
  const handleVerifyEntryCode = async (e) => {
    e.preventDefault();
    setGateError("");
    const trimmed = entryCodeInput.trim();
    if (!trimmed) {
      setGateError("입장 코드를 입력해주세요.");
      return;
    }
    const today = getTodayKSTDateString();

    try {
      const resp = await fetch(`${API_BASE}/api/auth/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: trimmed }),
      });
      if (resp.ok) {
        sessionStorage.setItem("autoCoinTrade_auth", "true");
        localStorage.setItem("autoCoinTrade_auth", "true");
        sessionStorage.setItem("autoCoinTrade_auth_date", today);
        localStorage.setItem("autoCoinTrade_auth_date", today);
        setEntryCodeInput("");
        setAuthenticated(true);
      } else {
        const err = await resp.json().catch(() => ({}));
        setGateError(err.message || "입장 코드가 일치하지 않습니다.");
      }
    } catch {
      setGateError("백엔드 서버와 통신할 수 없습니다. 잠시 후 다시 시도해주세요.");
    }
  };

  /**
   * [Antigravity-Doc] 로그아웃 핸들러: 백엔드 세션을 폐기(`/api/auth/logout`)하고 클라이언트 인증 스토리지를 정리한다.
   */
  const handleLogout = async () => {
    try {
      await fetch(`${API_BASE}/api/auth/logout`, { method: "POST" });
    } catch {}
    sessionStorage.removeItem("autoCoinTrade_auth");
    localStorage.removeItem("autoCoinTrade_auth");
    sessionStorage.removeItem("autoCoinTrade_auth_date");
    localStorage.removeItem("autoCoinTrade_auth_date");
    setEntryCodeInput("");
    setGateError("");
    setAuthenticated(false);
  };

  // [Antigravity-Doc] 현재 유효한 AI 장세 레짐 필터 (실시간 스트리밍 메타 → 최신 브리핑 → 전역 상태 순 우선 적용)
  const effectiveRegimeFilter = useMemo(
    () => streamingMeta?.regime_filter || aiBriefing?.regime_filter || regimeFilter || null,
    [streamingMeta, aiBriefing, regimeFilter]
  );

  // [Antigravity-Doc] 실전 선택에서 해제되었으나 잔여 미매도 포지션/투자금이 남아 Graceful Drain 감시 중인 봇 목록
  const drainingBotsList = useMemo(
    () =>
      (bots || []).filter(
        (b) =>
          Number(b.is_selected_for_live) !== 1 &&
          ((Array.isArray(b.open_positions) && b.open_positions.length > 0) ||
            Number(b.used_capital || 0) > 0)
      ),
    [bots]
  );

  /**
   * [Antigravity-Doc] 인증 완료 시 브라우저 Notification 권한 확인·VAPID 구독 갱신 및 Service Worker 클릭 네비게이션 메시지를 수신한다.
   * - 언마운트 시 `message` 이벤트 리스너를 제거한다.
   */
  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setNotificationPermission(Notification.permission);
      if (authenticated && Notification.permission === "granted") {
        registerAndSubscribePush(false);
      }
    }
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      const handleSwMessage = (event) => {
        if (event.data?.type === "NAVIGATE_MENU" && event.data.menu) {
          setActiveMenu(event.data.menu);
        }
      };
      navigator.serviceWorker.addEventListener("message", handleSwMessage);
      return () => {
        navigator.serviceWorker.removeEventListener("message", handleSwMessage);
      };
    }
  }, [authenticated, registerAndSubscribePush]);

  /**
   * [Antigravity-Doc] KST 자정 경과(날짜 변경) 실시간 감지 훅: 5초 주기 + 창 포커스/가시성 전환 시 당일 인증 유효성을 검증한다.
   * - 만료 시 즉시 로그아웃 상태로 전환하며 클린업에서 타이머 및 윈도우/도큐먼트 리스너를 해제한다.
   */
  useEffect(() => {
    if (!authenticated) return;
    const checkDateExpiration = () => {
      if (!isDailyGateAuthValid()) {
        setAuthenticated(false);
        setEntryCodeInput("");
        setGateError("날짜가 변경되어 보안을 위해 인증이 만료되었습니다. 입장 코드를 다시 입력해주세요.");
      }
    };
    const dateTimer = setInterval(checkDateExpiration, 5000);
    const handleVisibilityOrFocus = () => checkDateExpiration();
    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    return () => {
      clearInterval(dateTimer);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    };
  }, [authenticated]);

  /**
   * [Antigravity-Doc] 업비트 Open API·WebSocket 통신 상태 및 로컬 Ollama 헬스 정보를 `/api/upbit/status`에서 조회한다.
   */
  const fetchUpbitStatus = async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/upbit/status`);
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.ollama) {
          setOllamaStatus(data.ollama);
        }
        if (data && data.status) {
          setUpbitStatus(data);
        } else {
          setUpbitStatus({
            status: "red",
            label: "통신불가",
            latency_ms: 0,
            reason: "업비트 통신 상태 응답 형식이 올바르지 않습니다.",
            checked_at: new Date().toLocaleTimeString(),
          });
        }
      } else {
        setUpbitStatus({
          status: "red",
          label: "통신불가",
          latency_ms: 0,
          reason: `업비트/백엔드 API 통신 오류 (HTTP ${resp.status})`,
          checked_at: new Date().toLocaleTimeString(),
        });
      }
    } catch (err) {
      setUpbitStatus({
        status: "red",
        label: "통신불가",
        latency_ms: 0,
        reason: `백엔드 API 서버(Port 8001) 연결 불가: ${err.message}`,
        checked_at: new Date().toLocaleTimeString(),
      });
    }
  };

  /**
   * [Antigravity-Doc] 5중 실전 중복 주문 가드레일 상태 반영 및 비상 정지 모달 표출 (TDZ 방지를 위해 useEffect 상단에 선언)
   */
  const applyGuardrailPayload = useCallback((payload) => {
    if (!payload || typeof payload !== "object") return;
    setGuardrailStatus(payload);
    if (payload.emergency_halted) {
      const alertKey = `${payload.emergency_at || "active"}|${payload.emergency_code || ""}`;
      if (guardrailAlertedAtRef.current !== alertKey) {
        guardrailAlertedAtRef.current = alertKey;
        const botSummary =
          Array.isArray(payload.emergency_bots) && payload.emergency_bots.length > 0
            ? `\n대상 봇: ${payload.emergency_bots.map((b) => b.bot_id).join(", ")}`
            : "";
        showModal(
          "🚨 실전 주문 가드레일 비상 정지 발동",
          `${payload.emergency_reason || "이상 연속 매수 시도 또는 미해결 타임아웃 인텐트 누적으로 실전 봇이 자동 정지되었습니다."}${botSummary}\n발동 시각: ${payload.emergency_at || "-"}\n(참고: 10대 가상거래 Arena 경쟁 루프는 영향 없이 정상 가동 중입니다.)`,
          "danger"
        );
      }
    } else {
      guardrailAlertedAtRef.current = "";
    }
  }, []);

  /**
   * [Antigravity-Doc] 가드레일 상태를 `/api/guardrail/status`에서 단건 조회해 `applyGuardrailPayload`로 반영한다.
   */
  const fetchGuardrailStatus = useCallback(async () => {
    try {
      const resp = await fetch("/api/guardrail/status");
      if (!resp.ok) return;
      const data = await resp.json();
      if (data && data.ok) {
        applyGuardrailPayload(data);
      }
    } catch {}
  }, [applyGuardrailPayload]);

  /**
   * [Antigravity-Doc] 가드레일 비상 정지 플래그를 `/api/guardrail/reset-emergency`로 초기화해 수동 재가동이 가능하도록 해제한다.
   */
  const handleResetGuardrailEmergency = useCallback(async () => {
    setGuardrailResetLoading(true);
    try {
      const resp = await fetch("/api/guardrail/reset-emergency", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data?.guardrail) {
          applyGuardrailPayload(data.guardrail);
        } else {
          await fetchGuardrailStatus();
        }
        showModal(
          "가드레일 비상 정지 경고 해제 완료",
          "비상 정지 알림 플래그가 초기화되었습니다. 원인 점검 후 각 봇의 시작 버튼으로 실전 매매를 재개할 수 있습니다.",
          "info"
        );
      }
    } catch (err) {
      console.error("Failed to reset guardrail emergency:", err);
    } finally {
      setGuardrailResetLoading(false);
    }
  }, [applyGuardrailPayload, fetchGuardrailStatus]);

  /**
   * [Antigravity-Doc] 시스템 전체 개요(`/api/system/overview`)를 조회해 10대 봇 상태, 자금 배분, 장세 필터, 가드레일을 동기화한다.
   * - 사용자가 설정 화면에서 실전 봇 구성을 편집 중(`isLiveConfigDirtyRef.current`)이면 편집 중인 입력값을 덮어쓰지 않는다.
   * - 잔고 0원 이하 자동 정지(`zero_balance_halted`) 감지 시 경고 모달을 표시한다.
   */
  const fetchOverviewAndBots = async (triggerZeroModalOnTrades = false, targetMode = null) => {
    try {
      const mode = targetMode || tradeMode.mode;
      const resp = await fetch(`${API_BASE}/api/system/overview?mode=${encodeURIComponent(mode)}`);
      if (!resp.ok) return;
      const data = await resp.json();
      const botList = data.bots || [];
      setBots(botList);
      if (data.regime_filter) {
        setRegimeFilter(data.regime_filter);
      }
      if (data.ollama) {
        setOllamaStatus(data.ollama);
      }
      if (data.guardrail) {
        applyGuardrailPayload(data.guardrail);
      }
      setTotalCapitalInput(
        data.total_capital !== null && data.total_capital !== undefined && data.total_capital !== 0
          ? data.total_capital
          : ""
      );

      const newRatios = {};
      const newEditForms = {};
      const liveIds = [];
      const liveRats = {};
      botList.forEach((b) => {
        newRatios[b.bot_id] = b.allocation_ratio ? b.allocation_ratio : "";
        newEditForms[b.bot_id] = {
          nickname: b.nickname || "",
          min_volume_krw: b.min_volume_krw ? b.min_volume_krw : "",
          stop_loss_pct: b.stop_loss_pct ? b.stop_loss_pct : "",
          take_profit_pct: b.take_profit_pct ? b.take_profit_pct : "",
          config: b.config || {},
        };
        if (Number(b.is_selected_for_live) === 1) {
          liveIds.push(b.bot_id);
          liveRats[b.bot_id] = Number(b.allocation_ratio || 0);
        }
      });
      setRatioInputs(newRatios);
      setBotEditForms(newEditForms);
      if (liveIds.length > 0) {
        setSavedLiveBotIds(liveIds);
        if (!isLiveConfigDirtyRef.current) {
          setSelectedLiveBotIds(liveIds);
          setLiveAllocRatios(liveRats);
          setIsLiveConfigDirty(false);
        }
      } else if (botList.length > 0) {
        const fallbackIds = botList.slice(0, 3).map((b) => b.bot_id);
        setSavedLiveBotIds(fallbackIds);
        if (!isLiveConfigDirtyRef.current) {
          setSelectedLiveBotIds(fallbackIds);
          const fbRats = {};
          fallbackIds.forEach((id, i) => { fbRats[id] = i === 0 ? 34 : 33; });
          setLiveAllocRatios(fbRats);
          setIsLiveConfigDirty(false);
        }
      }

      // 요구사항 21: 설정된 잔고가 0 이하로 떨어져 모든 봇이 거래 중지된 경우 거래현황 진입 시 Modal Popup 표시
      if (data.zero_balance_halted && (triggerZeroModalOnTrades || !zeroBalanceAlerted)) {
        setZeroBalanceAlerted(true);
        showModal(
          "잔고 0원 이하 도달 - 전체 봇 자동 거래 중지",
          data.zero_balance_reason ||
            "설정된 잔고가 0원 이하로 떨어져 모든 봇이 자동으로 거래 중지되었습니다. 설정 메뉴에서 원금 및 자금 분배 비율을 재설정해주세요.",
          "danger"
        );
      }
    } catch (err) {
      console.error("Failed to fetch overview:", err);
    }
  };

  /**
   * [Antigravity-Doc] 선택된 봇의 거래 체결 원장을 `/api/trades`에서 20건 단위 페이징으로 조회한다.
   */
  const fetchTrades = async (botId, targetMode = null, page = null, silent = false) => {
    if (!silent) setTradeLoading(true);
    try {
      const targetBot = botId || selectedBotId;
      const mode = targetMode || tradeMode.mode;
      const targetPage = page !== null ? Math.max(1, Number(page) || 1) : (tradePageRef.current || 1);
      const params = new URLSearchParams();
      if (targetBot) params.append("bot_id", targetBot);
      if (mode) params.append("mode", mode);
      params.append("page", String(targetPage));
      params.append("limit", String(tradeLimit));
      const resp = await fetch(`${API_BASE}/api/trades?${params.toString()}`);
      if (!resp.ok) return;
      const data = await resp.json();
      const fetchedTrades = Array.isArray(data.trades) ? data.trades : [];
      const totalCount = Number(data.total ?? fetchedTrades.length);
      const totalPages = Math.max(1, Number(data.total_pages) || Math.ceil(totalCount / tradeLimit) || 1);
      const resolvedPage = Math.min(Math.max(1, Number(data.page) || targetPage), totalPages);
      setTrades(fetchedTrades);
      setTradeTotal(totalCount);
      setTradeTotalPages(totalPages);
      setTradePage(resolvedPage);
      tradePageRef.current = resolvedPage;
      if (data.zero_balance_halted && activeMenu === "trades" && !zeroBalanceAlerted) {
        setZeroBalanceAlerted(true);
        showModal(
          "잔고 0원 이하 도달 - 전체 봇 자동 거래 중지",
          data.zero_balance_reason ||
            "설정된 잔고가 0원 이하로 떨어져 모든 봇이 거래 중지 상태입니다.",
          "danger"
        );
      }
    } catch (err) {
      console.error("Failed to fetch trades:", err);
    } finally {
      if (!silent) setTradeLoading(false);
    }
  };

  /**
   * [Antigravity-Doc] 일간/주간/월간 차익 추이, 코인별 손익 순위, 월별 자산 증감 통계를 `/api/statistics`에서 조회한다.
   */
  const fetchStatistics = async (targetMode = null) => {
    try {
      const mode = targetMode || tradeMode.mode;
      const resp = await fetch(`${API_BASE}/api/statistics?mode=${encodeURIComponent(mode)}`);
      if (!resp.ok) return;
      const data = await resp.json();
      setStats(data);
    } catch (err) {
      console.error("Failed to fetch statistics:", err);
    }
  };

  /**
   * [Antigravity-Doc] 통계 화면 하단 전체 체결 원장(50건 페이징, 봇/모드 필터 연동)을 `/api/trades`에서 조회한다.
   */
  const fetchStatsTrades = useCallback(
    async (page = 1, botId = null, targetMode = null) => {
      setStatsTradeLoading(true);
      try {
        const targetBot = botId !== null ? botId : statsTradeFilterBot;
        const currentMode = targetMode !== null ? targetMode : statsModeTab;
        const params = new URLSearchParams();
        params.append("page", String(page));
        params.append("limit", "50");
        params.append("mode", currentMode); // 통계 상단 선택 탭(live / paper)과 자동 연동
        if (targetBot && targetBot !== "all") {
          params.append("bot_id", targetBot);
        }
        const resp = await fetch(`${API_BASE}/api/trades?${params.toString()}`);
        if (resp.ok) {
          const data = await resp.json();
          setStatsTrades(Array.isArray(data.trades) ? data.trades : []);
          setStatsTradeTotal(data.total || 0);
          setStatsTradeTotalPages(data.total_pages || 1);
          setStatsTradePage(data.page || page);
        }
      } catch (err) {
        console.error("Failed to fetch stats trades:", err);
      } finally {
        setStatsTradeLoading(false);
      }
    },
    [statsTradeFilterBot, statsModeTab]
  );

  /**
   * [Antigravity-Doc] 실제 업비트 계좌의 원화 잔고·주문 가능 금액·코인 총 매수/평가액·총 보유자산을 `/api/upbit/account`에서 조회한다.
   */
  const fetchUpbitAccount = async (silent = false) => {
    if (!silent) {
      setUpbitAccount((prev) => ({ ...prev, loading: true }));
    }
    try {
      const resp = await fetch(`${API_BASE}/api/upbit/account`);
      if (resp.ok) {
        const data = await resp.json();
        const krwTotal = data.krw_total ?? data.krw_balance ?? null;
        const evalKrw = data.total_eval_krw ?? 0;
        const computedTotalAsset =
          data.total_asset_krw ??
          (krwTotal !== null ? Math.floor(Number(krwTotal) + Number(evalKrw)) : null);
        setUpbitAccount({
          loading: false,
          success: Boolean(data.success),
          krw_balance: data.krw_balance ?? null,
          orderable_krw: data.orderable_krw ?? data.krw_balance ?? null,
          total_buy_krw: data.total_buy_krw ?? null,
          total_eval_krw: data.total_eval_krw ?? null,
          total_asset_krw: computedTotalAsset,
          eval_profit_krw: data.eval_profit_krw ?? null,
          eval_profit_pct: data.eval_profit_pct ?? null,
          krw_locked: data.krw_locked ?? null,
          krw_total: krwTotal,
          message: data.message || "",
          checked_at: data.checked_at || "",
        });
      } else {
        setUpbitAccount({
          loading: false,
          success: false,
          krw_balance: null,
          orderable_krw: null,
          total_buy_krw: null,
          total_eval_krw: null,
          total_asset_krw: null,
          eval_profit_krw: null,
          eval_profit_pct: null,
          krw_locked: null,
          krw_total: null,
          message: `업비트 계좌 잔고 조회 실패 (HTTP ${resp.status})`,
          checked_at: "",
        });
      }
    } catch (err) {
      setUpbitAccount({
        loading: false,
        success: false,
        krw_balance: null,
        orderable_krw: null,
        total_buy_krw: null,
        total_eval_krw: null,
        total_asset_krw: null,
        eval_profit_krw: null,
        eval_profit_pct: null,
        krw_locked: null,
        krw_total: null,
        message: `백엔드 서버 연결 실패: ${err.message}`,
        checked_at: "",
      });
    }
  };

  /**
   * [Antigravity-Doc] 6초 폴링용 경량 봇 상태 갱신(`/api/bots`): 설정 폼 입력값을 건드리지 않고 실시간 봇·레짐·가드레일 상태만 갱신한다.
   */
  const refreshBotsStatusOnly = async (targetMode = null) => {
    try {
      const mode = targetMode || tradeMode.mode;
      const resp = await fetch(`${API_BASE}/api/bots?mode=${encodeURIComponent(mode)}`);
      if (!resp.ok) return;
      const data = await resp.json();
      if (Array.isArray(data.bots)) {
        setBots(data.bots);
      }
      if (data.regime_filter) {
        setRegimeFilter(data.regime_filter);
      }
      if (data.ollama) {
        setOllamaStatus(data.ollama);
      }
      if (data.guardrail) {
        applyGuardrailPayload(data.guardrail);
      }
    } catch {}
  };

  /**
   * [Antigravity-Doc] 메인 실시간 데이터 초기 로드 및 6초 주기 백그라운드 폴링 훅
   * - 인증 완료 시 모든 대시보드 데이터를 1회 일괄 로드한 뒤 6초마다 업비트 상태·계좌·봇·가드레일·로테이션·거래내역·AI 브리핑을 갱신한다.
   * - 의존성 변경 또는 언마운트 시 `clearInterval`로 타이머를 정리한다.
   */
  useEffect(() => {
    if (!authenticated) return;
    fetchUpbitStatus();
    fetchUpbitAccount();
    fetchOverviewAndBots(true, "live");
    fetchGuardrailStatus();
    fetchTrades(selectedBotId, "live");
    fetchStatistics(statsModeTab);
    fetchStatsTrades(1, null, statsModeTab);
    fetchAiBriefing();
    fetchNewsAiBriefing();
    fetchWeeklyBotSelection();
    fetchTradeMode();
    fetchAlgoLabModels();
    fetchRotationStatus();
    fetchEntryCode();
    fetchOllamaSettings();
    fetchNotificationSettings();

    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchUpbitStatus();
      fetchUpbitAccount(true);
      refreshBotsStatusOnly("live");
      fetchGuardrailStatus();
      fetchRotationStatus();
      fetchTrades(selectedBotId, "live", null, true);
      fetchTradeMode();
    }, 6000);
    // AI 시황/뉴스 브리핑은 30분/1시간 배치 성격이므로 6초 폴링에서 분리해 5분 주기로만 경량 갱신
    const aiTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchAiBriefing(true);
      fetchNewsAiBriefing(true);
    }, 300000);
    const onVisible = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        fetchUpbitStatus();
        fetchUpbitAccount(true);
        refreshBotsStatusOnly("live");
        fetchGuardrailStatus();
        fetchRotationStatus();
        fetchTrades(selectedBotId, "live", null, true);
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisible);
    }
    return () => {
      clearInterval(timer);
      clearInterval(aiTimer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
    };
  }, [authenticated, selectedBotId, tradeMode.mode, statsModeTab, fetchTradeMode, fetchAlgoLabModels, fetchRotationStatus, fetchEntryCode, fetchOllamaSettings, fetchGuardrailStatus]);

  /**
   * [Antigravity-Doc] 가상거래 경쟁(Arena) 탭 활성화 시 5초 주기로 10대 봇 리더보드, 체결 일지, 로테이션 현황을 실시간 폴링한다.
   */
  useEffect(() => {
    if (!authenticated || (activeMenu !== "arena" && activeMenu !== "algo-lab")) return;
    fetchAlgoLabModels();
    fetchAlgoLabTrades(selectedAlgoModelId);
    fetchRotationStatus();

    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchAlgoLabModels();
      fetchAlgoLabTrades(selectedAlgoModelId);
      fetchRotationStatus();
    }, 5000);
    return () => clearInterval(timer);
  }, [authenticated, activeMenu, selectedAlgoModelId, fetchAlgoLabModels, fetchAlgoLabTrades, fetchRotationStatus]);

  /**
   * [Antigravity-Doc] 활성 메뉴 변경 시 스토리지에 현재 탭을 영속화하고, 이탈한 탭의 진행 중 SSE 스트림을 `AbortController`로 안전 중단한다.
   * - 설정(`settings`) 탭 진입 시 입장코드·로테이션·Ollama·알림 설정을 최신 상태로 재조회한다.
   */
  useEffect(() => {
    sessionStorage.setItem("autoCoinTrade_menu", activeMenu);
    localStorage.setItem("autoCoinTrade_menu", activeMenu);
    if (activeMenu !== "trades" && activeStreamAbortControllerRef.current) {
      activeStreamAbortControllerRef.current.abort();
      activeStreamAbortControllerRef.current = null;
      isStreamDoneRef.current = true;
      isAiBusyRef.current = false;
      setIsStreaming(false);
      setAiLoading(false);
    }
    if (activeMenu !== "news" && activeNewsStreamAbortControllerRef.current) {
      activeNewsStreamAbortControllerRef.current.abort();
      activeNewsStreamAbortControllerRef.current = null;
      isNewsStreamDoneRef.current = true;
      isNewsAiBusyRef.current = false;
      setIsNewsStreaming(false);
      setNewsAiLoading(false);
    }
    if (activeMenu === "settings") {
      fetchEntryCode();
      fetchRotationStatus();
      fetchOllamaSettings(true);
      fetchNotificationSettings();
    }
  }, [activeMenu, fetchEntryCode, fetchRotationStatus, fetchOllamaSettings, fetchNotificationSettings]);

  // [Antigravity-Doc] 선택된 봇 ID 및 통계 기간 탭(daily/weekly/monthly)을 세션/로컬 스토리지에 동기화한다.
  useEffect(() => {
    sessionStorage.setItem("autoCoinTrade_bot", selectedBotId);
    localStorage.setItem("autoCoinTrade_bot", selectedBotId);
  }, [selectedBotId]);

  useEffect(() => {
    sessionStorage.setItem("autoCoinTrade_statsTab", statsPeriodTab);
    localStorage.setItem("autoCoinTrade_statsTab", statsPeriodTab);
  }, [statsPeriodTab]);

  /**
   * [Antigravity-Doc] 뉴스 피드 목록을 `/api/news`에서 50건 페이징 및 날짜·키워드 필터로 조회한다.
   * - 입력 타이핑마다 재호출되지 않도록 `newsFilterRef.current`에서 최신 필터 조건을 참조한다.
   */
  const fetchNews = useCallback(async (page = 1, options = {}) => {
    setNewsLoading(true);
    try {
      const latestFilters = newsFilterRef.current || {};
      const kw = options.keyword !== undefined ? options.keyword : latestFilters.keyword;
      const sDate = options.startDate !== undefined ? options.startDate : latestFilters.startDate;
      const eDate = options.endDate !== undefined ? options.endDate : latestFilters.endDate;

      const params = new URLSearchParams();
      params.append("page", String(page));
      params.append("limit", "50");
      if (kw && kw.trim()) params.append("keyword", kw.trim());
      if (sDate) params.append("start_date", sDate);
      if (eDate) params.append("end_date", eDate);

      const resp = await fetch(`${API_BASE}/api/news?${params.toString()}`);
      if (resp.ok) {
        const data = await resp.json();
        setNewsList(data.items || []);
        setNewsTotal(data.total || 0);
        setNewsPage(data.page || 1);
        setNewsTotalPages(data.total_pages || 1);
      }
    } catch (err) {
      console.warn("Failed to fetch news:", err);
    } finally {
      setNewsLoading(false);
    }
  }, []);

  /**
   * [Antigravity-Doc] 뉴스 기반 실시간 AI 종합 분석 SSE 스트리밍(`/api/ai/stream-news-analyze`) 핸들러
   * - 스트림 완료(`done`) 시 웹푸시 알림("ai 분석이 완료되었습니다")을 발송하고 `newsAiBriefing` 상태를 업데이트한다.
   */
  const triggerNewsAiAnalysis = async () => {
    const canUseLocalOllama = Boolean(ollamaStatus?.enabled && ollamaStatus?.reachable);
    if (!canUseLocalOllama && geminiQuota && Number(geminiQuota.remaining_calls) <= 0) {
      showModal(
        "무료 API 호출 한도 안내",
        "금일 무료 api 호출 한도에 도달했습니다. 내일 다시 시도해주세요",
        "warning"
      );
      return;
    }

    setIsNewsAiExpanded(true);
    setNewsAiLoading(true);
    isNewsAiBusyRef.current = true;
    setNewsStreamingText("");
    setNewsStreamingMeta(null);
    newsTypewriterQueueRef.current = "";
    isNewsStreamDoneRef.current = false;

    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
      registerAndSubscribePush(true);
    }

    if (activeNewsStreamAbortControllerRef.current) {
      activeNewsStreamAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    activeNewsStreamAbortControllerRef.current = controller;

    try {
      const resp = await fetch(`${API_BASE}/api/ai/stream-news-analyze`, {
        method: "POST",
        signal: controller.signal,
      });

      if (!resp.ok) {
        let errMsg = `AI 분석 요청 실패 (HTTP ${resp.status})`;
        let isQuotaExceeded = resp.status === 429;
        try {
          const errData = await resp.json();
          errMsg = errData.message || errMsg;
          if (errData.quota) {
            setGeminiQuota(errData.quota);
          }
          if (errData.error === "DAILY_QUOTA_EXCEEDED" || resp.status === 429) {
            isQuotaExceeded = true;
          } else if (errData.error === "NO_API_KEY") {
            setShowAiKeyConfig(true);
          }
        } catch {}

        setNewsAiLoading(false);
        isNewsAiBusyRef.current = false;
        if (isQuotaExceeded) {
          showModal(
            "무료 API 호출 한도 안내",
            "금일 무료 api 호출 한도에 도달했습니다. 내일 다시 시도해주세요",
            "warning"
          );
          return;
        }
        setNewsStreamingText(`⚠️ ${errMsg}`);
        return;
      }

      setIsNewsStreaming(true);
      setNewsAiLoading(false);

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      let capturedNewsMeta = null;

      const processNewsSseBlock = (block) => {
        const trimmed = String(block || "").trim();
        if (!trimmed.startsWith("data:")) return;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) return;
        try {
          const data = JSON.parse(jsonStr);
          if (data.type === "meta") {
            capturedNewsMeta = data;
            setNewsStreamingMeta(data);
            if (data.regime_filter) {
              setRegimeFilter(data.regime_filter);
            }
            if (data.quota) {
              setGeminiQuota(data.quota);
              setGeminiQuotaNotice(
                `금일 자동 분석 예약(${data.quota.auto_reserved_count}건) 제외 남은 무료 API 호출 건수: ${data.quota.remaining_calls}건 (일일 수동 한도 ${data.quota.manual_limit}건 중 ${data.quota.manual_used}건 사용)`
              );
            }
          } else if (data.type === "chunk" && data.text) {
            newsTypewriterQueueRef.current += data.text;
          } else if (data.type === "done") {
            isNewsStreamDoneRef.current = true;
            isNewsAiBusyRef.current = false;
            if (data.id) {
              lastBriefingIdRef.current = Number(data.id);
            }
            if (data.regime_filter) {
              setRegimeFilter(data.regime_filter);
            }
            // 웹푸시 알림 발송: "ai 분석이 완료되었습니다"
            showWebPushNotification("AI 뉴스 분석 완료", "ai 분석이 완료되었습니다", {
              tag: `news-manual-${data.id || Date.now()}`,
            });
            if (data.quota) {
              setGeminiQuota(data.quota);
              setGeminiQuotaNotice(
                `금일 자동 분석 예약(${data.quota.auto_reserved_count}건) 제외 남은 무료 API 호출 건수: ${data.quota.remaining_calls}건 (일일 수동 한도 ${data.quota.manual_limit}건 중 ${data.quota.manual_used}건 사용)`
              );
            }
            setNewsAiBriefing((prev) => ({
              ...prev,
              last_trigger_type: data.trigger_type || "MANUAL",
              quota: data.quota || prev.quota,
              latest: {
                id: data.id,
                provider: data.provider || capturedNewsMeta?.provider || "gemini",
                model: data.model,
                news_count: data.news_count,
                bullish_count: data.bullish_count,
                bearish_count: data.bearish_count,
                neutral_count: data.neutral_count,
                briefing_text: data.full_text,
                created_at: data.created_at,
              },
            }));
          } else if (data.type === "error") {
            setNewsStreamingText((prev) => prev + `\n\n[오류] ${data.message || "스트리밍 중단"}`);
            isNewsStreamDoneRef.current = true;
            isNewsAiBusyRef.current = false;
          }
        } catch {}
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          sseBuffer += decoder.decode();
          break;
        }

        sseBuffer += decoder.decode(value, { stream: true });
        const blocks = sseBuffer.split(/\r?\n\r?\n/);
        sseBuffer = blocks.pop() || "";
        for (const block of blocks) {
          processNewsSseBlock(block);
        }
      }
      if (sseBuffer.trim()) {
        for (const remBlock of sseBuffer.split(/\r?\n\r?\n/)) {
          processNewsSseBlock(remBlock);
        }
      }
      isNewsStreamDoneRef.current = true;
      isNewsAiBusyRef.current = false;
      activeNewsStreamAbortControllerRef.current = null;
    } catch (err) {
      if (err?.name === "AbortError") {
        isNewsStreamDoneRef.current = true;
        setIsNewsStreaming(false);
        setNewsAiLoading(false);
        isNewsAiBusyRef.current = false;
        return;
      }
      setNewsStreamingText(`⚠️ 서버 연결 오류: ${err.message}`);
      setIsNewsStreaming(false);
      setNewsAiLoading(false);
      isNewsAiBusyRef.current = false;
      activeNewsStreamAbortControllerRef.current = null;
    }
  };

  /**
   * [Antigravity-Doc] 뉴스 탭 진입 시 1페이지 뉴스 피드와 최신 뉴스 AI 브리핑을 자동 로드한다.
   */
  useEffect(() => {
    if (activeMenu === "news") {
      fetchNews(1);
      fetchNewsAiBriefing();
    }
  }, [activeMenu, fetchNews]);

  // [Antigravity-Doc] 뉴스 검색, 필터 초기화, 추천 해시태그 클릭 및 수동 RSS 수집(`/api/news/refresh`) 핸들러 그룹
  const handleSearchNews = (e) => {
    if (e) e.preventDefault();
    fetchNews(1);
  };

  const handleResetNewsFilter = () => {
    setNewsKeyword("");
    setNewsStartDate("");
    setNewsEndDate("");
    fetchNews(1, { keyword: "", startDate: "", endDate: "" });
  };

  const handleQuickTagClick = (tag) => {
    const cleanTag = tag.replace(/^#/, "");
    setNewsKeyword(cleanTag);
    fetchNews(1, { keyword: cleanTag });
  };

  const handleRefreshNews = async () => {
    setNewsRefreshing(true);
    setNewsNotice("최신 뉴스를 실시간 수집 및 감성 분석 중입니다...");
    try {
      const resp = await fetch(`${API_BASE}/api/news/refresh`, { method: "POST" });
      if (resp.ok) {
        const data = await resp.json();
        setNewsNotice(`뉴스 수집 완료: 신규 ${data.newly_inserted || 0}건 추가`);
        await fetchNews(1);
      } else {
        setNewsNotice("뉴스 수집 요청 중 오류가 발생했습니다.");
      }
    } catch (err) {
      setNewsNotice(`뉴스 수집 중 오류: ${err.message}`);
    } finally {
      setNewsRefreshing(false);
      if (newsNoticeTimerRef.current) clearTimeout(newsNoticeTimerRef.current);
      newsNoticeTimerRef.current = setTimeout(() => {
        setNewsNotice("");
        newsNoticeTimerRef.current = null;
      }, 6000);
    }
  };

  /**
   * [Antigravity-Doc] 좌측 사이드바 메뉴 전환 핸들러: 탭 상태를 갱신하고 각 탭에 필요한 최신 데이터를 즉시 프리페치한다.
   */
  const handleMenuChange = (menuKey) => {
    const targetKey = menuKey === "algo-lab" ? "arena" : menuKey;
    setActiveMenu(targetKey);
    sessionStorage.setItem("autoCoinTrade_menu", targetKey);
    localStorage.setItem("autoCoinTrade_menu", targetKey);
    if (targetKey === "trades") {
      fetchOverviewAndBots(true, "live");
      fetchUpbitAccount();
      fetchTrades(selectedBotId, "live");
    } else if (targetKey === "arena") {
      fetchAlgoLabModels();
      fetchAlgoLabTrades(selectedAlgoModelId);
    } else if (targetKey === "stats") {
      fetchStatistics(statsModeTab);
      fetchStatsTrades(1, statsTradeFilterBot, statsModeTab);
    } else if (targetKey === "news") {
      // activeMenu === "news" useEffect에서 중복 없이 자동 로드
    } else if (targetKey === "settings") {
      fetchOverviewAndBots(false, "live");
      fetchUpbitAccount();
      fetchAlgoLabModels();
    }
  };

  /**
   * [Antigravity-Doc] 개별 실전 봇 자동매매 시작/중지 제어(`/api/bots/{botId}/start|stop`) 핸들러
   * - 미저장 설정 변경(`isLiveConfigDirty`) 상태에서 시작 요청 시 저장을 먼저 요구하는 가드를 적용한다.
   */
  const handleBotStartStop = async (botId, start) => {
    if (start && isLiveConfigDirty) {
      showModal(
        "설정 저장 필수",
        "실전 거래 담당 봇 구성 또는 투자금 비율이 변경되었습니다.\n설정(⚙️) 메뉴에서 먼저 [실전 거래 담당 봇 및 투자금 설정 저장]을 완료해야 거래를 시작할 수 있습니다.",
        "warning"
      );
      return;
    }
    const endpoint = start ? "start" : "stop";
    try {
      const resp = await fetch(`${API_BASE}/api/bots/${botId}/${endpoint}`, {
        method: "POST",
      });
      const data = await resp.json();
      await fetchOverviewAndBots(false);
      await fetchTrades(botId);

      if (data.success) {
        showModal(
          start ? "거래 시작 완료" : "거래 중지 완료",
          data.message ||
            (start
              ? "선택한 봇의 자동매매 거래가 정상적으로 시작되었습니다."
              : "선택한 봇의 자동매매 거래가 정상적으로 중지되었습니다."),
          start ? "success" : "info"
        );
      } else {
        showModal("거래 상태 변경 실패", data.message || "요청을 처리할 수 없습니다.", "danger");
      }
    } catch (err) {
      showModal("통신 오류", `봇 제어 요청 중 오류가 발생했습니다: ${err.message}`, "danger");
    }
  };

  /**
   * [Antigravity-Doc] 특정 봇의 수동 즉시 매수/보유 지분 분할 매도 테스트(`/api/bots/{botId}/manual-trade`) 실행 핸들러
   */
  const handleManualTradeTest = async (botId, action) => {
    try {
      const resp = await fetch(`${API_BASE}/api/bots/${botId}/manual-trade`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, market: "KRW-BTC" }),
      });
      const data = await resp.json();
      await fetchOverviewAndBots(false);
      await fetchTrades(botId);
      await fetchStatistics();
      showModal(
        action === "buy" ? "즉시 매수 실행 결과" : "보유 지분 분할 매도 결과",
        data.message,
        data.success ? "success" : "danger"
      );
    } catch (err) {
      showModal("오류", err.message, "danger");
    }
  };

  /**
   * [Antigravity-Doc] 전체 운용 원금(실계좌 90% 자동 적용) 및 봇별 자금 분배 비율을 검증 후 `PUT /api/settings/allocation`에 저장한다.
   */
  const handleSaveAllocation = async (e) => {
    e.preventDefault();
    const liveAsset = Number(upbitAccount?.total_asset_krw ?? upbitAccount?.krw_total ?? upbitAccount?.krw_balance ?? 0);
    const dynamicCapital = Math.floor(liveAsset * 0.9);
    const numericCapital = dynamicCapital > 0 ? dynamicCapital : Math.floor(parseNumericInput(totalCapitalInput));
    const ratioSum = Number(
      Object.values(ratioInputs)
        .reduce((acc, v) => acc + Number(v || 0), 0)
        .toFixed(2)
    );

    if (ratioSum > 100) {
      showModal(
        "자금 분배 설정 오류",
        `봇별 자금 분배 비율의 합계(${ratioSum}%)는 100%를 초과할 수 없습니다.`,
        "danger"
      );
      return;
    }

    const maxAssetLimit = Number(upbitAccount.total_asset_krw ?? upbitAccount.krw_balance ?? 0);
    if (!upbitAccount.success || upbitAccount.total_asset_krw === null) {
      showModal(
        "운용 원금 저장 불가",
        `업비트 실계좌 및 총 보유 자산이 조회되지 않아 전체 운용 원금을 저장할 수 없습니다.\n(${upbitAccount.message || "업비트 실계좌 조회 필요"})`,
        "danger"
      );
      return;
    }

    if (numericCapital > maxAssetLimit) {
      showModal(
        "운용 원금 설정 오류 — 총 보유 자산 한도 초과",
        `입력한 전체 운용 원금(${numericCapital.toLocaleString("ko-KR")}원)이 업비트 총 보유 자산(${maxAssetLimit.toLocaleString(
          "ko-KR"
        )}원)의 한도를 초과합니다.\n전체 운용 원금은 총 보유 자산 이하로만 저장할 수 있습니다.`,
        "danger"
      );
      return;
    }

    const previewPlan = computeAllocationPreview(numericCapital, bots, ratioInputs);
    if (numericCapital > 0 && numericCapital < previewPlan.totalUsed) {
      showModal(
        "운용 원금 설정 오류 — 이미 사용된 투자금 미달",
        `입력한 전체 운용 원금(${numericCapital.toLocaleString("ko-KR")}원)이 현재 이미 매수에 사용된 투자금(${previewPlan.totalUsed.toLocaleString(
          "ko-KR"
        )}원)보다 적습니다.\n최소 ${previewPlan.totalUsed.toLocaleString("ko-KR")}원 이상으로 설정해주세요.`,
        "danger"
      );
      return;
    }

    try {
      const resp = await fetch(`${API_BASE}/api/settings/allocation`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          total_capital: numericCapital,
          ratios: ratioInputs,
        }),
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data || !data.success) {
        const errMsg =
          data?.detail ||
          data?.message ||
          `운용 원금 설정 저장 중 서버 오류가 발생했습니다 (HTTP ${resp.status}).`;
        showModal("운용 원금 및 자금 분배 저장 오류", errMsg, "danger");
        return;
      }
      setZeroBalanceAlerted(false);
      await fetchOverviewAndBots(true);
      showModal(
        "자금 분배 비율 설정 완료",
        data.zero_balance_halted
          ? data.zero_balance_reason
          : `${data.message}\n총 운용 원금: ${numericCapital.toLocaleString("ko-KR")}원`,
        data.zero_balance_halted ? "danger" : "success"
      );
    } catch (err) {
      showModal(
        "운용 원금 및 자금 분배 저장 오류",
        `백엔드 서버(${API_BASE})와 통신할 수 없어 운용 원금 설정이 저장되지 않았습니다.\n사유: ${err.message}`,
        "danger"
      );
    }
  };

  /**
   * [Antigravity-Doc] 개별 봇의 별명(Nickname), 최소 거래대금, 손절/익절 파라미터를 `PUT /api/bots/{botId}`로 저장한다.
   */
  const handleSaveBotConfig = async (botId) => {
    const form = botEditForms[botId];
    if (!form) return;
    try {
      const resp = await fetch(`${API_BASE}/api/bots/${botId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await resp.json();
      if (!resp.ok) {
        showModal("봇 설정 저장 실패", data.detail || "입력값을 확인해주세요.", "danger");
        return;
      }
      await fetchOverviewAndBots(false);
      showModal("봇 설정 저장 완료", data.message, "success");
    } catch (err) {
      showModal("오류", err.message, "danger");
    }
  };

  /**
   * [Antigravity-Doc] DB 전체 봇 설정·거래내역·포지션을 JSON 파일로 내보내기(`/api/settings/export`)한다.
   */
  const handleExportJson = async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/settings/export`);
      if (!resp.ok) throw new Error("데이터 내보내기 실패");
      const data = await resp.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `autoCoinTrade_migration_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showModal(
        "데이터 마이그레이션(JSON) 완료",
        "현재 DB의 모든 봇 설정, 거래 내역, 포지션 정보가 JSON 파일로 저장되었습니다.",
        "success"
      );
    } catch (err) {
      showModal("마이그레이션 오류", err.message, "danger");
    }
  };

  /**
   * [Antigravity-Doc] 업로드한 마이그레이션 JSON 파일을 파싱해 `/api/settings/import-json`으로 DB를 복원하고 전체 상태를 재동기화한다.
   */
  const handleImportJsonFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const resp = await fetch(`${API_BASE}/api/settings/import-json`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const data = await resp.json();
      if (!resp.ok) {
        showModal("데이터 복원 실패", data.detail || "유효하지 않은 파일입니다.", "danger");
        return;
      }
      setBotEditForms({});
      setIsLiveConfigDirty(false);
      isLiveConfigDirtyRef.current = false;
      await fetchOverviewAndBots(false, "live");
      await fetchTrades(selectedBotId, "live");
      await fetchStatistics(statsModeTab);
      await fetchAlgoLabModels();
      await fetchRotationStatus();
      await fetchEntryCode();
      await fetchOllamaSettings(true);
      showModal("데이터 복원 완료", data.message, "success");
    } catch (err) {
      showModal("JSON 파일 읽기 오류", `파일 복원 중 오류가 발생했습니다: ${err.message}`, "danger");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  /**
   * [Antigravity-Doc] 새 보안 입장 코드(최소 4자)를 검증 후 `/api/settings/entry-code`로 변경 저장한다 (기존 타 기기 세션 즉시 무효화).
   */
  const handleSaveEntryCode = async (e) => {
    if (e) e.preventDefault();
    setEntryCodeMsg(null);
    const trimmed = newEntryCodeInput.trim();
    if (!trimmed) {
      setEntryCodeMsg({ type: "error", text: "새 입장 코드를 입력해주세요." });
      return;
    }
    if (trimmed.length < 4) {
      setEntryCodeMsg({ type: "error", text: "입장 코드는 보안을 위해 최소 4자 이상이어야 합니다." });
      return;
    }
    if (trimmed !== newEntryCodeConfirm.trim()) {
      setEntryCodeMsg({ type: "error", text: "입장 코드 확인 값이 일치하지 않습니다." });
      return;
    }
    setEntryCodeLoading(true);
    try {
      const resp = await fetch(`${API_BASE}/api/settings/entry-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entry_code: trimmed }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        setEntryCodeSetting(data.masked || "••••••••");
        setNewEntryCodeInput("");
        setNewEntryCodeConfirm("");
        setEntryCodeMsg({
          type: "success",
          text: data.message || "보안 입장 코드가 변경되었으며 기존 다른 세션은 즉시 무효화되었습니다.",
        });
        showModal(
          "입장 코드 변경 완료",
          "새 보안 입장 코드가 적용되었습니다.\n다음 접속부터 변경된 코드를 입력해야 하며, 다른 기기의 기존 로그인 세션은 즉시 만료되었습니다.",
          "success"
        );
      } else {
        setEntryCodeMsg({ type: "error", text: data.message || "입장 코드 변경에 실패했습니다." });
      }
    } catch (err) {
      setEntryCodeMsg({ type: "error", text: `서버 통신 오류: ${err.message}` });
    } finally {
      setEntryCodeLoading(false);
    }
  };

  // [Antigravity-Doc] 현재 거래현황 탭에서 선택된 봇 객체 (목록에 없으면 첫 번째 실전 선택 봇으로 폴백)
  const currentBot = useMemo(() => {
    const matched = bots.find((b) => b.bot_id === selectedBotId);
    if (matched) return matched;
    const firstLive = bots.find((b) => Number(b.is_selected_for_live) === 1);
    return firstLive || bots[0] || null;
  }, [bots, selectedBotId]);

  /**
   * [Antigravity-Doc] 실전 봇 구성이나 Drain 봇 목록이 변경되어 현재 `selectedBotId`가 유효 풀에서 사라지면
   * 자동으로 첫 번째 활성 봇으로 전환하고 1페이지 거래내역을 재조회한다.
   */
  useEffect(() => {
    if (!Array.isArray(bots) || bots.length === 0) return;
    const selectablePool = bots.filter(
      (b) =>
        Number(b.is_selected_for_live) === 1 ||
        selectedLiveBotIds.includes(b.bot_id) ||
        (Array.isArray(b.open_positions) && b.open_positions.length > 0) ||
        Number(b.used_capital || 0) > 0
    );
    const pool = selectablePool.length > 0 ? selectablePool : bots.slice(0, 3);
    if (pool.length > 0 && !pool.some((b) => b.bot_id === selectedBotId)) {
      const nextBotId = pool[0].bot_id;
      setSelectedBotId(nextBotId);
      setTradePage(1);
      tradePageRef.current = 1;
      fetchTrades(nextBotId, "live", 1, true);
    }
  }, [bots, selectedLiveBotIds, selectedBotId]);

  // [Antigravity-Doc] 최초 마운트 시 초기 설정 여부(/api/setup/status) 확인 대기 게이트 (로그인 화면 깜빡임 방지)
  if (setupChecking) {
    return (
      <div className="gate-wrapper">
        <div className="gate-card" style={{ textAlign: "center", padding: "40px 28px" }}>
          <span className="gate-badge">AUTO COIN TRADE</span>
          <h2 style={{ fontSize: "18px", fontWeight: 700, color: "#f8fafc", marginTop: "14px", marginBottom: "8px" }}>
            시스템 초기 상태를 확인하는 중입니다...
          </h2>
          <p style={{ fontSize: "13px", color: "#94a3b8", margin: 0 }}>
            최초 실행 환경인 경우 단계별 설정 마법사로 자동 연결됩니다.
          </p>
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------
  // [Antigravity-Doc] 초기 설정 마법사 화면 분기 (Step 1 보안·모드 → Step 2 DB → Step 3 업비트 API → Step 4 AI·알림 → Step 5 설치)
  // ------------------------------------------------------------------
  if (showSetupWizard) {
    const wizardStepsMeta = [
      { num: 1, title: "기본 & 보안" },
      { num: 2, title: "데이터베이스" },
      { num: 3, title: "거래소 API" },
      { num: 4, title: "AI & 알림" },
      { num: 5, title: "설치 및 구동" },
    ];
    return (
      <div className="wizard-wrapper">
        {/* [Antigravity-Doc] 초기 설정 마법사(Setup Wizard) 메인 카드 컨테이너 */}
        <div className="wizard-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "10px" }}>
            <div>
              <span className="wizard-top-badge">🚀 STEP-BY-STEP INITIAL ONBOARDING · STEP {wizardStep} / 5</span>
              <h1 className="wizard-title">초기 환경 설정 마법사</h1>
              <p className="wizard-desc">
                최초 구동에 필요한 필수 정보를 1단계부터 5단계까지 순서대로 확인하고 안전하게 암호화 저장합니다.
              </p>
            </div>
            {setupConfigured && (
              <button
                type="button"
                onClick={() => setShowSetupWizard(false)}
                className="btn btn-outline"
                style={{ padding: "6px 14px", fontSize: "12.5px" }}
              >
                ✕ 대시보드로 돌아가기
              </button>
            )}
          </div>

          {/* Stepper Header (건너뛰기 방지: 검증 완료된 단계까지만 이동 가능) */}
          <div className="wizard-stepper">
            {wizardStepsMeta.map((step) => {
              const isActive = wizardStep === step.num;
              const isDone = wizardStep > step.num || (step.num < wizardMaxStep && !isActive);
              const isLocked = step.num > wizardMaxStep;
              return (
                <button
                  key={step.num}
                  type="button"
                  className={`wizard-step-node ${isActive ? "active" : ""} ${isDone ? "completed" : ""}`}
                  onClick={() => handleGoToWizardStep(step.num)}
                  disabled={installState.installing || isLocked}
                  style={isLocked ? { opacity: 0.45, cursor: "not-allowed" } : undefined}
                  title={isLocked ? "이전 단계 입력을 먼저 완료해주세요" : `${step.num}단계: ${step.title}`}
                >
                  <div className="wizard-step-circle">
                    {wizardStep > step.num ? "✔" : step.num}
                  </div>
                  <span className="wizard-step-label">{step.title}</span>
                </button>
              );
            })}
          </div>

          {/* 단계별 유효성 검사 안내 배너 */}
          {wizardStepError && (
            <div
              style={{
                padding: "12px 16px",
                marginBottom: "18px",
                background: "rgba(239, 68, 68, 0.14)",
                border: "1px solid rgba(248, 113, 113, 0.5)",
                borderRadius: "10px",
                color: "#fca5a5",
                fontSize: "13px",
                fontWeight: 600,
              }}
            >
              ⚠️ {wizardStepError}
            </div>
          )}

          {/* Step 1: 보안 입장 코드 & 시작 거래 모드 & 초기 시드 */}
          {wizardStep === 1 && (
            <div>
              <div style={{ marginBottom: "16px" }}>
                <h3 style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc", marginBottom: "4px" }}>
                  Step 1. 보안 입장 코드 및 운용 모드 설정
                </h3>
                <p style={{ fontSize: "13px", color: "#94a3b8", margin: 0 }}>
                  대시보드 접근을 보호할 나만의 입장 코드를 지정하고, 시작할 매매 방식(모의투자/실거래)을 선택하세요.
                </p>
              </div>

              <div className="wizard-form-group">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", flexWrap: "wrap", gap: "8px" }}>
                  <label className="wizard-label" style={{ margin: 0 }}>🔒 웹 대시보드 보안 입장 코드 (필수 · 4자 이상)</label>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button
                      type="button"
                      className="btn btn-outline"
                      style={{ padding: "3px 10px", fontSize: "11.5px" }}
                      onClick={() => setShowWizardEntryCode((v) => !v)}
                    >
                      {showWizardEntryCode ? "숨기기" : "보기"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline"
                      style={{ padding: "3px 10px", fontSize: "11.5px" }}
                      onClick={() => {
                        setWizardStepError("");
                        setWizardForm({ ...wizardForm, entryCode: "stock" });
                      }}
                    >
                      기본값(stock) 입력
                    </button>
                  </div>
                </div>
                <input
                  type={showWizardEntryCode ? "text" : "password"}
                  className="wizard-input"
                  value={wizardForm.entryCode}
                  onChange={(e) => {
                    setWizardStepError("");
                    setWizardForm({ ...wizardForm, entryCode: e.target.value });
                  }}
                  placeholder="나만의 보안 입장 코드 입력 (최소 4자 이상)"
                  autoFocus
                />
                <p className="wizard-hint">
                  웹 대시보드 로그인 시 사용되는 개인 비밀번호입니다. 외부 노출 환경이라면 반드시 고유한 비밀번호를 설정하세요.
                </p>
              </div>

              <div className="wizard-form-group">
                <label className="wizard-label">⚡ 시작 거래 모드 선택</label>
                <div className="wizard-choice-grid" style={{ marginBottom: "10px" }}>
                  <div
                    className={`wizard-choice-card ${wizardForm.tradeMode === "paper" ? "selected" : ""}`}
                    onClick={() => {
                      setWizardStepError("");
                      setWizardForm({ ...wizardForm, tradeMode: "paper" });
                    }}
                  >
                    <div className="wizard-choice-header">
                      <div className="wizard-choice-title">
                        <span>🟢 안전 가상거래(모의투자)</span>
                      </div>
                      <span className="wizard-choice-badge">권장</span>
                    </div>
                    <p className="wizard-choice-desc">
                      실제 자금 소모 없이 실시간 업비트 시세 기반 10대 알고리즘 봇 경쟁 및 전략을 안전하게 검증합니다.
                    </p>
                  </div>

                  <div
                    className={`wizard-choice-card ${wizardForm.tradeMode === "live" ? "selected" : ""}`}
                    onClick={() => {
                      setWizardStepError("");
                      setWizardForm({ ...wizardForm, tradeMode: "live", skipUpbit: false });
                    }}
                  >
                    <div className="wizard-choice-header">
                      <div className="wizard-choice-title">
                        <span>⚡ 업비트 실거래 모드</span>
                      </div>
                      <span className="wizard-choice-badge" style={{ background: "rgba(239, 68, 68, 0.2)", color: "#fca5a5", borderColor: "rgba(239, 68, 68, 0.4)" }}>
                        실전 (3단계 키 필수)
                      </span>
                    </div>
                    <p className="wizard-choice-desc">
                      실제 업비트 원화 계좌와 연동하여 선출된 챔피언 봇이 실전 매수·매도 주문을 집행합니다.
                    </p>
                  </div>
                </div>
              </div>

              <div className="wizard-form-group">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", flexWrap: "wrap", gap: "6px" }}>
                  <label className="wizard-label" style={{ margin: 0 }}>💰 초기 운용 시드 (KRW · 최소 100,000원)</label>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    {[1000000, 5000000, 10000000, 50000000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className="btn btn-outline"
                        style={{ padding: "3px 9px", fontSize: "11.5px" }}
                        onClick={() => {
                          setWizardStepError("");
                          setWizardForm({ ...wizardForm, initialCapital: preset });
                        }}
                      >
                        {(preset / 10000).toLocaleString("ko-KR")}만원
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  className="wizard-input"
                  value={wizardForm.initialCapital}
                  min={100000}
                  step={100000}
                  onChange={(e) => {
                    setWizardStepError("");
                    setWizardForm({ ...wizardForm, initialCapital: Number(e.target.value) || 0 });
                  }}
                  placeholder="10000000"
                />
                <p className="wizard-hint">
                  설정 금액: <strong>{Number(wizardForm.initialCapital || 0).toLocaleString("ko-KR")}원</strong> (모의투자 기준 자본금 · 실전 전환 시에는 업비트 실제 자산 90% 상한으로 자동 동기화됨)
                </p>
              </div>

              <div className="wizard-footer">
                <div></div>
                <button
                  type="button"
                  className="wizard-btn-next"
                  onClick={handleNextWizardStep}
                >
                  다음 단계 (Step 2. 데이터베이스 설정) ➔
                </button>
              </div>
            </div>
          )}

          {/* Step 2: 데이터베이스(DB) 환경 선택 */}
          {wizardStep === 2 && (
            <div>
              <div style={{ marginBottom: "18px" }}>
                <h3 style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc", marginBottom: "6px" }}>
                  Step 2. 데이터베이스(DB) 저장소 선택
                </h3>
                <p style={{ fontSize: "13px", color: "#94a3b8", margin: 0 }}>
                  무설치 내장 파일 DB(SQLite WAL) 또는 PostgreSQL 서버(Docker 내장 DB 포함) 하이브리드 연동 중 선택하세요.
                </p>
              </div>

              <div className="wizard-choice-grid">
                <div
                  className={`wizard-choice-card ${wizardForm.dbType === "sqlite" ? "selected" : ""}`}
                  onClick={() => {
                    setWizardStepError("");
                    setWizardForm({ ...wizardForm, dbType: "sqlite" });
                  }}
                >
                  <div className="wizard-choice-header">
                    <div className="wizard-choice-title">
                      <span>📂 내장 SQLite 단독 모드</span>
                    </div>
                    <span className="wizard-choice-badge">간편 권장</span>
                  </div>
                  <p className="wizard-choice-desc">
                    별도의 DB 설정 없이 영구 볼륨 파일 DB(<code>data/auto_coin_trade.db</code>, SQLite WAL 고속 모드)를 자동 생성하여 모든 기능을 즉시 사용합니다.
                  </p>
                </div>

                <div
                  className={`wizard-choice-card ${wizardForm.dbType === "server" ? "selected" : ""}`}
                  onClick={() => {
                    setWizardStepError("");
                    setWizardForm({ ...wizardForm, dbType: "server" });
                  }}
                >
                  <div className="wizard-choice-header">
                    <div className="wizard-choice-title">
                      <span>🗄️ PostgreSQL 서버 연동</span>
                    </div>
                    <span className="wizard-choice-badge" style={{ background: "rgba(59, 130, 246, 0.2)", color: "#93c5fd", borderColor: "rgba(59, 130, 246, 0.4)" }}>
                      {wizardForm.isDocker ? "Docker 내장 DB 지원" : "고급 하이브리드"}
                    </span>
                  </div>
                  <p className="wizard-choice-desc">
                    {wizardForm.isDocker && wizardForm.dbConfig.host === "postgres"
                      ? "함께 실행된 Docker 내장 PostgreSQL 16 컨테이너(postgres:5432) 또는 외부 DB 서버에 테이블을 자동 생성하고 실시간 동기화합니다."
                      : "외부 또는 로컬 PostgreSQL 서버에 필수 테이블을 자동 설치하고 SQLite WAL과 실시간 동기화합니다."}
                  </p>
                </div>
              </div>

              {wizardForm.dbType === "server" && (
                <div style={{ background: "#0e1526", border: "1px solid #23314f", borderRadius: "12px", padding: "20px", marginBottom: "20px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "14px" }}>
                    <h4 style={{ fontSize: "14px", fontWeight: 700, color: "#93c5fd", margin: 0 }}>
                      🔌 PostgreSQL 서버 접속 정보 입력 (연결 테스트 필수)
                    </h4>
                    {wizardForm.isDocker && wizardForm.dbConfig.hasDefaultPassword && (
                      <span style={{ fontSize: "11.5px", color: "#34d399", fontWeight: 600 }}>
                        🐳 Docker 내장 PostgreSQL 기본 접속정보 감지됨 (바로 연결 테스트 가능)
                      </span>
                    )}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: "12px", marginBottom: "12px" }}>
                    <div>
                      <label className="wizard-label">호스트 IP / 컨테이너명</label>
                      <input
                        type="text"
                        className="wizard-input"
                        value={wizardForm.dbConfig.host}
                        onChange={(e) => {
                          setDbTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({
                            ...wizardForm,
                            dbConfig: { ...wizardForm.dbConfig, host: e.target.value },
                          });
                        }}
                        placeholder="postgres 또는 127.0.0.1"
                      />
                    </div>
                    <div>
                      <label className="wizard-label">포트 (기본 5432)</label>
                      <input
                        type="number"
                        className="wizard-input"
                        value={wizardForm.dbConfig.port}
                        onChange={(e) => {
                          setDbTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({
                            ...wizardForm,
                            dbConfig: { ...wizardForm.dbConfig, port: Number(e.target.value) || 5432 },
                          });
                        }}
                        placeholder="5432"
                      />
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "12px", marginBottom: "14px" }}>
                    <div>
                      <label className="wizard-label">데이터베이스명</label>
                      <input
                        type="text"
                        className="wizard-input"
                        value={wizardForm.dbConfig.database}
                        onChange={(e) => {
                          setDbTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({
                            ...wizardForm,
                            dbConfig: { ...wizardForm.dbConfig, database: e.target.value },
                          });
                        }}
                        placeholder="coin_trader"
                      />
                    </div>
                    <div>
                      <label className="wizard-label">계정 ID</label>
                      <input
                        type="text"
                        className="wizard-input"
                        value={wizardForm.dbConfig.user}
                        onChange={(e) => {
                          setDbTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({
                            ...wizardForm,
                            dbConfig: { ...wizardForm.dbConfig, user: e.target.value },
                          });
                        }}
                        placeholder="coin_trader"
                      />
                    </div>
                    <div>
                      <label className="wizard-label">비밀번호</label>
                      <input
                        type="password"
                        className="wizard-input"
                        value={wizardForm.dbConfig.password}
                        onChange={(e) => {
                          setDbTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({
                            ...wizardForm,
                            dbConfig: { ...wizardForm.dbConfig, password: e.target.value },
                          });
                        }}
                        placeholder={wizardForm.dbConfig.hasDefaultPassword ? "비워두면 컨테이너 기본 암호 사용" : "DB 비밀번호 입력"}
                      />
                    </div>
                  </div>

                  <div className="wizard-test-box">
                    <button
                      type="button"
                      className="wizard-btn-test"
                      onClick={handleTestDbConnection}
                      disabled={dbTestState.loading}
                    >
                      {dbTestState.loading ? "연결 확인 중..." : "🔌 DB 서버 연결 테스트"}
                    </button>
                    {dbTestState.result && (
                      <span style={{ fontSize: "12.5px", color: "#34d399", fontWeight: 600 }}>
                        ✔ {dbTestState.result}
                      </span>
                    )}
                    {dbTestState.error && (
                      <span style={{ fontSize: "12.5px", color: "#f87171", fontWeight: 600 }}>
                        ✕ {dbTestState.error}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="wizard-footer">
                <button
                  type="button"
                  className="wizard-btn-prev"
                  onClick={() => handleGoToWizardStep(1)}
                >
                  ◀ 이전 단계
                </button>
                <button
                  type="button"
                  className="wizard-btn-next"
                  onClick={handleNextWizardStep}
                >
                  다음 단계 (Step 3. 업비트 거래소 연동) ➔
                </button>
              </div>
            </div>
          )}

          {/* Step 3: 업비트(Upbit) Open API 키 설정 */}
          {wizardStep === 3 && (
            <div>
              <div style={{ marginBottom: "18px" }}>
                <h3 style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc", marginBottom: "6px" }}>
                  Step 3. 업비트(Upbit) 거래소 Open API 연동
                </h3>
                <p style={{ fontSize: "13px", color: "#94a3b8", margin: 0 }}>
                  {wizardForm.tradeMode === "live"
                    ? "1단계에서 [실거래 모드]를 선택하셨으므로 업비트 API 키 입력 및 연동 테스트 통과가 필수입니다."
                    : "업비트 계좌를 연동하거나, 모의투자만 먼저 체험할 경우 건너뛰기를 선택할 수 있습니다. (AES-256-GCM 암호화 저장)"}
                </p>
              </div>

              <div style={{ background: "#151d30", border: "1px solid #24304d", borderRadius: "12px", padding: "18px", marginBottom: "18px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", flexWrap: "wrap", gap: "8px" }}>
                  <label className="wizard-label" style={{ margin: 0 }}>
                    🪙 업비트(Upbit) Open API 키 {wizardForm.tradeMode === "live" ? "(실거래 필수)" : ""}
                  </label>
                  {wizardForm.tradeMode === "paper" ? (
                    <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12.5px", color: "#93c5fd", cursor: "pointer", fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={wizardForm.skipUpbit}
                        onChange={(e) => {
                          setWizardStepError("");
                          setWizardForm({ ...wizardForm, skipUpbit: e.target.checked });
                        }}
                      />
                      <span>업비트 키 나중에 등록하기 (모의투자 전용 시작)</span>
                    </label>
                  ) : (
                    <span style={{ fontSize: "12px", color: "#fca5a5", fontWeight: 600 }}>
                      ⚡ 실거래 모드에서는 건너뛸 수 없습니다
                    </span>
                  )}
                </div>

                {!wizardForm.skipUpbit ? (
                  <>
                    <div style={{ marginBottom: "10px" }}>
                      <label className="wizard-label" style={{ fontSize: "12px" }}>Access Key</label>
                      <input
                        type="text"
                        className="wizard-input"
                        value={wizardForm.upbitAccessKey}
                        onChange={(e) => {
                          setWizardStepError("");
                          setKeysTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({ ...wizardForm, upbitAccessKey: e.target.value });
                        }}
                        placeholder="Upbit Access Key 입력"
                      />
                    </div>
                    <div style={{ marginBottom: "12px" }}>
                      <label className="wizard-label" style={{ fontSize: "12px" }}>Secret Key</label>
                      <input
                        type="password"
                        className="wizard-input"
                        value={wizardForm.upbitSecretKey}
                        onChange={(e) => {
                          setWizardStepError("");
                          setKeysTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({ ...wizardForm, upbitSecretKey: e.target.value });
                        }}
                        placeholder="Upbit Secret Key 입력"
                      />
                    </div>
                    <p className="wizard-hint" style={{ marginBottom: "12px" }}>
                      * 업비트 [고객센터 ➔ Open API 관리]에서 <strong>자산조회·주문조회·주문하기</strong> 권한 및 현재 서버 공인 IP를 허용 목록에 등록해주세요.
                    </p>

                    <div className="wizard-test-box">
                      <button
                        type="button"
                        className="wizard-btn-test"
                        onClick={handleTestApiKeys}
                        disabled={keysTestState.loading || !wizardForm.upbitAccessKey.trim() || !wizardForm.upbitSecretKey.trim()}
                      >
                        {keysTestState.loading ? "업비트 계좌 확인 중..." : "🔑 업비트 API 연동 테스트"}
                      </button>
                      {keysTestState.result && (
                        <span style={{ fontSize: "12.5px", color: "#34d399", fontWeight: 600 }}>
                          ✔ {keysTestState.result}
                        </span>
                      )}
                      {keysTestState.error && (
                        <span style={{ fontSize: "12.5px", color: "#f87171", fontWeight: 600 }}>
                          ✕ {keysTestState.error}
                        </span>
                      )}
                    </div>
                  </>
                ) : (
                  <div style={{ padding: "12px 14px", background: "rgba(59, 130, 246, 0.1)", borderRadius: "8px", border: "1px solid rgba(96, 165, 250, 0.3)" }}>
                    <p style={{ margin: 0, fontSize: "13px", color: "#93c5fd" }}>
                      ℹ️ 업비트 API 키 입력을 건너뛰고 공개 실시간 시세 기반 <strong>10대 봇 가상거래(Arena)</strong>로 시작합니다. 추후 대시보드 [⚙️ 설정] 메뉴에서 언제든 키를 등록해 실거래로 전환할 수 있습니다.
                    </p>
                  </div>
                )}
              </div>

              <div className="wizard-footer">
                <button
                  type="button"
                  className="wizard-btn-prev"
                  onClick={() => handleGoToWizardStep(2)}
                >
                  ◀ 이전 단계
                </button>
                <button
                  type="button"
                  className="wizard-btn-next"
                  onClick={handleNextWizardStep}
                >
                  다음 단계 (Step 4. AI 분석 & 알림 설정) ➔
                </button>
              </div>
            </div>
          )}

          {/* Step 4: AI 시황·뉴스 엔진 & 실시간 알림 연동 */}
          {wizardStep === 4 && (
            <div>
              <div style={{ marginBottom: "18px" }}>
                <h3 style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc", marginBottom: "6px" }}>
                  Step 4. AI 시황·뉴스 엔진 & 알림 채널 설정 (선택)
                </h3>
                <p style={{ fontSize: "13px", color: "#94a3b8", margin: 0 }}>
                  듀얼 AI 시장 체제 필터(Gemini / 로컬 Ollama) 및 실시간 체결 알림(Telegram / Discord)을 구성합니다. 미입력 항목은 기본 모드로 안전하게 동작합니다.
                </p>
              </div>

              {/* Gemini Key Group */}
              <div style={{ background: "#151d30", border: "1px solid #24304d", borderRadius: "12px", padding: "16px 18px", marginBottom: "14px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px", flexWrap: "wrap", gap: "8px" }}>
                  <label className="wizard-label" style={{ margin: 0 }}>
                    🤖 Google Gemini AI API 키 (권장 · 미입력 시 기술적 룰베이스 폴백)
                  </label>
                  <a
                    href="https://aistudio.google.com/app/apikey"
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: "12px", color: "#818cf8", textDecoration: "none", fontWeight: 600 }}
                  >
                    Google AI Studio 무료 키 발급 ➔
                  </a>
                </div>
                <input
                  type="password"
                  className="wizard-input"
                  value={wizardForm.geminiApiKey}
                  onChange={(e) => {
                    setAiTestState({ loading: false, passed: false, result: null, error: null });
                    setWizardForm({ ...wizardForm, geminiApiKey: e.target.value });
                  }}
                  placeholder="Gemini API Key 입력 (선택 사항)"
                />
                <p className="wizard-hint">
                  1시간 주기 거시 시황 분석 및 30분 단기 방패 교차검증에 활용되며 볼트에 암호화 저장됩니다.
                </p>
              </div>

              {/* Local Ollama Group */}
              <div style={{ background: "#151d30", border: "1px solid #24304d", borderRadius: "12px", padding: "16px 18px", marginBottom: "14px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                  <label className="wizard-label" style={{ margin: 0 }}>
                    🦙 로컬 Ollama 30분 뉴스 분석 서버 연동 (선택)
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12.5px", color: "#cbd5e1", cursor: "pointer", fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={wizardForm.useLocalOllamaNews}
                      onChange={(e) => {
                        setWizardStepError("");
                        setAiTestState({ loading: false, passed: false, result: null, error: null });
                        setWizardForm({ ...wizardForm, useLocalOllamaNews: e.target.checked });
                      }}
                    />
                    <span>로컬 Ollama 서버 사용</span>
                  </label>
                </div>

                {wizardForm.useLocalOllamaNews ? (
                  <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: "12px", marginTop: "12px" }}>
                    <div>
                      <label className="wizard-label" style={{ fontSize: "12px" }}>Ollama 서버 URL</label>
                      <input
                        type="text"
                        className="wizard-input"
                        value={wizardForm.ollamaBaseUrl}
                        onChange={(e) => {
                          setWizardStepError("");
                          setWizardForm({ ...wizardForm, ollamaBaseUrl: e.target.value });
                        }}
                        placeholder="http://host.docker.internal:11434"
                      />
                    </div>
                    <div>
                      <label className="wizard-label" style={{ fontSize: "12px" }}>뉴스 분석 모델명</label>
                      <input
                        type="text"
                        className="wizard-input"
                        value={wizardForm.ollamaNewsModel}
                        onChange={(e) => {
                          setWizardStepError("");
                          setWizardForm({ ...wizardForm, ollamaNewsModel: e.target.value });
                        }}
                        placeholder="qwen3-news"
                      />
                    </div>
                  </div>
                ) : (
                  <p style={{ margin: "8px 0 0 0", fontSize: "12px", color: "#64748b" }}>
                    별도의 로컬 LLM(Ollama) 서버가 없는 환경에서는 비활성화 상태로 두면 클라우드 AI 또는 내장 지표 룰 엔진이 자동 처리합니다.
                  </p>
                )}
              </div>

              {/* Telegram & Discord Optional Alerts */}
              <div style={{ background: "#151d30", border: "1px solid #24304d", borderRadius: "12px", padding: "16px 18px", marginBottom: "16px" }}>
                <label className="wizard-label" style={{ marginBottom: "10px", display: "block" }}>
                  🔔 실시간 매매·리스크 알림 연동 (Telegram / Discord · 선택)
                </label>
                <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr", gap: "10px", marginBottom: "10px" }}>
                  <input
                    type="password"
                    className="wizard-input"
                    value={wizardForm.telegramBotToken}
                    onChange={(e) => {
                      setWizardStepError("");
                      setWizardForm({ ...wizardForm, telegramBotToken: e.target.value });
                    }}
                    placeholder="Telegram Bot Token (선택)"
                  />
                  <input
                    type="text"
                    className="wizard-input"
                    value={wizardForm.telegramChatId}
                    onChange={(e) => {
                      setWizardStepError("");
                      setWizardForm({ ...wizardForm, telegramChatId: e.target.value });
                    }}
                    placeholder="Telegram Chat ID (선택)"
                  />
                </div>
                <input
                  type="password"
                  className="wizard-input"
                  value={wizardForm.discordWebhookUrl}
                  onChange={(e) => setWizardForm({ ...wizardForm, discordWebhookUrl: e.target.value })}
                  placeholder="Discord Webhook URL (선택)"
                />
              </div>

              {/* AI / Notification Test Action */}
              {(wizardForm.geminiApiKey.trim() || wizardForm.useLocalOllamaNews || wizardForm.telegramBotToken.trim()) && (
                <div className="wizard-test-box">
                  <button
                    type="button"
                    className="wizard-btn-test"
                    onClick={handleTestAiAndNotify}
                    disabled={aiTestState.loading}
                  >
                    {aiTestState.loading ? "연동 상태 점검 중..." : "🧪 입력한 AI · 알림 연동 테스트"}
                  </button>
                  {aiTestState.result && (
                    <span style={{ fontSize: "12.5px", color: "#34d399", fontWeight: 600 }}>
                      ✔ {aiTestState.result}
                    </span>
                  )}
                  {aiTestState.error && (
                    <span style={{ fontSize: "12.5px", color: "#f87171", fontWeight: 600 }}>
                      ✕ {aiTestState.error}
                    </span>
                  )}
                </div>
              )}

              <div className="wizard-footer">
                <button
                  type="button"
                  className="wizard-btn-prev"
                  onClick={() => handleGoToWizardStep(3)}
                >
                  ◀ 이전 단계
                </button>
                <button
                  type="button"
                  className="wizard-btn-next"
                  onClick={handleNextWizardStep}
                >
                  다음 단계 (Step 5. 최종 확인 및 자동 설치) ➔
                </button>
              </div>
            </div>
          )}

          {/* Step 5: 요약 확인 및 원클릭 자동 설치 & 서비스 시작 */}
          {wizardStep === 5 && (
            <div>
              <div style={{ marginBottom: "18px" }}>
                <h3 style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc", marginBottom: "6px" }}>
                  Step 5. 단계별 설정 최종 확인 & 자동 설치·구동
                </h3>
                <p style={{ fontSize: "13px", color: "#94a3b8", margin: 0 }}>
                  1~4단계에서 입력하신 구성을 확인하고 아래 버튼을 누르면 암호화 저장, DB 테이블 자동 생성 및 매매 엔진 기동이 완료됩니다.
                </p>
              </div>

              {/* Summary Card */}
              <div style={{ background: "#151d30", border: "1px solid #24304d", borderRadius: "12px", padding: "18px", marginBottom: "20px" }}>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "14px" }}>
                  <div>
                    <span style={{ fontSize: "11.5px", color: "#64748b", display: "block" }}>1. 보안 입장 코드</span>
                    <strong style={{ fontSize: "14px", color: "#f8fafc" }}>
                      {showWizardEntryCode ? wizardForm.entryCode : "•".repeat(Math.max(4, wizardForm.entryCode.length))} ({wizardForm.entryCode.length}자)
                    </strong>
                  </div>
                  <div>
                    <span style={{ fontSize: "11.5px", color: "#64748b", display: "block" }}>1. 시작 거래 모드 / 시드</span>
                    <strong style={{ fontSize: "14px", color: wizardForm.tradeMode === "paper" ? "#34d399" : "#f87171" }}>
                      {wizardForm.tradeMode === "paper" ? "🟢 모의투자" : "⚡ 실거래"} · {Number(wizardForm.initialCapital).toLocaleString("ko-KR")}원
                    </strong>
                  </div>
                  <div>
                    <span style={{ fontSize: "11.5px", color: "#64748b", display: "block" }}>2. 데이터베이스(DB)</span>
                    <strong style={{ fontSize: "14px", color: "#93c5fd" }}>
                      {wizardForm.dbType === "sqlite" ? "📂 내장 SQLite (WAL)" : `🗄️ PostgreSQL (${wizardForm.dbConfig.host}:${wizardForm.dbConfig.port})`}
                    </strong>
                  </div>
                  <div>
                    <span style={{ fontSize: "11.5px", color: "#64748b", display: "block" }}>3. 업비트 거래소 API</span>
                    <strong style={{ fontSize: "14px", color: wizardForm.skipUpbit ? "#94a3b8" : "#34d399" }}>
                      {wizardForm.skipUpbit ? "건너뜀 (모의투자 전용)" : "✔ 연동 테스트 통과"}
                    </strong>
                  </div>
                  <div>
                    <span style={{ fontSize: "11.5px", color: "#64748b", display: "block" }}>4. AI 시황·뉴스 엔진</span>
                    <strong style={{ fontSize: "14px", color: wizardForm.geminiApiKey || wizardForm.useLocalOllamaNews ? "#818cf8" : "#94a3b8" }}>
                      {[
                        wizardForm.geminiApiKey ? "Gemini ON" : "Gemini 미등록",
                        wizardForm.useLocalOllamaNews ? `Ollama(${wizardForm.ollamaNewsModel})` : "Ollama OFF",
                      ].join(" · ")}
                    </strong>
                  </div>
                  <div>
                    <span style={{ fontSize: "11.5px", color: "#64748b", display: "block" }}>4. 실시간 알림 채널</span>
                    <strong style={{ fontSize: "14px", color: wizardForm.telegramBotToken || wizardForm.discordWebhookUrl ? "#34d399" : "#94a3b8" }}>
                      {[
                        wizardForm.telegramBotToken ? "Telegram" : null,
                        wizardForm.discordWebhookUrl ? "Discord" : null,
                      ]
                        .filter(Boolean)
                        .join(" + ") || "웹 대시보드 기본 알림"}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Installation Progress & Checklist */}
              {installState.installing ? (
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                    <span style={{ fontSize: "13.5px", fontWeight: 700, color: "#818cf8" }}>
                      ⚙️ 시스템 자동 설치 및 백그라운드 엔진 기동 중...
                    </span>
                    <span style={{ fontSize: "13px", fontWeight: 700, color: "#cbd5e1" }}>
                      {installState.progress}%
                    </span>
                  </div>
                  <div className="wizard-progress-track">
                    <div className="wizard-progress-bar" style={{ width: `${installState.progress}%` }}></div>
                  </div>

                  <div className="wizard-checklist">
                    {[
                      "보안 볼트 암호화 저장 완료 (config/upbit_config.json & config/runtime.env)",
                      "데이터베이스 스키마 및 인덱스 자동 설치 완료",
                      "10대 알고리즘 봇 계좌 및 전략 엔진 초기화 완료",
                      "백그라운드 AI 브리핑 및 실시간 시세 워커 기동 완료",
                      "인증 세션 발급 및 웹 대시보드 진입 준비 완료",
                    ].map((stepText, idx) => {
                      const isDone = installState.currentStepIndex > idx;
                      const isCur = installState.currentStepIndex === idx;
                      return (
                        <div
                          key={idx}
                          className={`wizard-check-item ${isDone ? "done" : ""} ${isCur ? "active" : ""}`}
                        >
                          <span>{isDone ? "✔" : isCur ? "⏳" : "○"}</span>
                          <span>{stepText}</span>
                        </div>
                      );
                    })}
                  </div>

                  {installState.error && (
                    <div style={{ padding: "12px", background: "rgba(239, 68, 68, 0.15)", border: "1px solid #ef4444", borderRadius: "8px", color: "#fca5a5", fontSize: "13px", marginTop: "12px" }}>
                      ✕ {installState.error}
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ textAlign: "center", padding: "10px 0" }}>
                  {installState.error && (
                    <div style={{ padding: "12px", background: "rgba(239, 68, 68, 0.15)", border: "1px solid #ef4444", borderRadius: "8px", color: "#fca5a5", fontSize: "13px", marginBottom: "14px", textAlign: "left" }}>
                      ✕ {installState.error}
                    </div>
                  )}
                  <button
                    type="button"
                    className="wizard-btn-next"
                    style={{
                      width: "100%",
                      justifyContent: "center",
                      padding: "16px 24px",
                      fontSize: "16px",
                      background: "linear-gradient(135deg, #4f46e5, #059669)",
                      borderColor: "#34d399",
                      boxShadow: "0 8px 24px rgba(16, 185, 129, 0.35)",
                    }}
                    onClick={handleCompleteSetup}
                  >
                    <span>🚀 설정 저장 및 프로그램 자동 설치·구동 시작</span>
                  </button>
                  <p style={{ fontSize: "12px", color: "#64748b", marginTop: "10px" }}>
                    클릭 시 영구 볼륨에 설정이 암호화 저장되고 DB 초기화 후 대시보드로 즉시 이동합니다.
                  </p>
                </div>
              )}

              <div className="wizard-footer">
                <button
                  type="button"
                  className="wizard-btn-prev"
                  onClick={() => handleGoToWizardStep(4)}
                  disabled={installState.installing}
                >
                  ◀ 이전 단계
                </button>
                <div></div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------
  // [Antigravity-Doc] 일일 보안 입장 코드 게이트 화면 분기 (HttpOnly 세션 쿠키 인증 통과 전 노출)
  // ------------------------------------------------------------------
  if (!authenticated) {
    return (
      <div className="gate-wrapper">
        {/* [Antigravity-Doc] 입장 코드 인증 게이트 카드 (버전 배지, 코드 입력 폼, 변경 이력 모달 포함) */}
        <div className="gate-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
            <span className="gate-badge" style={{ margin: 0 }}>UPBIT QUANT AUTO TRADER</span>
            <button
              type="button"
              className="version-pill-badge"
              onClick={openHistoryModal}
              title="클릭하여 버전별 수정내역(history.md) 확인"
            >
              v{appVersion}
            </button>
          </div>
          <h1 className="gate-title">코인 자동매매 시스템</h1>
          <p className="gate-subtitle">
            개인 전용 보안 화면입니다. 진입을 위해 입장 코드를 입력해주세요.
          </p>
          <form onSubmit={handleVerifyEntryCode}>
            <input
              type="password"
              className="gate-input"
              placeholder="보안 입장 코드 입력"
              value={entryCodeInput}
              onChange={(e) => setEntryCodeInput(e.target.value)}
              disabled={authChecking}
              autoFocus
            />
            {gateError && <div className="gate-error">{gateError}</div>}
            <button type="submit" className="btn btn-primary" style={{ width: "100%" }} disabled={authChecking}>
              {authChecking ? "세션 확인 중..." : "입장하기"}
            </button>
          </form>
          <div style={{ marginTop: "16px", textAlign: "center" }}>
            <button
              type="button"
              onClick={openHistoryModal}
              style={{
                background: "none",
                border: "none",
                color: "#64748b",
                fontSize: "12px",
                cursor: "pointer",
                textDecoration: "underline",
              }}
            >
              📜 버전 변경 이력 (history.md v{appVersion}) 확인
            </button>
          </div>
        </div>
        {renderHistoryModal()}
      </div>
    );
  }

  // [Antigravity-Doc] 통계 기간 탭(daily/weekly/monthly)에 대응하는 차트 시계열 데이터 및 기간 라벨 계산
  const chartSeries =
    statsPeriodTab === "daily"
      ? stats.daily
      : statsPeriodTab === "weekly"
      ? stats.weekly
      : stats.monthly;

  const periodLabel =
    statsPeriodTab === "daily" ? "일간" : statsPeriodTab === "weekly" ? "주간" : "월간";

  // ------------------------------------------------------------------
  // 내부 메인 화면 (요구사항 7: 좌측 메뉴 2 : 우측 상세 화면 8 비율)
  // ------------------------------------------------------------------
  return (
    <div className="app-layout">
      {/* [Antigravity-Doc] 좌측 사이드바 영역 (20%): 업비트 API/WS 통신 상태 배지, 실전/가상 모드 전환, 5대 메뉴 네비게이션, 버전/로그아웃 */}
      <aside className="left-sidebar">
        <div className="sidebar-top-section">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "0 4px 14px 4px",
              borderBottom: "1px solid var(--border-color)",
              marginBottom: "16px",
            }}
          >
            <div className="brand-header" style={{ margin: 0, padding: 0, border: "none" }}>
              Upbit AutoTrade
            </div>
            <button
              type="button"
              className="version-pill-badge"
              onClick={openHistoryModal}
              title="클릭하여 프로젝트 버전별 상세 변경이력(history.md) 확인"
            >
              v{appVersion}
            </button>
          </div>

          {/* 요구사항 19: 메뉴 상단 업비트 통신 상태 식별 영역 (초록/노랑/빨강 + WebSocket 실시간 배지 + 마우스 오버 사유 표기) */}
          <div className="upbit-status-box">
            <div className="status-header-row">
              <span className="status-title">업비트 Open API 통신 상태</span>
              <div className="status-indicator-wrap" style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span className={`status-dot ${upbitStatus.status || "green"}`} />
                <span className={`status-label-text ${upbitStatus.status || "green"}`}>
                  {upbitStatus.label || "정상통신"}
                </span>
                <span
                  className={`ws-mode-badge ${
                    upbitStatus.transport_mode === "WS" || upbitStatus.ws_connected ? "ws-live" : "ws-rest"
                  }`}
                >
                  {upbitStatus.transport_mode === "WS" || upbitStatus.ws_connected ? "WS 실시간" : "REST 폴백"}
                </span>
              </div>
            </div>
            <div className="status-help-hint" style={{ fontSize: "11.5px", color: "#94a3b8" }}>
              마우스를 올리면 상세 통신 사유 및 WebSocket 스트림 상태를 확인합니다.
            </div>

            {/* 마우스 오버 시 나타나는 상세 이유 툴팁 */}
            <div className="status-Tooltip">
              <div style={{ fontWeight: 700, marginBottom: "6px", color: "#fff" }}>
                [통신 상태 상세 사유]
              </div>
              <div>• 상태: {upbitStatus.label}</div>
              <div>• 사유: {upbitStatus.reason}</div>
              <div>• 응답속도: {upbitStatus.latency_ms ?? 0} ms</div>
              <div>
                • 시세 스트림:{" "}
                {upbitStatus.transport_mode === "WS" || upbitStatus.ws_connected
                  ? `WebSocket 실시간 (구독 ${upbitStatus.ws_status?.subscribed_count ?? 0}종목 · 틱 반응형 청산 활성)`
                  : "REST API 자동 폴백 동작 중"}
              </div>
              <div>• 최근확인: {upbitStatus.checked_at || "-"}</div>
            </div>
          </div>

          {/* 실시간 거래 모드 전환 버튼 (가상거래 모의투자 ↔ 실거래) */}
          <div className="trade-mode-chip-container">
            <button
              type="button"
              className={`mode-toggle-chip ${tradeMode.mode === "paper" ? "chip-paper" : "chip-live"}`}
              onClick={() => handleToggleTradeMode()}
              disabled={tradeMode.loading}
              title="클릭하여 실거래 / 가상거래(모의투자) 모드를 전환합니다."
            >
              <span className={`mode-dot ${tradeMode.mode === "paper" ? "paper" : "live"}`} />
              <span className="mode-text">
                {tradeMode.mode === "paper" ? "🧪 가상거래(모의)" : "⚡ 업비트 실거래"}
              </span>
              <span className="mode-switch-hint">전환 ⇄</span>
            </button>
          </div>
        </div>

        {/* 메뉴 구성 (거래현황, 통계, 알고리즘 검증소, 뉴스, 설정) */}
        <nav className="menu-list">
          <button
            className={`menu-btn ${activeMenu === "trades" ? "active" : ""}`}
            onClick={() => handleMenuChange("trades")}
            title="내가 선택한 1~3개 실전 담당 봇 전용 제어 및 업비트 실계좌 체결 현황"
          >
            <span>⚡</span>
            <span>실제거래 현황</span>
          </button>
          <button
            className={`menu-btn ${activeMenu === "arena" || activeMenu === "algo-lab" ? "active" : ""}`}
            onClick={() => handleMenuChange("arena")}
            title="10개 봇 상시 무중단 거래 및 순수 알고리즘 수익률 리더보드"
          >
            <span>🏆</span>
            <span>가상거래 경쟁</span>
          </button>
          <button
            className={`menu-btn ${activeMenu === "stats" ? "active" : ""}`}
            onClick={() => handleMenuChange("stats")}
          >
            <span>📈</span>
            <span>통계</span>
          </button>
          <button
            className={`menu-btn ${activeMenu === "news" ? "active" : ""}`}
            onClick={() => handleMenuChange("news")}
          >
            <span>📰</span>
            <span>뉴스</span>
          </button>
          <button
            className={`menu-btn ${activeMenu === "settings" ? "active" : ""}`}
            onClick={() => handleMenuChange("settings")}
            title="실전 담당 봇 1~3개 선택 및 동적 투자금 비율 설정 패널"
          >
            <span>⚙️</span>
            <span>설정</span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
            <span>모드:</span>
            <span
              style={{
                fontWeight: 700,
                color: tradeMode.mode === "paper" ? "#a5b4fc" : "#ef4444",
                cursor: "pointer",
              }}
              onClick={() => handleToggleTradeMode()}
              title="클릭하여 모드 전환"
            >
              {tradeMode.mode === "paper" ? "🧪 가상거래(모의)" : "⚡ 업비트 실거래"}
            </span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
            <span>시스템 버전:</span>
            <span
              style={{ color: "#38bdf8", fontWeight: 700, cursor: "pointer", textDecoration: "underline" }}
              onClick={openHistoryModal}
              title="클릭하여 상세 변경이력(history.md) 확인"
            >
              v{appVersion}
            </span>
          </div>
          <div>DB: SQLite (WAL / 자동 재접속)</div>
          <div style={{ marginTop: "4px" }}>Rate Limit: 0.12s 방어 적용</div>
        </div>
      </aside>

      {/* 우측 상세 화면 영역 (80%) */}
      <main className="right-content">
        {/* ============================================================
            [메뉴 1] 거래현황 (요구사항 9, 20, 21)
           ============================================================ */}
        {/* [Antigravity-Doc] 탭 1: 실제거래 현황 대시보드 (가드레일 배너, 실계좌 요약, 주간 AI 봇 편성, 듀얼 AI 브리핑, 1~3대 실전 봇 제어, Graceful Drain, 보유 현황, 20건 페이징 거래내역) */}
        {activeMenu === "trades" && (
          <div>
            {isLiveConfigDirty && (
              <div
                className="card"
                style={{
                  marginBottom: "16px",
                  background: "linear-gradient(135deg, rgba(239, 68, 68, 0.2), rgba(185, 28, 28, 0.35))",
                  border: "2px solid #ef4444",
                  padding: "16px 20px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "12px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                  <span style={{ fontSize: "24px" }}>⚠️</span>
                  <div>
                    <strong style={{ color: "#fca5a5", fontSize: "15px" }}>
                      실전 봇 구성 또는 투자금 비율 설정이 변경되었습니다! (저장 미완료)
                    </strong>
                    <div style={{ fontSize: "12.5px", color: "#f1f5f9", marginTop: "4px" }}>
                      설정 메뉴에서 비율(합계 100%)을 확인하시고 <strong>[💾 실전 거래 담당 봇 및 투자금 설정 저장]</strong> 버튼을 완료해야 실제 투자를 진행할 수 있습니다.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => handleMenuChange("settings")}
                  style={{ padding: "8px 16px", fontSize: "13px", fontWeight: 700 }}
                >
                  ⚙️ 설정으로 이동하여 저장 완료하기
                </button>
              </div>
            )}

            <div className="page-header">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                  <h2 className="page-title">⚡ 실제거래 현황</h2>
                  <span
                    style={{
                      fontSize: "12px",
                      padding: "3px 10px",
                      borderRadius: "12px",
                      background: "rgba(239, 68, 68, 0.2)",
                      color: "#fca5a5",
                      border: "1px solid rgba(239, 68, 68, 0.4)",
                      fontWeight: 700,
                    }}
                  >
                    실계좌 연동 · 실전 전용
                  </span>
                  {guardrailStatus && (
                    <span
                      style={{
                        fontSize: "12px",
                        padding: "3px 10px",
                        borderRadius: "12px",
                        fontWeight: 700,
                        background: guardrailStatus.emergency_halted
                          ? "rgba(220, 38, 38, 0.28)"
                          : (guardrailStatus.counters?.unresolved_timeout_count || 0) > 0 || !guardrailStatus.is_owner_match
                          ? "rgba(245, 158, 11, 0.22)"
                          : "rgba(16, 185, 129, 0.18)",
                        color: guardrailStatus.emergency_halted
                          ? "#fecaca"
                          : (guardrailStatus.counters?.unresolved_timeout_count || 0) > 0 || !guardrailStatus.is_owner_match
                          ? "#fde68a"
                          : "#6ee7b7",
                        border: guardrailStatus.emergency_halted
                          ? "1px solid rgba(239, 68, 68, 0.75)"
                          : (guardrailStatus.counters?.unresolved_timeout_count || 0) > 0 || !guardrailStatus.is_owner_match
                          ? "1px solid rgba(245, 158, 11, 0.6)"
                          : "1px solid rgba(16, 185, 129, 0.45)",
                      }}
                      title={`단일 실행 주체: ${String(guardrailStatus.live_executor_owner || "node").toUpperCase()} | 금일 실전 매수: ${guardrailStatus.counters?.today_total_buys || 0}/${guardrailStatus.limits?.max_total_buys_day || 30}회 | 5분 차단: ${guardrailStatus.counters?.recent_blocks_5m || 0}회 | 타임아웃 대기: ${guardrailStatus.counters?.unresolved_timeout_count || 0}건`}
                    >
                      {guardrailStatus.emergency_halted
                        ? "🚨 5중 가드레일 비상 정지 발동"
                        : (guardrailStatus.counters?.unresolved_timeout_count || 0) > 0
                        ? `⚠️ 타임아웃 정산 대기 ${guardrailStatus.counters.unresolved_timeout_count}건`
                        : !guardrailStatus.is_owner_match
                        ? `⚠️ 실행 주체 불일치 (${String(guardrailStatus.live_executor_owner || "").toUpperCase()})`
                        : `🛡️ 5중 가드레일 정상 (${String(guardrailStatus.live_executor_owner || "node").toUpperCase()} · 금일 ${guardrailStatus.counters?.today_total_buys || 0}/${guardrailStatus.limits?.max_total_buys_day || 30})`}
                    </span>
                  )}
                </div>
                <p className="page-desc">
                  설정에서 선택된 1~3개의 실전 담당 봇만 노출되며, 실제 업비트 계좌의 자금과 연동되어 안전하게 매매를 수행합니다.
                </p>
              </div>
            </div>

            {/* [Antigravity-Doc] 5중 실전 중복 주문 가드레일 비상 정지 / 타임아웃 경고 배너 및 수동 경고 해제 버튼 */}
            {guardrailStatus &&
              (guardrailStatus.emergency_halted ||
                (guardrailStatus.counters?.unresolved_timeout_count || 0) > 0 ||
                !guardrailStatus.is_owner_match) && (
                <div
                  className="card"
                  style={{
                    marginBottom: "16px",
                    padding: "14px 18px",
                    background: guardrailStatus.emergency_halted
                      ? "linear-gradient(135deg, rgba(185, 28, 28, 0.3) 0%, rgba(69, 10, 10, 0.55) 100%)"
                      : "linear-gradient(135deg, rgba(180, 83, 9, 0.25) 0%, rgba(69, 26, 3, 0.45) 100%)",
                    borderColor: guardrailStatus.emergency_halted
                      ? "rgba(248, 113, 113, 0.75)"
                      : "rgba(251, 191, 36, 0.65)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "12px",
                  }}
                >
                  <div style={{ flex: "1 1 360px" }}>
                    <div style={{ fontSize: "14.5px", fontWeight: 700, color: guardrailStatus.emergency_halted ? "#fecaca" : "#fde68a" }}>
                      {guardrailStatus.emergency_halted
                        ? "🚨 [5중 가드레일 비상 정지] 이상 주문 시도 감지로 실전 봇이 자동 중지되었습니다"
                        : !guardrailStatus.is_owner_match
                        ? `⚠️ [실전 실행 주체 불일치] LIVE_EXECUTOR_OWNER=${guardrailStatus.live_executor_owner} (현재 Node 백엔드 주문 차단 중)`
                        : `⏳ [타임아웃 정산 대기] 업비트 identifier 체결 확인 대기 중인 주문 ${guardrailStatus.counters?.unresolved_timeout_count || 0}건`}
                    </div>
                    <div style={{ fontSize: "12.5px", color: "#e2e8f0", marginTop: "4px", lineHeight: 1.5 }}>
                      {guardrailStatus.emergency_halted
                        ? `${guardrailStatus.emergency_reason || "가드레일 이상 감지로 실전 매수가 자동 정지되었습니다."} (발동 시각: ${guardrailStatus.emergency_at || "-"})`
                        : "업비트 거래소 중복 결제 방지를 위해 해당 종목의 추가 매수가 잠금 상태이며, 다음 정산 사이클에서 identifier 조회로 자동 확정됩니다."}
                    </div>
                    <div style={{ fontSize: "11.5px", color: "#cbd5e1", marginTop: "4px" }}>
                      금일 실전 매수: {guardrailStatus.counters?.today_total_buys || 0}/{guardrailStatus.limits?.max_total_buys_day || 30}회 · 최근 5분 차단: {guardrailStatus.counters?.recent_blocks_5m || 0}회 · 미해결 타임아웃: {guardrailStatus.counters?.unresolved_timeout_count || 0}건
                    </div>
                  </div>
                  {guardrailStatus.emergency_halted && (
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn btn-outline"
                        style={{ padding: "7px 12px", fontSize: "12px", borderColor: "#fca5a5", color: "#fecaca" }}
                        onClick={() =>
                          showModal(
                            "🚨 실전 주문 가드레일 비상 정지 상세",
                            `${guardrailStatus.emergency_reason || "이상 주문 시도 감지로 실전 봇이 자동 정지되었습니다."}\n발동 시각: ${guardrailStatus.emergency_at || "-"}\n정지 대상 봇: ${(guardrailStatus.emergency_bots || []).map((b) => b.bot_id).join(", ") || "실전 봇"}\n미해결 타임아웃: ${guardrailStatus.counters?.unresolved_timeout_count || 0}건 · 최근 5분 차단: ${guardrailStatus.counters?.recent_blocks_5m || 0}회`,
                            "danger"
                          )
                        }
                      >
                        📋 상세 알림 보기
                      </button>
                      <button
                        type="button"
                        className="btn btn-stop"
                        style={{ padding: "7px 12px", fontSize: "12px" }}
                        disabled={guardrailResetLoading}
                        onClick={handleResetGuardrailEmergency}
                      >
                        {guardrailResetLoading ? "해제 중..." : "✅ 비상 정지 경고 해제"}
                      </button>
                    </div>
                  )}
                </div>
              )}

            {/* 가상거래 / 실거래 모드 상태 안내 카드 */}
            <div
              className="card"
              style={{
                marginBottom: "16px",
                padding: "12px 18px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "10px",
                background:
                  tradeMode.mode === "paper"
                    ? "linear-gradient(135deg, rgba(99, 102, 241, 0.15) 0%, rgba(30, 27, 75, 0.35) 100%)"
                    : "linear-gradient(135deg, rgba(239, 68, 68, 0.12) 0%, rgba(69, 10, 10, 0.25) 100%)",
                borderColor: tradeMode.mode === "paper" ? "rgba(99, 102, 241, 0.45)" : "rgba(239, 68, 68, 0.45)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <span style={{ fontSize: "22px" }}>{tradeMode.mode === "paper" ? "🧪" : "⚡"}</span>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <strong style={{ fontSize: "15px", color: tradeMode.mode === "paper" ? "#c7d2fe" : "#fca5a5" }}>
                      {tradeMode.mode === "paper" ? "현재 [가상거래 모의투자] 모드 동작 중" : "현재 [업비트 실거래] 모드 동작 중"}
                    </strong>
                    <span
                      style={{
                        fontSize: "11px",
                        padding: "2px 8px",
                        borderRadius: "10px",
                        fontWeight: 700,
                        background: tradeMode.mode === "paper" ? "#4338ca" : "#b91c1c",
                        color: "#ffffff",
                      }}
                    >
                      {tradeMode.mode === "paper" ? "PAPER" : "LIVE"}
                    </span>
                  </div>
                  <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "3px" }}>
                    {tradeMode.mode === "paper"
                      ? "실거래와 분리된 전용 가상 원장(paper_trades)에 체결 내역이 안전하게 기록됩니다. 초기화 후 처음부터 다시 거래하며 실시간 랭킹을 관찰할 수 있습니다."
                      : "업비트 실계좌 API 키를 통해 실제 원화 잔고로 매수/매도 주문이 거래소에 직접 전송됩니다."}
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                {tradeMode.mode === "paper" && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={handleResetPaperTrades}
                    disabled={paperResetLoading}
                    style={{ padding: "8px 14px", fontSize: "12.5px", borderColor: "#818cf8", color: "#c7d2fe" }}
                    title="가상거래 체결 이력 및 포지션을 삭제하고 알고리즘 검증소 모델(100만 원)을 초기화하여 처음부터 다시 거래합니다."
                  >
                    {paperResetLoading ? "초기화 중..." : "🔄 가상거래 이력 초기화"}
                  </button>
                )}
                <button
                  type="button"
                  className={`btn ${tradeMode.mode === "paper" ? "btn-primary" : "btn-stop"}`}
                  onClick={() => handleToggleTradeMode()}
                  disabled={tradeMode.loading}
                  style={{ padding: "8px 16px", fontSize: "12.5px" }}
                >
                  {tradeMode.loading ? "모드 전환 중..." : tradeMode.mode === "paper" ? "⚡ 실거래 모드로 전환" : "🧪 가상거래 모드로 전환"}
                </button>
              </div>
            </div>

            {/* 거래현황 상단: 업비트 실계좌 조회 요약 (총 매수금액 / 총 평가금액 / 주문 가능 금액) */}
            <div className="card" style={{ marginBottom: "18px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "12px",
                  flexWrap: "wrap",
                  gap: "8px",
                }}
              >
                <div style={{ fontSize: "15px", fontWeight: 700, color: "#f8fafc" }}>
                  업비트 실계좌 자산 현황{" "}
                  {upbitAccount.checked_at && (
                    <span style={{ fontSize: "12px", fontWeight: 400, color: "#94a3b8", marginLeft: "8px" }}>
                      (조회 시각: {upbitAccount.checked_at})
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: "5px 12px", fontSize: "12px" }}
                  onClick={fetchUpbitAccount}
                  disabled={upbitAccount.loading}
                >
                  {upbitAccount.loading ? "조회 중..." : "업비트 자산 새로고침"}
                </button>
              </div>

              {!upbitAccount.success && (
                <div
                  style={{
                    fontSize: "12.5px",
                    color: "#f87171",
                    background: "rgba(239, 68, 68, 0.1)",
                    border: "1px solid rgba(239, 68, 68, 0.3)",
                    borderRadius: "8px",
                    padding: "8px 12px",
                    marginBottom: "12px",
                  }}
                >
                  {upbitAccount.message || "업비트 실계좌 정보를 불러오지 못했습니다."}
                </div>
              )}

              <div
                className="bot-meta-grid"
                style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}
              >
                <div className="meta-item">
                  <span className="meta-label">총 매수금액</span>
                  <span className="meta-value" style={{ fontSize: "18px", color: "#f8fafc" }}>
                    {upbitAccount.success && upbitAccount.total_buy_krw !== null
                      ? `${Number(upbitAccount.total_buy_krw).toLocaleString("ko-KR")}원`
                      : "-"}
                  </span>
                </div>

                <div className="meta-item">
                  <span className="meta-label">총 평가금액</span>
                  <span
                    className="meta-value"
                    style={{
                      fontSize: "18px",
                      color:
                        upbitAccount.success && upbitAccount.eval_profit_krw > 0
                          ? "#ef4444"
                          : upbitAccount.success && upbitAccount.eval_profit_krw < 0
                          ? "#3b82f6"
                          : "#f8fafc",
                    }}
                  >
                    {upbitAccount.success && upbitAccount.total_eval_krw !== null
                      ? `${Number(upbitAccount.total_eval_krw).toLocaleString("ko-KR")}원`
                      : "-"}
                    {upbitAccount.success && upbitAccount.eval_profit_krw !== null && (
                      <span style={{ fontSize: "12.5px", marginLeft: "6px", fontWeight: 600 }}>
                        ({upbitAccount.eval_profit_krw > 0 ? "+" : ""}
                        {Number(upbitAccount.eval_profit_krw).toLocaleString("ko-KR")}원 /{" "}
                        {upbitAccount.eval_profit_pct > 0 ? "+" : ""}
                        {upbitAccount.eval_profit_pct}%)
                      </span>
                    )}
                  </span>
                </div>

                <div className="meta-item">
                  <span className="meta-label">주문 가능 금액</span>
                  <span className="meta-value" style={{ fontSize: "18px", color: "#38bdf8" }}>
                    {upbitAccount.success && upbitAccount.orderable_krw !== null
                      ? `${Number(upbitAccount.orderable_krw).toLocaleString("ko-KR")}원`
                      : "-"}
                  </span>
                </div>
              </div>
            </div>

            {/* [Antigravity-Doc] AI 주간 최적 봇 자동 편성 카드 (1주일 주기 TOP 3 봇 추천 및 즉시 재평가 트리거) */}
            <div
              className="card"
              style={{
                marginBottom: "18px",
                background: "linear-gradient(135deg, rgba(30, 27, 75, 0.55) 0%, rgba(15, 23, 42, 0.85) 100%)",
                border: "1px solid rgba(168, 85, 247, 0.35)",
                boxShadow: "0 8px 24px -4px rgba(168, 85, 247, 0.12)",
                borderRadius: "12px",
                padding: "16px 20px",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: isWeeklyBotExpanded ? "14px" : "0" }}>
                <div
                  style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer" }}
                  onClick={() => setIsWeeklyBotExpanded((prev) => !prev)}
                >
                  <span style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc" }}>
                    🤖 AI 주간 봇 자동 추천 & 편성 (매주 일요일 09:00)
                  </span>
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 700,
                      padding: "2px 8px",
                      borderRadius: "10px",
                      background: "rgba(168, 85, 247, 0.2)",
                      color: "#c084fc",
                      border: "1px solid rgba(168, 85, 247, 0.4)",
                    }}
                  >
                    {weeklyBotSelection?.days_remaining !== undefined ? `차기 갱신 D-${weeklyBotSelection.days_remaining}일` : "매주 일요일 09:00"}
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <button
                    className="btn btn-secondary"
                    style={{ fontSize: "11.5px", padding: "4px 10px", borderColor: "rgba(168, 85, 247, 0.4)", color: "#c084fc" }}
                    onClick={triggerWeeklyBotSelection}
                    disabled={weeklyBotLoading}
                  >
                    {weeklyBotLoading ? "AI 평가 중..." : "⚡ 지금 AI 평가 실행"}
                  </button>
                  <button
                    style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: "16px" }}
                    onClick={() => setIsWeeklyBotExpanded((prev) => !prev)}
                  >
                    {isWeeklyBotExpanded ? "▲" : "▼"}
                  </button>
                </div>
              </div>

              {isWeeklyBotExpanded && (
                <div style={{ fontSize: "13px", color: "#e2e8f0" }}>
                  {weeklyBotSelection?.selection?.market_assessment && (
                    <div style={{ marginBottom: "12px", padding: "10px 14px", background: "rgba(15, 23, 42, 0.6)", borderRadius: "8px", border: "1px solid rgba(255, 255, 255, 0.08)" }}>
                      <div style={{ fontSize: "11.5px", fontWeight: 700, color: "#94a3b8", marginBottom: "4px" }}>
                        📊 AI 시장 체제 진단 & 포트폴리오 전략:
                      </div>
                      <div style={{ color: "#cbd5e1", lineHeight: 1.5 }}>
                        {weeklyBotSelection.selection.market_assessment}
                      </div>
                      {weeklyBotSelection.selection.portfolio_strategy && (
                        <div style={{ fontSize: "12px", color: "#a5b4fc", marginTop: "4px" }}>
                          💡 운용 방향: {weeklyBotSelection.selection.portfolio_strategy}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 1, 2, 3위 봇 리스트 */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "10px" }}>
                    {(weeklyBotSelection?.selection?.selected_bots || []).map((b) => (
                      <div
                        key={b.bot_id}
                        style={{
                          padding: "10px 14px",
                          background: "rgba(15, 23, 42, 0.7)",
                          borderRadius: "8px",
                          border: `1px solid ${b.rank === 1 ? "rgba(251, 191, 36, 0.4)" : b.rank === 2 ? "rgba(148, 163, 184, 0.3)" : "rgba(180, 83, 9, 0.3)"}`,
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
                          <span style={{ fontSize: "13px", fontWeight: 800, color: b.rank === 1 ? "#fbbf24" : b.rank === 2 ? "#e2e8f0" : "#d97706" }}>
                            {b.rank === 1 ? "🥇 1위" : b.rank === 2 ? "🥈 2위" : "🥉 3위"} {b.nickname}
                          </span>
                          <span style={{ fontSize: "11px", fontWeight: 700, padding: "2px 6px", borderRadius: "4px", background: "rgba(99, 102, 241, 0.2)", color: "#a5b4fc" }}>
                            비중 {(Number(b.allocation_ratio) * 100).toFixed(0)}%
                          </span>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", marginBottom: "6px" }}>
                          {renderStrategyGroupBadge(b, { showSubType: true, compact: true })}
                          <span style={{ fontSize: "11px", color: "#94a3b8" }}>
                            {b.strategy_type || b.name}
                          </span>
                        </div>
                        <div style={{ fontSize: "11.5px", color: "#cbd5e1", lineHeight: 1.4 }}>
                          {b.reason}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", color: "#64748b", marginTop: "10px" }}>
                    <span>최근 편성 일시: {formatDateTimeKST(weeklyBotSelection?.last_run)}</span>
                    <span>차기 자동 갱신: {weeklyBotSelection?.next_scheduled_run ? `${formatDateTimeKST(weeklyBotSelection.next_scheduled_run)} (매주 일요일 09:00)` : "매주 일요일 09:00"}</span>
                  </div>
                </div>
              )}
            </div>

            {/* [Antigravity-Doc] 듀얼 AI 실시간 시장 분석 & 봇 진단 카드 (로컬 Ollama/Gemini Flash 30분 + Pro 1시간 교차 검증, SSE 스트리밍, 10대 봇 스위치 요약) */}
            <div
              className="card"
              style={{
                marginBottom: "18px",
                background: "linear-gradient(135deg, rgba(30, 41, 59, 0.7) 0%, rgba(15, 23, 42, 0.85) 100%)",
                border: "1px solid rgba(99, 102, 241, 0.3)",
                boxShadow: "0 8px 24px -4px rgba(99, 102, 241, 0.12)",
                borderRadius: "12px",
                padding: isAiBriefingExpanded ? "18px 20px" : "12px 18px",
                transition: "all 0.25s ease-in-out",
              }}
            >
              {/* 상단 헤더: 타이틀 + 뱃지 + 간략정보 + 액션 버튼 */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "12px",
                  borderBottom: isAiBriefingExpanded ? "1px solid rgba(255, 255, 255, 0.08)" : "none",
                  paddingBottom: isAiBriefingExpanded ? "12px" : "0",
                  marginBottom: isAiBriefingExpanded ? "14px" : "0",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: "32px",
                      height: "32px",
                      borderRadius: "8px",
                      background: "linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)",
                      fontSize: "16px",
                      cursor: "pointer",
                    }}
                    onClick={() => setIsAiBriefingExpanded((prev) => !prev)}
                    title={isAiBriefingExpanded ? "분석 영역 접기" : "분석 영역 펼치기"}
                  >
                    🤖
                  </div>
                  <div
                    style={{ cursor: "pointer" }}
                    onClick={() => setIsAiBriefingExpanded((prev) => !prev)}
                    title={isAiBriefingExpanded ? "분석 영역 접기" : "분석 영역 펼치기"}
                  >
                    <span style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc" }}>
                      AI 실시간 시장 분석 & 봇 진단
                    </span>
                    {(() => {
                      const engineMeta = getShortTermAiEngineMeta(aiBriefing?.latest, streamingMeta, effectiveRegimeFilter);
                      return (
                        <span
                          style={{
                            marginLeft: "8px",
                            fontSize: "11px",
                            fontWeight: 700,
                            padding: "2px 8px",
                            borderRadius: "12px",
                            background: engineMeta.bg,
                            color: engineMeta.color,
                            border: `1px solid ${engineMeta.border}`,
                          }}
                          title={engineMeta.tooltip}
                        >
                          {engineMeta.badgeText}
                        </span>
                      );
                    })()}
                    <span
                      style={{
                        marginLeft: "6px",
                        fontSize: "11px",
                        fontWeight: 600,
                        padding: "2px 8px",
                        borderRadius: "12px",
                        background: "rgba(99, 102, 241, 0.2)",
                        color: "#a5b4fc",
                        border: "1px solid rgba(99, 102, 241, 0.4)",
                      }}
                      title="30분 단위 로컬 Ollama(qwen3-news)/Gemini Flash 단기 분석과 1시간 단위 Gemini Pro 심층 퀀트 분석 듀얼 엔진"
                    >
                      ⚡ 30m 단기 & Pro(1h) 듀얼 엔진
                    </span>
                    <span
                      style={{
                        marginLeft: "6px",
                        fontSize: "11px",
                        fontWeight: 600,
                        padding: "2px 8px",
                        borderRadius: "12px",
                        background: "rgba(56, 189, 248, 0.15)",
                        color: "#38bdf8",
                        border: "1px solid rgba(56, 189, 248, 0.35)",
                      }}
                      title={
                        geminiQuota?.next_scheduled_at
                          ? `Flash 30분 및 Pro 1시간 자동 교차 검증 (다음 자동 분석: ${geminiQuota.next_scheduled_at})`
                          : "Flash 30분 / Pro 1시간 주기 자동 교차 검증"
                      }
                    >
                      ⏰ Flash 30분 · Pro 1시간 자동 교차 검증
                    </span>
                  </div>
                  {aiBriefing?.latest && (
                    <span style={{ fontSize: "12px", color: "#94a3b8" }}>
                      (분석 시각: {aiBriefing.latest.created_at} ·{" "}
                      {aiBriefing?.last_trigger_type === "AUTO" ? "자동 분석" : "수동 분석"}
                      {aiBriefing.latest.model ? ` · 모델: ${aiBriefing.latest.model}` : ""})
                    </span>
                  )}
                  {/* 접혀있을 때 듀얼 AI 교차검증 간략 요약 뱃지 표시 */}
                  {!isAiBriefingExpanded && (aiBriefing?.latest || effectiveRegimeFilter) && (
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginLeft: "4px" }}>
                      {(() => {
                        const rf = effectiveRegimeFilter;
                        if (rf) {
                          const isBlocked = Boolean(rf.final_risk_alert) || Number(rf.final_position_multiplier) === 0;
                          const isReduced = !isBlocked && Number(rf.final_position_multiplier) <= 0.5;
                          const multPct = isBlocked ? 0 : Math.round(Number(rf.final_position_multiplier ?? 1) * 100);
                          const regimeMeta = getMarketRegimeMeta(rf.market_regime || aiBriefing?.latest?.regime_status);
                          const blacklist = parseRegimeBlacklist(rf);
                          return (
                            <>
                              <span
                                style={{
                                  fontSize: "11px",
                                  fontWeight: 700,
                                  padding: "2px 7px",
                                  borderRadius: "6px",
                                  background: regimeMeta.bg,
                                  color: regimeMeta.color,
                                  border: `1px solid ${regimeMeta.border}`,
                                }}
                                title={`현재 시장 체제: ${regimeMeta.label}`}
                              >
                                📊 체제: {regimeMeta.code}
                              </span>
                                <span
                                  style={{
                                    fontSize: "11px",
                                    fontWeight: 700,
                                    padding: "2px 6px",
                                    borderRadius: "6px",
                                    background: "rgba(56, 189, 248, 0.15)",
                                    color: "#38bdf8",
                                    border: "1px solid rgba(56, 189, 248, 0.35)",
                                  }}
                                  title={`Flash 30분 단기 분석 (${rf.flash_model || (ollamaStatus?.enabled && ollamaStatus?.reachable ? ollamaStatus?.model || "qwen3-news" : "Gemini Flash")}): ${rf.flash_recommended_action} (점수: ${(Number(rf.flash_sentiment_score) || 0).toFixed(2)})`}
                                >
                                  ⚡ Flash: {rf.flash_recommended_action || "NORMAL"}{rf.flash_model ? ` (${rf.flash_model})` : ""}
                                </span>
                                <span
                                  style={{
                                    fontSize: "11px",
                                    fontWeight: 700,
                                    padding: "2px 6px",
                                    borderRadius: "6px",
                                    background: "rgba(168, 85, 247, 0.15)",
                                    color: "#c084fc",
                                    border: "1px solid rgba(168, 85, 247, 0.35)",
                                  }}
                                  title={`Pro 1시간 심층 퀀트 분석 (${rf.pro_model || "Gemini Pro"}): ${rf.pro_recommended_action} (점수: ${(Number(rf.pro_sentiment_score) || 0).toFixed(2)})`}
                                >
                                  🧠 Pro: {rf.pro_recommended_action || "NORMAL"}{rf.pro_model ? ` (${rf.pro_model})` : ""}
                                </span>
                              <span
                                style={{
                                  fontSize: "11px",
                                  fontWeight: 700,
                                  padding: "2px 8px",
                                  borderRadius: "6px",
                                  background: isBlocked
                                    ? "rgba(239, 68, 68, 0.2)"
                                    : isReduced
                                    ? "rgba(234, 179, 8, 0.2)"
                                    : "rgba(34, 197, 94, 0.2)",
                                  color: isBlocked ? "#f87171" : isReduced ? "#facc15" : "#4ade80",
                                  border: `1px solid ${
                                    isBlocked
                                      ? "rgba(239, 68, 68, 0.4)"
                                      : isReduced
                                      ? "rgba(234, 179, 8, 0.4)"
                                      : "rgba(34, 197, 94, 0.4)"
                                  }`,
                                }}
                                title={`듀얼 AI 교차검증 결론: ${rf.reason || ""}`}
                              >
                                {isBlocked
                                  ? "🛡️ 최종 비중: 0% (신규매수 차단)"
                                  : `🛡️ 최종 비중: ${multPct}%`}
                              </span>
                              <span
                                style={{
                                  fontSize: "11px",
                                  fontWeight: 700,
                                  padding: "2px 7px",
                                  borderRadius: "6px",
                                  background: blacklist.length > 0 ? "rgba(239, 68, 68, 0.18)" : "rgba(100, 116, 139, 0.18)",
                                  color: blacklist.length > 0 ? "#fca5a5" : "#94a3b8",
                                  border: `1px solid ${blacklist.length > 0 ? "rgba(239, 68, 68, 0.4)" : "rgba(100, 116, 139, 0.35)"}`,
                                }}
                                title={blacklist.length > 0 ? `진입 금지 코인: ${blacklist.join(", ")}` : "블랙리스트 진입 제한 종목 없음"}
                              >
                                ⛔ 블랙리스트: {blacklist.length > 0 ? blacklist.join(", ") : "없음"}
                              </span>
                            </>
                          );
                        }
                        if (!aiBriefing?.latest) return null;
                        return (
                          <span
                            style={{
                              fontSize: "11px",
                              fontWeight: 700,
                              padding: "2px 8px",
                              borderRadius: "6px",
                              background:
                                aiBriefing.latest.regime_status === "HOLD_CASH"
                                  ? "rgba(239, 68, 68, 0.2)"
                                  : "rgba(34, 197, 94, 0.2)",
                              color:
                                aiBriefing.latest.regime_status === "HOLD_CASH" ? "#f87171" : "#4ade80",
                              border: `1px solid ${
                                aiBriefing.latest.regime_status === "HOLD_CASH"
                                  ? "rgba(239, 68, 68, 0.4)"
                                  : "rgba(34, 197, 94, 0.4)"
                              }`,
                            }}
                          >
                            {aiBriefing.latest.regime_status === "HOLD_CASH" ? "🔴 신규매수차단" : "🟢 정상거래 허용"}
                          </span>
                        );
                      })()}
                      {aiBriefing?.latest?.btc_price && (
                        <span style={{ fontSize: "12px", color: "#cbd5e1" }}>
                          BTC {Number(aiBriefing.latest.btc_price).toLocaleString("ko-KR")}원
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="ai-briefing-action-btns">
                  <span
                    style={{
                      fontSize: "11.5px",
                      fontWeight: 700,
                      padding: "5px 10px",
                      borderRadius: "8px",
                      background:
                        ollamaStatus?.enabled && ollamaStatus?.reachable
                          ? "rgba(16, 185, 129, 0.16)"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 0
                          ? "rgba(239, 68, 68, 0.18)"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 3
                          ? "rgba(234, 179, 8, 0.18)"
                          : "rgba(16, 185, 129, 0.16)",
                      color:
                        ollamaStatus?.enabled && ollamaStatus?.reachable
                          ? "#34d399"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 0
                          ? "#f87171"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 3
                          ? "#facc15"
                          : "#34d399",
                      border: `1px solid ${
                        ollamaStatus?.enabled && ollamaStatus?.reachable
                          ? "rgba(16, 185, 129, 0.35)"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 0
                          ? "rgba(239, 68, 68, 0.4)"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 3
                          ? "rgba(234, 179, 8, 0.4)"
                          : "rgba(16, 185, 129, 0.35)"
                      }`,
                    }}
                    title={`일일 Gemini 무료 한도 총 ${geminiQuota?.daily_total_limit ?? 50}건 중 자동 분석 예약(${geminiQuota?.auto_reserved_count ?? 6}건)을 제외한 수동 호출 잔여 건수`}
                  >
                    {ollamaStatus?.enabled && ollamaStatus?.reachable
                      ? `로컬 Ollama 무제한 (Gemini 백업 ${geminiQuota?.remaining_calls ?? 30}건)`
                      : `무료 API 잔여: ${geminiQuota?.remaining_calls ?? 30}/${geminiQuota?.manual_limit ?? 30}건 (자동예약 ${geminiQuota?.auto_reserved_count ?? 6}건 제외)`}
                  </span>

                  <button
                    type="button"
                    className="btn"
                    style={{
                      background: "linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)",
                      color: "#fff",
                      border: "none",
                      padding: "6px 14px",
                      fontSize: "12.5px",
                      fontWeight: 600,
                      borderRadius: "8px",
                      cursor: aiLoading || isStreaming ? "not-allowed" : "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      boxShadow: "0 4px 12px rgba(99, 102, 241, 0.3)",
                      opacity: aiLoading || isStreaming ? 0.75 : 1,
                    }}
                    onClick={triggerAiAnalysis}
                    disabled={aiLoading || isStreaming}
                  >
                    {isStreaming ? (
                      <>
                        <span className="spinner" style={{ width: "13px", height: "13px" }} />
                        실시간 스트리밍 중...
                      </>
                    ) : aiLoading ? (
                      <>
                        <span className="spinner" style={{ width: "13px", height: "13px" }} />
                        {ollamaStatus?.enabled && ollamaStatus?.reachable ? "로컬 Ollama 연결 중..." : "Gemini 연결 중..."}
                      </>
                    ) : (
                      <>
                        ⚡ AI 시황 분석 요청 (
                        {ollamaStatus?.enabled && ollamaStatus?.reachable
                          ? "로컬 Ollama"
                          : `${geminiQuota?.remaining_calls ?? 30}건 남음`}
                        )
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{
                      padding: "6px 12px",
                      fontSize: "12px",
                      background: "rgba(51, 65, 85, 0.6)",
                      border: "1px solid rgba(148, 163, 184, 0.2)",
                    }}
                    onClick={() => {
                      setShowAiKeyConfig((prev) => {
                        const next = !prev;
                        if (next) setIsAiBriefingExpanded(true);
                        return next;
                      });
                    }}
                  >
                    ⚙️ {aiBriefing?.has_key ? "API 키 설정됨" : "API 키 등록"}
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{
                      padding: "6px 12px",
                      fontSize: "12.5px",
                      fontWeight: 600,
                      background: isAiBriefingExpanded
                        ? "rgba(99, 102, 241, 0.25)"
                        : "rgba(51, 65, 85, 0.7)",
                      color: isAiBriefingExpanded ? "#c7d2fe" : "#f1f5f9",
                      border: isAiBriefingExpanded
                        ? "1px solid rgba(129, 140, 248, 0.5)"
                        : "1px solid rgba(148, 163, 184, 0.3)",
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                      cursor: "pointer",
                    }}
                    onClick={() => setIsAiBriefingExpanded((prev) => !prev)}
                    title={isAiBriefingExpanded ? "분석 영역 접기" : "분석 영역 펼치기"}
                  >
                    {isAiBriefingExpanded ? "▲ 분석 접기" : "▼ 분석 펼치기"}
                  </button>
                </div>
              </div>

              {/* 분석 영역 본문 (접힘/펼침 제어) */}
              {isAiBriefingExpanded && (
                <div>
                  {/* API 키 설정 패널 (접힘/펼침) */}
                  {showAiKeyConfig && (
                    <div
                      style={{
                        background: "rgba(15, 23, 42, 0.6)",
                        border: "1px solid rgba(148, 163, 184, 0.15)",
                        borderRadius: "8px",
                        padding: "14px 16px",
                        marginBottom: "14px",
                      }}
                    >
                      <div style={{ fontSize: "13px", fontWeight: 600, color: "#f8fafc", marginBottom: "6px" }}>
                        Google Gemini API 키 설정 (Method A)
                      </div>
                      <div style={{ fontSize: "12px", color: "#94a3b8", marginBottom: "10px", lineHeight: "1.5" }}>
                        Google AI Studio에서 발급받으신 Gemini API 키를 입력하세요. 저장을 누르시면 프로젝트 내{" "}
                        <code style={{ color: "#38bdf8" }}>config/upbit_config.json</code>의{" "}
                        <code style={{ color: "#38bdf8" }}>gemini_api_key</code> 항목에 안전하게 저장됩니다.
                        {aiBriefing?.has_key && (
                          <span style={{ color: "#4ade80", marginLeft: "6px", fontWeight: 600 }}>
                            (현재 등록된 키: {aiBriefing.masked_key})
                          </span>
                        )}
                      </div>
                      <div style={{ display: "flex", gap: "8px", maxWidth: "600px" }}>
                        <input
                          type="password"
                          placeholder="AIzaSy로 시작하는 Gemini API Key 입력..."
                          value={aiKeyInput}
                          onChange={(e) => setAiKeyInput(e.target.value)}
                          style={{
                            flex: 1,
                            padding: "7px 12px",
                            fontSize: "13px",
                            background: "#0f172a",
                            border: "1px solid rgba(148, 163, 184, 0.3)",
                            borderRadius: "6px",
                            color: "#fff",
                          }}
                        />
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ padding: "7px 16px", fontSize: "13px" }}
                          onClick={handleSaveAiKey}
                        >
                          저장
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ padding: "7px 12px", fontSize: "13px" }}
                          onClick={() => setShowAiKeyConfig(false)}
                        >
                          닫기
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 에러 메시지 알림 */}
                  {aiError && (
                    <div
                      style={{
                        fontSize: "12.5px",
                        color: "#f87171",
                        background: "rgba(239, 68, 68, 0.12)",
                        border: "1px solid rgba(239, 68, 68, 0.3)",
                        borderRadius: "8px",
                        padding: "10px 14px",
                        marginBottom: "14px",
                        lineHeight: "1.5",
                      }}
                    >
                      ⚠️ {aiError}
                    </div>
                  )}

                  {/* Gemini 무료 API 호출 잔여 건수 & 듀얼 AI(Flash 30분 / Pro 1시간) 자동 분석 스케줄 안내 바 */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "8px",
                      fontSize: "12px",
                      color: "#cbd5e1",
                      background: "rgba(15, 23, 42, 0.55)",
                      border: "1px solid rgba(99, 102, 241, 0.25)",
                      borderRadius: "8px",
                      padding: "8px 14px",
                      marginBottom: "14px",
                    }}
                  >
                    <div>
                      📊{" "}
                      <strong style={{ color: "#38bdf8" }}>
                        {geminiQuotaNotice ||
                          `금일 자동 분석 예약(${geminiQuota?.auto_reserved_count ?? 6}건) 제외 남은 무료 API 호출 건수: ${geminiQuota?.remaining_calls ?? 30}건 / ${geminiQuota?.manual_limit ?? 30}건`}
                      </strong>
                    </div>
                    <div style={{ color: "#94a3b8", fontSize: "11.5px" }}>
                      Flash 30분(단기 감지) · Pro 1시간(심층 퀀트) 자동 교차 검증 실행
                      {geminiQuota?.next_scheduled_at ? ` (다음 예약: ${geminiQuota.next_scheduled_at})` : ""}
                    </div>
                  </div>

                  {/* 아직 API 키가 없고 분석 기록도 없을 때의 안내 */}
                  {!aiBriefing?.has_key && !(ollamaStatus?.enabled && ollamaStatus?.reachable) && !aiBriefing?.latest && !aiLoading && !isStreaming && (
                    <div
                      style={{
                        padding: "20px",
                        textAlign: "center",
                        background: "rgba(15, 23, 42, 0.4)",
                        borderRadius: "8px",
                        border: "1px dashed rgba(99, 102, 241, 0.3)",
                      }}
                    >
                      <div style={{ fontSize: "24px", marginBottom: "8px" }}>💡</div>
                      <div style={{ fontSize: "14px", fontWeight: 600, color: "#f8fafc", marginBottom: "4px" }}>
                        Gemini API 키를 등록하고 AI 마켓 브리핑을 시작하세요
                      </div>
                      <div style={{ fontSize: "12.5px", color: "#94a3b8", maxWidth: "600px", margin: "0 auto 14px", lineHeight: "1.5" }}>
                        비트코인 일봉 20MA, 4시간 60MA 수급 현황과 3개 자동매매 봇들의 진입/대기 이유를 Gemini 3.5 Flash가 실시간으로 분석해 드립니다.
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: "6px 16px", fontSize: "13px" }}
                        onClick={() => setShowAiKeyConfig(true)}
                      >
                        Gemini API 키 등록하기
                      </button>
                    </div>
                  )}

                  {/* 로딩 인디케이터 (스트리밍 시작 전 연결 단계) */}
                  {aiLoading && (
                    <div
                      style={{
                        padding: "28px 20px",
                        textAlign: "center",
                        background: "rgba(15, 23, 42, 0.4)",
                        borderRadius: "8px",
                      }}
                    >
                      <div style={{ fontSize: "14px", fontWeight: 600, color: "#f8fafc", marginBottom: "6px" }}>
                        ⚡ 업비트 실시간 호가 & 봇 지표 취합 및 Gemini 연결 중...
                      </div>
                      <div style={{ fontSize: "12px", color: "#94a3b8" }}>
                        비트코인 이평선 이격도, 변동성 지표, 실전 담당 봇 포지션을 취합하여 맞춤형 스트리밍 브리핑을 준비하고 있습니다.
                      </div>
                    </div>
                  )}

                  {/* 분석 결과 리포트 표시 (스트리밍 작성 중이거나, 완료된 브리핑이 있을 때) */}
                  {(isStreaming || (!aiLoading && (aiBriefing?.latest || effectiveRegimeFilter))) && (
                    <div>
                      {/* 주요 지표 요약 바 & 듀얼 AI 교차 검증 매트릭스 */}
                      {(() => {
                        const currentMeta = isStreaming && streamingMeta ? streamingMeta : aiBriefing?.latest;
                        const rf = effectiveRegimeFilter;
                        if (!currentMeta && !rf) return null;
                        const regimeMeta = getMarketRegimeMeta(rf?.market_regime || currentMeta?.regime_status);
                        const blacklist = parseRegimeBlacklist(rf);
                        const overridesMap = parseRegimeBotOverrides(rf);
                        const finalMultPct = rf
                          ? (Boolean(rf.final_risk_alert) || Number(rf.final_position_multiplier) === 0
                              ? 0
                              : Math.round(Number(rf.final_position_multiplier ?? 1) * 100))
                          : 100;
                        const liveBotIdSet = new Set(
                          (bots || []).filter((b) => Number(b.is_selected_for_live) === 1).map((b) => b.bot_id)
                        );
                        return (
                          <div>
                            {/* 1. 기본 시장 지표 요약 바 */}
                            {currentMeta && (
                              <div
                                style={{
                                  display: "flex",
                                  flexWrap: "wrap",
                                  gap: "12px",
                                  marginBottom: "10px",
                                  padding: "10px 14px",
                                  background: "rgba(15, 23, 42, 0.5)",
                                  borderRadius: "8px",
                                  border: "1px solid rgba(255, 255, 255, 0.05)",
                                  alignItems: "center",
                                }}
                              >
                                <div style={{ fontSize: "12.5px", color: "#94a3b8" }}>
                                  🪙 <strong style={{ color: "#f8fafc" }}>BTC 현재가:</strong>{" "}
                                  {currentMeta.btc_price ? Number(currentMeta.btc_price).toLocaleString("ko-KR") + "원" : "-"}
                                </div>
                                <div style={{ fontSize: "12.5px", color: "#94a3b8" }}>
                                  📈 <strong style={{ color: "#f8fafc" }}>일봉 20MA:</strong>{" "}
                                  {currentMeta.btc_daily_20ma ? Math.floor(Number(currentMeta.btc_daily_20ma)).toLocaleString("ko-KR") + "원" : "-"}
                                </div>
                                <div style={{ fontSize: "12.5px", color: "#94a3b8" }}>
                                  ⏱️ <strong style={{ color: "#f8fafc" }}>4시간 60MA:</strong>{" "}
                                  {currentMeta.btc_4h_60ma ? Math.floor(Number(currentMeta.btc_4h_60ma)).toLocaleString("ko-KR") + "원" : "-"}
                                </div>
                                <div style={{ fontSize: "12.5px" }}>
                                  {currentMeta.regime_status === "HOLD_CASH" ? (
                                    <span style={{ color: "#f87171", fontWeight: 700 }}>🔴 기술 체제: 신규매수차단 (현금보유)</span>
                                  ) : (
                                    <span style={{ color: "#4ade80", fontWeight: 700 }}>🟢 기술 체제: 정상거래 허용 (상승추세)</span>
                                  )}
                                </div>
                                {currentMeta.model && (
                                  <div style={{ fontSize: "12px", color: "#a5b4fc", fontWeight: 600 }}>
                                    🤖 분석 모델:{" "}
                                    <code style={{ color: "#e0e7ff" }}>
                                      {currentMeta.provider === "ollama" ? "로컬 Ollama · " : ""}
                                      {currentMeta.model}
                                    </code>
                                  </div>
                                )}
                                {isStreaming && (
                                  <div style={{ fontSize: "12px", color: "#38bdf8", marginLeft: "auto", display: "flex", alignItems: "center", gap: "6px" }}>
                                    <span className="spinner" style={{ width: "12px", height: "12px" }} />
                                    한 자씩 실시간 타이핑 중...
                                  </div>
                                )}
                              </div>
                            )}

                            {/* 2. 듀얼 AI 엔진 (30분 Flash & 1시간 Pro) 교차 검증 매트릭스 카드 */}
                            {rf && (() => {
                              const flashMeta = getShortTermAiEngineMeta(aiBriefing?.latest, streamingMeta, rf);
                              const flashTitle =
                                flashMeta.provider === "ollama"
                                  ? `🟢 로컬 Ollama (${flashMeta.model} · 30분)`
                                  : flashMeta.provider === "fallback"
                                  ? `🟠 BTC 20MA Fallback (${flashMeta.model} · 30분)`
                                  : `🟡 Gemini Flash (${flashMeta.model} · 30분)`;
                              const flashColor =
                                flashMeta.provider === "ollama"
                                  ? "#34d399"
                                  : flashMeta.provider === "fallback"
                                  ? "#fb923c"
                                  : "#facc15";
                              return (
                              <div
                                style={{
                                  display: "grid",
                                  gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                                  gap: "10px",
                                  marginBottom: "14px",
                                  padding: "12px 14px",
                                  background: "linear-gradient(135deg, rgba(30, 27, 75, 0.45) 0%, rgba(15, 23, 42, 0.7) 100%)",
                                  borderRadius: "8px",
                                  border: "1px solid rgba(99, 102, 241, 0.28)",
                                }}
                              >
                                {/* Flash 30분 단기 분석 */}
                                <div style={{ padding: "8px 12px", background: "rgba(15, 23, 42, 0.6)", borderRadius: "6px", border: "1px solid rgba(56, 189, 248, 0.25)" }}>
                                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", gap: "6px" }}>
                                    <span style={{ fontSize: "12px", fontWeight: 700, color: flashColor }}>
                                      {flashTitle}
                                    </span>
                                    <span
                                      style={{
                                        fontSize: "11px",
                                        fontWeight: 700,
                                        padding: "2px 7px",
                                        borderRadius: "4px",
                                        background: rf.flash_recommended_action === "NORMAL" ? "rgba(34, 197, 94, 0.2)" : "rgba(239, 68, 68, 0.2)",
                                        color: rf.flash_recommended_action === "NORMAL" ? "#4ade80" : "#f87171",
                                        border: `1px solid ${rf.flash_recommended_action === "NORMAL" ? "rgba(34, 197, 94, 0.4)" : "rgba(239, 68, 68, 0.4)"}`,
                                      }}
                                    >
                                      {rf.flash_recommended_action || "NORMAL"}
                                    </span>
                                  </div>
                                  <div style={{ fontSize: "11.5px", color: "#cbd5e1" }}>
                                    단기 투심 점수:{" "}
                                    <strong style={{ color: (Number(rf.flash_sentiment_score) || 0) >= 0 ? "#4ade80" : "#f87171" }}>
                                      {(Number(rf.flash_sentiment_score) || 0) > 0 ? "+" : ""}{(Number(rf.flash_sentiment_score) || 0).toFixed(2)}
                                    </strong>
                                  </div>
                                  <div style={{ fontSize: "11px", color: "#94a3b8", marginTop: "3px" }}>
                                    분석 모델: <strong style={{ color: "#e2e8f0" }}>{flashMeta.model}</strong> · 최근 갱신: {formatDateTimeKST(rf.flash_updated_at)}
                                  </div>
                                </div>

                                {/* Pro 1시간 심층 퀀트 분석 */}
                                <div style={{ padding: "8px 12px", background: "rgba(15, 23, 42, 0.6)", borderRadius: "6px", border: "1px solid rgba(168, 85, 247, 0.25)" }}>
                                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                                    <span style={{ fontSize: "12px", fontWeight: 700, color: "#c084fc" }}>
                                      🧠 Gemini Pro ({rf.pro_model || "1시간 심층"})
                                    </span>
                                    <span
                                      style={{
                                        fontSize: "11px",
                                        fontWeight: 700,
                                        padding: "2px 7px",
                                        borderRadius: "4px",
                                        background: rf.pro_recommended_action === "NORMAL" ? "rgba(34, 197, 94, 0.2)" : "rgba(239, 68, 68, 0.2)",
                                        color: rf.pro_recommended_action === "NORMAL" ? "#4ade80" : "#f87171",
                                        border: `1px solid ${rf.pro_recommended_action === "NORMAL" ? "rgba(34, 197, 94, 0.4)" : "rgba(239, 68, 68, 0.4)"}`,
                                      }}
                                    >
                                      {rf.pro_recommended_action || "NORMAL"}
                                    </span>
                                  </div>
                                  <div style={{ fontSize: "11.5px", color: "#cbd5e1" }}>
                                    거시 체제 점수:{" "}
                                    <strong style={{ color: (Number(rf.pro_sentiment_score) || 0) >= 0 ? "#4ade80" : "#f87171" }}>
                                      {(Number(rf.pro_sentiment_score) || 0) > 0 ? "+" : ""}{(Number(rf.pro_sentiment_score) || 0).toFixed(2)}
                                    </strong>
                                  </div>
                                  <div style={{ fontSize: "11px", color: "#94a3b8", marginTop: "3px" }}>
                                    {rf.pro_model ? <>분석 모델: <strong style={{ color: "#e2e8f0" }}>{rf.pro_model}</strong> · </> : null}최근 갱신: {formatDateTimeKST(rf.pro_updated_at)}
                                  </div>
                                </div>

                                {/* 교차 검증 최종 종합 판정 */}
                                <div style={{ padding: "8px 12px", background: "rgba(15, 23, 42, 0.6)", borderRadius: "6px", border: "1px solid rgba(99, 102, 241, 0.35)" }}>
                                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                                    <span style={{ fontSize: "12px", fontWeight: 700, color: "#a5b4fc" }}>🛡️ 다중 모델 교차검증 결론</span>
                                    <span
                                      style={{
                                        fontSize: "11px",
                                        fontWeight: 700,
                                        padding: "2px 7px",
                                        borderRadius: "4px",
                                        background:
                                          rf.final_risk_alert || Number(rf.final_position_multiplier) === 0
                                            ? "rgba(239, 68, 68, 0.2)"
                                            : Number(rf.final_position_multiplier) <= 0.5
                                            ? "rgba(234, 179, 8, 0.2)"
                                            : "rgba(34, 197, 94, 0.2)",
                                        color:
                                          rf.final_risk_alert || Number(rf.final_position_multiplier) === 0
                                            ? "#f87171"
                                            : Number(rf.final_position_multiplier) <= 0.5
                                            ? "#facc15"
                                            : "#4ade80",
                                        border: `1px solid ${
                                          rf.final_risk_alert || Number(rf.final_position_multiplier) === 0
                                            ? "rgba(239, 68, 68, 0.4)"
                                            : Number(rf.final_position_multiplier) <= 0.5
                                            ? "rgba(234, 179, 8, 0.4)"
                                            : "rgba(34, 197, 94, 0.4)"
                                        }`,
                                      }}
                                    >
                                      {rf.final_risk_alert || Number(rf.final_position_multiplier) === 0
                                        ? "신규 매수 전면 차단 (0%)"
                                        : Number(rf.final_position_multiplier) <= 0.5
                                        ? `비중 ${finalMultPct}% 축소 운용`
                                        : `비중 ${finalMultPct}% 정상 진입 허용`}
                                    </span>
                                  </div>
                                  <div style={{ fontSize: "11px", color: "#cbd5e1", lineHeight: "1.4" }} title={rf.reason || ""}>
                                    {rf.reason ? (rf.reason.length > 72 ? rf.reason.slice(0, 72) + "..." : rf.reason) : "보수적 리스크 우선 원칙 및 단기 쇼크 방어 적용"}
                                  </div>
                                </div>

                                {/* 현재 시장 체제 / 최종 투입 비중 / 블랙리스트 / 10대 봇 스위치 요약 */}
                                <div
                                  style={{
                                    gridColumn: "1 / -1",
                                    padding: "10px 12px",
                                    background: "rgba(15, 23, 42, 0.72)",
                                    borderRadius: "6px",
                                    border: "1px solid rgba(148, 163, 184, 0.2)",
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: "8px",
                                  }}
                                >
                                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px", fontSize: "12px" }}>
                                    <span
                                      style={{
                                        padding: "3px 9px",
                                        borderRadius: "6px",
                                        fontWeight: 700,
                                        background: regimeMeta.bg,
                                        color: regimeMeta.color,
                                        border: `1px solid ${regimeMeta.border}`,
                                      }}
                                    >
                                      📊 현재 시장 체제: {regimeMeta.label}
                                    </span>
                                    <span
                                      style={{
                                        padding: "3px 9px",
                                        borderRadius: "6px",
                                        fontWeight: 700,
                                        background: finalMultPct === 0 ? "rgba(239, 68, 68, 0.18)" : finalMultPct <= 50 ? "rgba(234, 179, 8, 0.18)" : "rgba(34, 197, 94, 0.18)",
                                        color: finalMultPct === 0 ? "#fca5a5" : finalMultPct <= 50 ? "#fde047" : "#4ade80",
                                        border: `1px solid ${finalMultPct === 0 ? "rgba(239, 68, 68, 0.4)" : finalMultPct <= 50 ? "rgba(234, 179, 8, 0.4)" : "rgba(34, 197, 94, 0.4)"}`,
                                      }}
                                    >
                                      ⚖️ 최종 투입 비중: {finalMultPct}%
                                    </span>
                                    <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                      <span style={{ color: "#94a3b8", fontWeight: 700 }}>⛔ 블랙리스트 코인:</span>
                                      {blacklist.length === 0 ? (
                                        <span
                                          style={{
                                            padding: "2px 8px",
                                            borderRadius: "6px",
                                            background: "rgba(100, 116, 139, 0.18)",
                                            color: "#cbd5e1",
                                            fontSize: "11.5px",
                                            fontWeight: 600,
                                          }}
                                        >
                                          없음 (전체 대상 허용)
                                        </span>
                                      ) : (
                                        blacklist.map((ticker) => (
                                          <span
                                            key={ticker}
                                            style={{
                                              padding: "2px 8px",
                                              borderRadius: "6px",
                                              background: "rgba(239, 68, 68, 0.22)",
                                              color: "#fca5a5",
                                              border: "1px solid rgba(239, 68, 68, 0.45)",
                                              fontSize: "11.5px",
                                              fontWeight: 700,
                                            }}
                                          >
                                            {ticker}
                                          </span>
                                        ))
                                      )}
                                    </div>
                                  </div>

                                  <div style={{ display: "flex", flexDirection: "column", gap: "6px", paddingTop: "6px", borderTop: "1px solid rgba(255, 255, 255, 0.06)" }}>
                                    <span style={{ fontSize: "11px", color: "#94a3b8", fontWeight: 700 }}>
                                      🤖 10대 봇 전략군별 AI 게이트웨이(bot_overrides):
                                    </span>
                                    {STRATEGY_GROUP_ORDER_UI.map((groupCode) => {
                                      const gMeta = STRATEGY_GROUP_META_UI[groupCode];
                                      const groupBotIds = ALL_BOT_IDS_UI.filter(
                                        (bid) => getBotStrategyMeta(bid).groupCode === groupCode
                                      );
                                      return (
                                        <div key={groupCode} style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                          <span
                                            style={{
                                              fontSize: "10.5px",
                                              fontWeight: 700,
                                              padding: "2px 7px",
                                              borderRadius: "5px",
                                              background: gMeta.bg,
                                              color: gMeta.color,
                                              border: `1px solid ${gMeta.border}`,
                                              minWidth: "130px",
                                              textAlign: "center",
                                            }}
                                            title={gMeta.detailDesc}
                                          >
                                            {gMeta.icon} {gMeta.group}
                                          </span>
                                          {groupBotIds.map((bid) => {
                                            const st = overridesMap[bid] || "ALLOW";
                                            const isBlk = st === "BLOCK" || finalMultPct === 0 || Boolean(rf.final_risk_alert);
                                            const isLive = liveBotIdSet.has(bid);
                                            const bMeta = getBotStrategyMeta(bid);
                                            return (
                                              <span
                                                key={bid}
                                                style={{
                                                  fontSize: "10.5px",
                                                  fontWeight: 700,
                                                  padding: "2px 7px",
                                                  borderRadius: "5px",
                                                  background: isBlk ? "rgba(234, 179, 8, 0.16)" : "rgba(34, 197, 94, 0.16)",
                                                  color: isBlk ? "#fde047" : "#4ade80",
                                                  border: isLive
                                                    ? `1.5px solid ${isBlk ? "#f59e0b" : "#3b82f6"}`
                                                    : `1px solid ${isBlk ? "rgba(234, 179, 8, 0.35)" : "rgba(34, 197, 94, 0.35)"}`,
                                                }}
                                                title={`${bid} (${BOT_SHORT_LABELS_UI[bid]} · ${bMeta.group} / ${bMeta.subType}): ${isBlk ? "BLOCK (신규매수 보류 · 보유분 정상 감시)" : "ALLOW (신규매수 허용)"}${isLive ? " [현재 실전 선택 봇]" : ""}`}
                                              >
                                                {isLive ? "★" : ""}
                                                {bid} {BOT_SHORT_LABELS_UI[bid]} · {isBlk ? "BLOCK" : "ALLOW"}
                                              </span>
                                            );
                                          })}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              </div>
                              );
                            })()}
                          </div>
                        );
                      })()}

                      {/* 마크다운 텍스트 뷰어 */}
                      <div
                        style={{
                          background: "rgba(15, 23, 42, 0.4)",
                          borderRadius: "8px",
                          padding: "16px 20px",
                          border: "1px solid rgba(255, 255, 255, 0.04)",
                        }}
                      >
                        <MarkdownViewer
                          content={isStreaming ? streamingText : aiBriefing?.latest?.briefing_text}
                          isStreaming={isStreaming}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* [Antigravity-Doc] 실전 담당 봇(1~3개) 선택 탭, AI 게이트웨이 ALLOW/BLOCK 배지 및 봇 시작/중단 제어 패널 */}
            {(() => {
              const matched = bots.filter((b) => Number(b.is_selected_for_live) === 1 || selectedLiveBotIds.includes(b.bot_id));
              const liveBots = matched.length > 0 ? matched : bots.slice(0, 3);
              if (liveBots.length === 0) {
                return (
                  <div
                    className="card"
                    style={{
                      padding: "16px 20px",
                      marginBottom: "16px",
                      background: "rgba(239, 68, 68, 0.1)",
                      border: "1px dashed rgba(239, 68, 68, 0.4)",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "10px",
                    }}
                  >
                    <div>
                      <strong style={{ color: "#fca5a5" }}>⚡ 현재 실제 거래를 담당하는 실전 봇이 선택되지 않았습니다.</strong>
                      <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "3px" }}>
                        설정 화면에서 실제 거래를 담당할 봇(1~3개)을 선택하고 운용 원금을 배분해주세요.
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => handleMenuChange("settings")}
                      style={{ padding: "8px 14px", fontSize: "12.5px" }}
                    >
                      ⚙️ 설정으로 이동하여 실전 봇 선택하기
                    </button>
                  </div>
                );
              }

              return (
                <>
                  <div className="tab-bar">
                    {liveBots.map((bot) => {
                      const gw = getBotGatewayBadgeInfo(effectiveRegimeFilter, bot.bot_id);
                      const stratMeta = getBotStrategyMeta(bot);
                      const arenaEntry = algoModels.find((m) => m.bot_id === bot.bot_id);
                      const isGroupChamp =
                        Boolean(arenaEntry?.is_group_champion) ||
                        Boolean((rotationStatus?.champions || []).some((c) => c.bot_id === bot.bot_id));
                      return (
                        <button
                          key={bot.bot_id}
                          className={`tab-btn ${selectedBotId === bot.bot_id ? "active" : ""}`}
                          title={`${bot.nickname || bot.name} · ${stratMeta.groupTitle} (${stratMeta.subType})`}
                          onClick={() => {
                            setSelectedBotId(bot.bot_id);
                            setTradePage(1);
                            tradePageRef.current = 1;
                            fetchTrades(bot.bot_id, "live", 1);
                          }}
                        >
                          <span
                            className={`status-dot ${bot.is_running ? "green" : "red"}`}
                            style={{ width: "8px", height: "8px" }}
                          />
                          <span>{stratMeta.icon} {bot.nickname || bot.name}</span>
                          <span
                            style={{
                              fontSize: "10px",
                              marginLeft: "4px",
                              padding: "1px 6px",
                              borderRadius: "6px",
                              background: stratMeta.bg,
                              color: stratMeta.color,
                              border: `1px solid ${stratMeta.border}`,
                              fontWeight: 700,
                            }}
                          >
                            {isGroupChamp ? `👑 ${stratMeta.championLabel}` : stratMeta.group}
                          </span>
                          <span
                            style={{
                              fontSize: "10.5px",
                              marginLeft: "4px",
                              padding: "1px 6px",
                              borderRadius: "8px",
                              background: "rgba(239, 68, 68, 0.25)",
                              color: "#fca5a5",
                              fontWeight: 700,
                            }}
                          >
                            실전 {bot.allocation_ratio}%
                          </span>
                          <span
                            style={{
                              fontSize: "10px",
                              marginLeft: "4px",
                              padding: "1px 6px",
                              borderRadius: "6px",
                              background: gw.bg,
                              color: gw.color,
                              border: `1px solid ${gw.border}`,
                              fontWeight: 700,
                            }}
                            title={gw.badgeText}
                          >
                            {gw.shortText}
                          </span>
                          {bot.circuit_breaker_active && (
                            <span
                              style={{
                                fontSize: "10px",
                                marginLeft: "4px",
                                padding: "1px 5px",
                                borderRadius: "4px",
                                background: "rgba(239, 68, 68, 0.35)",
                                color: "#fca5a5",
                                fontWeight: 700,
                              }}
                              title="일일 손실 방어 서킷 브레이커 발동 (-4.0% 도달, 자정까지 신규 매수 차단)"
                            >
                              ⚡ 서킷차단
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* 선택된 1~3개 실전 담당 봇 제어 카드 각각에 AI 게이트웨이(ALLOW/BLOCK) 판정 상태 배지 표시 */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                      gap: "12px",
                      marginBottom: "14px",
                    }}
                  >
                    {liveBots.map((bot) => {
                      const gw = getBotGatewayBadgeInfo(effectiveRegimeFilter, bot.bot_id);
                      const isActiveTab = selectedBotId === bot.bot_id;
                      const openCount = Array.isArray(bot.open_positions) ? bot.open_positions.length : 0;
                      const usedCap = Math.floor(Number(bot.used_capital || 0));
                      return (
                        <div
                          key={`gw-card-${bot.bot_id}`}
                          onClick={() => {
                            setSelectedBotId(bot.bot_id);
                            setTradePage(1);
                            tradePageRef.current = 1;
                            fetchTrades(bot.bot_id, "live", 1);
                          }}
                          style={{
                            cursor: "pointer",
                            padding: "12px 14px",
                            borderRadius: "10px",
                            background: isActiveTab
                              ? "linear-gradient(135deg, rgba(30, 58, 138, 0.35), rgba(15, 23, 42, 0.9))"
                              : "rgba(15, 23, 42, 0.78)",
                            border: isActiveTab
                              ? "1.5px solid #3b82f6"
                              : `1px solid ${gw.allowed ? "rgba(34, 197, 94, 0.28)" : "rgba(234, 179, 8, 0.35)"}`,
                            transition: "all 0.2s ease",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", gap: "8px" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                              <span
                                className={`status-dot ${bot.is_running ? "green" : "red"}`}
                                style={{ width: "8px", height: "8px", flexShrink: 0 }}
                              />
                              <strong style={{ fontSize: "13.5px", color: "#f8fafc", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {bot.nickname || bot.name}
                              </strong>
                              <span style={{ fontSize: "11px", color: "#94a3b8" }}>({bot.bot_id})</span>
                            </div>
                            <span style={{ fontSize: "11px", fontWeight: 700, color: "#93c5fd", flexShrink: 0 }}>
                              비중 {bot.allocation_ratio}% · 보유 {openCount}건
                            </span>
                          </div>

                          <div style={{ marginBottom: "6px", display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
                            {renderStrategyGroupBadge(bot, { showSubType: true, compact: true })}
                            {(algoModels.find((m) => m.bot_id === bot.bot_id)?.is_group_champion ||
                              (rotationStatus?.champions || []).some((c) => c.bot_id === bot.bot_id)) && (
                              <span
                                style={{
                                  fontSize: "10.5px",
                                  padding: "2px 6px",
                                  borderRadius: "5px",
                                  fontWeight: 800,
                                  background: "rgba(251, 191, 36, 0.18)",
                                  color: "#fde68a",
                                  border: "1px solid rgba(251, 191, 36, 0.45)",
                                }}
                              >
                                👑 {getBotStrategyMeta(bot).championLabel}
                              </span>
                            )}
                          </div>

                          <div
                            style={{
                              display: "inline-block",
                              fontSize: "11.5px",
                              fontWeight: 700,
                              padding: "4px 9px",
                              borderRadius: "6px",
                              background: gw.bg,
                              color: gw.color,
                              border: `1px solid ${gw.border}`,
                              marginBottom: "6px",
                            }}
                            title={gw.detailReason}
                          >
                            {gw.badgeText}
                          </div>

                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "11px", color: "#94a3b8" }}>
                            <span>투입중 {usedCap.toLocaleString("ko-KR")}원 · 가용 {Math.floor(Number(bot.virtual_krw || 0)).toLocaleString("ko-KR")}원</span>
                            <span>{bot.is_running ? "가동중" : "중지됨"}</span>
                          </div>
                          {(() => {
                            const funding = (rotationStatus?.elected_funding_status || []).find((f) => f.bot_id === bot.bot_id);
                            const targetCap = Math.floor(Number(funding?.target_capital_krw || bot.target_capital_krw || 0));
                            const curVirtual = Math.floor(Number(bot.virtual_krw || 0));
                            const linkedDrainAmt = Math.floor(Number(funding?.linked_drain_locked_krw || 0));
                            const linkedDrainIds = funding?.linked_drain_bot_ids || [];
                            const isWaitingRestore =
                              funding?.funding_status === "WAITING_CAPITAL_RESTORE" ||
                              (curVirtual < 5050 && openCount === 0 && Number(rotationStatus?.total_draining_locked_krw || 0) > 0);
                            if (!isWaitingRestore && !(linkedDrainAmt > 0 && targetCap > 0)) return null;
                            return (
                              <div style={{ marginTop: "6px", paddingTop: "6px", borderTop: "1px dashed rgba(148, 163, 184, 0.2)", fontSize: "11px" }}>
                                {isWaitingRestore && (
                                  <div
                                    style={{
                                      display: "inline-block",
                                      padding: "2px 7px",
                                      borderRadius: "5px",
                                      background: "rgba(245, 158, 11, 0.2)",
                                      border: "1px solid rgba(245, 158, 11, 0.45)",
                                      color: "#fde68a",
                                      fontWeight: 700,
                                      marginBottom: linkedDrainAmt > 0 ? "4px" : "0",
                                    }}
                                  >
                                    ⏳ 자금 복원 대기 중 (기존 봇 청산 시 자동 재개)
                                  </div>
                                )}
                                {targetCap > 0 && linkedDrainAmt > 0 && (
                                  <div style={{ color: "#cbd5e1", lineHeight: 1.4 }}>
                                    목표 한도 <strong style={{ color: "#f8fafc" }}>{targetCap.toLocaleString("ko-KR")}원</strong> | 현재 가용{" "}
                                    <strong style={{ color: "#38bdf8" }}>{curVirtual.toLocaleString("ko-KR")}원</strong>{" "}
                                    <span style={{ color: "#86efac" }}>
                                      (기존 {linkedDrainIds.join(", ") || "탈락 봇"} 매도 시 +{Math.min(linkedDrainAmt, Math.max(0, targetCap - usedCap - curVirtual)).toLocaleString("ko-KR")}원 자동 복원 예정)
                                    </span>
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })}
                  </div>

                  {/* [Antigravity-Doc] 실전 교체 후 잔여 포지션 보호(Graceful Drain) 감시 카드 및 수동 즉시 청산 버튼 */}
                  {(drainingBotsList.length > 0 || (rotationStatus?.draining_positions?.length || 0) > 0) && (() => {
                    const liveDrainPositions = rotationStatus?.draining_positions || [];
                    const totalDrainTransferred = Math.floor(Number(rotationStatus?.total_drain_transferred_krw || 0));
                    const drainBotIds = [
                      ...new Set([
                        ...drainingBotsList.map((b) => b.bot_id),
                        ...liveDrainPositions.map((p) => p.bot_id),
                      ]),
                    ];
                    return (
                    <div
                      style={{
                        marginBottom: "14px",
                        padding: "12px 16px",
                        borderRadius: "10px",
                        background: "linear-gradient(135deg, rgba(120, 53, 15, 0.25), rgba(15, 23, 42, 0.85))",
                        border: "1px solid rgba(245, 158, 11, 0.45)",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "8px" }}>
                        <strong style={{ fontSize: "13px", color: "#fde68a" }}>
                          🛡️ 교체 봇 미매도 포지션 안전 감시 중 (Graceful Drain) — 강제 시장가 청산 없이 안전 정산 ({drainBotIds.length}개 봇 · {liveDrainPositions.length || drainingBotsList.reduce((acc, b) => acc + (b.open_positions?.length || 0), 0)}건)
                        </strong>
                        <span style={{ fontSize: "11px", color: "#cbd5e1" }}>
                          탈락 봇의 신규 매수는 즉시 차단되며, 기존 보유 물량 청산 완료 시 회수 원화가 원금 90% 상한 내에서 후임 봇으로 자동 복원됩니다.
                          {totalDrainTransferred > 0 && (
                            <strong style={{ color: "#86efac", marginLeft: "8px" }}>
                              (누적 Drain 자동 복원: {totalDrainTransferred.toLocaleString("ko-KR")}원)
                            </strong>
                          )}
                        </span>
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
                        {drainBotIds.map((botId) => {
                          const dBot = drainingBotsList.find((b) => b.bot_id === botId)
                            || (rotationStatus?.draining_bots || []).find((b) => b.bot_id === botId)
                            || bots.find((b) => b.bot_id === botId)
                            || { bot_id: botId, nickname: botId };
                          const rotDrainBot = (rotationStatus?.draining_bots || []).find((b) => b.bot_id === botId);
                          const botDrainPositions = liveDrainPositions.filter((p) => p.bot_id === botId);
                          const posTickers = (botDrainPositions.length > 0 ? botDrainPositions : (dBot.open_positions || []))
                            .map((p) => p.market || p.ticker)
                            .filter(Boolean)
                            .join(", ");
                          const totalBotUsedKrw = Math.floor(Number(dBot.used_capital || 0))
                            || botDrainPositions.reduce((s, p) => s + Math.floor(Number(p.buy_amount || 0)), 0);
                          const successorId = rotDrainBot?.replaced_by_bot_id || dBot.replaced_by_bot_id || null;
                          const elapsedHours = Number(rotDrainBot?.elapsed_hours || 0);
                          const isStale = Boolean(rotDrainBot?.is_stale_drain || elapsedHours >= 72);
                          return (
                            <div
                              key={`drain-${botId}`}
                              style={{
                                display: "flex",
                                flexDirection: "column",
                                gap: "6px",
                                padding: "8px 12px",
                                borderRadius: "8px",
                                background: "rgba(15, 23, 42, 0.72)",
                                border: isStale ? "1.5px solid rgba(239, 68, 68, 0.75)" : "1px solid rgba(245, 158, 11, 0.35)",
                                fontSize: "12px",
                                minWidth: "300px",
                              }}
                            >
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                  <strong style={{ color: "#fcd34d" }}>{dBot.nickname || dBot.name || botId}</strong>
                                  {renderStrategyGroupBadge(dBot, { compact: true })}
                                  <span style={{ color: "#e2e8f0" }}>
                                    보유 {totalBotUsedKrw.toLocaleString("ko-KR")}원
                                    {posTickers ? ` (${posTickers})` : ""}
                                  </span>
                                  {successorId && (
                                    <span style={{ fontSize: "10.5px", padding: "1px 6px", borderRadius: "4px", background: "rgba(56, 189, 248, 0.16)", color: "#38bdf8", fontWeight: 700 }}>
                                      → 후임 {successorId}
                                    </span>
                                  )}
                                  {elapsedHours > 0 && (
                                    <span style={{ fontSize: "10.5px", color: isStale ? "#fca5a5" : "#94a3b8", fontWeight: isStale ? 800 : 500 }}>
                                      {isStale ? `⚠️ 장기 미매도 ${elapsedHours.toFixed(1)}h (72h+)` : `경과 ${elapsedHours.toFixed(1)}h`}
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  className="btn btn-outline"
                                  style={{ padding: "2px 8px", fontSize: "11px" }}
                                  onClick={() => {
                                    setSelectedBotId(botId);
                                    setTradePage(1);
                                    tradePageRef.current = 1;
                                    fetchTrades(botId, "live", 1);
                                  }}
                                >
                                  내역 보기
                                </button>
                              </div>
                              {botDrainPositions.length > 0 && (
                                <div style={{ display: "flex", flexDirection: "column", gap: "4px", paddingTop: "4px", borderTop: "1px solid rgba(148, 163, 184, 0.16)" }}>
                                  {botDrainPositions.map((pos, idx) => {
                                    const pnlPct = Number(pos.unrealized_pnl_pct || 0);
                                    const pnlKrw = Math.floor(Number(pos.unrealized_pnl_krw || 0));
                                    const pnlColor = pnlPct > 0 ? "#4ade80" : pnlPct < 0 ? "#f87171" : "#cbd5e1";
                                    const posClosing = forceDrainClosingId === (pos.position_id || pos.order_uuid);
                                    return (
                                      <div
                                        key={`drain-pos-${botId}-${pos.position_id || idx}`}
                                        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap", fontSize: "11px", color: "#cbd5e1" }}
                                      >
                                        <span>
                                          <strong style={{ color: "#f8fafc" }}>{pos.market}</strong>{" "}
                                          {Number(pos.volume || 0).toFixed(6)}개 · 매수 {formatCoinUnitPrice(pos.avg_buy_price)}원 → 현재 {formatCoinUnitPrice(pos.current_price)}원
                                        </span>
                                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                                          <strong style={{ color: pnlColor, whiteSpace: "nowrap" }}>
                                            {pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}% ({pnlKrw >= 0 ? "+" : ""}{pnlKrw.toLocaleString("ko-KR")}원)
                                          </strong>
                                          <button
                                            type="button"
                                            className="btn btn-outline"
                                            disabled={Boolean(forceDrainClosingId)}
                                            onClick={() => handleForceDrainClose(pos)}
                                            style={{
                                              padding: "2px 7px",
                                              fontSize: "10.5px",
                                              borderColor: pos.is_stale_drain ? "rgba(239, 68, 68, 0.7)" : "rgba(245, 158, 11, 0.5)",
                                              color: pos.is_stale_drain ? "#fca5a5" : "#fde68a",
                                            }}
                                            title="본인 포지션 수량만 수동 시장가 청산하고 회수 원화를 후임 봇에 자동 복원합니다"
                                          >
                                            {posClosing ? "청산 중..." : "수동 청산 후 자금 복원"}
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    );
                  })()}
                </>
              );
            })()}

            {/* 선택된 봇 상태 및 거래시작 / 중단 버튼 (요구사항 20) */}
            {currentBot && (() => {
              const currentGw = getBotGatewayBadgeInfo(effectiveRegimeFilter, currentBot.bot_id);
              const isCurrentDraining =
                Number(currentBot.is_selected_for_live) !== 1 &&
                ((Array.isArray(currentBot.open_positions) && currentBot.open_positions.length > 0) ||
                  Number(currentBot.used_capital || 0) > 0);
              return (
              <div className="card">
                <div className="bot-control-panel">
                  <div>
                    <div style={{ fontSize: "18px", fontWeight: 800, marginBottom: "6px", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <span>{currentBot.nickname || currentBot.name}</span>
                      <span style={{ fontSize: "13px", color: "#94a3b8", fontWeight: 500 }}>
                        ({currentBot.name})
                      </span>
                      {renderStrategyGroupBadge(currentBot, { showSubType: true })}
                      <span
                        style={{
                          fontSize: "11.5px",
                          padding: "3px 9px",
                          borderRadius: "6px",
                          background: currentGw.bg,
                          border: `1px solid ${currentGw.border}`,
                          color: currentGw.color,
                          fontWeight: 700,
                        }}
                        title={currentGw.detailReason}
                      >
                        {currentGw.badgeText}
                      </span>
                      {isCurrentDraining && (
                        <span
                          style={{
                            fontSize: "11px",
                            padding: "3px 8px",
                            borderRadius: "6px",
                            background: "rgba(245, 158, 11, 0.2)",
                            border: "1px solid rgba(245, 158, 11, 0.5)",
                            color: "#fcd34d",
                            fontWeight: 700,
                          }}
                        >
                          🛡️ Graceful Drain 청산 대기 중 (신규 매수 불가 · 보유물량 안전 감시중)
                        </span>
                      )}
                      {currentBot.circuit_breaker_active && (
                        <span
                          style={{
                            fontSize: "11px",
                            padding: "2px 8px",
                            borderRadius: "6px",
                            background: "rgba(239, 68, 68, 0.2)",
                            border: "1px solid rgba(239, 68, 68, 0.5)",
                            color: "#f87171",
                            fontWeight: 700,
                          }}
                        >
                          ⚡ 일일 서킷 브레이커 발동 (신규 매수 차단)
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: "13px", color: "#94a3b8", marginBottom: "14px" }}>
                      {currentBot.description}
                    </div>
                    <div className="bot-meta-grid">
                      <div className="meta-item">
                        <span className="meta-label">동작 상태</span>
                        <span
                          className="meta-value"
                          style={{ color: currentBot.is_running ? "#22c55e" : "#f87171" }}
                        >
                          {currentBot.is_running ? "● 거래 진행 중" : "■ 거래 중지됨"}
                        </span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">AI 매수 게이트웨이 판정</span>
                        <span
                          className="meta-value"
                          style={{ fontSize: "13px", color: currentGw.color, fontWeight: 700 }}
                          title={currentGw.detailReason}
                        >
                          {currentGw.badgeText}
                        </span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">할당 원금 (분배비율 {currentBot.allocation_ratio}%)</span>
                        <span className="meta-value">{formatKRW(currentBot.allocated_capital)}</span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">가용 가상잔고 (virtual_krw)</span>
                        <span className="meta-value" style={{ color: "#a5b4fc" }}>
                          {formatKRW(currentBot.virtual_krw)}
                        </span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">일일 손익 / 서킷 브레이커 한도 (-4.0%)</span>
                        <span
                          className="meta-value"
                          style={{
                            color: currentBot.circuit_breaker_active
                              ? "#ef4444"
                              : (Number(currentBot.daily_profit_krw || 0) >= 0 ? "#22c55e" : "#fca5a5"),
                            fontWeight: 700,
                          }}
                        >
                          {formatKRW(currentBot.daily_profit_krw || 0)}
                          <span style={{ fontSize: "11.5px", color: "#94a3b8", marginLeft: "6px", fontWeight: 500 }}>
                            (한도: -{formatKRW(currentBot.daily_loss_limit_krw || Math.floor((currentBot.allocated_capital || 0) * 0.04))})
                          </span>
                        </span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">최소 거래대금 필터</span>
                        <span className="meta-value">{formatKRW(currentBot.min_volume_krw)}</span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">현재 봇 상태 메시지</span>
                        <span className="meta-value" style={{ fontSize: "13.5px", color: "#cbd5e1" }}>
                          {currentBot.last_status_msg}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="btn-group">
                    <button
                      className="btn btn-start"
                      onClick={() => handleBotStartStop(currentBot.bot_id, true)}
                      disabled={
                        Boolean(currentBot.is_running) ||
                        Number(currentBot.is_selected_for_live) !== 1 ||
                        Number(currentBot.allocated_capital || 0) <= 0
                      }
                      title={
                        Number(currentBot.is_selected_for_live) !== 1
                          ? "실전 담당 해제(Graceful Drain) 상태의 봇은 신규 매수를 시작할 수 없습니다. 보유 포지션만 안전 청산 감시됩니다."
                          : Number(currentBot.allocated_capital || 0) <= 0
                          ? "할당 원금이 0원이므로 거래를 시작할 수 없습니다. 설정 메뉴에서 자금 분배 비율을 설정해주세요."
                          : ""
                      }
                    >
                      ▶ 거래시작
                    </button>
                    <button
                      className="btn btn-stop"
                      onClick={() => handleBotStartStop(currentBot.bot_id, false)}
                      disabled={!currentBot.is_running}
                    >
                      ■ 거래중단
                    </button>
                    <button
                      className="btn btn-outline"
                      onClick={() => handleManualTradeTest(currentBot.bot_id, "buy")}
                      title="실제 주문이나 거래 이력을 남기지 않고 해당 봇의 가용 잔고 기준 매수 가능 여부만 확인합니다"
                    >
                      + 매수 테스트 (단순 확인)
                    </button>
                  </div>
                </div>
              </div>
              );
            })()}

            {/* [Antigravity-Doc] 선택된 봇 전용 미매도 보유 코인/포지션 격리 현황 테이블 및 타점 차트 바로가기 */}
            {currentBot && (() => {
              const selectableHoldingBots = (() => {
                const matched = bots.filter(
                  (b) =>
                    Number(b.is_selected_for_live) === 1 ||
                    selectedLiveBotIds.includes(b.bot_id) ||
                    (Array.isArray(b.open_positions) && b.open_positions.length > 0) ||
                    Number(b.used_capital || 0) > 0
                );
                return matched.length > 0 ? matched : bots.slice(0, 3);
              })();
              const currentBotPositions = Array.isArray(currentBot.open_positions)
                ? currentBot.open_positions.filter((p) => !p.bot_id || p.bot_id === currentBot.bot_id)
                : [];
              const botTotalBuyKrw = Math.floor(
                currentBotPositions.reduce((acc, p) => acc + Number(p.buy_amount || 0), 0)
              );
              const botTotalEvalKrw = Math.floor(
                currentBotPositions.reduce(
                  (acc, p) => acc + Number(p.eval_amount ?? (Number(p.current_price || p.avg_buy_price || 0) * Number(p.volume || 0)) ?? p.buy_amount ?? 0),
                  0
                )
              );
              const botUnrealizedPnlKrw = Math.floor(botTotalEvalKrw - botTotalBuyKrw);
              const botUnrealizedPnlPct =
                botTotalBuyKrw > 0
                  ? Number((((botTotalEvalKrw - botTotalBuyKrw) / botTotalBuyKrw) * 100).toFixed(2))
                  : 0;
              const tpPct = Number(currentBot.take_profit_pct || 0);
              const slPct = Number(currentBot.stop_loss_pct || 0);

              return (
                <div className="card" style={{ marginBottom: "18px" }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: "12px",
                      flexWrap: "wrap",
                      gap: "8px",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                      <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0 }}>
                        📦 봇별 보유 현황 목록 ({currentBot.nickname || currentBot.name})
                      </h3>
                      <span
                        style={{
                          fontSize: "11.5px",
                          padding: "2px 9px",
                          borderRadius: "6px",
                          background:
                            currentBotPositions.length > 0
                              ? "rgba(34, 197, 94, 0.14)"
                              : "rgba(148, 163, 184, 0.12)",
                          border: `1px solid ${
                            currentBotPositions.length > 0
                              ? "rgba(34, 197, 94, 0.35)"
                              : "rgba(148, 163, 184, 0.25)"
                          }`,
                          color: currentBotPositions.length > 0 ? "#4ade80" : "#94a3b8",
                          fontWeight: 700,
                        }}
                      >
                        {currentBot.nickname || currentBot.name} 소유 포지션 {currentBotPositions.length}건
                      </span>
                    </div>
                    <span style={{ fontSize: "12px", color: "#94a3b8" }}>
                      * 각 봇을 클릭하면 해당 봇이 소유한 보유 코인(미매도 포지션)만 필터링되어 표시됩니다.
                    </span>
                  </div>

                  {/* 봇 선택 탭 바 (클릭 시 해당 봇이 소유한 보유 현황 및 거래내역으로 즉시 전환) */}
                  <div
                    style={{
                      display: "flex",
                      gap: "8px",
                      flexWrap: "wrap",
                      marginBottom: "14px",
                      padding: "10px 12px",
                      background: "rgba(15, 23, 42, 0.55)",
                      borderRadius: "10px",
                      border: "1px solid rgba(148, 163, 184, 0.14)",
                    }}
                  >
                    {selectableHoldingBots.map((bot) => {
                      const isActive = currentBot.bot_id === bot.bot_id;
                      const stratMeta = getBotStrategyMeta(bot);
                      const botPositions = Array.isArray(bot.open_positions) ? bot.open_positions : [];
                      const botBuySum = Math.floor(
                        botPositions.reduce((acc, p) => acc + Number(p.buy_amount || 0), 0)
                      );
                      const coinListText = botPositions
                        .map((p) => String(p.market || p.ticker || "").replace("KRW-", ""))
                        .filter(Boolean)
                        .join(", ");
                      const isDraining =
                        Number(bot.is_selected_for_live) !== 1 &&
                        (botPositions.length > 0 || Number(bot.used_capital || 0) > 0);
                      return (
                        <button
                          key={`holding-tab-${bot.bot_id}`}
                          type="button"
                          onClick={() => {
                            setSelectedBotId(bot.bot_id);
                            setTradePage(1);
                            tradePageRef.current = 1;
                            fetchTrades(bot.bot_id, "live", 1);
                          }}
                          style={{
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "7px",
                            padding: "7px 13px",
                            borderRadius: "8px",
                            fontSize: "12.5px",
                            fontWeight: isActive ? 800 : 600,
                            background: isActive
                              ? "linear-gradient(135deg, rgba(59, 130, 246, 0.28), rgba(37, 99, 235, 0.18))"
                              : "rgba(15, 23, 42, 0.85)",
                            border: isActive
                              ? "1.5px solid #3b82f6"
                              : "1px solid rgba(148, 163, 184, 0.25)",
                            color: isActive ? "#f8fafc" : "#cbd5e1",
                            transition: "all 0.15s ease",
                          }}
                        >
                          <span
                            className={`status-dot ${bot.is_running ? "green" : "red"}`}
                            style={{ width: "7px", height: "7px" }}
                          />
                          <span>
                            {stratMeta.icon} {bot.nickname || bot.name}
                          </span>
                          <span
                            style={{
                              fontSize: "11px",
                              padding: "1px 7px",
                              borderRadius: "999px",
                              background:
                                botPositions.length > 0
                                  ? "rgba(56, 189, 248, 0.2)"
                                  : "rgba(148, 163, 184, 0.14)",
                              color: botPositions.length > 0 ? "#38bdf8" : "#94a3b8",
                              fontWeight: 700,
                            }}
                          >
                            보유 {botPositions.length}건
                            {coinListText ? ` (${coinListText})` : ""}
                          </span>
                          {botBuySum > 0 && (
                            <span style={{ fontSize: "11px", color: "#93c5fd" }}>
                              {botBuySum.toLocaleString("ko-KR")}원
                            </span>
                          )}
                          {isDraining && (
                            <span
                              style={{
                                fontSize: "10px",
                                padding: "1px 5px",
                                borderRadius: "4px",
                                background: "rgba(245, 158, 11, 0.2)",
                                color: "#fcd34d",
                                fontWeight: 700,
                              }}
                            >
                              청산대기
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* 선택된 봇의 보유 자산 요약 바 */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                      gap: "10px",
                      padding: "10px 14px",
                      background: "rgba(15, 23, 42, 0.45)",
                      borderRadius: "8px",
                      marginBottom: "12px",
                      border: "1px solid rgba(255, 255, 255, 0.06)",
                      fontSize: "12.5px",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: "11px", color: "#94a3b8" }}>선택된 소유 봇</div>
                      <div style={{ fontWeight: 800, color: "#f8fafc", marginTop: "2px" }}>
                        {currentBot.nickname || currentBot.name}{" "}
                        <span style={{ fontSize: "11px", color: "#64748b", fontWeight: 500 }}>
                          ({currentBot.bot_id})
                        </span>
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: "11px", color: "#94a3b8" }}>보유 코인 수</div>
                      <div style={{ fontWeight: 800, color: "#38bdf8", marginTop: "2px" }}>
                        {currentBotPositions.length}종목 ({currentBotPositions.length}건)
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: "11px", color: "#94a3b8" }}>봇 총 매수금액</div>
                      <div style={{ fontWeight: 800, color: "#f8fafc", marginTop: "2px" }}>
                        {formatKRW(botTotalBuyKrw)}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: "11px", color: "#94a3b8" }}>봇 총 평가금액</div>
                      <div style={{ fontWeight: 800, color: "#f8fafc", marginTop: "2px" }}>
                        {formatKRW(botTotalEvalKrw)}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: "11px", color: "#94a3b8" }}>보유 미실현 평가손익</div>
                      <div
                        style={{
                          fontWeight: 800,
                          marginTop: "2px",
                          color:
                            botUnrealizedPnlKrw > 0
                              ? "#ef4444"
                              : botUnrealizedPnlKrw < 0
                              ? "#3b82f6"
                              : "#cbd5e1",
                        }}
                      >
                        {botUnrealizedPnlKrw > 0 ? "+" : ""}
                        {botUnrealizedPnlKrw.toLocaleString("ko-KR")}원 (
                        {botUnrealizedPnlPct > 0 ? `+${botUnrealizedPnlPct}` : botUnrealizedPnlPct}%)
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: "11px", color: "#94a3b8" }}>봇 남은 가용 잔고</div>
                      <div style={{ fontWeight: 800, color: "#a5b4fc", marginTop: "2px" }}>
                        {formatKRW(currentBot.virtual_krw || 0)}
                      </div>
                    </div>
                  </div>

                  {/* 선택된 봇 전용 보유 현황 테이블 */}
                  <div className="table-container">
                    <table className="board-table">
                      <thead>
                        <tr>
                          <th style={{ width: "55px", textAlign: "center" }}>번호</th>
                          <th>보유 코인(마켓)</th>
                          <th>소유 봇</th>
                          <th style={{ textAlign: "right" }}>보유 수량</th>
                          <th style={{ textAlign: "right" }}>매수 평균단가 / 현재가</th>
                          <th style={{ textAlign: "right" }}>매수금액 / 평가금액</th>
                          <th style={{ textAlign: "right" }}>미실현 평가손익</th>
                          <th style={{ textAlign: "right" }}>익절 / 손절 기준가</th>
                          <th>매수 일시</th>
                          <th style={{ textAlign: "center" }}>타점 차트</th>
                        </tr>
                      </thead>
                      <tbody>
                        {currentBotPositions.length === 0 ? (
                          <tr>
                            <td colSpan={10} style={{ textAlign: "center", padding: "32px", color: "#94a3b8" }}>
                              현재 <strong>[{currentBot.nickname || currentBot.name}]</strong> 봇이 소유(보유) 중인 코인이 없습니다.
                            </td>
                          </tr>
                        ) : (
                          currentBotPositions.map((pos, idx) => {
                            const mkt = pos.market || pos.ticker || "-";
                            const vol = Number(pos.volume || 0);
                            const avgBuy = Number(pos.avg_buy_price || 0);
                            const curPrice = Number(pos.current_price || avgBuy || 0);
                            const buyAmt = Math.floor(Number(pos.buy_amount || 0));
                            const evalAmt = Math.floor(
                              Number(pos.eval_amount ?? (curPrice > 0 && vol > 0 ? curPrice * vol : buyAmt))
                            );
                            const pnlKrw = Math.floor(
                              Number(pos.unrealized_pnl_krw ?? (evalAmt - buyAmt))
                            );
                            const pnlPct =
                              pos.unrealized_pnl_pct !== undefined && pos.unrealized_pnl_pct !== null
                                ? Number(pos.unrealized_pnl_pct)
                                : avgBuy > 0
                                ? Number((((curPrice - avgBuy) / avgBuy) * 100).toFixed(2))
                                : 0;
                            const tpPrice = tpPct > 0 && avgBuy > 0 ? avgBuy * (1 + tpPct / 100) : 0;
                            const slPrice = slPct > 0 && avgBuy > 0 ? avgBuy * (1 - slPct / 100) : 0;
                            const stepLevel = Number(pos.step_level || 1);

                            return (
                              <tr key={`bot-pos-${currentBot.bot_id}-${pos.id || idx}`}>
                                <td style={{ textAlign: "center", color: "#94a3b8" }}>{idx + 1}</td>
                                <td>
                                  <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                    <strong style={{ color: "#f8fafc", fontSize: "13.5px" }}>{mkt}</strong>
                                    {stepLevel > 1 && (
                                      <span
                                        style={{
                                          fontSize: "10.5px",
                                          padding: "1px 6px",
                                          borderRadius: "4px",
                                          background: "rgba(99, 102, 241, 0.2)",
                                          color: "#a5b4fc",
                                          fontWeight: 700,
                                        }}
                                      >
                                        {stepLevel}차 진입
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td>
                                  <span
                                    style={{
                                      fontSize: "11.5px",
                                      padding: "2px 8px",
                                      borderRadius: "6px",
                                      background: "rgba(59, 130, 246, 0.15)",
                                      border: "1px solid rgba(59, 130, 246, 0.35)",
                                      color: "#93c5fd",
                                      fontWeight: 700,
                                    }}
                                  >
                                    {currentBot.nickname || currentBot.name}
                                  </span>
                                </td>
                                <td style={{ textAlign: "right", fontFamily: "monospace", color: "#e2e8f0" }}>
                                  {vol.toLocaleString("ko-KR", { maximumFractionDigits: 8 })}
                                </td>
                                <td style={{ textAlign: "right" }}>
                                  <div style={{ fontSize: "12.5px", color: "#cbd5e1" }}>
                                    매수 {formatCoinUnitPrice(avgBuy)}원
                                  </div>
                                  <div style={{ fontSize: "12.5px", fontWeight: 700, color: "#f8fafc", marginTop: "2px" }}>
                                    현재 {formatCoinUnitPrice(curPrice)}원
                                  </div>
                                </td>
                                <td style={{ textAlign: "right" }}>
                                  <div style={{ fontSize: "12.5px", color: "#cbd5e1" }}>
                                    매수 {formatKRW(buyAmt)}
                                  </div>
                                  <div style={{ fontSize: "12.5px", fontWeight: 700, color: "#f8fafc", marginTop: "2px" }}>
                                    평가 {formatKRW(evalAmt)}
                                  </div>
                                </td>
                                <td style={{ textAlign: "right" }}>
                                  <div style={{ fontWeight: 700 }}>
                                    {renderColoredProfit(pnlKrw)}
                                  </div>
                                  <div
                                    style={{
                                      fontSize: "12px",
                                      fontWeight: 700,
                                      marginTop: "2px",
                                      color:
                                        pnlPct > 0
                                          ? "#ef4444"
                                          : pnlPct < 0
                                          ? "#3b82f6"
                                          : "#94a3b8",
                                    }}
                                  >
                                    ({pnlPct > 0 ? `+${pnlPct.toFixed(2)}` : pnlPct.toFixed(2)}%)
                                  </div>
                                </td>
                                <td style={{ textAlign: "right", fontSize: "11.5px" }}>
                                  <div style={{ color: "#4ade80" }}>
                                    익절({tpPct > 0 ? `+${tpPct}%` : "-"}):{" "}
                                    {tpPrice > 0 ? `${formatCoinUnitPrice(tpPrice)}원` : "-"}
                                  </div>
                                  <div style={{ color: "#f87171", marginTop: "2px" }}>
                                    손절({slPct > 0 ? `-${slPct}%` : "-"}):{" "}
                                    {slPrice > 0 ? `${formatCoinUnitPrice(slPrice)}원` : "-"}
                                  </div>
                                </td>
                                <td style={{ fontSize: "12px", color: "#94a3b8" }}>
                                  {String(pos.created_at || "-").slice(0, 19).replace("T", " ")}
                                </td>
                                <td style={{ textAlign: "center" }}>
                                  <button
                                    type="button"
                                    className="btn btn-outline"
                                    style={{ padding: "4px 8px", fontSize: "11px" }}
                                    onClick={() =>
                                      openTradeMarkerChart({
                                        market: mkt !== "-" ? mkt : "KRW-BTC",
                                        bot_id: currentBot.bot_id,
                                        mode: "live",
                                        unit: 15,
                                      })
                                    }
                                  >
                                    📈 타점
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}

            {/* [Antigravity-Doc] 실전 봇 거래 체결 내역 게시판 (매수·매도 한 줄 표기, 미매도 빈칸, 한 페이지 20건 페이징) */}
            <div className="card">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "12px",
                  flexWrap: "wrap",
                  gap: "8px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                  <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0 }}>
                    거래 내역 게시판 ({currentBot?.nickname})
                  </h3>
                  <span
                    style={{
                      fontSize: "11.5px",
                      padding: "2px 8px",
                      borderRadius: "6px",
                      background: "rgba(56, 189, 248, 0.12)",
                      border: "1px solid rgba(56, 189, 248, 0.3)",
                      color: "#38bdf8",
                      fontWeight: 600,
                    }}
                  >
                    총 {tradeTotal.toLocaleString()}건 · 20건/페이지
                  </span>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ padding: "4px 10px", fontSize: "11.5px" }}
                    onClick={() =>
                      openTradeMarkerChart({
                        market: trades[0]?.market || "KRW-BTC",
                        bot_id: currentBot?.bot_id || selectedBotId || "all",
                        mode: "live",
                        unit: 15,
                      })
                    }
                  >
                    📈 캔들 타점 차트 열기
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={tradeLoading}
                    style={{ padding: "4px 10px", fontSize: "11.5px" }}
                    onClick={() => fetchTrades(currentBot?.bot_id || selectedBotId, "live", tradePage)}
                  >
                    {tradeLoading ? "조회 중..." : "🔄 새로고침"}
                  </button>
                </div>
                <span style={{ fontSize: "12px", color: "#94a3b8" }}>
                  * 매도를 하지 않은 포지션은 매도/매도일/차익 칸이 빈칸으로 유지되며, 행의 [📈 타점] 버튼으로 매수/매도 체결 캔들 차트를 확인할 수 있습니다.
                </span>
              </div>

              {/* 건수 요약 표시 줄 (한 페이지당 20건 표시) */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  fontSize: "12.5px",
                  color: "#94a3b8",
                  padding: "8px 14px",
                  background: "rgba(15, 23, 42, 0.4)",
                  borderRadius: "6px",
                  marginBottom: "12px",
                  border: "1px solid rgba(255, 255, 255, 0.05)",
                }}
              >
                <div>
                  총 <strong style={{ color: "#f8fafc" }}>{tradeTotal.toLocaleString()}</strong>건 중{" "}
                  {tradeTotal > 0 ? (
                    <span style={{ color: "#38bdf8" }}>
                      {(tradePage - 1) * tradeLimit + 1} ~ {Math.min(tradePage * tradeLimit, tradeTotal)}건
                    </span>
                  ) : (
                    "0건"
                  )}{" "}
                  표시 (페이지 {tradePage} / {tradeTotalPages})
                </div>
                <div>
                  <span style={{ color: "#e2e8f0" }}>한 페이지당 {tradeLimit}건 표시</span>
                </div>
              </div>

              <div className="table-container">
                <table className="board-table">
                  <thead>
                    <tr>
                      <th>번호</th>
                      <th>코인(마켓)</th>
                      <th>매수 (금액 / 단가 / 수량 / 체결품질)</th>
                      <th>매도 (금액 / 단가 / 수량)</th>
                      <th>매수일</th>
                      <th>매도일</th>
                      <th>차익</th>
                      <th style={{ textAlign: "center" }}>타점 차트</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tradeLoading && trades.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: "center", padding: "32px", color: "#94a3b8" }}>
                          거래 내역을 불러오는 중입니다...
                        </td>
                      </tr>
                    ) : trades.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: "center", padding: "32px", color: "#94a3b8" }}>
                          해당 봇의 거래 내역이 없습니다.
                        </td>
                      </tr>
                    ) : (
                      trades.map((t, index) => {
                        const boardRowNum = Math.max(
                          1,
                          (tradeTotal || trades.length) - ((tradePage - 1) * tradeLimit + index)
                        );
                        const isSold = t.status === "COMPLETED" && t.sell_amount !== null;
                        const hasSlip =
                          t.slippage_bps !== null &&
                          t.slippage_bps !== undefined &&
                          Number.isFinite(Number(t.slippage_bps));
                        const slipVal = hasSlip ? Number(t.slippage_bps) : 0;
                        return (
                          <tr key={t.id}>
                            <td>{boardRowNum}</td>
                            <td style={{ fontWeight: 700 }}>{t.market}</td>
                            <td>
                              <div style={{ fontWeight: 700 }}>{formatKRW(t.buy_amount)}</div>
                              <div style={{ fontSize: "12px", color: "#94a3b8" }}>
                                단가 {formatCoinUnitPrice(t.buy_price)}원 | 수량 {t.buy_volume}
                              </div>
                              {hasSlip && (
                                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "3px" }}>
                                  <span
                                    className={`slippage-pill ${
                                      slipVal <= 0 ? "slip-good" : slipVal <= 15 ? "slip-neutral" : "slip-warn"
                                    }`}
                                  >
                                    슬리피지 {slipVal >= 0 ? `+${slipVal}` : slipVal} bps
                                  </span>
                                  {t.atr_sizing_mult && Number(t.atr_sizing_mult) !== 1 && (
                                    <span className="slippage-pill slip-neutral">
                                      ATR사이징 {Math.round(Number(t.atr_sizing_mult) * 100)}%
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                            {/* 매도하지 않았다면 빈칸(""), 매도했다면 업데이트된 값 표시 */}
                            <td>
                              {isSold ? (
                                <>
                                  <div style={{ fontWeight: 700 }}>{formatKRW(t.sell_amount)}</div>
                                  <div style={{ fontSize: "12px", color: "#94a3b8" }}>
                                    단가 {formatCoinUnitPrice(t.sell_price)}원 | 수량 {t.sell_volume}
                                  </div>
                                </>
                              ) : (
                                ""
                              )}
                            </td>
                            <td>{t.buy_date}</td>
                            <td>{isSold ? t.sell_date : ""}</td>
                            <td>
                              {isSold ? (
                                <div>
                                  {renderColoredProfit(t.profit_krw)}{" "}
                                  <span style={{ fontSize: "12px", color: "#94a3b8" }}>
                                    ({t.profit_pct > 0 ? `+${t.profit_pct}` : t.profit_pct}%)
                                  </span>
                                </div>
                              ) : (
                                ""
                              )}
                            </td>
                            <td style={{ textAlign: "center" }}>
                              <button
                                type="button"
                                className="btn btn-outline"
                                style={{ padding: "4px 8px", fontSize: "11px" }}
                                onClick={() =>
                                  openTradeMarkerChart({
                                    market: t.market || "KRW-BTC",
                                    bot_id: t.bot_id || currentBot?.bot_id || "all",
                                    mode: "live",
                                    unit: 15,
                                  })
                                }
                              >
                                📈 타점
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* 페이징 네비게이션 바 (한 페이지 20건) */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "center",
                  alignItems: "center",
                  gap: "6px",
                  marginTop: "20px",
                  flexWrap: "wrap",
                }}
              >
                {/* 맨 처음으로 */}
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={tradePage <= 1 || tradeLoading}
                  onClick={() => fetchTrades(currentBot?.bot_id || selectedBotId, "live", 1)}
                  style={{ padding: "6px 10px", fontSize: "12px" }}
                >
                  « 처음
                </button>
                {/* 이전 페이지 */}
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={tradePage <= 1 || tradeLoading}
                  onClick={() => fetchTrades(currentBot?.bot_id || selectedBotId, "live", tradePage - 1)}
                  style={{ padding: "6px 12px", fontSize: "12px" }}
                >
                  ‹ 이전
                </button>

                {/* 페이지 번호 버튼들 (현재 페이지 중심 최대 7개) */}
                {(() => {
                  const pages = [];
                  const maxButtons = 7;
                  let start = Math.max(1, tradePage - Math.floor(maxButtons / 2));
                  let end = Math.min(tradeTotalPages, start + maxButtons - 1);
                  if (end - start + 1 < maxButtons) {
                    start = Math.max(1, end - maxButtons + 1);
                  }

                  for (let p = start; p <= end; p++) {
                    pages.push(
                      <button
                        key={p}
                        type="button"
                        className={p === tradePage ? "btn btn-primary" : "btn btn-outline"}
                        disabled={tradeLoading}
                        onClick={() => fetchTrades(currentBot?.bot_id || selectedBotId, "live", p)}
                        style={{
                          padding: "6px 12px",
                          fontSize: "12px",
                          minWidth: "34px",
                          fontWeight: p === tradePage ? 700 : 500,
                        }}
                      >
                        {p}
                      </button>
                    );
                  }
                  return pages;
                })()}

                {/* 다음 페이지 */}
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={tradePage >= tradeTotalPages || tradeLoading}
                  onClick={() => fetchTrades(currentBot?.bot_id || selectedBotId, "live", tradePage + 1)}
                  style={{ padding: "6px 12px", fontSize: "12px" }}
                >
                  다음 ›
                </button>
                {/* 맨 끝으로 */}
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={tradePage >= tradeTotalPages || tradeLoading}
                  onClick={() => fetchTrades(currentBot?.bot_id || selectedBotId, "live", tradeTotalPages)}
                  style={{ padding: "6px 10px", fontSize: "12px" }}
                >
                  마지막 »
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================
            [메뉴 2] 통계 (요구사항 10, 11, 12)
           ============================================================ */}
        {/* [Antigravity-Doc] 탭 2: 수익 통계 대시보드 (실거래/가상거래 모드 전환, 월간 자산 지표, 월별 자산 막대 차트, 일/주/월 차익 선 그래프, 코인/봇 순위, 50건 페이징 전체 원장) */}
        {activeMenu === "stats" && (
          <div>
            <div className="page-header">
              <div>
                <h2 className="page-title">📈 통계</h2>
                <p className="page-desc">
                  통계 시작일({stats.start_date || "2026.10.01"}) 기준 차익 선 그래프 및 다빈도 거래 코인 / 봇별 누적 실현손익입니다.
                </p>
              </div>

              {/* 통계 모드 탭 (실제거래 통계 ↔ 가상거래 10대 봇 통계) */}
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "10px" }}>
                <button
                  type="button"
                  className={`btn ${statsModeTab === "live" ? "btn-primary" : "btn-secondary"}`}
                  onClick={() => {
                    setStatsModeTab("live");
                    fetchStatistics("live");
                    fetchStatsTrades(1, statsTradeFilterBot, "live");
                  }}
                  style={{ padding: "8px 14px", fontSize: "12.5px" }}
                >
                  ⚡ 실제거래 통계
                </button>
                <button
                  type="button"
                  className={`btn ${statsModeTab === "paper" ? "btn-primary" : "btn-secondary"}`}
                  onClick={() => {
                    setStatsModeTab("paper");
                    fetchStatistics("paper");
                    fetchStatsTrades(1, statsTradeFilterBot, "paper");
                  }}
                  style={{ padding: "8px 14px", fontSize: "12.5px" }}
                >
                  🏆 가상거래 10대 봇 통계
                </button>
              </div>
            </div>

            {/* 통계 모드 안내 배너 */}
            <div
              className="card"
              style={{
                marginBottom: "16px",
                padding: "12px 18px",
                background:
                  statsModeTab === "live"
                    ? "linear-gradient(135deg, rgba(239, 68, 68, 0.12) 0%, rgba(69, 10, 10, 0.25) 100%)"
                    : "linear-gradient(135deg, rgba(16, 185, 129, 0.12) 0%, rgba(6, 78, 59, 0.25) 100%)",
                borderColor: statsModeTab === "live" ? "rgba(239, 68, 68, 0.45)" : "rgba(16, 185, 129, 0.45)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "10px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <span style={{ fontSize: "20px" }}>{statsModeTab === "live" ? "⚡" : "🏆"}</span>
                <div>
                  <strong style={{ color: statsModeTab === "live" ? "#fca5a5" : "#6ee7b7" }}>
                    {statsModeTab === "live" ? "현재 [실제거래(Live)] 통계 집계 중" : "현재 [가상거래 10대 봇(Arena)] 통계 집계 중"}
                  </strong>
                  <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "2px" }}>
                    {statsModeTab === "live"
                      ? "업비트 실거래 원장(trades)의 체결 내역을 바탕으로 산출된 실계좌 통계입니다."
                      : "가상거래 전용 원장(paper_trades)에 기록된 10대 알고리즘 모의 체결 통계입니다."}
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <span
                  className={`slippage-pill ${
                    Number(stats.avg_slippage_bps || 0) <= 0
                      ? "slip-good"
                      : Number(stats.avg_slippage_bps || 0) <= 15
                      ? "slip-neutral"
                      : "slip-warn"
                  }`}
                  style={{ fontSize: "12px", padding: "5px 10px" }}
                  title="체결 품질(Execution Quality): 신호 기대가 대비 실제 체결가 슬리피지 평균 (1 bps = 0.01%)"
                >
                  🎯 평균 체결 슬리피지:{" "}
                  {Number(stats.avg_slippage_bps || 0) >= 0
                    ? `+${Number(stats.avg_slippage_bps || 0).toFixed(2)}`
                    : Number(stats.avg_slippage_bps || 0).toFixed(2)}{" "}
                  bps (측정 {stats.execution_quality_summary?.measured_trades_count ?? 0}건)
                </span>
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ padding: "5px 12px", fontSize: "12px" }}
                  onClick={() =>
                    openTradeMarkerChart({
                      market: statsTrades[0]?.market || "KRW-BTC",
                      bot_id: statsTradeFilterBot || "all",
                      mode: statsModeTab,
                      unit: 15,
                    })
                  }
                >
                  📈 캔들 타점 차트 보기
                </button>
              </div>
            </div>

            {/* ============================================================
                [요구사항] 실전 수익 통계 상단: 이번달 1일 시점 평가자산, 현재 시점 평가자산, 금액 증감 및 월별 보유 자산 증감 그래프
               ============================================================ */}
            <div
              className="card"
              style={{
                marginBottom: "20px",
                border: "1px solid rgba(56, 189, 248, 0.35)",
                background: "linear-gradient(135deg, rgba(15, 23, 42, 0.95), rgba(30, 41, 59, 0.85))",
                boxShadow: "0 10px 30px -10px rgba(0, 0, 0, 0.6)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "10px",
                  marginBottom: "16px",
                  borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
                  paddingBottom: "12px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                  <span style={{ fontSize: "22px" }}>💰</span>
                  <div>
                    <h3 style={{ margin: 0, fontSize: "17px", fontWeight: "800", color: "#f8fafc" }}>
                      {statsModeTab === "live" ? "실전 실계좌 자산 평가 및 월간 증감 현황" : "가상거래(10대 봇) 자산 평가 및 월간 증감 현황"}
                    </h3>
                    <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "2px" }}>
                      매달 1일 시점의 평가자산을 자동으로 기록하고, 현재 평가자산과 비교하여 자산 증감(수익/손실)을 실시간 추적합니다.
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span style={{ fontSize: "11.5px", color: "#94a3b8" }}>
                    최근 기록: {stats?.monthly_assets?.updated_at || "-"}
                  </span>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => fetchStatistics(statsModeTab)}
                    style={{ padding: "4px 10px", fontSize: "12px" }}
                    title="자산 스냅샷 및 통계를 새로고침합니다"
                  >
                    🔄 새로고침
                  </button>
                </div>
              </div>

              {/* [Antigravity-Doc] 통계 상단 3대 핵심 자산 지표 카드 (월초 1일 자산 / 현재 자산 / 월간 순증감) */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                  gap: "12px",
                  marginBottom: "20px",
                }}
              >
                {/* 1) 이번달 1일 시점의 평가자산 */}
                <div
                  style={{
                    background: "rgba(15, 23, 42, 0.7)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: "12px",
                    padding: "16px",
                  }}
                >
                  <div
                    style={{
                      fontSize: "12.5px",
                      color: "#94a3b8",
                      marginBottom: "6px",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                  >
                    <span>📅</span>
                    <span>이번달 1일 시점 평가자산</span>
                  </div>
                  <div style={{ fontSize: "22px", fontWeight: "800", color: "#e2e8f0" }}>
                    {stats?.monthly_assets?.current_month?.month_start_balance !== undefined
                      ? `${Math.floor(stats.monthly_assets.current_month.month_start_balance).toLocaleString("ko-KR")}원`
                      : statsModeTab === "live" && upbitAccount?.total_asset_krw !== null
                      ? `${Math.floor(Number(upbitAccount.total_asset_krw)).toLocaleString("ko-KR")}원`
                      : "-"}
                  </div>
                  <div style={{ fontSize: "11.5px", color: "#64748b", marginTop: "6px" }}>
                    기준 시점: {stats?.monthly_assets?.current_month?.snapshot_date || "매월 1일 00:00 KST"}
                  </div>
                </div>

                {/* 2) 현재 시점의 평가자산 */}
                <div
                  style={{
                    background: "rgba(15, 23, 42, 0.7)",
                    border: "1px solid rgba(56, 189, 248, 0.35)",
                    borderRadius: "12px",
                    padding: "16px",
                  }}
                >
                  <div
                    style={{
                      fontSize: "12.5px",
                      color: "#38bdf8",
                      marginBottom: "6px",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                  >
                    <span>⚡</span>
                    <span style={{ fontWeight: "700" }}>현재 시점 평가자산</span>
                  </div>
                  <div style={{ fontSize: "22px", fontWeight: "800", color: "#38bdf8" }}>
                    {stats?.monthly_assets?.current_month?.current_balance !== undefined
                      ? `${Math.floor(stats.monthly_assets.current_month.current_balance).toLocaleString("ko-KR")}원`
                      : statsModeTab === "live" && upbitAccount?.total_asset_krw !== null
                      ? `${Math.floor(Number(upbitAccount.total_asset_krw)).toLocaleString("ko-KR")}원`
                      : "-"}
                  </div>
                  <div style={{ fontSize: "11.5px", color: "#94a3b8", marginTop: "6px" }}>
                    {statsModeTab === "live"
                      ? `원화 ${Math.floor(Number(stats?.monthly_assets?.current_month?.krw_balance ?? upbitAccount?.krw_total ?? upbitAccount?.krw_balance ?? 0)).toLocaleString("ko-KR")}원 · 코인평가 ${Math.floor(Number(stats?.monthly_assets?.current_month?.coin_eval_balance ?? upbitAccount?.total_eval_krw ?? 0)).toLocaleString("ko-KR")}원`
                      : `가상현금 ${Math.floor(Number(stats?.monthly_assets?.current_month?.krw_balance ?? 0)).toLocaleString("ko-KR")}원 · 보유평가 ${Math.floor(Number(stats?.monthly_assets?.current_month?.coin_eval_balance ?? 0)).toLocaleString("ko-KR")}원`}
                  </div>
                </div>

                {/* 3) 금액 증감 현황 (늘었는지 줄었는지 표기) */}
                {(() => {
                  const cur = stats?.monthly_assets?.current_month;
                  const diffAmt = cur ? Number(cur.diff_amount || 0) : 0;
                  const diffRate = cur ? Number(cur.diff_rate || 0) : 0;
                  const isInc = diffAmt > 0;
                  const isDec = diffAmt < 0;
                  const statusBg = isInc
                    ? "rgba(239, 68, 68, 0.12)"
                    : isDec
                    ? "rgba(59, 130, 246, 0.12)"
                    : "rgba(148, 163, 184, 0.12)";
                  const statusBorder = isInc
                    ? "rgba(239, 68, 68, 0.4)"
                    : isDec
                    ? "rgba(59, 130, 246, 0.4)"
                    : "rgba(148, 163, 184, 0.25)";
                  const statusColor = isInc ? "#ef4444" : isDec ? "#3b82f6" : "#94a3b8";

                  return (
                    <div
                      style={{
                        background: statusBg,
                        border: `1px solid ${statusBorder}`,
                        borderRadius: "12px",
                        padding: "16px",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: "6px",
                        }}
                      >
                        <span style={{ fontSize: "12.5px", color: "#94a3b8" }}>월간 자산 증감</span>
                        <span
                          style={{
                            padding: "3px 9px",
                            borderRadius: "6px",
                            fontSize: "11px",
                            fontWeight: "800",
                            background: statusColor,
                            color: "#0f172a",
                          }}
                        >
                          {isInc ? "▲ 금액 증가 (수익)" : isDec ? "▼ 금액 감소 (손실)" : "- 변동 없음 (보합)"}
                        </span>
                      </div>
                      <div style={{ fontSize: "22px", fontWeight: "800", color: statusColor }}>
                        {isInc ? "+" : ""}
                        {Math.floor(diffAmt).toLocaleString("ko-KR")}원
                      </div>
                      <div style={{ fontSize: "12px", fontWeight: "700", color: statusColor, marginTop: "6px" }}>
                        1일 대비 {isInc ? "▲ +" : isDec ? "▼ " : ""}{diffRate.toFixed(2)}% {isInc ? "증가" : isDec ? "감소" : "유지"}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* [Antigravity-Doc] 월별 보유 자산 증감 비교 막대 차트 및 변동 원장 섹션 */}
              <div style={{ borderTop: "1px solid rgba(255, 255, 255, 0.08)", paddingTop: "20px", marginTop: "4px" }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "12px",
                    flexWrap: "wrap",
                    gap: "8px",
                  }}
                >
                  <h4 style={{ margin: 0, fontSize: "15px", fontWeight: "700", color: "#f8fafc" }}>
                    📊 월별 보유 자산 및 증감 추이 그래프 (Monthly Growth Chart)
                  </h4>
                  <span style={{ fontSize: "11.5px", color: "#94a3b8" }}>
                    * 매월 1일 자산 대비 현재/말일 자산의 증감을 비교합니다.
                  </span>
                </div>

                <MonthlyAssetGrowthChart
                  history={stats?.monthly_assets?.history || []}
                  currentMonth={stats?.monthly_assets?.current_month}
                  onRefresh={() => fetchStatistics(statsModeTab)}
                  loading={false}
                />
              </div>
            </div>

            {/* 일간 / 주간 / 월간 탭 */}
            <div className="tab-bar">
              <button
                className={`tab-btn ${statsPeriodTab === "daily" ? "active" : ""}`}
                onClick={() => setStatsPeriodTab("daily")}
              >
                일간 (Daily)
              </button>
              <button
                className={`tab-btn ${statsPeriodTab === "weekly" ? "active" : ""}`}
                onClick={() => setStatsPeriodTab("weekly")}
              >
                주간 (Weekly)
              </button>
              <button
                className={`tab-btn ${statsPeriodTab === "monthly" ? "active" : ""}`}
                onClick={() => setStatsPeriodTab("monthly")}
              >
                월간 (Monthly)
              </button>
            </div>

            {/* 차익 추이 선 그래프 + 하단 일일 수익 게시판 */}
            <ProfitTrendSection
              chartSeries={chartSeries}
              dailySeries={stats?.daily || []}
              periodLabel={periodLabel}
              statsPeriodTab={statsPeriodTab}
              statsModeTab={statsModeTab}
              onOpenTradeChart={openTradeMarkerChart}
            />

            {/* 코인별 누적 손익 순위 게시판 */}
            <div className="card" style={{ marginBottom: "20px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "14px",
                  flexWrap: "wrap",
                  gap: "8px",
                }}
              >
                <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0 }}>
                  다빈도 거래 코인 순위 및 기간별 누적 손익
                </h3>
                <div style={{ fontSize: "12px", display: "flex", gap: "12px" }}>
                  <span className="pnl-profit">● 이익: 빨간색</span>
                  <span className="pnl-loss">● 손해: 파란색</span>
                  <span className="pnl-Zero">● 그 외(0원): 검은색/회색</span>
                </div>
              </div>

              <div className="table-container">
                <table className="board-table">
                  <thead>
                    <tr>
                      <th style={{ width: "60px" }}>순위</th>
                      <th>코인(마켓)</th>
                      <th>총 거래 횟수</th>
                      <th>주간 누적 손익</th>
                      <th>월간 누적 손익</th>
                      <th>연간 누적 손익</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!stats.coin_ranking || stats.coin_ranking.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: "center", padding: "28px", color: "#94a3b8" }}>
                          집계된 코인 거래 통계가 없습니다.
                        </td>
                      </tr>
                    ) : (
                      stats.coin_ranking.map((coin, idx) => (
                        <tr key={coin.market}>
                          <td style={{ fontWeight: 700 }}>{idx + 1}위</td>
                          <td style={{ fontWeight: 700 }}>{coin.market}</td>
                          <td>
                            {coin.trade_count}회{" "}
                            <span style={{ fontSize: "12px", color: "#94a3b8" }}>
                              (완료 {coin.completed_count} / 보유 {coin.holding_count})
                            </span>
                          </td>
                          <td>{renderColoredProfit(coin.weekly_profit)}</td>
                          <td>{renderColoredProfit(coin.monthly_profit)}</td>
                          <td>{renderColoredProfit(coin.yearly_profit)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 봇별 실현손익 기여도 순위 (신규 추가) */}
            {Array.isArray(stats.bot_ranking) && stats.bot_ranking.length > 0 && (
              <div className="card">
                <h3 style={{ fontSize: "16px", fontWeight: 700, marginBottom: "14px" }}>
                  봇별 실현손익 기여도 및 승률 순위
                </h3>
                <div className="table-container">
                  <table className="board-table">
                    <thead>
                      <tr>
                        <th style={{ width: "60px" }}>순위</th>
                        <th>알고리즘 봇</th>
                        <th>총 체결 수</th>
                        <th>승리 / 패배</th>
                        <th>승률</th>
                        <th>총 실현 손익</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.bot_ranking.map((b, idx) => (
                        <tr key={b.bot_id}>
                          <td style={{ fontWeight: 700 }}>{idx + 1}위</td>
                          <td style={{ fontWeight: 700, color: "#f8fafc" }}>
                            {b.nickname || b.bot_id}
                          </td>
                          <td>{b.completed_count}건</td>
                          <td>
                            {b.win_count}승 {b.lose_count}패
                          </td>
                          <td style={{ fontWeight: 700 }}>{b.win_rate_pct}%</td>
                          <td>{renderColoredProfit(b.total_profit)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ============================================================
                [통계 최하단] 거래 내역 및 50건 페이징 게시판 (실거래 / 가상거래 자동 연동)
               ============================================================ */}
            <div className="card" style={{ marginTop: "20px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "16px",
                  flexWrap: "wrap",
                  gap: "12px",
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "#f8fafc" }}>
                      {statsModeTab === "live" ? "⚡ 실제 거래 내역 (Live Trade History)" : "🏆 가상 거래 내역 (Arena Trade History)"}
                    </h3>
                    <span
                      style={{
                        fontSize: "11px",
                        padding: "2px 8px",
                        borderRadius: "12px",
                        background: statsModeTab === "live" ? "rgba(239, 68, 68, 0.2)" : "rgba(16, 185, 129, 0.2)",
                        color: statsModeTab === "live" ? "#fca5a5" : "#6ee7b7",
                        border: `1px solid ${statsModeTab === "live" ? "rgba(239, 68, 68, 0.4)" : "rgba(16, 185, 129, 0.4)"}`,
                        fontWeight: 700,
                      }}
                    >
                      {statsModeTab === "live" ? "실계좌 체결 전용 · 50건 페이징" : "10대 봇 아레나 체결 전용 · 50건 페이징"}
                    </span>
                  </div>
                  <p style={{ fontSize: "12.5px", color: "#94a3b8", marginTop: "4px", margin: "4px 0 0 0" }}>
                    {statsModeTab === "live"
                      ? "업비트 실계좌로 체결된 실제 거래 내역(trades)을 페이지당 50건씩 최신순으로 제공합니다."
                      : "10대 봇 아레나 가상 경쟁 체결 내역(paper_trades)을 페이지당 50건씩 최신순으로 제공합니다."}
                  </p>
                </div>

                {/* 필터 및 컨트롤 바 */}
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                  {/* 원장 건수 표시 배지 */}
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      padding: "5px 12px",
                      borderRadius: "6px",
                      background: statsModeTab === "live" ? "rgba(239, 68, 68, 0.15)" : "rgba(16, 185, 129, 0.15)",
                      border: `1px solid ${statsModeTab === "live" ? "rgba(239, 68, 68, 0.35)" : "rgba(16, 185, 129, 0.35)"}`,
                      fontSize: "12px",
                      fontWeight: 600,
                      color: statsModeTab === "live" ? "#fca5a5" : "#6ee7b7",
                    }}
                  >
                    <span>{statsModeTab === "live" ? "⚡ 실계좌 원장(trades)" : "🏆 가상 원장(paper_trades)"}</span>
                    <span style={{ color: "#ffffff", fontWeight: 700 }}>({statsTradeTotal}건)</span>
                  </div>

                  {/* 봇 필터 선택 */}
                  <select
                    className="form-input"
                    value={statsTradeFilterBot}
                    onChange={(e) => {
                      const newBot = e.target.value;
                      setStatsTradeFilterBot(newBot);
                      fetchStatsTrades(1, newBot);
                    }}
                    style={{
                      width: "auto",
                      padding: "6px 12px",
                      fontSize: "12px",
                      background: "#0f172a",
                      borderColor: "#334155",
                      color: "#f1f5f9",
                    }}
                  >
                    <option value="all">🤖 전체 실전 봇</option>
                    {bots.map((b) => (
                      <option key={b.bot_id} value={b.bot_id}>
                        {b.nickname || b.name}
                      </option>
                    ))}
                  </select>

                  {/* 새로고침 버튼 */}
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={statsTradeLoading}
                    onClick={() => fetchStatsTrades(statsTradePage, statsTradeFilterBot)}
                    style={{ padding: "6px 12px", fontSize: "12px" }}
                    title="실제 거래내역 새로고침"
                  >
                    {statsTradeLoading ? "조회 중..." : "🔄 새로고침"}
                  </button>
                </div>
              </div>

              {/* 건수 요약 표시 줄 */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  fontSize: "12.5px",
                  color: "#94a3b8",
                  padding: "8px 14px",
                  background: "rgba(15, 23, 42, 0.4)",
                  borderRadius: "6px",
                  marginBottom: "12px",
                  border: "1px solid rgba(255, 255, 255, 0.05)",
                }}
              >
                <div>
                  총 <strong style={{ color: "#f8fafc" }}>{statsTradeTotal.toLocaleString()}</strong>건 중{" "}
                  {statsTradeTotal > 0 ? (
                    <span style={{ color: "#38bdf8" }}>
                      {(statsTradePage - 1) * statsTradeLimit + 1} ~ {Math.min(statsTradePage * statsTradeLimit, statsTradeTotal)}건
                    </span>
                  ) : (
                    "0건"
                  )}{" "}
                  표시 (페이지 {statsTradePage} / {statsTradeTotalPages})
                </div>
                <div>
                  <span style={{ color: "#e2e8f0" }}>한 페이지당 50건 표시</span>
                </div>
              </div>

              {/* [Antigravity-Doc] 통계 하단 전체 거래 체결 원장 테이블 (봇 필터 + 50건 단위 페이지네이션) */}
              <div className="table-container">
                <table className="board-table">
                  <thead>
                    <tr>
                      <th style={{ width: "55px", textAlign: "center" }}>번호</th>
                      <th style={{ width: "140px" }}>실전 담당 봇</th>
                      <th style={{ width: "100px" }}>마켓</th>
                      <th>매수 정보 (금액 / 단가 / 수량 / 일시)</th>
                      <th>매도 정보 (금액 / 단가 / 수량 / 일시)</th>
                      <th>실현손익</th>
                      <th style={{ width: "80px", textAlign: "center" }}>상태</th>
                      <th style={{ width: "85px", textAlign: "center" }}>타점</th>
                    </tr>
                  </thead>
                  <tbody>
                    {statsTradeLoading && statsTrades.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: "center", padding: "36px", color: "#94a3b8" }}>
                          거래 내역을 불러오는 중입니다...
                        </td>
                      </tr>
                    ) : statsTrades.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: "center", padding: "36px", color: "#94a3b8" }}>
                          {statsModeTab === "live" ? "체결된 실제 거래 내역이 없습니다." : "체결된 가상 거래 내역이 없습니다."}
                        </td>
                      </tr>
                    ) : (
                      statsTrades.map((t, idx) => {
                        const rowNum = (statsTradePage - 1) * statsTradeLimit + idx + 1;
                        const isSold = t.status === "COMPLETED" && t.sell_amount !== null;
                        const hasSlip =
                          t.slippage_bps !== null &&
                          t.slippage_bps !== undefined &&
                          Number.isFinite(Number(t.slippage_bps));
                        const slipVal = hasSlip ? Number(t.slippage_bps) : 0;

                        return (
                          <tr key={`live-trade-${t.id}-${idx}`}>
                            <td style={{ textAlign: "center", color: "#94a3b8", fontSize: "12px" }}>
                              {rowNum}
                            </td>
                            <td>
                              <div style={{ fontWeight: 700, color: "#f8fafc", fontSize: "13px" }}>
                                {t.bot_nickname || t.nickname || t.bot_id}
                              </div>
                              <div style={{ fontSize: "11px", color: "#64748b" }}>
                                {t.bot_name || t.bot_id}
                              </div>
                            </td>
                            <td style={{ fontWeight: 700, color: "#e2e8f0" }}>{t.market}</td>
                            <td>
                              <div style={{ fontWeight: 700, color: "#f1f5f9" }}>{formatKRW(t.buy_amount)}</div>
                              <div style={{ fontSize: "11.5px", color: "#94a3b8", marginTop: "2px" }}>
                                {formatCoinUnitPrice(t.buy_price)}원 | 수량 {t.buy_volume}
                              </div>
                              <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                                {String(t.buy_date || "").slice(0, 19).replace("T", " ")}
                              </div>
                              {hasSlip && (
                                <div style={{ marginTop: "3px" }}>
                                  <span
                                    className={`slippage-pill ${
                                      slipVal <= 0 ? "slip-good" : slipVal <= 15 ? "slip-neutral" : "slip-warn"
                                    }`}
                                  >
                                    슬리피지 {slipVal >= 0 ? `+${slipVal}` : slipVal} bps
                                  </span>
                                </div>
                              )}
                            </td>
                            <td>
                              {isSold ? (
                                <>
                                  <div style={{ fontWeight: 700, color: "#f1f5f9" }}>{formatKRW(t.sell_amount)}</div>
                                  <div style={{ fontSize: "11.5px", color: "#94a3b8", marginTop: "2px" }}>
                                    {formatCoinUnitPrice(t.sell_price)}원 | 수량 {t.sell_volume}
                                  </div>
                                  <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                                    {String(t.sell_date || "").slice(0, 19).replace("T", " ")}
                                  </div>
                                </>
                              ) : (
                                <span style={{ color: "#38bdf8", fontSize: "12px", fontWeight: 600 }}>
                                  ● 보유 중 (미매도)
                                </span>
                              )}
                            </td>
                            <td>
                              {isSold && t.profit_krw !== null ? (
                                <div>
                                  <div style={{ fontWeight: 700 }}>
                                    {renderColoredProfit(t.profit_krw)}
                                  </div>
                                  <div style={{ fontSize: "11.5px", marginTop: "2px" }}>
                                    <span
                                        className={
                                          Number(t.profit_pct) > 0
                                            ? "pnl-profit"
                                            : Number(t.profit_pct) < 0
                                            ? "pnl-loss"
                                            : "pnl-Zero"
                                        }
                                      style={{ fontWeight: 600 }}
                                    >
                                      {Number(t.profit_pct) > 0 ? `+${t.profit_pct}` : t.profit_pct}%
                                    </span>
                                  </div>
                                </div>
                              ) : (
                                <span style={{ color: "#64748b" }}>-</span>
                              )}
                            </td>
                            <td style={{ textAlign: "center" }}>
                              <span
                                style={{
                                  fontSize: "11px",
                                  padding: "2px 7px",
                                  borderRadius: "6px",
                                  fontWeight: 600,
                                  background:
                                    t.status === "COMPLETED"
                                      ? "rgba(34, 197, 94, 0.15)"
                                      : "rgba(234, 179, 8, 0.15)",
                                  color:
                                    t.status === "COMPLETED" ? "#4ade80" : "#facc15",
                                }}
                              >
                                {t.status === "COMPLETED" ? "완료" : "보유중"}
                              </span>
                            </td>
                            <td style={{ textAlign: "center" }}>
                              <button
                                type="button"
                                className="btn btn-outline"
                                style={{ padding: "3px 8px", fontSize: "11px" }}
                                onClick={() =>
                                  openTradeMarkerChart({
                                    market: t.market || "KRW-BTC",
                                    bot_id: t.bot_id || "all",
                                    mode: statsModeTab,
                                    unit: 15,
                                  })
                                }
                              >
                                📈 차트
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* 페이징 네비게이션 바 (한 화면 50건) */}
              {statsTradeTotalPages > 1 && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "center",
                    alignItems: "center",
                    gap: "6px",
                    marginTop: "20px",
                    flexWrap: "wrap",
                  }}
                >
                  {/* 맨 처음으로 */}
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={statsTradePage <= 1 || statsTradeLoading}
                    onClick={() => fetchStatsTrades(1, statsTradeFilterBot)}
                    style={{ padding: "6px 10px", fontSize: "12px" }}
                  >
                    « 처음
                  </button>
                  {/* 이전 페이지 */}
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={statsTradePage <= 1 || statsTradeLoading}
                    onClick={() => fetchStatsTrades(statsTradePage - 1, statsTradeFilterBot)}
                    style={{ padding: "6px 12px", fontSize: "12px" }}
                  >
                    ‹ 이전
                  </button>

                  {/* 페이지 번호 버튼들 (현재 페이지 중심 최대 7개) */}
                  {(() => {
                    const pages = [];
                    const maxButtons = 7;
                    let start = Math.max(1, statsTradePage - Math.floor(maxButtons / 2));
                    let end = Math.min(statsTradeTotalPages, start + maxButtons - 1);
                    if (end - start + 1 < maxButtons) {
                      start = Math.max(1, end - maxButtons + 1);
                    }

                    for (let p = start; p <= end; p++) {
                      pages.push(
                        <button
                          key={p}
                          type="button"
                          className={p === statsTradePage ? "btn btn-primary" : "btn btn-outline"}
                          disabled={statsTradeLoading}
                          onClick={() => fetchStatsTrades(p, statsTradeFilterBot)}
                          style={{
                            padding: "6px 12px",
                            fontSize: "12px",
                            minWidth: "34px",
                            fontWeight: p === statsTradePage ? 700 : 500,
                          }}
                        >
                          {p}
                        </button>
                      );
                    }
                    return pages;
                  })()}

                  {/* 다음 페이지 */}
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={statsTradePage >= statsTradeTotalPages || statsTradeLoading}
                    onClick={() => fetchStatsTrades(statsTradePage + 1, statsTradeFilterBot)}
                    style={{ padding: "6px 12px", fontSize: "12px" }}
                  >
                    다음 ›
                  </button>
                  {/* 맨 끝으로 */}
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={statsTradePage >= statsTradeTotalPages || statsTradeLoading}
                    onClick={() => fetchStatsTrades(statsTradeTotalPages, statsTradeFilterBot)}
                    style={{ padding: "6px 10px", fontSize: "12px" }}
                  >
                    마지막 »
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* [Antigravity-Doc] 탭 3: 10대 알고리즘 상시 가상 경쟁(Arena) (TOP 3 포디움, 전략군 필터 리더보드, 백테스트/타점 차트 진입, 봇별 가상 포지션, 가상 체결 일지) */}
        {(activeMenu === "arena" || activeMenu === "algo-lab") && (
          <div>
            {/* 페이지 상단 헤더 */}
            <div
              className="page-header"
              style={{ flexDirection: "column", alignItems: "stretch", gap: "12px" }}
            >
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                  <h2 className="page-title">🏆 가상거래 경쟁 (Always-On Arena)</h2>
                  <span
                    style={{
                      fontSize: "12px",
                      padding: "3px 10px",
                      borderRadius: "12px",
                      background: "rgba(16, 185, 129, 0.2)",
                      color: "#34d399",
                      border: "1px solid rgba(16, 185, 129, 0.4)",
                      fontWeight: 700,
                    }}
                  >
                    24시간 무중단 상시 가상 시뮬레이션
                  </span>
                </div>
                <p className="page-desc">
                  수익률이 검증된 10대 코인 알고리즘 봇이 24시간 실시간 업비트 시세를 바탕으로 무중단 가상 경쟁을 펼치며, 실시간 수익률 리더보드를 산출합니다.
                </p>
              </div>

              {/* 하단 단일 행 액션 버튼 바 */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "12px",
                  flexWrap: "nowrap",
                  overflowX: "auto",
                  paddingTop: "4px",
                }}
              >
                <span
                  style={{
                    fontSize: "12px",
                    color: "var(--text-secondary)",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                >
                  최근 갱신: {algoLabLastUpdated || "-"} (9초 상시)
                </span>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    flexWrap: "nowrap",
                    flexShrink: 0,
                  }}
                >
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => handleOpenBacktestModal(selectedAlgoModelId)}
                    style={{
                      padding: "8px 14px",
                      fontSize: "12.5px",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      background: "linear-gradient(135deg, #0ea5e9, #4f46e5)",
                      borderColor: "#38bdf8",
                      color: "#f8fafc",
                      fontWeight: 800,
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                    title="과거 캔들 기반 정량 백테스팅 및 In-Sample(70%)/Out-of-Sample(30%) 워크포워드 검증을 실행합니다."
                  >
                    <span>📊</span>
                    <span>백테스트 검증</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleExecuteRotationNow}
                    disabled={rotationExecuting}
                    style={{
                      padding: "8px 14px",
                      fontSize: "12.5px",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      background: "linear-gradient(135deg, #f59e0b, #d97706)",
                      borderColor: "#fbbf24",
                      color: "#0f172a",
                      fontWeight: 800,
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                    title="3대 전략군(추세·스윙 / 변동성·돌파 / 역추세·그리드)별 1위 봇 3개를 즉시 실전 배치합니다."
                  >
                    <span>{rotationExecuting ? "⏳" : "🏆"}</span>
                    <span>{rotationExecuting ? "전략별 1위 선출 중..." : "전략별 1위 봇 즉시 실전 배치"}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleRunAlgoLabCycle}
                    disabled={algoLabCycleRunning}
                    style={{
                      padding: "8px 14px",
                      fontSize: "12.5px",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                  >
                    <span>{algoLabCycleRunning ? "⏳" : "🔄"}</span>
                    <span>{algoLabCycleRunning ? "시뮬레이션 중..." : "즉시 시뮬레이션 1사이클"}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={handleResetAlgoLab}
                    disabled={algoLabLoading}
                    style={{
                      padding: "8px 14px",
                      fontSize: "12.5px",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                    title="가상거래 전용 원장(paper_trades)과 10대 봇 가상 잔고를 1,000만 원으로 리셋합니다."
                  >
                    초기화 (가상거래 리셋)
                  </button>
                </div>
              </div>
            </div>

            {/* Always-On 상시 가동 상태 배너 */}
            <div className="arena-status-banner">
              <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                <span className="arena-pulse-badge">
                  <span className="arena-pulse-dot" />
                  🟢 상시 가상 시뮬레이션 가동 중 (LLM 필터 제외 · 100% 순수 알고리즘 실시간 경쟁)
                </span>
                <span style={{ fontSize: "12px", color: "#94a3b8" }}>
                  * 시작/중지 버튼 없이 10개 봇이 상시 경쟁하며, 수익률 상위 봇을 설정 메뉴에서 선택하여 실전 매매에 즉시 투입할 수 있습니다.
                </span>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => handleMenuChange("settings")}
                style={{
                  padding: "6px 14px",
                  fontSize: "12px",
                  borderColor: "rgba(99, 102, 241, 0.4)",
                  color: "#c7d2fe",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
              >
                ⚙️ 실전 담당 봇 선택 및 투자금 배분 설정 →
              </button>
            </div>

            {/* [Antigravity-Doc] 가상 Arena 상위 1~3위 봇 포디움 카드 (Gold/Silver/Bronze) */}
            <div className="podium-container">
              {algoModels.slice(0, 3).map((m, idx) => {
                const rankNum = idx + 1;
                const isFirst = rankNum === 1;
                const badgeClass = isFirst ? "gold" : rankNum === 2 ? "silver" : "bronze";
                const medalIcon = isFirst ? "🥇 1위 (챔피언)" : rankNum === 2 ? "🥈 2위" : "🥉 3위";
                const profitRate = Number(m.profit_rate_pct || 0);

                return (
                  <div key={m.bot_id || m.model_id} className={`podium-card ${badgeClass}`}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px", gap: "6px", flexWrap: "wrap" }}>
                      <span style={{ fontSize: "15px", fontWeight: 800 }}>{medalIcon}</span>
                      <div style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
                        {Boolean(m.is_group_champion) && (
                          <span
                            style={{
                              fontSize: "10.5px",
                              padding: "2px 7px",
                              borderRadius: "6px",
                              background: "rgba(251, 191, 36, 0.22)",
                              color: "#fde68a",
                              border: "1px solid rgba(251, 191, 36, 0.55)",
                              fontWeight: 800,
                            }}
                          >
                            👑 전략군 1위
                          </span>
                        )}
                        {Number(m.is_selected_for_live) === 1 && (
                          <span className="badge-live-selected">⚡ 실전 담당 중</span>
                        )}
                      </div>
                    </div>

                    <div style={{ fontSize: "17px", fontWeight: 800, color: "#f8fafc", marginBottom: "6px", display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                      <span>{m.nickname || m.name}</span>
                      {m.bot_id === "bot_10" && (
                        <span style={{ fontSize: "10.5px", padding: "1px 6px", borderRadius: "4px", background: "rgba(148, 163, 184, 0.16)", color: "#cbd5e1", fontWeight: 700 }}>
                          VWAP & LRC
                        </span>
                      )}
                    </div>
                    <div style={{ marginBottom: "8px", display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
                      {renderStrategyGroupBadge(m, { showSubType: true, compact: true })}
                    </div>
                    <div style={{ fontSize: "12px", color: "#94a3b8", marginBottom: "14px", minHeight: "34px", lineHeight: "1.4" }}>
                      {m.description}
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginTop: "auto" }}>
                      <div className="meta-item">
                        <span className="meta-label">실시간 누적 수익률</span>
                        <span
                          className="meta-value"
                          style={{
                            fontSize: "20px",
                            fontWeight: 800,
                            color: profitRate > 0 ? "#ef4444" : profitRate < 0 ? "#3b82f6" : "#f8fafc",
                          }}
                        >
                          {profitRate > 0 ? `+${profitRate}%` : `${profitRate}%`}
                        </span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">총 평가자산</span>
                        <span className="meta-value" style={{ fontSize: "15px", fontWeight: 700 }}>
                          {formatKRW(m.eval_assets_krw)}
                        </span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">실현손익 (전적)</span>
                        <span className="meta-value" style={{ fontSize: "13px" }}>
                          {renderColoredProfit(m.realized_profit_krw || m.cumulative_profit_krw)}{" "}
                          <span style={{ fontSize: "11px", color: "#94a3b8" }}>
                            ({m.win_trades || 0}승 {m.lose_trades || 0}패)
                          </span>
                        </span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">승률 / MDD</span>
                        <span className="meta-value" style={{ fontSize: "13px", color: "#cbd5e1" }}>
                          {m.win_rate_pct || 0}% / <span style={{ color: "#f87171" }}>-{m.mdd_pct || 0}%</span>
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* [Antigravity-Doc] 10대 알고리즘 실시간 수익률·승률·MDD·AI 게이트웨이 통합 리더보드 테이블 */}
            <div className="card" style={{ marginBottom: "20px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "14px",
                  flexWrap: "wrap",
                  gap: "8px",
                }}
              >
                <div>
                  <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0 }}>
                    10대 알고리즘 실시간 수익률 랭킹 보드 (순수 수식/기술지표 기반)
                  </h3>
                  <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "3px" }}>
                    * 행을 클릭하면 하단에 해당 봇의 가상 체결 이력만 필터링되어 표시됩니다.
                  </div>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "10px", alignItems: "center" }}>
                    <button
                      type="button"
                      onClick={() => setArenaGroupFilter("ALL")}
                      style={{
                        padding: "4px 10px",
                        borderRadius: "999px",
                        fontSize: "11.5px",
                        fontWeight: 700,
                        cursor: "pointer",
                        border: arenaGroupFilter === "ALL" ? "1px solid #60a5fa" : "1px solid #334155",
                        background: arenaGroupFilter === "ALL" ? "rgba(59, 130, 246, 0.2)" : "rgba(15, 23, 42, 0.7)",
                        color: arenaGroupFilter === "ALL" ? "#93c5fd" : "#94a3b8",
                      }}
                    >
                      전체 ({algoModels.length})
                    </button>
                    {STRATEGY_GROUP_ORDER_UI.map((groupCode) => {
                      const gMeta = STRATEGY_GROUP_META_UI[groupCode];
                      const count = algoModels.filter((m) => getBotStrategyMeta(m).groupCode === groupCode).length;
                      const isActive = arenaGroupFilter === groupCode;
                      return (
                        <button
                          key={groupCode}
                          type="button"
                          onClick={() => setArenaGroupFilter(groupCode)}
                          style={{
                            padding: "4px 10px",
                            borderRadius: "999px",
                            fontSize: "11.5px",
                            fontWeight: 700,
                            cursor: "pointer",
                            border: isActive ? `1px solid ${gMeta.border}` : "1px solid #334155",
                            background: isActive ? gMeta.bg : "rgba(15, 23, 42, 0.7)",
                            color: isActive ? gMeta.color : "#94a3b8",
                          }}
                        >
                          {gMeta.icon} {gMeta.group} ({count})
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <button
                    type="button"
                    className={`btn ${selectedAlgoModelId === "all" ? "btn-primary" : "btn-secondary"}`}
                    onClick={() => {
                      setSelectedAlgoModelId("all");
                      fetchAlgoLabTrades("all");
                    }}
                    style={{ padding: "5px 12px", fontSize: "12px" }}
                  >
                    전체 봇 체결 보기
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => handleMenuChange("settings")}
                    style={{ padding: "5px 12px", fontSize: "12px", borderColor: "#6366f1", color: "#a5b4fc" }}
                  >
                    ⚙️ 실전 봇 선택하러 가기
                  </button>
                </div>
              </div>

              <div className="table-container">
                <table className="board-table">
                  <thead>
                    <tr>
                      <th style={{ width: "70px", textAlign: "center" }}>순위</th>
                      <th>봇 별명 / 알고리즘명</th>
                      <th>전략군</th>
                      <th style={{ textAlign: "right" }}>누적 수익률</th>
                      <th style={{ textAlign: "right" }}>최근 7일 수익률</th>
                      <th style={{ textAlign: "right" }}>로테이션 점수</th>
                      <th style={{ textAlign: "right" }}>총 평가자산</th>
                      <th style={{ textAlign: "right" }}>실현손익</th>
                      <th style={{ textAlign: "center" }}>승률 (전적)</th>
                      <th style={{ textAlign: "center" }}>MDD</th>
                      <th style={{ textAlign: "center" }}>보유 포지션</th>
                      <th style={{ textAlign: "center" }}>실전 담당</th>
                      <th>최근 시그널 상태</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const filteredArenaModels =
                        arenaGroupFilter === "ALL"
                          ? algoModels
                          : algoModels.filter((m) => getBotStrategyMeta(m).groupCode === arenaGroupFilter);
                      if (filteredArenaModels.length === 0) {
                        return (
                          <tr>
                            <td colSpan={13} style={{ textAlign: "center", padding: "32px", color: "#94a3b8" }}>
                              {algoModels.length === 0
                                ? "가상 경쟁 리더보드 데이터를 집계하는 중입니다..."
                                : "선택한 전략군에 해당하는 봇이 없습니다."}
                            </td>
                          </tr>
                        );
                      }
                      return filteredArenaModels.map((m) => {
                        const isSelected = selectedAlgoModelId === m.bot_id;
                        const profitRate = Number(m.profit_rate_pct || 0);
                        const weeklyRate = Number(m.weekly_return_pct ?? profitRate);
                        const rotScore = Number(m.rotation_score ?? 0);
                        const isLiveSelected = Number(m.is_selected_for_live) === 1;
                        const isGroupChamp = Boolean(m.is_group_champion);

                        return (
                          <tr
                            key={m.bot_id}
                            onClick={() => {
                              setSelectedAlgoModelId(m.bot_id);
                              fetchAlgoLabTrades(m.bot_id);
                            }}
                            style={{
                              cursor: "pointer",
                              background: isSelected
                                ? "rgba(99, 102, 241, 0.12)"
                                : isGroupChamp
                                ? "rgba(251, 191, 36, 0.05)"
                                : "transparent",
                            }}
                          >
                            <td style={{ textAlign: "center", fontWeight: 800 }}>
                              {m.rank === 1 ? "🥇 1위" : m.rank === 2 ? "🥈 2위" : m.rank === 3 ? "🥉 3위" : `${m.rank}위`}
                            </td>
                            <td>
                              <div style={{ fontWeight: 700, fontSize: "14px", color: "#f8fafc", display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                <span>{m.nickname || m.name}</span>
                                {m.bot_id === "bot_10" && (
                                  <span style={{ fontSize: "10.5px", padding: "1px 6px", borderRadius: "4px", background: "rgba(148, 163, 184, 0.16)", color: "#cbd5e1", fontWeight: 700 }}>
                                    VWAP & LRC
                                  </span>
                                )}
                                {isGroupChamp && (
                                  <span
                                    style={{
                                      fontSize: "10.5px",
                                      padding: "2px 7px",
                                      borderRadius: "6px",
                                      background: "rgba(251, 191, 36, 0.22)",
                                      color: "#fde68a",
                                      border: "1px solid rgba(251, 191, 36, 0.55)",
                                      fontWeight: 800,
                                    }}
                                    title={`그룹 내 1위 챔피언 · 차기 실전 후보 (${m.evaluation_basis === "ROLLING_7D" ? "7일 평가" : "누적 폴백"})`}
                                  >
                                    👑 전략군 1위 (차기 실전 후보)
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: "11.5px", color: "#94a3b8" }}>{m.name}</div>
                            </td>
                            <td>
                              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "4px" }}>
                                {renderStrategyGroupBadge(m, { showSubType: true, compact: true })}
                              </div>
                            </td>
                            <td
                              style={{
                                textAlign: "right",
                                fontWeight: 800,
                                fontSize: "15px",
                                color: profitRate > 0 ? "#ef4444" : profitRate < 0 ? "#3b82f6" : "#f8fafc",
                              }}
                            >
                              {profitRate > 0 ? `+${profitRate}%` : `${profitRate}%`}
                            </td>
                            <td
                              style={{
                                textAlign: "right",
                                fontWeight: 700,
                                fontSize: "13.5px",
                                color: weeklyRate > 0 ? "#f87171" : weeklyRate < 0 ? "#60a5fa" : "#cbd5e1",
                              }}
                            >
                              <div>{weeklyRate > 0 ? `+${weeklyRate}%` : `${weeklyRate}%`}</div>
                              <div style={{ fontSize: "10.5px", color: "#94a3b8", fontWeight: 500 }}>
                                7일 {m.weekly_trade_count ?? 0}회
                              </div>
                            </td>
                            <td style={{ textAlign: "right", fontWeight: 700, fontSize: "13px", color: isGroupChamp ? "#fde68a" : "#cbd5e1" }}>
                              <div>{rotScore > 0 ? `+${rotScore.toFixed(2)}` : rotScore.toFixed(2)}</div>
                              <div style={{ fontSize: "10.5px", color: "#94a3b8", fontWeight: 500 }}>
                                그룹 #{m.group_rank || "-"}
                              </div>
                            </td>
                            <td style={{ textAlign: "right", fontWeight: 700 }}>
                              {formatKRW(m.eval_assets_krw)}
                            </td>
                            <td style={{ textAlign: "right" }}>
                              {renderColoredProfit(m.realized_profit_krw || m.cumulative_profit_krw)}
                            </td>
                            <td style={{ textAlign: "center" }}>
                              <span style={{ fontWeight: 600 }}>{m.win_rate_pct || 0}%</span>{" "}
                              <span style={{ fontSize: "11px", color: "#94a3b8" }}>
                                ({m.win_trades || 0}승 {m.lose_trades || 0}패)
                              </span>
                            </td>
                            <td style={{ textAlign: "center", color: "#f87171", fontWeight: 600 }}>
                              -{m.mdd_pct || 0}%
                            </td>
                            <td style={{ textAlign: "center" }}>
                              <span
                                style={{
                                  padding: "2px 8px",
                                  borderRadius: "10px",
                                  fontSize: "12px",
                                  fontWeight: 700,
                                  background: (m.open_positions_count || 0) > 0 ? "rgba(56, 189, 248, 0.2)" : "rgba(148, 163, 184, 0.1)",
                                  color: (m.open_positions_count || 0) > 0 ? "#38bdf8" : "#94a3b8",
                                }}
                              >
                                {m.open_positions_count || 0}건
                              </span>
                            </td>
                            <td style={{ textAlign: "center" }}>
                              {isLiveSelected ? (
                                <span className="badge-live-selected">⚡ 실전</span>
                              ) : (
                                <span style={{ fontSize: "12px", color: "#64748b" }}>가상</span>
                              )}
                            </td>
                            <td>
                              <span style={{ fontSize: "12.5px", color: "#cbd5e1" }}>
                                {m.last_signal_text}
                              </span>
                            </td>
                          </tr>
                        );
                      });
                    })()}
                  </tbody>
                </table>
              </div>
            </div>

            {/* [Antigravity-Doc] 아레나 10대 봇별 가상 보유 포지션 격리 뷰어 */}
            {algoModels.length > 0 && (() => {
              const targetArenaBot =
                algoModels.find((m) => m.bot_id === selectedAlgoModelId) || algoModels[0];
              const arenaPositions = Array.isArray(targetArenaBot?.open_positions)
                ? targetArenaBot.open_positions
                : [];
              const arenaBuySum = Math.floor(
                arenaPositions.reduce((acc, p) => acc + Number(p.buy_amount || 0), 0)
              );
              const arenaEvalSum = Math.floor(
                arenaPositions.reduce((acc, p) => acc + Number(p.eval_krw ?? p.buy_amount ?? 0), 0)
              );
              const arenaUnrealizedKrw = Math.floor(arenaEvalSum - arenaBuySum);
              const arenaUnrealizedPct =
                arenaBuySum > 0
                  ? Number((((arenaEvalSum - arenaBuySum) / arenaBuySum) * 100).toFixed(2))
                  : 0;

              return (
                <div className="card" style={{ marginBottom: "20px" }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: "12px",
                      flexWrap: "wrap",
                      gap: "8px",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                      <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0 }}>
                        📦 봇별 보유 현황 목록 ({targetArenaBot?.nickname || targetArenaBot?.name})
                      </h3>
                      <span
                        style={{
                          fontSize: "11.5px",
                          padding: "2px 9px",
                          borderRadius: "6px",
                          background:
                            arenaPositions.length > 0
                              ? "rgba(56, 189, 248, 0.16)"
                              : "rgba(148, 163, 184, 0.12)",
                          border: `1px solid ${
                            arenaPositions.length > 0
                              ? "rgba(56, 189, 248, 0.35)"
                              : "rgba(148, 163, 184, 0.25)"
                          }`,
                          color: arenaPositions.length > 0 ? "#38bdf8" : "#94a3b8",
                          fontWeight: 700,
                        }}
                      >
                        {targetArenaBot?.nickname || targetArenaBot?.name} 소유 포지션 {arenaPositions.length}건
                      </span>
                    </div>
                    <span style={{ fontSize: "12px", color: "#94a3b8" }}>
                      * 상단 리더보드 행 또는 아래 봇 버튼을 클릭하면 해당 봇이 소유한 보유 코인만 표시됩니다.
                    </span>
                  </div>

                  {/* 10대 봇 클릭 탭 바 */}
                  <div
                    style={{
                      display: "flex",
                      gap: "6px",
                      flexWrap: "wrap",
                      marginBottom: "12px",
                      padding: "10px 12px",
                      background: "rgba(15, 23, 42, 0.55)",
                      borderRadius: "10px",
                      border: "1px solid rgba(148, 163, 184, 0.14)",
                    }}
                  >
                    {algoModels.map((m) => {
                      const isActive = targetArenaBot?.bot_id === m.bot_id;
                      const posCount = Array.isArray(m.open_positions)
                        ? m.open_positions.length
                        : Number(m.open_positions_count || 0);
                      const stratMeta = getBotStrategyMeta(m);
                      return (
                        <button
                          key={`arena-holding-tab-${m.bot_id}`}
                          type="button"
                          onClick={() => {
                            setSelectedAlgoModelId(m.bot_id);
                            fetchAlgoLabTrades(m.bot_id);
                          }}
                          style={{
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "6px",
                            padding: "6px 11px",
                            borderRadius: "8px",
                            fontSize: "12px",
                            fontWeight: isActive ? 800 : 600,
                            background: isActive
                              ? "linear-gradient(135deg, rgba(99, 102, 241, 0.3), rgba(59, 130, 246, 0.2))"
                              : "rgba(15, 23, 42, 0.82)",
                            border: isActive
                              ? "1.5px solid #6366f1"
                              : "1px solid rgba(148, 163, 184, 0.22)",
                            color: isActive ? "#f8fafc" : "#cbd5e1",
                          }}
                        >
                          <span>{stratMeta.icon} {m.nickname || m.name}</span>
                          <span
                            style={{
                              fontSize: "10.5px",
                              padding: "1px 6px",
                              borderRadius: "999px",
                              background:
                                posCount > 0
                                  ? "rgba(56, 189, 248, 0.2)"
                                  : "rgba(148, 163, 184, 0.12)",
                              color: posCount > 0 ? "#38bdf8" : "#94a3b8",
                              fontWeight: 700,
                            }}
                          >
                            보유 {posCount}건
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* 선택된 봇의 보유 요약 */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "12px",
                      padding: "8px 14px",
                      background: "rgba(15, 23, 42, 0.4)",
                      borderRadius: "6px",
                      marginBottom: "12px",
                      border: "1px solid rgba(255, 255, 255, 0.05)",
                      fontSize: "12.5px",
                      color: "#cbd5e1",
                    }}
                  >
                    <div>
                      소유 봇: <strong style={{ color: "#f8fafc" }}>{targetArenaBot?.nickname || targetArenaBot?.name}</strong> · 보유{" "}
                      <strong style={{ color: "#38bdf8" }}>{arenaPositions.length}건</strong>
                    </div>
                    <div style={{ display: "flex", gap: "16px", flexWrap: "wrap" }}>
                      <span>매수총액: <strong style={{ color: "#f8fafc" }}>{formatKRW(arenaBuySum)}</strong></span>
                      <span>평가총액: <strong style={{ color: "#f8fafc" }}>{formatKRW(arenaEvalSum)}</strong></span>
                      <span>
                        미실현손익:{" "}
                        <strong
                          style={{
                            color:
                              arenaUnrealizedKrw > 0
                                ? "#ef4444"
                                : arenaUnrealizedKrw < 0
                                ? "#3b82f6"
                                : "#cbd5e1",
                          }}
                        >
                          {arenaUnrealizedKrw > 0 ? "+" : ""}
                          {arenaUnrealizedKrw.toLocaleString("ko-KR")}원 (
                          {arenaUnrealizedPct > 0 ? `+${arenaUnrealizedPct}` : arenaUnrealizedPct}%)
                        </strong>
                      </span>
                      <span>가용 현금: <strong style={{ color: "#a5b4fc" }}>{formatKRW(targetArenaBot?.cash_krw || 0)}</strong></span>
                    </div>
                  </div>

                  <div className="table-container">
                    <table className="board-table">
                      <thead>
                        <tr>
                          <th style={{ width: "55px", textAlign: "center" }}>번호</th>
                          <th>보유 코인(마켓)</th>
                          <th>소유 봇</th>
                          <th style={{ textAlign: "right" }}>보유 수량</th>
                          <th style={{ textAlign: "right" }}>매수가 / 현재가</th>
                          <th style={{ textAlign: "right" }}>매수금액 / 평가금액</th>
                          <th style={{ textAlign: "right" }}>미실현 평가손익</th>
                          <th>매수 일시</th>
                        </tr>
                      </thead>
                      <tbody>
                        {arenaPositions.length === 0 ? (
                          <tr>
                            <td colSpan={8} style={{ textAlign: "center", padding: "28px", color: "#94a3b8" }}>
                              현재 <strong>[{targetArenaBot?.nickname || targetArenaBot?.name}]</strong> 봇이 소유(보유) 중인 가상 포지션이 없습니다.
                            </td>
                          </tr>
                        ) : (
                          arenaPositions.map((pos, idx) => {
                            const buyAmt = Math.floor(Number(pos.buy_amount || 0));
                            const evalAmt = Math.floor(Number(pos.eval_krw ?? buyAmt));
                            const pnlKrw = evalAmt - buyAmt;
                            const pnlPct = Number(pos.pnl_pct || 0);
                            return (
                              <tr key={`arena-pos-${targetArenaBot.bot_id}-${pos.id || idx}`}>
                                <td style={{ textAlign: "center", color: "#94a3b8" }}>{idx + 1}</td>
                                <td style={{ fontWeight: 700, color: "#f8fafc" }}>{pos.market}</td>
                                <td>
                                  <span
                                    style={{
                                      fontSize: "11.5px",
                                      padding: "2px 8px",
                                      borderRadius: "6px",
                                      background: "rgba(99, 102, 241, 0.16)",
                                      border: "1px solid rgba(99, 102, 241, 0.35)",
                                      color: "#a5b4fc",
                                      fontWeight: 700,
                                    }}
                                  >
                                    {targetArenaBot.nickname || targetArenaBot.name}
                                  </span>
                                </td>
                                <td style={{ textAlign: "right", fontFamily: "monospace" }}>
                                  {Number(pos.volume || 0).toLocaleString("ko-KR", { maximumFractionDigits: 8 })}
                                </td>
                                <td style={{ textAlign: "right" }}>
                                  <div style={{ fontSize: "12px", color: "#94a3b8" }}>
                                    매수 {formatCoinUnitPrice(pos.avg_buy_price)}원
                                  </div>
                                  <div style={{ fontSize: "12.5px", fontWeight: 700, color: "#f8fafc" }}>
                                    현재 {formatCoinUnitPrice(pos.current_price || pos.avg_buy_price)}원
                                  </div>
                                </td>
                                <td style={{ textAlign: "right" }}>
                                  <div style={{ fontSize: "12px", color: "#94a3b8" }}>매수 {formatKRW(buyAmt)}</div>
                                  <div style={{ fontSize: "12.5px", fontWeight: 700, color: "#f8fafc" }}>평가 {formatKRW(evalAmt)}</div>
                                </td>
                                <td style={{ textAlign: "right" }}>
                                  <div style={{ fontWeight: 700 }}>{renderColoredProfit(pnlKrw)}</div>
                                  <div
                                    style={{
                                      fontSize: "11.5px",
                                      fontWeight: 700,
                                      color: pnlPct > 0 ? "#ef4444" : pnlPct < 0 ? "#3b82f6" : "#94a3b8",
                                    }}
                                  >
                                    ({pnlPct > 0 ? `+${pnlPct}` : pnlPct}%)
                                  </div>
                                </td>
                                <td style={{ fontSize: "12px", color: "#94a3b8" }}>
                                  {String(pos.created_at || "-").slice(0, 19).replace("T", " ")}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}

            {/* [Antigravity-Doc] 아레나 하단 가상 매매 체결 일지(`paper_trades`) 테이블 */}
            <div className="card">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "14px",
                  flexWrap: "wrap",
                  gap: "8px",
                }}
              >
                <div>
                  <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0 }}>
                    실시간 가상 매매 체결 이력{" "}
                    {selectedAlgoModelId !== "all" && (
                      <span style={{ color: "#a5b4fc", fontSize: "14px" }}>
                        ({algoModels.find((m) => m.bot_id === selectedAlgoModelId)?.nickname || selectedAlgoModelId})
                      </span>
                    )}
                  </h3>
                  <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "2px" }}>
                    실거래와 분리된 전용 가상 원장(paper_trades)에 기록된 모의 체결 내역입니다. (수수료 0.05% 반영)
                  </div>
                </div>

                {selectedAlgoModelId !== "all" && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setSelectedAlgoModelId("all");
                      fetchAlgoLabTrades("all");
                    }}
                    style={{ padding: "4px 10px", fontSize: "12px" }}
                  >
                    ✕ 필터 해제 (전체 내역)
                  </button>
                )}
              </div>

              <div className="table-container">
                <table className="board-table">
                  <thead>
                    <tr>
                      <th style={{ width: "60px" }}>번호</th>
                      <th>알고리즘 봇</th>
                      <th>코인(마켓)</th>
                      <th>매수가 / 매수금액</th>
                      <th>매도가 / 매도금액</th>
                      <th>매수일시</th>
                      <th>매도일시</th>
                      <th>실현손익</th>
                      <th>체결 사유</th>
                    </tr>
                  </thead>
                  <tbody>
                    {algoTrades.length === 0 ? (
                      <tr>
                        <td colSpan={9} style={{ textAlign: "center", padding: "28px", color: "#94a3b8" }}>
                          기록된 가상 매매 체결 이력이 없습니다. 상시 가상 시뮬레이션에 의해 시그널 발생 시 자동 체결됩니다.
                        </td>
                      </tr>
                    ) : (
                      algoTrades.map((t, idx) => (
                        <tr key={t.id || idx}>
                          <td>{algoTrades.length - idx}</td>
                          <td style={{ fontWeight: 700, color: "#cbd5e1" }}>
                            {t.nickname || t.bot_name || t.bot_id}
                          </td>
                          <td style={{ fontWeight: 700 }}>{t.market}</td>
                          <td>
                            <div>{formatKRW(t.buy_amount)}</div>
                            <div style={{ fontSize: "11px", color: "#94a3b8" }}>
                              {formatCoinUnitPrice(t.buy_price)}원
                            </div>
                          </td>
                          <td>
                            {t.sell_amount ? (
                              <>
                                <div>{formatKRW(t.sell_amount)}</div>
                                <div style={{ fontSize: "11px", color: "#94a3b8" }}>
                                  {formatCoinUnitPrice(t.sell_price)}원
                                </div>
                              </>
                            ) : (
                              <span style={{ color: "#38bdf8", fontSize: "12px", fontWeight: 600 }}>보유 중</span>
                            )}
                          </td>
                          <td style={{ fontSize: "12px", color: "#94a3b8" }}>{t.buy_date}</td>
                          <td style={{ fontSize: "12px", color: "#94a3b8" }}>{t.sell_date || "-"}</td>
                          <td>
                            {t.profit_krw !== null && t.profit_krw !== undefined ? (
                              <div>
                                {renderColoredProfit(t.profit_krw)}{" "}
                                <span style={{ fontSize: "11px", color: "#94a3b8" }}>
                                  ({t.profit_pct > 0 ? `+${t.profit_pct}` : t.profit_pct}%)
                                </span>
                              </div>
                            ) : (
                              "-"
                            )}
                          </td>
                          <td>
                            <span
                              style={{
                                fontSize: "12px",
                                color: t.status === "HOLDING" ? "#eab308" : "#94a3b8",
                              }}
                            >
                              {t.sell_reason || t.buy_reason || (t.status === "HOLDING" ? "포지션 보유 중" : "체결 완료")}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================
            [메뉴] 실시간 뉴스 피드 & LLM 감성 분석 (50건 페이지네이션, 날짜/키워드 검색, AI 뉴스 판단)
           ============================================================ */}
        {/* [Antigravity-Doc] 탭 4: 실시간 암호화폐 뉴스 피드 & 뉴스 기반 AI 종합 판단 (SSE 스트리밍, 날짜/키워드/해시태그 검색, 50건 페이징) */}
        {activeMenu === "news" && (
          <div>
            <div className="page-header">
              <div>
                <h2 className="page-title">실시간 뉴스 & LLM 감성 피드</h2>
                <p className="page-desc">
                  주요 가상자산 언론사 및 구글 뉴스를 실시간 수집하고 호재(상승)/악재(하락)/중립 감성 분석 및 키워드를 태깅합니다.
                </p>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                {newsNotice && (
                  <span style={{ fontSize: "13px", color: "#38bdf8", fontWeight: 600 }}>
                    {newsNotice}
                  </span>
                )}
                <button
                  type="button"
                  className={`btn ${notificationPermission === "granted" ? "btn-outline" : "btn-primary"}`}
                  onClick={async () => {
                    if (notificationPermission === "granted") {
                      showWebPushNotification("AI 뉴스 분석 완료", "ai 분석이 완료되었습니다", {
                        tag: `push-test-${Date.now()}`,
                      });
                      try {
                        await fetch(`${API_BASE}/api/push/test`, { method: "POST" });
                      } catch (e) {}
                    } else {
                      await registerAndSubscribePush(true);
                    }
                  }}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    borderColor: notificationPermission === "granted" ? "rgba(74, 222, 128, 0.4)" : undefined,
                    color: notificationPermission === "granted" ? "#4ade80" : undefined,
                  }}
                  title={
                    notificationPermission === "granted"
                      ? "웹푸시 알림이 활성화되어 있습니다. 클릭 시 즉시 테스트 알림을 발송합니다."
                      : "뉴스 AI 분석 완료 시 'ai 분석이 완료되었습니다' 알림을 받으려면 클릭하여 웹푸시를 켜세요."
                  }
                >
                  <span>{notificationPermission === "granted" ? "🔔" : "🔕"}</span>
                  <span>{notificationPermission === "granted" ? "웹푸시 켜짐 (테스트)" : "웹푸시 알림 켜기"}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleRefreshNews}
                  disabled={newsRefreshing}
                  style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
                >
                  <span>{newsRefreshing ? "⏳" : "🔄"}</span>
                  <span>{newsRefreshing ? "뉴스 수집 중..." : "최신 뉴스 즉시 수집"}</span>
                </button>
              </div>
            </div>

            {/* ============================================================
                요구사항: 뉴스를 기반으로 한 AI 판단 설명 (접을 수 있는 영역 & 한 글자씩 스트리밍 타이핑 & 30분 주기 자동 분석)
               ============================================================ */}
            <div className="news-ai-box">
              <div className="news-ai-header">
                <div
                  style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer", flex: 1 }}
                  onClick={() => setIsNewsAiExpanded((prev) => !prev)}
                >
                  <span style={{ fontSize: "22px" }}>🤖</span>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "#f8fafc" }}>
                        뉴스 기반 AI 종합 시장 판단 & 퀀트 운용 전략
                      </h3>
                      {(() => {
                        const newsEngineMeta = getShortTermAiEngineMeta(newsAiBriefing?.latest, newsStreamingMeta);
                        return (
                          <span
                            style={{
                              padding: "2px 8px",
                              borderRadius: "12px",
                              fontSize: "11px",
                              fontWeight: 700,
                              background: newsEngineMeta.bg,
                              color: newsEngineMeta.color,
                              border: `1px solid ${newsEngineMeta.border}`,
                            }}
                            title={newsEngineMeta.tooltip}
                          >
                            {newsEngineMeta.badgeText}
                          </span>
                        );
                      })()}
                      <span
                        style={{
                          background: "rgba(99, 102, 241, 0.2)",
                          color: "#a5b4fc",
                          padding: "2px 8px",
                          borderRadius: "6px",
                          fontSize: "11px",
                          fontWeight: 600,
                        }}
                      >
                      {isNewsStreaming
                        ? `⚡ 스트리밍 중 (${newsStreamingMeta?.model || (ollamaStatus?.enabled && ollamaStatus?.reachable ? ollamaStatus?.model || "qwen3-news" : "Gemini Flash")})`
                        : `모델: ${
                            newsAiBriefing.latest?.model ||
                            (ollamaStatus?.enabled && ollamaStatus?.reachable
                              ? ollamaStatus?.model || "qwen3-news"
                              : "Gemini Flash")
                          }`}
                    </span>
                    <span
                      style={{
                        fontSize: "11px",
                        fontWeight: 600,
                        padding: "2px 8px",
                        borderRadius: "12px",
                        background: "rgba(56, 189, 248, 0.15)",
                        color: "#38bdf8",
                        border: "1px solid rgba(56, 189, 248, 0.35)",
                      }}
                      title={
                        geminiQuota?.next_scheduled_at
                          ? `30분 단위 뉴스 감성 & 시장 영향 종합 자동 분석 (다음 자동 분석: ${geminiQuota.next_scheduled_at})`
                          : "30분 주기 뉴스 감성 및 시장 영향 종합 자동 갱신 (매시 00분·30분)"
                      }
                    >
                      ⏰ 30분 단위 자동갱신
                    </span>
                    {!isNewsAiExpanded && newsAiBriefing.latest && (
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", marginLeft: "4px" }}>
                        <span style={{ fontSize: "11px", fontWeight: 700, padding: "2px 8px", borderRadius: "6px", background: "rgba(16, 185, 129, 0.16)", color: "#34d399" }}>
                          ▲ 호재 {newsAiBriefing.latest.bullish_count || 0}건
                        </span>
                        <span style={{ fontSize: "11px", fontWeight: 700, padding: "2px 8px", borderRadius: "6px", background: "rgba(239, 68, 68, 0.16)", color: "#f87171" }}>
                          ▼ 악재 {newsAiBriefing.latest.bearish_count || 0}건
                        </span>
                        <span style={{ fontSize: "11px", fontWeight: 600, padding: "2px 8px", borderRadius: "6px", background: "rgba(100, 116, 139, 0.2)", color: "#cbd5e1" }}>
                          ● 중립 {newsAiBriefing.latest.neutral_count || 0}건
                        </span>
                      </div>
                    )}
                  </div>
                  <p style={{ fontSize: "12px", color: "var(--text-secondary)", margin: "3px 0 0 0" }}>
                    수집된 {newsTotal > 0 ? `${newsTotal}건` : "최신"} 암호화폐 뉴스 헤드라인과 시장 감성을 분석하여 봇 운용 및 단기/중기 시황을 진단합니다.
                    {newsAiBriefing.latest?.created_at &&
                      ` (분석 시각: ${newsAiBriefing.latest.created_at} · ${
                        newsAiBriefing?.last_trigger_type === "AUTO" ? "자동 분석" : "수동 분석"
                      }${newsAiBriefing.latest?.model ? ` · 모델: ${newsAiBriefing.latest.model}` : ""})`}
                  </p>
                  </div>
                </div>

                <div className="news-ai-action-btns">
                  <span
                    style={{
                      fontSize: "11.5px",
                      fontWeight: 700,
                      padding: "6px 10px",
                      borderRadius: "8px",
                      background:
                        ollamaStatus?.enabled && ollamaStatus?.reachable
                          ? "rgba(16, 185, 129, 0.16)"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 0
                          ? "rgba(239, 68, 68, 0.18)"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 3
                          ? "rgba(234, 179, 8, 0.18)"
                          : "rgba(16, 185, 129, 0.16)",
                      color:
                        ollamaStatus?.enabled && ollamaStatus?.reachable
                          ? "#34d399"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 0
                          ? "#f87171"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 3
                          ? "#facc15"
                          : "#34d399",
                      border: `1px solid ${
                        ollamaStatus?.enabled && ollamaStatus?.reachable
                          ? "rgba(16, 185, 129, 0.35)"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 0
                          ? "rgba(239, 68, 68, 0.4)"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 3
                          ? "rgba(234, 179, 8, 0.4)"
                          : "rgba(16, 185, 129, 0.35)"
                      }`,
                    }}
                    title={`일일 Gemini 무료 한도 총 ${geminiQuota?.daily_total_limit ?? 50}건 중 자동 분석 예약(${geminiQuota?.auto_reserved_count ?? 6}건)을 제외한 수동 호출 잔여 건수`}
                  >
                    {ollamaStatus?.enabled && ollamaStatus?.reachable
                      ? `로컬 Ollama 무제한 (백업 ${geminiQuota?.remaining_calls ?? 30}건)`
                      : `무료 API 잔여: ${geminiQuota?.remaining_calls ?? 30}/${geminiQuota?.manual_limit ?? 30}건 (자동예약 ${geminiQuota?.auto_reserved_count ?? 6}건 제외)`}
                  </span>

                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerNewsAiAnalysis();
                    }}
                    disabled={isNewsStreaming || newsAiLoading}
                    style={{
                      padding: "8px 16px",
                      fontSize: "13px",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      boxShadow: "0 4px 14px rgba(99, 102, 241, 0.4)",
                    }}
                  >
                    <span>{isNewsStreaming || newsAiLoading ? "⏳" : "⚡"}</span>
                    <span>
                      {isNewsStreaming
                        ? "AI 분석 스트리밍 중..."
                        : newsAiLoading
                        ? "AI 분석 준비 중..."
                        : ollamaStatus?.enabled && ollamaStatus?.reachable
                        ? "AI 분석하기 (로컬 Ollama)"
                        : `AI 분석하기 (${geminiQuota?.remaining_calls ?? 30}건 남음)`}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => setIsNewsAiExpanded((prev) => !prev)}
                    style={{ padding: "8px 12px", fontSize: "13px" }}
                  >
                    {isNewsAiExpanded ? "▲ 접기" : "▼ 펼치기"}
                  </button>
                </div>
              </div>

              {/* 접을 수 있는 본문 영역 */}
              {isNewsAiExpanded && (
                <div className="news-ai-body">
                  {/* Gemini 무료 API 호출 잔여 건수 & 듀얼 AI(Flash 30분 / Pro 1시간) 자동 분석 스케줄 안내 바 */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "8px",
                      fontSize: "12px",
                      color: "#cbd5e1",
                      background: "rgba(15, 23, 42, 0.55)",
                      border: "1px solid rgba(99, 102, 241, 0.25)",
                      borderRadius: "8px",
                      padding: "8px 14px",
                      marginBottom: "14px",
                    }}
                  >
                    <div>
                      📊{" "}
                      <strong style={{ color: "#38bdf8" }}>
                        {geminiQuotaNotice ||
                          `금일 자동 분석 예약(${geminiQuota?.auto_reserved_count ?? 6}건) 제외 남은 무료 API 호출 건수: ${geminiQuota?.remaining_calls ?? 30}건 / ${geminiQuota?.manual_limit ?? 30}건`}
                      </strong>
                    </div>
                    <div style={{ color: "#94a3b8", fontSize: "11.5px" }}>
                      매 30분 단위(매시 00분·30분) 실시간 뉴스 종합 감성 자동 분석 실행
                      {geminiQuota?.next_scheduled_at ? ` (다음 예약: ${geminiQuota.next_scheduled_at})` : ""}
                    </div>
                  </div>

                  {/* 로딩 인디케이터 (스트리밍 시작 전 연결 단계) */}
                  {newsAiLoading && (
                    <div
                      style={{
                        padding: "28px 20px",
                        textAlign: "center",
                        background: "rgba(15, 23, 42, 0.4)",
                        borderRadius: "8px",
                        marginBottom: "14px",
                      }}
                    >
                      <div style={{ fontSize: "14px", fontWeight: 600, color: "#f8fafc", marginBottom: "6px" }}>
                        ⚡ 실시간 암호화폐 뉴스 & 감성 지표 취합 및 Gemini 연결 중...
                      </div>
                      <div style={{ fontSize: "12px", color: "#94a3b8" }}>
                        수집된 최신 뉴스 헤드라인, 호재/악재 감성 비중, 메이저 코인 시세를 취합하여 맞춤형 스트리밍 브리핑을 준비하고 있습니다.
                      </div>
                    </div>
                  )}

                  {/* 스트리밍 중이거나 완료된 브리핑이 있을 때 */}
                  {isNewsStreaming ? (
                    <div>
                      {newsStreamingMeta && (
                        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "14px", alignItems: "center" }}>
                          <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(16, 185, 129, 0.15)", color: "#34d399" }}>
                            ▲ 호재: {newsStreamingMeta.bullish_count}건
                          </span>
                          <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(239, 68, 68, 0.15)", color: "#f87171" }}>
                            ▼ 악재: {newsStreamingMeta.bearish_count}건
                          </span>
                          <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(100, 116, 139, 0.2)", color: "#94a3b8" }}>
                            ● 중립: {newsStreamingMeta.neutral_count}건
                          </span>
                          {newsStreamingMeta.model && (
                            <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(99, 102, 241, 0.15)", color: "#a5b4fc" }}>
                              엔진: {newsStreamingMeta.provider === "ollama" ? "🟢 로컬 Ollama" : "🟡 Gemini"} ({newsStreamingMeta.model})
                            </span>
                          )}
                          <div style={{ fontSize: "12px", color: "#38bdf8", marginLeft: "auto", display: "flex", alignItems: "center", gap: "6px" }}>
                            <span className="spinner" style={{ width: "12px", height: "12px" }} />
                            한 자씩 실시간 타이핑 중...
                          </div>
                        </div>
                      )}
                      <MarkdownViewer content={newsStreamingText} isStreaming={true} />
                    </div>
                  ) : !newsAiLoading && newsAiBriefing.latest?.briefing_text ? (
                    <div>
                      <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "14px" }}>
                        <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(16, 185, 129, 0.15)", color: "#34d399" }}>
                          ▲ 호재: {newsAiBriefing.latest.bullish_count || 0}건
                        </span>
                        <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(239, 68, 68, 0.15)", color: "#f87171" }}>
                          ▼ 악재: {newsAiBriefing.latest.bearish_count || 0}건
                        </span>
                        <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(100, 116, 139, 0.2)", color: "#94a3b8" }}>
                          ● 중립: {newsAiBriefing.latest.neutral_count || 0}건
                        </span>
                        <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(99, 102, 241, 0.15)", color: "#a5b4fc" }}>
                          엔진: {newsAiBriefing.latest.provider === "ollama" ? "🟢 로컬 Ollama" : "🟡 Gemini"} ({newsAiBriefing.latest.model})
                        </span>
                      </div>
                      <MarkdownViewer content={newsAiBriefing.latest.briefing_text} isStreaming={false} />
                    </div>
                  ) : newsStreamingText ? (
                    <div style={{ whiteSpace: "pre-line", wordBreak: "break-word" }}>
                      {newsStreamingText}
                    </div>
                  ) : (
                    <div style={{ textAlign: "center", padding: "28px 16px", color: "var(--text-secondary)" }}>
                      <p style={{ margin: "0 0 12px 0", fontSize: "14px" }}>
                        아직 생성된 뉴스 종합 분석 리포트가 없습니다.
                      </p>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={triggerNewsAiAnalysis}
                        disabled={newsAiLoading}
                        style={{ fontSize: "13px", padding: "8px 18px" }}
                      >
                        🤖 지금 AI 실시간 뉴스 종합 분석 시작
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* [Antigravity-Doc] 뉴스 기간·키워드 검색 및 추천 해시태그 빠른 필터 카드 */}
            <div className="card" style={{ marginBottom: "16px" }}>
              <form onSubmit={handleSearchNews}>
                <div className="news-filter-grid">
                  {/* 날짜 범위: 시작일 */}
                  <div className="news-date-col">
                    <label style={{ display: "block", fontSize: "12px", color: "var(--text-secondary)", marginBottom: "4px" }}>
                      📅 시작일
                    </label>
                    <input
                      type="date"
                      className="form-input"
                      style={{ width: "100%", padding: "8px 10px", fontSize: "13px" }}
                      value={newsStartDate}
                      onChange={(e) => setNewsStartDate(e.target.value)}
                    />
                  </div>

                  {/* 날짜 범위: 종료일 */}
                  <div className="news-date-col">
                    <label style={{ display: "block", fontSize: "12px", color: "var(--text-secondary)", marginBottom: "4px" }}>
                      📅 종료일
                    </label>
                    <input
                      type="date"
                      className="form-input"
                      style={{ width: "100%", padding: "8px 10px", fontSize: "13px" }}
                      value={newsEndDate}
                      onChange={(e) => setNewsEndDate(e.target.value)}
                    />
                  </div>

                  {/* 키워드 검색창 */}
                  <div className="news-keyword-col">
                    <label style={{ display: "block", fontSize: "12px", color: "var(--text-secondary)", marginBottom: "4px" }}>
                      🔍 키워드 검색 (제목, 요약, 언론사, 해시태그)
                    </label>
                    <input
                      type="text"
                      className="form-input"
                      style={{ width: "100%", padding: "8px 12px", fontSize: "13px" }}
                      placeholder="검색어 입력 (예: 비트코인, 업비트, ETF, 급등, SEC, 해킹...)"
                      value={newsKeyword}
                      onChange={(e) => setNewsKeyword(e.target.value)}
                    />
                  </div>

                  {/* 검색 & 초기화 버튼 */}
                  <div className="news-btn-col">
                    <button
                      type="submit"
                      className="btn btn-primary"
                      style={{ padding: "8px 16px", fontSize: "13px" }}
                    >
                      검색
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={handleResetNewsFilter}
                      style={{ padding: "8px 14px", fontSize: "13px" }}
                    >
                      초기화
                    </button>
                  </div>
                </div>

                {/* 추천 키워드 태그 클릭 바로가기 */}
                <div className="news-popular-tags-wrap" style={{ marginTop: "12px", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>인기 태그:</span>
                  {[
                    "#비트코인",
                    "#이더리움",
                    "#업비트",
                    "#리플",
                    "#솔라나",
                    "#ETF",
                    "#규제/정책",
                    "#시황/전망",
                    "#해킹/보안",
                    "상승",
                    "하락",
                  ].map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => handleQuickTagClick(tag)}
                      style={{
                        background: "rgba(38, 50, 77, 0.6)",
                        border: "1px solid var(--border-color)",
                        borderRadius: "14px",
                        padding: "3px 10px",
                        fontSize: "12px",
                        color: "#93c5fd",
                        cursor: "pointer",
                        transition: "all 0.15s ease",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = "rgba(99, 102, 241, 0.3)";
                        e.currentTarget.style.borderColor = "var(--accent-indigo)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = "rgba(38, 50, 77, 0.6)";
                        e.currentTarget.style.borderColor = "var(--border-color)";
                      }}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </form>
            </div>

            {/* [Antigravity-Doc] 수집 뉴스 감성 분석 목록 테이블 및 50건 단위 페이지네이션 */}
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
                <span style={{ fontSize: "14px", color: "var(--text-secondary)" }}>
                  총 <strong style={{ color: "#f8fafc" }}>{newsTotal.toLocaleString()}</strong>건의 뉴스 중{" "}
                  {newsTotal > 0 ? (
                    <>
                      <strong style={{ color: "var(--accent-indigo)" }}>
                        {(newsPage - 1) * 50 + 1} ~ {Math.min(newsPage * 50, newsTotal)}
                      </strong>
                      건 표시 (페이지 {newsPage} / {newsTotalPages}, 한 화면 50건)
                    </>
                  ) : (
                    "0건 표시"
                  )}
                </span>
                {newsLoading && (
                  <span style={{ fontSize: "13px", color: "var(--accent-indigo)" }}>
                    ⏳ 목록 조회 중...
                  </span>
                )}
              </div>

              <div className="table-container">
                <table className="board-table news-board-table">
                  <thead>
                    <tr>
                      <th style={{ width: "55px", textAlign: "center" }}>No</th>
                      <th style={{ width: "95px", textAlign: "center" }}>감성 분석</th>
                      <th>기사 제목</th>
                      <th style={{ width: "140px" }}>주요 태그</th>
                      <th style={{ width: "130px" }}>언론사</th>
                      <th style={{ width: "150px", textAlign: "center" }}>발행 일시 (KST)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {newsList.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: "center", padding: "48px 16px", color: "var(--text-secondary)" }}>
                          {newsLoading
                            ? "뉴스를 불러오는 중입니다..."
                            : "등록된 뉴스가 없거나 검색 조건에 일치하는 뉴스가 없습니다. 검색어를 변경하거나 [최신 뉴스 즉시 수집]을 눌러보세요."}
                        </td>
                      </tr>
                    ) : (
                      newsList.map((item, idx) => {
                        const itemNumber = (newsPage - 1) * 50 + idx + 1;
                        const sentiment = item.sentiment || "NEUTRAL";
                        const isBullish = sentiment === "BULLISH";
                        const isBearish = sentiment === "BEARISH";

                        return (
                          <tr key={item.id || item.link || idx}>
                            <td style={{ textAlign: "center", color: "var(--text-secondary)", fontSize: "12px" }}>
                              {itemNumber}
                            </td>
                            <td style={{ textAlign: "center" }}>
                              <span
                                style={{
                                  display: "inline-block",
                                  padding: "3px 8px",
                                  borderRadius: "6px",
                                  fontSize: "11px",
                                  fontWeight: 700,
                                  background: isBullish
                                    ? "rgba(16, 185, 129, 0.15)"
                                    : isBearish
                                    ? "rgba(239, 68, 68, 0.15)"
                                    : "rgba(100, 116, 139, 0.18)",
                                  color: isBullish
                                    ? "#34d399"
                                    : isBearish
                                    ? "#f87171"
                                    : "#94a3b8",
                                  border: `1px solid ${
                                    isBullish
                                      ? "rgba(16, 185, 129, 0.35)"
                                      : isBearish
                                      ? "rgba(239, 68, 68, 0.35)"
                                      : "rgba(100, 116, 139, 0.3)"
                                  }`,
                                }}
                              >
                                {isBullish ? "▲ 호재" : isBearish ? "▼ 악재" : "● 중립"}
                              </span>
                            </td>
                            <td title={item.title + (item.summary ? `\n[요약] ${item.summary}` : "")}>
                              <a
                                href={item.link}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="news-title-link"
                              >
                                {item.title}
                                <span style={{ fontSize: "11px", marginLeft: "4px", color: "#64748b" }}>↗</span>
                              </a>
                            </td>
                            <td title={item.keywords || ""}>
                              <span style={{ fontSize: "12px", color: "#38bdf8" }}>
                                {item.keywords || "-"}
                              </span>
                            </td>
                            <td title={item.source || ""}>
                              <span style={{ fontSize: "12.5px", color: "#cbd5e1" }}>
                                {item.source || "Google News"}
                              </span>
                            </td>
                            <td style={{ textAlign: "center" }}>
                              <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                                {item.published_at || "-"}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* 페이지네이션 컨트롤 (한 화면 50건 단위) */}
              {newsTotalPages > 1 && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "center",
                    alignItems: "center",
                    gap: "6px",
                    marginTop: "20px",
                    flexWrap: "wrap",
                  }}
                >
                  {/* 맨 처음으로 */}
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={newsPage <= 1 || newsLoading}
                    onClick={() => fetchNews(1)}
                    style={{ padding: "6px 10px", fontSize: "12px" }}
                  >
                    « 처음
                  </button>
                  {/* 이전 페이지 */}
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={newsPage <= 1 || newsLoading}
                    onClick={() => fetchNews(newsPage - 1)}
                    style={{ padding: "6px 12px", fontSize: "12px" }}
                  >
                    ‹ 이전
                  </button>

                  {/* 페이지 번호 버튼들 (현재 페이지 중심 최대 7개 노출) */}
                  {(() => {
                    const pages = [];
                    const maxButtons = 7;
                    let start = Math.max(1, newsPage - Math.floor(maxButtons / 2));
                    let end = Math.min(newsTotalPages, start + maxButtons - 1);
                    if (end - start + 1 < maxButtons) {
                      start = Math.max(1, end - maxButtons + 1);
                    }

                    for (let p = start; p <= end; p++) {
                      pages.push(
                        <button
                          key={p}
                          type="button"
                          className={p === newsPage ? "btn btn-primary" : "btn btn-outline"}
                          disabled={newsLoading}
                          onClick={() => fetchNews(p)}
                          style={{
                            padding: "6px 12px",
                            fontSize: "12px",
                            minWidth: "34px",
                            fontWeight: p === newsPage ? 700 : 500,
                          }}
                        >
                          {p}
                        </button>
                      );
                    }
                    return pages;
                  })()}

                  {/* 다음 페이지 */}
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={newsPage >= newsTotalPages || newsLoading}
                    onClick={() => fetchNews(newsPage + 1)}
                    style={{ padding: "6px 12px", fontSize: "12px" }}
                  >
                    다음 ›
                  </button>
                  {/* 맨 끝으로 */}
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={newsPage >= newsTotalPages || newsLoading}
                    onClick={() => fetchNews(newsTotalPages)}
                    style={{ padding: "6px 10px", fontSize: "12px" }}
                  >
                    마지막 »
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ============================================================
            [메뉴 3] 설정 (요구사항 13, 15, 22)
           ============================================================ */}
        {/* [Antigravity-Doc] 탭 5: 시스템 통합 설정 (모드 전환, 업비트 실계좌 조회, 주간 자동 로테이션, 1~3대 실전 봇 & 90% 동적 자금 배분, 봇 파라미터/별명, 보안 입장코드, 로컬 Ollama, JSON 백업/복원, 멀티채널 알림 허브, 버전 정보) */}
        {activeMenu === "settings" && (
          <div>
            <div className="page-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px" }}>
              <div>
                <h2 className="page-title">설정</h2>
                <p className="page-desc">
                  거래 실행 모드(가상거래/실거래), 봇별 자금 분배 비율, 봇 별명 및 전략 파라미터 수정, 데이터 마이그레이션을 관리합니다.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setWizardStep(1);
                  setShowSetupWizard(true);
                }}
                style={{
                  padding: "9px 16px",
                  fontSize: "13px",
                  fontWeight: 700,
                  background: "linear-gradient(135deg, rgba(99, 102, 241, 0.25), rgba(30, 41, 70, 0.5))",
                  borderColor: "#6366f1",
                  color: "#c7d2fe",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  borderRadius: "8px",
                }}
              >
                <span>🛠️</span>
                <span>초기 설정 마법사 다시 열기</span>
              </button>
            </div>

            {/* 거래 실행 모드 설정 (가상거래 모의투자 ↔ 업비트 실거래) */}
            <div
              className="card"
              style={{
                background: tradeMode.mode === "paper" ? "linear-gradient(135deg, rgba(30, 27, 75, 0.7), rgba(15, 23, 42, 0.9))" : "linear-gradient(135deg, rgba(69, 10, 10, 0.7), rgba(15, 23, 42, 0.9))",
                border: tradeMode.mode === "paper" ? "1px solid rgba(99, 102, 241, 0.5)" : "1px solid rgba(239, 68, 68, 0.5)",
                marginBottom: "20px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "12px",
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "6px" }}>
                    <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "#f8fafc" }}>
                      ⚡ 거래 실행 모드 설정
                    </h3>
                    <span
                      style={{
                        padding: "3px 8px",
                        borderRadius: "12px",
                        fontSize: "12px",
                        fontWeight: 700,
                        background: tradeMode.mode === "paper" ? "rgba(99, 102, 241, 0.25)" : "rgba(239, 68, 68, 0.25)",
                        color: tradeMode.mode === "paper" ? "#a5b4fc" : "#fca5a5",
                        border: tradeMode.mode === "paper" ? "1px solid #6366f1" : "1px solid #ef4444",
                      }}
                    >
                      {tradeMode.mode === "paper" ? "🧪 가상거래(모의투자) 모드 동작 중" : "⚡ 업비트 실거래 모드 동작 중"}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: "12.5px", color: "#cbd5e1", lineHeight: 1.5 }}>
                    {tradeMode.mode === "paper"
                      ? "현재 모드는 가상거래(모의투자)입니다. 실제 업비트 실시간 호가/시세 및 기술지표를 그대로 사용하여 매수/매도 신호를 포착하지만, 업비트 주문 API를 호출하지 않고 가상 체결(수수료 0.05% 반영)로 안전하게 거래를 시뮬레이션합니다."
                      : "현재 모드는 실제 업비트 계좌 실거래입니다! 봇의 매수/매도 주문이 실제 업비트 거래소 API를 통해 실제 원화/코인으로 즉시 체결됩니다. 주의하여 운용하십시오."}
                  </p>
                </div>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                  {tradeMode.mode === "paper" && (
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={handleResetPaperTrades}
                      disabled={paperResetLoading}
                      style={{ padding: "8px 14px", fontSize: "13px", borderColor: "#818cf8", color: "#c7d2fe" }}
                      title="가상 체결 이력 및 포지션을 삭제하고 알고리즘 검증소 모델(100만 원)을 초기화합니다."
                    >
                      {paperResetLoading ? "초기화 중..." : "🔄 가상거래 이력 초기화"}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`btn ${tradeMode.mode === "paper" ? "btn-stop" : "btn-primary"}`}
                    onClick={() => handleToggleTradeMode(tradeMode.mode === "paper" ? "live" : "paper")}
                    disabled={tradeMode.loading}
                    style={{
                      padding: "8px 16px",
                      fontSize: "13px",
                      fontWeight: 700,
                    }}
                  >
                    {tradeMode.loading ? "모드 전환 중..." : tradeMode.mode === "paper" ? "⚡ 업비트 실거래로 전환" : "🧪 가상거래(모의투자)로 전환"}
                  </button>
                </div>
              </div>
            </div>

            {/* 상단: 실제 업비트에서 가져온 실 계좌 잔고 및 총 보유 자산 (수정 불가 / 읽기 전용 영역) */}
            <div
              className="card"
              style={{
                background: "#0f172a",
                border: "1px solid #334155",
                marginBottom: "20px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "12px",
                  flexWrap: "wrap",
                  gap: "8px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "#f8fafc" }}>
                    🔒 업비트 실 계좌 잔고 및 총 보유 자산 (KRW)
                  </h3>
                  <span
                    style={{
                      fontSize: "11px",
                      background: "#1e293b",
                      color: "#94a3b8",
                      border: "1px solid #475569",
                      borderRadius: "4px",
                      padding: "2px 6px",
                    }}
                  >
                    읽기 전용 · 수정 불가
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: "5px 12px", fontSize: "12px" }}
                  onClick={fetchUpbitAccount}
                  disabled={upbitAccount.loading}
                >
                  {upbitAccount.loading ? "조회 중..." : "실계좌/총자산 새로고침"}
                </button>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "14px" }}>
                <div>
                  <div style={{ fontSize: "12.5px", color: "#94a3b8", marginBottom: "6px", fontWeight: 600 }}>
                    실 계좌 잔고 (주문 가능 KRW)
                  </div>
                  <input
                    type="text"
                    readOnly
                    disabled
                    className="form-input"
                    style={{
                      width: "100%",
                      background: "#1e293b",
                      color: upbitAccount.success ? "#38bdf8" : "#f87171",
                      fontWeight: 700,
                      cursor: "not-allowed",
                      opacity: 1,
                      WebkitTextFillColor: upbitAccount.success ? "#38bdf8" : "#f87171",
                    }}
                    value={
                      upbitAccount.loading
                        ? "조회 중..."
                        : upbitAccount.success && upbitAccount.krw_balance !== null
                        ? `${Number(upbitAccount.krw_balance).toLocaleString("ko-KR")}원 (주문중: ${Number(
                            upbitAccount.krw_locked ?? 0
                          ).toLocaleString("ko-KR")}원)`
                        : upbitAccount.message || "조회 실패"
                    }
                  />
                </div>

                <div>
                  <div style={{ fontSize: "12.5px", color: "#94a3b8", marginBottom: "6px", fontWeight: 600 }}>
                    총 보유 자산 (실계좌 원화 + 코인 평가금액 / 운용 원금 한도)
                  </div>
                  <input
                    type="text"
                    readOnly
                    disabled
                    className="form-input"
                    style={{
                      width: "100%",
                      background: "#1e293b",
                      color: upbitAccount.success ? "#4ade80" : "#f87171",
                      fontWeight: 700,
                      cursor: "not-allowed",
                      opacity: 1,
                      WebkitTextFillColor: upbitAccount.success ? "#4ade80" : "#f87171",
                    }}
                    value={
                      upbitAccount.loading
                        ? "조회 중..."
                        : upbitAccount.success && upbitAccount.total_asset_krw !== null
                        ? `${Number(upbitAccount.total_asset_krw).toLocaleString("ko-KR")}원 (코인평가: ${Number(
                            upbitAccount.total_eval_krw ?? 0
                          ).toLocaleString("ko-KR")}원)`
                        : upbitAccount.message || "조회 실패"
                    }
                  />
                </div>
              </div>

              {upbitAccount.checked_at && (
                <div style={{ fontSize: "11.5px", color: "#64748b", marginTop: "8px" }}>
                  최근 조회 시각: {upbitAccount.checked_at} | {upbitAccount.message}
                </div>
              )}
            </div>

            {/* [Antigravity-Doc] 주간 전략별 1위 봇 자동 선출(Auto-Rotation) 스케줄·90% 상한 게이지·챔피언 프리뷰·교체 이력 카드 */}
            <div
              className="card"
              style={{
                marginBottom: "20px",
                background: "linear-gradient(135deg, rgba(30, 41, 59, 0.92), rgba(15, 23, 42, 0.95))",
                border: "1px solid rgba(251, 191, 36, 0.35)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px", marginBottom: "16px" }}>
                <div>
                  <h3 style={{ fontSize: "17px", fontWeight: 800, margin: 0, color: "#f8fafc", display: "flex", alignItems: "center", gap: "8px" }}>
                    <span>🤖</span> 주간 전략별 1위 봇 자동 선출 (Auto-Rotation) 설정
                  </h3>
                  <p style={{ margin: "5px 0 0 0", fontSize: "12.5px", color: "#94a3b8", lineHeight: "1.5" }}>
                    매주 1회 3대 전략군(📈 추세·스윙형 / ⚡ 변동성·돌파형 / 🔄 역추세·그리드형)에서 최근 7일 종합점수 1위 봇을 각각 1개씩 선출하여 실전 거래 봇(3개)으로 자동 배치합니다. 교체 시 미매도 코인은 <strong>Graceful Drain</strong>으로 안전 감시 후 청산 정산금을 활성 봇에 자동 이관합니다.
                  </p>
                </div>

                {/* ON/OFF 토글 스위치 & 실행 버튼 */}
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={() => {
                      const nextEnabled = Number(rotationConfigDraft.is_enabled) === 1 ? 0 : 1;
                      const nextDraft = { ...rotationConfigDraft, is_enabled: nextEnabled };
                      setRotationConfigDraft(nextDraft);
                      handleSaveRotationConfig(nextDraft);
                    }}
                    disabled={rotationSaving}
                    style={{
                      padding: "6px 14px",
                      borderRadius: "999px",
                      fontSize: "12.5px",
                      fontWeight: 800,
                      cursor: "pointer",
                      border: Number(rotationConfigDraft.is_enabled) === 1 ? "1px solid rgba(34, 197, 94, 0.55)" : "1px solid #475569",
                      background: Number(rotationConfigDraft.is_enabled) === 1 ? "rgba(22, 163, 74, 0.24)" : "rgba(51, 65, 85, 0.5)",
                      color: Number(rotationConfigDraft.is_enabled) === 1 ? "#86efac" : "#cbd5e1",
                    }}
                  >
                    {Number(rotationConfigDraft.is_enabled) === 1 ? "🟢 주간 자동 로테이션 ON" : "⚪ 주간 자동 로테이션 OFF"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => handleOpenBacktestModal(selectedAlgoModelId)}
                    style={{
                      padding: "8px 14px",
                      fontSize: "12.5px",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      background: "linear-gradient(135deg, #0ea5e9, #4f46e5)",
                      borderColor: "#38bdf8",
                      color: "#f8fafc",
                      fontWeight: 800,
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                    title="과거 캔들 기반 정량 백테스팅 및 In-Sample(70%)/Out-of-Sample(30%) 워크포워드 검증을 실행합니다."
                  >
                    <span>📊</span>
                    <span>백테스트 검증</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleExecuteRotationNow}
                    disabled={rotationExecuting}
                    style={{
                      padding: "8px 16px",
                      fontSize: "13px",
                      fontWeight: 800,
                      background: "linear-gradient(135deg, #f59e0b, #d97706)",
                      borderColor: "#fbbf24",
                      color: "#0f172a",
                    }}
                  >
                    {rotationExecuting ? "⏳ 선출 및 이관 중..." : "⚡ 지금 즉시 전략별 1위 선출 및 실전 반영"}
                  </button>
                </div>
              </div>

              {/* 스케줄 / 자금 배분 모드 / 최소 거래 횟수 제어 바 */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                  gap: "12px",
                  padding: "14px",
                  borderRadius: "10px",
                  background: "rgba(15, 23, 42, 0.72)",
                  border: "1px solid #1e293b",
                  marginBottom: "16px",
                }}
              >
                <div>
                  <label style={{ display: "block", fontSize: "12px", color: "#94a3b8", marginBottom: "5px", fontWeight: 600 }}>
                    실행 요일 (매주 KST)
                  </label>
                  <select
                    className="form-input"
                    value={rotationConfigDraft.rotation_day_of_week}
                    onChange={(e) => setRotationConfigDraft((prev) => ({ ...prev, rotation_day_of_week: Number(e.target.value) }))}
                    style={{ width: "100%", padding: "8px 10px" }}
                  >
                    {[
                      { val: 1, label: "월요일 (기본 권장)" },
                      { val: 2, label: "화요일" },
                      { val: 3, label: "수요일" },
                      { val: 4, label: "목요일" },
                      { val: 5, label: "금요일" },
                      { val: 6, label: "토요일" },
                      { val: 0, label: "일요일" },
                    ].map((d) => (
                      <option key={d.val} value={d.val}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ display: "block", fontSize: "12px", color: "#94a3b8", marginBottom: "5px", fontWeight: 600 }}>
                    실행 시각 (KST 정각)
                  </label>
                  <select
                    className="form-input"
                    value={rotationConfigDraft.rotation_hour_kst}
                    onChange={(e) => setRotationConfigDraft((prev) => ({ ...prev, rotation_hour_kst: Number(e.target.value) }))}
                    style={{ width: "100%", padding: "8px 10px" }}
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, "0")}:00 KST {h === 9 ? "(일봉 마감 기준 기본값)" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ display: "block", fontSize: "12px", color: "#94a3b8", marginBottom: "5px", fontWeight: 600 }}>
                    동적 자금 배분 모드 (1·2·3위 순)
                  </label>
                  <select
                    className="form-input"
                    value={rotationConfigDraft.allocation_mode}
                    onChange={(e) => setRotationConfigDraft((prev) => ({ ...prev, allocation_mode: e.target.value }))}
                    style={{ width: "100%", padding: "8px 10px" }}
                  >
                    <option value="EQUAL_BY_EQUITY_TIER">실시간 총 평가자산 구간별 자동(1~3개 균등 · 단일 90% 상한 · 기본값)</option>
                    <option value="EQUAL_BY_CAPITAL_TIER">원금 구간별 자동(1~3개 균등 · 단일 90% 상한)</option>
                    <option value="SINGLE_MARKET_FIT_100">시장 상황 맞춤 1개 집중 (100% · 단일 봇)</option>
                    <option value="RANK_WEIGHTED_40_35_25">성적순 차등 A (40% : 35% : 25%)</option>
                    <option value="RANK_WEIGHTED_40_40_20">성적순 차등 B (40% : 40% : 20%)</option>
                    <option value="EQUAL_34_33_33">전략군 균등 (34% : 33% : 33%)</option>
                  </select>
                </div>

                <div>
                  <label style={{ display: "block", fontSize: "12px", color: "#94a3b8", marginBottom: "5px", fontWeight: 600 }}>
                    7일 최소 체결 횟수 가산 기준 (+1.0점)
                  </label>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <input
                      type="number"
                      min="0"
                      max="50"
                      className="form-input"
                      value={rotationConfigDraft.min_weekly_trades}
                      onChange={(e) => setRotationConfigDraft((prev) => ({ ...prev, min_weekly_trades: Number(e.target.value) }))}
                      style={{ flex: 1, padding: "8px 10px" }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => handleSaveRotationConfig()}
                      disabled={rotationSaving}
                      style={{ padding: "8px 14px", whiteSpace: "nowrap" }}
                    >
                      {rotationSaving ? "저장 중..." : "설정 저장"}
                    </button>
                  </div>
                </div>
              </div>

              {/* 실시간 총 평가자산(E_total) 구간 배지 & 단일 90% 상한 게이지 카드 (이중 차감 없음) */}
              {(() => {
                const liveUpbitAsset = Math.floor(
                  Number(upbitAccount?.total_asset_krw ?? upbitAccount?.krw_total ?? upbitAccount?.krw_balance ?? 0)
                );
                const liveTotalEquity =
                  liveUpbitAsset > 0
                    ? liveUpbitAsset
                    : Math.floor(Number(rotationStatus?.total_equity_krw || rotationStatus?.principal_krw || 0));
                const globalCap = Math.floor(liveTotalEquity * 0.9);
                const reserveMin = Math.max(0, liveTotalEquity - globalCap);
                const tierBotCount =
                  liveTotalEquity < 10000 ? 0 : liveTotalEquity <= 400000 ? 1 : liveTotalEquity < 700000 ? 2 : 3;
                const tierBadgeText =
                  tierBotCount === 0
                    ? "⚠️ 최소 총 평가자산(10,000원) 미달 — 신규 선출 불가"
                    : tierBotCount === 1
                    ? "총 평가자산 40만 원 이하 → 1개 봇 (균등 100% / 총자산 90% 한도)"
                    : tierBotCount === 2
                    ? "총 평가자산 40만 초과 ~ 70만 미만 → 2개 봇 (균등 50% : 50% / 총자산 90% 한도)"
                    : "총 평가자산 70만 원 이상 → 3개 봇 (균등 1/3씩 / 총자산 90% 한도)";
                const perBotQuota = tierBotCount > 0 ? Math.floor(globalCap / tierBotCount) : 0;
                const drainLocked = Math.max(0, Math.floor(Number(rotationStatus?.total_draining_locked_krw || 0)));
                const electedLocked = Math.max(0, Math.floor(Number(rotationStatus?.total_elected_locked_krw || 0)));
                const electedCash = Math.max(0, Math.floor(Number(rotationStatus?.total_elected_cash_krw || 0)));
                const totalUsed = drainLocked + electedLocked + electedCash;
                const actualReserve = Math.max(0, liveTotalEquity - totalUsed);
                const pctOf = (v) => (liveTotalEquity > 0 ? Math.min(100, Number(((v / liveTotalEquity) * 100).toFixed(2))) : 0);
                const drainPct = pctOf(drainLocked);
                const electedLockedPct = pctOf(electedLocked);
                const electedCashPct = pctOf(electedCash);
                const reservePct = Math.max(0, Number((100 - drainPct - electedLockedPct - electedCashPct).toFixed(2)));
                const utilPct = pctOf(totalUsed);

                return (
                  <div
                    style={{
                      padding: "14px 16px",
                      borderRadius: "10px",
                      background: "rgba(15, 23, 42, 0.78)",
                      border: "1px solid rgba(56, 189, 248, 0.3)",
                      marginBottom: "16px",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "8px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <strong style={{ fontSize: "13.5px", color: "#f8fafc" }}>
                          🛡️ 실시간 업비트 총 평가자산 구간 &amp; 단일 90% 상한 자금 게이지
                        </strong>
                        <span
                          style={{
                            fontSize: "11.5px",
                            padding: "2px 9px",
                            borderRadius: "999px",
                            fontWeight: 800,
                            background: tierBotCount === 0 ? "rgba(239, 68, 68, 0.2)" : "rgba(56, 189, 248, 0.18)",
                            color: tierBotCount === 0 ? "#fca5a5" : "#38bdf8",
                            border: `1px solid ${tierBotCount === 0 ? "rgba(239, 68, 68, 0.45)" : "rgba(56, 189, 248, 0.45)"}`,
                          }}
                        >
                          {tierBadgeText}
                        </span>
                      </div>
                      <span style={{ fontSize: "11px", color: "#86efac", fontWeight: 700 }}>
                        ✓ 총 평가자산 기준 봇 개수 판정 · 90% 단일 상한(이중 차감 없음)
                      </span>
                    </div>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: "14px", fontSize: "12px", color: "#cbd5e1", marginBottom: "10px" }}>
                      <span>실시간 총 평가자산(E_total): <strong style={{ color: "#f8fafc" }}>{liveTotalEquity.toLocaleString("ko-KR")}원</strong></span>
                      <span>단일 90% 운용 한도(C_max): <strong style={{ color: "#38bdf8" }}>{globalCap.toLocaleString("ko-KR")}원</strong></span>
                      <span>봇당 균등 목표: <strong style={{ color: "#a5b4fc" }}>{perBotQuota.toLocaleString("ko-KR")}원</strong></span>
                      <span>최소 현금 예비비(10%): <strong style={{ color: "#4ade80" }}>{reserveMin.toLocaleString("ko-KR")}원</strong></span>
                    </div>

                    {/* 누적 막대(Stacked Bar): Draining + 선출 보유 + 선출 가용 + 현금 예비비 */}
                    <div
                      style={{
                        height: "18px",
                        borderRadius: "9px",
                        overflow: "hidden",
                        display: "flex",
                        background: "rgba(30, 41, 59, 0.9)",
                        border: "1px solid rgba(148, 163, 184, 0.25)",
                        position: "relative",
                      }}
                    >
                      {drainPct > 0 && (
                        <div
                          style={{ width: `${drainPct}%`, background: "#f59e0b", transition: "width 0.3s ease" }}
                          title={`기존 Draining 봇 묶인 자금: ${drainLocked.toLocaleString("ko-KR")}원 (${drainPct}%)`}
                        />
                      )}
                      {electedLockedPct > 0 && (
                        <div
                          style={{ width: `${electedLockedPct}%`, background: "#6366f1", transition: "width 0.3s ease" }}
                          title={`선출 봇 보유 포지션: ${electedLocked.toLocaleString("ko-KR")}원 (${electedLockedPct}%)`}
                        />
                      )}
                      {electedCashPct > 0 && (
                        <div
                          style={{ width: `${electedCashPct}%`, background: "#0ea5e9", transition: "width 0.3s ease" }}
                          title={`선출 봇 가용 원화: ${electedCash.toLocaleString("ko-KR")}원 (${electedCashPct}%)`}
                        />
                      )}
                      {reservePct > 0 && (
                        <div
                          style={{ width: `${reservePct}%`, background: "rgba(34, 197, 94, 0.35)", transition: "width 0.3s ease" }}
                          title={`안전 현금 예비비: ${actualReserve.toLocaleString("ko-KR")}원 (${reservePct}%)`}
                        />
                      )}
                      {/* 90% 상한 기준선 마커 */}
                      <div
                        style={{
                          position: "absolute",
                          left: "90%",
                          top: 0,
                          bottom: 0,
                          width: "2px",
                          background: "#ef4444",
                        }}
                        title="글로벌 단일 90% 투입 상한선"
                      />
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "10px", marginTop: "8px", fontSize: "11.5px", color: "#cbd5e1" }}>
                      <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
                        <span><span style={{ color: "#f59e0b" }}>■</span> Draining 묶인 자금: {drainLocked.toLocaleString("ko-KR")}원 ({drainPct}%)</span>
                        <span><span style={{ color: "#6366f1" }}>■</span> 선출 봇 보유: {electedLocked.toLocaleString("ko-KR")}원 ({electedLockedPct}%)</span>
                        <span><span style={{ color: "#0ea5e9" }}>■</span> 선출 봇 가용: {electedCash.toLocaleString("ko-KR")}원 ({electedCashPct}%)</span>
                        <span><span style={{ color: "#4ade80" }}>■</span> 최소 10% 현금 예비비: {actualReserve.toLocaleString("ko-KR")}원 ({reservePct}%)</span>
                      </div>
                      <strong style={{ color: utilPct > 90 ? "#ef4444" : "#38bdf8" }}>
                        총 평가자산 대비 투입·배정률: {utilPct}% / 상한 90.0%
                      </strong>
                    </div>
                  </div>
                );
              })()}

              {/* 일정 요약 바 */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", fontSize: "12px", color: "#94a3b8", marginBottom: "14px" }}>
                <span>
                  ⏰ 다음 자동 선출 예정:{" "}
                  <strong style={{ color: Number(rotationConfigDraft.is_enabled) === 1 ? "#fde68a" : "#64748b" }}>
                    {Number(rotationConfigDraft.is_enabled) === 1
                      ? `${rotationStatus?.config?.next_rotation_at || "-"} KST`
                      : "자동 스케줄 OFF"}
                  </strong>
                </span>
                <span>
                  🕒 최근 로테이션 실행:{" "}
                  <strong style={{ color: "#e2e8f0" }}>
                    {rotationStatus?.config?.last_rotated_at || "아직 실행 이력 없음"}
                  </strong>
                </span>
              </div>

              {/* 현재 그룹 A / B / C 1위 챔피언 미리보기 카드 3개 */}
              <div style={{ fontSize: "12.5px", fontWeight: 800, color: "#e2e8f0", marginBottom: "10px" }}>
                👑 현재 3대 전략군별 주간 성과 1위 챔피언 미리보기 (실시간 시뮬레이션 기준)
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "12px", marginBottom: "16px" }}>
                {STRATEGY_GROUP_ORDER_UI.map((gCode) => {
                  const gMeta = STRATEGY_GROUP_META_UI[gCode];
                  const groupObj = rotationStatus?.groups?.[gCode];
                  const champ = groupObj?.champion;
                  const ratioPct =
                    (rotationStatus?.champions || []).find((c) => c.bot_id === champ?.bot_id)?.recommended_ratio ??
                    champ?.recommended_ratio ??
                    "-";
                  return (
                    <div
                      key={`rot-prev-${gCode}`}
                      style={{
                        padding: "12px 14px",
                        borderRadius: "10px",
                        background: gMeta.sectionBg,
                        border: `1px solid ${gMeta.sectionBorder}`,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", gap: "6px" }}>
                        <span style={{ fontSize: "11.5px", fontWeight: 800, color: gMeta.color }}>
                          {gMeta.icon} {gMeta.title.split(" (")[0]}
                        </span>
                        <span
                          style={{
                            fontSize: "11px",
                            padding: "2px 8px",
                            borderRadius: "999px",
                            background: "rgba(251, 191, 36, 0.2)",
                            color: "#fde68a",
                            border: "1px solid rgba(251, 191, 36, 0.45)",
                            fontWeight: 800,
                          }}
                        >
                          배정 예정 {ratioPct}%
                        </span>
                      </div>
                      {champ ? (
                        <>
                          <div style={{ fontSize: "15px", fontWeight: 800, color: "#f8fafc", marginBottom: "4px" }}>
                            🏆 {champ.nickname || champ.name}{" "}
                            <span style={{ fontSize: "11px", color: "#94a3b8", fontWeight: 500 }}>({champ.bot_id})</span>
                          </div>
                          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", fontSize: "11.5px", color: "#cbd5e1", marginBottom: "4px" }}>
                            <span>
                              7일 수익:{" "}
                              <strong style={{ color: Number(champ.weekly_return_pct) >= 0 ? "#4ade80" : "#f87171" }}>
                                {Number(champ.weekly_return_pct) >= 0 ? "+" : ""}
                                {champ.weekly_return_pct}%
                              </strong>
                            </span>
                            <span>
                              누적: <strong>{Number(champ.profit_rate_pct) >= 0 ? "+" : ""}{champ.profit_rate_pct}%</strong>
                            </span>
                            <span>
                              점수: <strong style={{ color: "#fde68a" }}>{Number(champ.rotation_score).toFixed(2)}</strong>
                            </span>
                          </div>
                          <div style={{ fontSize: "11px", color: "#94a3b8" }}>
                            7일 거래 {champ.weekly_trade_count}회 · 승률 {champ.eval_win_rate_pct ?? champ.win_rate_pct}% · MDD -{champ.mdd_pct}% ·{" "}
                            <span style={{ color: champ.evaluation_basis === "ROLLING_7D" ? "#86efac" : "#93c5fd" }}>
                              {champ.evaluation_basis === "ROLLING_7D" ? "7일 기준" : "누적 폴백"}
                            </span>
                          </div>
                        </>
                      ) : (
                        <div style={{ fontSize: "12px", color: "#94a3b8" }}>후보 데이터를 불러오는 중...</div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* 최근 로테이션 교체 이력 */}
              <div>
                <div style={{ fontSize: "12.5px", fontWeight: 800, color: "#e2e8f0", marginBottom: "8px" }}>
                  📜 최근 주간 전략별 1위 선출 및 교체 이력 ({rotationStatus?.history?.length || 0}건)
                </div>
                {!rotationStatus?.history || rotationStatus.history.length === 0 ? (
                  <div style={{ padding: "12px", borderRadius: "8px", background: "rgba(15, 23, 42, 0.5)", fontSize: "12px", color: "#94a3b8" }}>
                    아직 자동·수동 전략별 로테이션 교체 이력이 없습니다. 위 버튼으로 즉시 첫 로테이션을 실행하거나 예약 시점을 기다려주세요.
                  </div>
                ) : (
                  <div className="table-container" style={{ maxHeight: "220px", overflowY: "auto" }}>
                    <table className="board-table">
                      <thead>
                        <tr>
                          <th>실행 일시</th>
                          <th style={{ textAlign: "center" }}>방식</th>
                          <th>선출된 3대 전략 1위 봇</th>
                          <th style={{ textAlign: "center" }}>보호 포지션</th>
                          <th style={{ textAlign: "right" }}>즉시 이관 원화</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rotationStatus.history.slice(0, 8).map((h) => (
                          <tr key={`rot-hist-${h.id}`}>
                            <td style={{ fontSize: "11.5px", whiteSpace: "nowrap" }}>{h.created_at}</td>
                            <td style={{ textAlign: "center" }}>
                              <span
                                style={{
                                  fontSize: "10.5px",
                                  padding: "2px 7px",
                                  borderRadius: "6px",
                                  fontWeight: 700,
                                  background: h.trigger_type === "SCHEDULED_WEEKLY" ? "rgba(59, 130, 246, 0.2)" : "rgba(245, 158, 11, 0.2)",
                                  color: h.trigger_type === "SCHEDULED_WEEKLY" ? "#93c5fd" : "#fcd34d",
                                }}
                              >
                                {h.trigger_type === "SCHEDULED_WEEKLY" ? "⏰ 주간 자동" : "⚡ 수동 즉시"}
                              </span>
                            </td>
                            <td style={{ fontSize: "11.5px" }}>
                              {(h.elected_bots || []).length > 0
                                ? h.elected_bots
                                    .map((eb) => `[${eb.strategy_group}] ${eb.nickname}(${eb.allocation_ratio_pct}%)`)
                                    .join(" · ")
                                : h.summary_text}
                            </td>
                            <td style={{ textAlign: "center", fontSize: "12px", fontWeight: 700, color: h.draining_positions_count > 0 ? "#fcd34d" : "#94a3b8" }}>
                              {h.draining_positions_count}건
                            </td>
                            <td style={{ textAlign: "right", fontSize: "12px", fontWeight: 700, color: "#4ade80" }}>
                              {Math.floor(Number(h.transferred_krw || 0)).toLocaleString("ko-KR")}원
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* [Antigravity-Doc] 실전 거래 담당 봇(1~3개) 선택(전략군별/순위별 보기) 및 실계좌 90% 동적 투자금 비율 배분 패널 */}
            <div className="card" style={{ marginBottom: "20px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", marginBottom: "16px" }}>
                <div>
                  <h3 style={{ fontSize: "17px", fontWeight: 800, margin: 0, color: "#f8fafc", display: "flex", alignItems: "center", gap: "8px" }}>
                    <span>🎯</span> 1. 실제 거래 담당 봇 선택 및 동적 투자금 배분
                  </h3>
                  <p style={{ margin: "4px 0 0 0", fontSize: "12.5px", color: "#94a3b8" }}>
                    10대 순수 알고리즘 봇 중 실제 거래를 수행할 봇을 <strong>최소 1개 ~ 최대 3개</strong> 선택하십시오. 미매도 코인이 남은 기존 봇을 교체하더라도 강제 시장가 매도 없이 <strong>[기존 봇 포지션 청산 대기(Graceful Drain)]</strong> 모드로 안전 마무리 청산됩니다.
                  </p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span
                    style={{
                      padding: "5px 12px",
                      borderRadius: "20px",
                      fontSize: "12.5px",
                      fontWeight: 700,
                      background: selectedLiveBotIds.length >= 1 && selectedLiveBotIds.length <= 3 ? "rgba(16, 185, 129, 0.15)" : "rgba(239, 68, 68, 0.15)",
                      color: selectedLiveBotIds.length >= 1 && selectedLiveBotIds.length <= 3 ? "#34d399" : "#f87171",
                      border: selectedLiveBotIds.length >= 1 && selectedLiveBotIds.length <= 3 ? "1px solid rgba(16, 185, 129, 0.3)" : "1px solid rgba(239, 68, 68, 0.3)",
                    }}
                  >
                    현재 선택: {selectedLiveBotIds.length}개 / 최대 3개 (최소 1개)
                  </span>
                </div>
              </div>

              {/* Step 1: 10대 봇 선택 체크박스 카드 리스트 (전략군 구분 지원) */}
              <div style={{ marginBottom: "24px" }}>
                <div style={{ fontSize: "13.5px", fontWeight: 700, color: "#e2e8f0", marginBottom: "10px", display: "flex", alignItems: "center", gap: "6px" }}>
                  <span style={{ background: "#3b82f6", color: "#fff", borderRadius: "50%", width: "20px", height: "20px", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: "11px" }}>1</span>
                  <span>10대 알고리즘 봇 중 실전 거래 담당 봇 선택 (전략군별 구분 · 클릭하여 토글)</span>
                </div>

                {(() => {
                  const baseBotsList = algoModels.length > 0 ? algoModels : bots;
                  const allSelectableBots = baseBotsList.map((bot, idx) => ({
                    ...bot,
                    overallRank: bot.rank || idx + 1,
                    stratMeta: getBotStrategyMeta(bot),
                  }));

                  const selectedBotItems = selectedLiveBotIds.map(
                    (id) =>
                      allSelectableBots.find((b) => b.bot_id === id) || {
                        bot_id: id,
                        nickname: BOT_SHORT_LABELS_UI[id] || id,
                        stratMeta: getBotStrategyMeta(id),
                      }
                  );

                  const selectedCountsByGroup = STRATEGY_GROUP_ORDER_UI.reduce((acc, code) => {
                    acc[code] = selectedBotItems.filter((b) => b.stratMeta.groupCode === code).length;
                    return acc;
                  }, {});

                  const blockedSelectedBots = effectiveRegimeFilter
                    ? selectedBotItems.filter((b) => !getBotGatewayBadgeInfo(effectiveRegimeFilter, b.bot_id).allowed)
                    : [];

                  const regimeMeta = effectiveRegimeFilter
                    ? getMarketRegimeMeta(effectiveRegimeFilter.market_regime || effectiveRegimeFilter.regime_status)
                    : null;

                  const groupCodesToRender =
                    liveBotGroupFilter === "ALL"
                      ? STRATEGY_GROUP_ORDER_UI
                      : STRATEGY_GROUP_ORDER_UI.filter((code) => code === liveBotGroupFilter);

                  const filteredByRank =
                    liveBotGroupFilter === "ALL"
                      ? allSelectableBots
                      : allSelectableBots.filter((b) => b.stratMeta.groupCode === liveBotGroupFilter);

                  const renderBotSelectCard = (bot) => {
                    const isSelected = selectedLiveBotIds.includes(bot.bot_id);
                    const liveBot = bots.find((lb) => lb.bot_id === bot.bot_id) || bot;
                    const openPositions = Array.isArray(liveBot?.open_positions) ? liveBot.open_positions : [];
                    const usedCap = Math.floor(Number(liveBot?.used_capital || 0));
                    const hasOpenPos = openPositions.length > 0 || usedCap > 0;
                    const wasSavedLive = Number(liveBot?.is_selected_for_live) === 1;
                    const isDrainingNow = !wasSavedLive && hasOpenPos;
                    const willDrainOnSave = !isSelected && wasSavedLive && hasOpenPos;
                    const rank = bot.overallRank || 1;
                    const retPct = Number(bot.total_return_pct ?? bot.profit_rate_pct ?? 0);
                    const stratMeta = bot.stratMeta || getBotStrategyMeta(bot);
                    const gwBadge = effectiveRegimeFilter
                      ? getBotGatewayBadgeInfo(effectiveRegimeFilter, bot.bot_id)
                      : null;

                    return (
                      <div
                        key={bot.bot_id}
                        className={`bot-select-card ${isSelected ? "selected" : ""}`}
                        onClick={() => handleToggleLiveBotSelection(bot.bot_id)}
                        style={{
                          background: isSelected
                            ? "linear-gradient(135deg, rgba(30, 58, 138, 0.35), rgba(15, 23, 42, 0.85))"
                            : willDrainOnSave || isDrainingNow
                            ? "linear-gradient(135deg, rgba(120, 53, 15, 0.22), #111827)"
                            : "#111827",
                          border: isSelected
                            ? "2px solid #3b82f6"
                            : willDrainOnSave || isDrainingNow
                            ? "1.5px solid rgba(245, 158, 11, 0.6)"
                            : "1px solid #1f2937",
                          borderLeft: isSelected
                            ? "4px solid #3b82f6"
                            : `4px solid ${stratMeta.color}`,
                          borderRadius: "10px",
                          padding: "14px",
                          cursor: "pointer",
                          transition: "all 0.2s ease",
                          position: "relative",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px", marginBottom: "8px" }}>
                          <div style={{ display: "flex", alignItems: "flex-start", gap: "8px", minWidth: 0 }}>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              readOnly
                              style={{ width: "16px", height: "16px", marginTop: "2px", cursor: "pointer", accentColor: "#3b82f6", pointerEvents: "none", flexShrink: 0 }}
                            />
                            <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
                              <span style={{ fontWeight: 800, fontSize: "14px", color: isSelected ? "#93c5fd" : "#f1f5f9", display: "inline-flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
                                <span>{bot.nickname || bot.name}</span>
                              </span>
                              <span style={{ fontSize: "10.5px", color: "#64748b", fontFamily: "monospace" }}>
                                {bot.bot_id}
                              </span>
                            </div>
                          </div>
                          <span
                            style={{
                              fontSize: "11px",
                              padding: "2px 7px",
                              borderRadius: "10px",
                              fontWeight: 700,
                              flexShrink: 0,
                              background: rank === 1 ? "rgba(251, 191, 36, 0.2)" : rank === 2 ? "rgba(203, 213, 225, 0.2)" : rank === 3 ? "rgba(249, 115, 22, 0.2)" : "rgba(71, 85, 105, 0.3)",
                              color: rank === 1 ? "#fbbf24" : rank === 2 ? "#e2e8f0" : rank === 3 ? "#fb923c" : "#94a3b8",
                            }}
                          >
                            #{rank}위
                          </span>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap", marginBottom: "8px" }}>
                          {renderStrategyGroupBadge(bot, { showSubType: true, compact: true })}
                          {Boolean(bot.is_group_champion) && (
                            <span
                              style={{
                                fontSize: "10.5px",
                                padding: "2px 6px",
                                borderRadius: "6px",
                                fontWeight: 800,
                                background: "rgba(251, 191, 36, 0.2)",
                                border: "1px solid rgba(251, 191, 36, 0.5)",
                                color: "#fde68a",
                              }}
                            >
                              👑 전략군 1위
                            </span>
                          )}
                          {gwBadge && (
                            <span
                              title={gwBadge.detailReason}
                              style={{
                                fontSize: "10.5px",
                                padding: "2px 6px",
                                borderRadius: "6px",
                                fontWeight: 700,
                                background: gwBadge.bg,
                                border: `1px solid ${gwBadge.border}`,
                                color: gwBadge.color,
                              }}
                            >
                              {gwBadge.allowed ? "🟢 AI 허용" : "🟡 AI 보류"}
                            </span>
                          )}
                        </div>

                        <div
                          style={{
                            fontSize: "11px",
                            color: "#cbd5e1",
                            background: "rgba(15, 23, 42, 0.6)",
                            border: "1px solid rgba(148, 163, 184, 0.16)",
                            borderRadius: "6px",
                            padding: "4px 8px",
                            marginBottom: "8px",
                            lineHeight: "1.35",
                          }}
                        >
                          🎯 적합 장세: {stratMeta.marketFit}
                        </div>

                        <div style={{ fontSize: "11.5px", color: "#94a3b8", marginBottom: "8px", lineHeight: "1.4" }}>
                          {bot.description || bot.strategy_desc || bot.strategy || bot.bot_id}
                        </div>

                        {hasOpenPos && (
                          <div
                            style={{
                              fontSize: "11px",
                              color: "#fde68a",
                              background: "rgba(245, 158, 11, 0.14)",
                              border: "1px solid rgba(245, 158, 11, 0.35)",
                              borderRadius: "6px",
                              padding: "4px 7px",
                              marginBottom: "8px",
                            }}
                          >
                            📦 실전 미매도 보유: {openPositions.length}건 ({usedCap.toLocaleString("ko-KR")}원)
                          </div>
                        )}

                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "12px", borderTop: "1px solid rgba(255,255,255,0.06)", paddingTop: "8px" }}>
                          <span style={{ color: "#64748b" }}>
                            가상 수익률
                            {(bot.win_rate_pct !== undefined || bot.mdd_pct !== undefined) && (
                              <span style={{ fontSize: "10.5px", color: "#94a3b8", marginLeft: "6px" }}>
                                (승률 {Number(bot.win_rate_pct || 0).toFixed(0)}% · MDD -{Number(bot.mdd_pct || 0).toFixed(1)}%)
                              </span>
                            )}
                          </span>
                          <span style={{ fontWeight: 700, color: retPct >= 0 ? "#f87171" : "#38bdf8" }}>
                            {retPct >= 0 ? `+${retPct.toFixed(2)}%` : `${retPct.toFixed(2)}%`}
                          </span>
                        </div>

                        <div style={{ marginTop: "6px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                          <span
                            style={{
                              fontSize: "10.5px",
                              padding: "2px 6px",
                              borderRadius: "4px",
                              fontWeight: 700,
                              background: isSelected
                                ? "rgba(59, 130, 246, 0.2)"
                                : willDrainOnSave || isDrainingNow
                                ? "rgba(245, 158, 11, 0.2)"
                                : "rgba(75, 85, 99, 0.2)",
                              color: isSelected
                                ? "#60a5fa"
                                : willDrainOnSave || isDrainingNow
                                ? "#fcd34d"
                                : "#6b7280",
                            }}
                          >
                            {isSelected
                              ? "⚡ 실전 담당 중"
                              : isDrainingNow
                              ? "⏳ 포지션 청산 대기 (Graceful Drain)"
                              : willDrainOnSave
                              ? "🛡️ 저장 시 청산 대기 (강제청산 없음)"
                              : "가상 시뮬레이션 전용"}
                          </span>
                          <span style={{ fontSize: "11px", color: "#64748b" }}>
                            {bot.market || "KRW-BTC"}
                          </span>
                        </div>
                      </div>
                    );
                  };

                  return (
                    <>
                      {/* 현재 선택 전략군 구성 & 시장 체제 요약 바 */}
                      <div
                        style={{
                          background: "rgba(15, 23, 42, 0.72)",
                          border: "1px solid #1e293b",
                          borderRadius: "10px",
                          padding: "12px 14px",
                          marginBottom: "12px",
                          display: "flex",
                          flexDirection: "column",
                          gap: "8px",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                            <span style={{ fontSize: "12.5px", fontWeight: 800, color: "#e2e8f0" }}>
                              현재 선택 구성 ({selectedBotItems.length}/3):
                            </span>
                            {STRATEGY_GROUP_ORDER_UI.map((code) => {
                              const gMeta = STRATEGY_GROUP_META_UI[code];
                              const cnt = selectedCountsByGroup[code] || 0;
                              return (
                                <span
                                  key={code}
                                  style={{
                                    fontSize: "11.5px",
                                    padding: "2px 8px",
                                    borderRadius: "999px",
                                    fontWeight: 700,
                                    background: cnt > 0 ? gMeta.bg : "rgba(30, 41, 59, 0.7)",
                                    border: cnt > 0 ? `1px solid ${gMeta.border}` : "1px solid #334155",
                                    color: cnt > 0 ? gMeta.color : "#64748b",
                                  }}
                                >
                                  {gMeta.icon} {gMeta.group} {cnt}개
                                </span>
                              );
                            })}
                          </div>
                          {regimeMeta && (
                            <span
                              style={{
                                fontSize: "11.5px",
                                padding: "2px 9px",
                                borderRadius: "999px",
                                fontWeight: 700,
                                background: regimeMeta.bg,
                                border: `1px solid ${regimeMeta.border}`,
                                color: regimeMeta.color,
                              }}
                            >
                              현재 AI 시장 체제: {regimeMeta.label}
                            </span>
                          )}
                        </div>

                        {selectedBotItems.length === 0 ? (
                          <div style={{ fontSize: "11.5px", color: "#94a3b8" }}>
                            선택된 봇이 없습니다. 아래에서 실전 거래를 담당할 봇 1~3개를 선택하세요.
                          </div>
                        ) : (
                          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                            {selectedBotItems.map((b) => {
                              const gMeta = b.stratMeta;
                              const gwBadge = effectiveRegimeFilter
                                ? getBotGatewayBadgeInfo(effectiveRegimeFilter, b.bot_id)
                                : null;
                              return (
                                <span
                                  key={b.bot_id}
                                  style={{
                                    fontSize: "11.5px",
                                    padding: "3px 8px",
                                    borderRadius: "6px",
                                    fontWeight: 700,
                                    background: gMeta.bg,
                                    border: `1px solid ${gMeta.border}`,
                                    color: "#f8fafc",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "5px",
                                  }}
                                >
                                  <span>{gMeta.icon} {b.nickname || b.name || b.bot_id}</span>
                                  <span style={{ color: gMeta.color }}>[{gMeta.group}]</span>
                                  {gwBadge && (
                                    <span style={{ fontSize: "10.5px", color: gwBadge.color }}>
                                      {gwBadge.allowed ? "· 🟢 허용" : "· 🟡 보류"}
                                    </span>
                                  )}
                                </span>
                              );
                            })}
                          </div>
                        )}

                        {blockedSelectedBots.length > 0 ? (
                          <div style={{ fontSize: "11.5px", color: "#fde68a", lineHeight: "1.45" }}>
                            💡 참고: 선택한 봇 중{" "}
                            <strong>{blockedSelectedBots.map((b) => `${b.nickname || b.bot_id} [${b.stratMeta.group}]`).join(", ")}</strong>
                            은(는) 현재 시장 체제에서 AI 게이트웨이가 신규 매수를 보류(BLOCK) 중입니다. (설정 저장은 자유롭게 가능하며, 시장 체제 전환 시 즉시 활성화됩니다)
                          </div>
                        ) : selectedBotItems.length >= 2 &&
                          STRATEGY_GROUP_ORDER_UI.some((code) => (selectedCountsByGroup[code] || 0) === 0) ? (
                          <div style={{ fontSize: "11.5px", color: "#93c5fd", lineHeight: "1.45" }}>
                            💡 참고: 일부 전략군이 미포함된 구성입니다. 3대 전략군(📈 추세·스윙 / ⚡ 변동성·돌파 / 🔄 역추세·그리드)을 균형 편성하면 장세 전환 대응력이 높아집니다.
                          </div>
                        ) : null}
                      </div>

                      {/* 전략군 필터 탭 & 보기 모드 전환 바 */}
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: "8px",
                          marginBottom: "14px",
                        }}
                      >
                        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                          <button
                            type="button"
                            onClick={() => setLiveBotGroupFilter("ALL")}
                            style={{
                              padding: "5px 11px",
                              borderRadius: "999px",
                              fontSize: "12px",
                              fontWeight: 700,
                              cursor: "pointer",
                              border: liveBotGroupFilter === "ALL" ? "1px solid #60a5fa" : "1px solid #334155",
                              background: liveBotGroupFilter === "ALL" ? "rgba(59, 130, 246, 0.22)" : "rgba(15, 23, 42, 0.75)",
                              color: liveBotGroupFilter === "ALL" ? "#93c5fd" : "#94a3b8",
                            }}
                          >
                            전체 봇 ({allSelectableBots.length})
                          </button>
                          {STRATEGY_GROUP_ORDER_UI.map((groupCode) => {
                            const gMeta = STRATEGY_GROUP_META_UI[groupCode];
                            const cnt = allSelectableBots.filter((b) => b.stratMeta.groupCode === groupCode).length;
                            const isActive = liveBotGroupFilter === groupCode;
                            return (
                              <button
                                key={groupCode}
                                type="button"
                                onClick={() => setLiveBotGroupFilter(groupCode)}
                                style={{
                                  padding: "5px 11px",
                                  borderRadius: "999px",
                                  fontSize: "12px",
                                  fontWeight: 700,
                                  cursor: "pointer",
                                  border: isActive ? `1px solid ${gMeta.border}` : "1px solid #334155",
                                  background: isActive ? gMeta.bg : "rgba(15, 23, 42, 0.75)",
                                  color: isActive ? gMeta.color : "#94a3b8",
                                }}
                              >
                                {gMeta.icon} {gMeta.group} ({cnt})
                              </button>
                            );
                          })}
                        </div>

                        <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                          <button
                            type="button"
                            onClick={() => setLiveBotViewMode("group")}
                            style={{
                              padding: "5px 10px",
                              borderRadius: "8px",
                              fontSize: "11.5px",
                              fontWeight: 700,
                              cursor: "pointer",
                              border: liveBotViewMode === "group" ? "1px solid #60a5fa" : "1px solid #334155",
                              background: liveBotViewMode === "group" ? "rgba(59, 130, 246, 0.2)" : "rgba(15, 23, 42, 0.7)",
                              color: liveBotViewMode === "group" ? "#93c5fd" : "#94a3b8",
                            }}
                          >
                            🗂️ 전략군별 구분 보기
                          </button>
                          <button
                            type="button"
                            onClick={() => setLiveBotViewMode("rank")}
                            style={{
                              padding: "5px 10px",
                              borderRadius: "8px",
                              fontSize: "11.5px",
                              fontWeight: 700,
                              cursor: "pointer",
                              border: liveBotViewMode === "rank" ? "1px solid #60a5fa" : "1px solid #334155",
                              background: liveBotViewMode === "rank" ? "rgba(59, 130, 246, 0.2)" : "rgba(15, 23, 42, 0.7)",
                              color: liveBotViewMode === "rank" ? "#93c5fd" : "#94a3b8",
                            }}
                          >
                            🏆 수익률 순위순 보기
                          </button>
                        </div>
                      </div>

                      {liveBotViewMode === "group" ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                          {groupCodesToRender.map((groupCode) => {
                            const gMeta = STRATEGY_GROUP_META_UI[groupCode];
                            const groupBots = allSelectableBots.filter((b) => b.stratMeta.groupCode === groupCode);
                            const selectedInGroup = groupBots.filter((b) => selectedLiveBotIds.includes(b.bot_id)).length;
                            return (
                              <div
                                key={groupCode}
                                style={{
                                  background: gMeta.sectionBg,
                                  border: `1px solid ${gMeta.sectionBorder}`,
                                  borderRadius: "12px",
                                  padding: "14px",
                                }}
                              >
                                <div
                                  style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    flexWrap: "wrap",
                                    gap: "8px",
                                    marginBottom: "6px",
                                  }}
                                >
                                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                                    <span style={{ fontSize: "14px", fontWeight: 800, color: gMeta.color }}>
                                      {gMeta.icon} {gMeta.title} ({groupBots.length}종)
                                    </span>
                                    <span
                                      style={{
                                        fontSize: "11px",
                                        padding: "2px 8px",
                                        borderRadius: "999px",
                                        fontWeight: 700,
                                        background: gMeta.bg,
                                        border: `1px solid ${gMeta.border}`,
                                        color: gMeta.color,
                                      }}
                                    >
                                      {gMeta.regimeFit}
                                    </span>
                                  </div>
                                  <span style={{ fontSize: "12px", fontWeight: 700, color: selectedInGroup > 0 ? "#93c5fd" : "#94a3b8" }}>
                                    현재 선택됨: {selectedInGroup}개
                                  </span>
                                </div>
                                <div style={{ fontSize: "12px", color: "#cbd5e1", marginBottom: "12px", lineHeight: "1.45" }}>
                                  {gMeta.detailDesc}
                                </div>
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: "12px" }}>
                                  {groupBots.map((bot) => renderBotSelectCard(bot))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: "12px" }}>
                          {filteredByRank.map((bot) => renderBotSelectCard(bot))}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              {/* Step 2: 선택된 실전 봇 동적 투자금 설정 패널 (선택된 1~3개 봇만 동적 렌더링) */}
              <div
                style={{
                  background: "#0b0f19",
                  border: "1px solid #1e293b",
                  borderRadius: "10px",
                  padding: "18px",
                }}
              >
                {(() => {
                  const willDrainBots = bots.filter(
                    (b) =>
                      !selectedLiveBotIds.includes(b.bot_id) &&
                      Number(b.is_selected_for_live) === 1 &&
                      ((Array.isArray(b.open_positions) && b.open_positions.length > 0) ||
                        Number(b.used_capital || 0) > 0)
                  );
                  const liveDrainPositions = rotationStatus?.draining_positions || [];
                  const totalDrainTransferred = Math.floor(Number(rotationStatus?.total_drain_transferred_krw || 0));
                  if (willDrainBots.length === 0 && drainingBotsList.length === 0 && liveDrainPositions.length === 0) return null;
                  return (
                    <div
                      style={{
                        background: "rgba(234, 179, 8, 0.12)",
                        border: "1px solid rgba(245, 158, 11, 0.55)",
                        borderRadius: "8px",
                        padding: "12px 14px",
                        marginBottom: "14px",
                        color: "#fde68a",
                        fontSize: "12.5px",
                        lineHeight: "1.5",
                      }}
                    >
                      <div style={{ fontWeight: 800, marginBottom: "4px", color: "#fcd34d" }}>
                        🛡️ 포지션 보호(Graceful Drain) 안내 — 강제 시장가 손절 절대 없음
                      </div>
                      {willDrainBots.length > 0 && (
                        <div>
                          • 교체(해제) 예정 봇 중 미매도 코인 보유 봇:{" "}
                          <strong>
                            {willDrainBots
                              .map(
                                (b) =>
                                  `${b.nickname || b.bot_id} [${getBotStrategyMeta(b).group}] (${(b.open_positions || []).length}건 · ${Math.floor(Number(b.used_capital || 0)).toLocaleString("ko-KR")}원)`
                              )
                              .join(", ")}
                          </strong>
                          <br />
                          저장 시 강제 청산하지 않고 <strong>&quot;기존 봇 포지션 청산 대기(Graceful Drain)&quot;</strong> 모드로 자동 전환되어, 신규 매수만 중단하고 보유 물량은 해당 봇의 익절/손절/트레일링 스탑 알고리즘으로 끝까지 안전하게 매도합니다.
                        </div>
                      )}
                      {(drainingBotsList.length > 0 || liveDrainPositions.length > 0) && (
                        <div style={{ marginTop: willDrainBots.length > 0 ? "6px" : "0px", color: "#fef08a" }}>
                          • 현재 청산 대기(Graceful Drain) 실행 중:{" "}
                          <strong>
                            {(drainingBotsList.length > 0
                              ? drainingBotsList.map(
                                  (b) =>
                                    `${b.nickname || b.bot_id} [${getBotStrategyMeta(b).group}] (${(b.open_positions || []).map((p) => p.market).join(", ") || "보유중"} · ${Math.floor(Number(b.used_capital || 0)).toLocaleString("ko-KR")}원)`
                                )
                              : liveDrainPositions.map(
                                  (p) =>
                                    `${p.nickname || p.bot_id} (${p.market} ${Number(p.volume || 0).toFixed(4)}개 · 미실현 ${Number(p.unrealized_pnl_pct || 0) >= 0 ? "+" : ""}${Number(p.unrealized_pnl_pct || 0).toFixed(2)}%)`
                                )
                            ).join(", ")}
                          </strong>
                          {totalDrainTransferred > 0 && (
                            <span style={{ marginLeft: "8px", color: "#86efac" }}>
                              (누적 이관 완료: {totalDrainTransferred.toLocaleString("ko-KR")}원)
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {isLiveConfigDirty && (
                  <div
                    style={{
                      background: "rgba(245, 158, 11, 0.15)",
                      border: "1px solid #f59e0b",
                      borderRadius: "8px",
                      padding: "10px 14px",
                      marginBottom: "14px",
                      color: "#fde68a",
                      fontSize: "12.5px",
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                    }}
                  >
                    <span style={{ fontSize: "16px" }}>⚠️</span>
                    <span>
                      실전 봇 구성 또는 비율이 변경되었습니다. 아래 각 봇의 비율을 확인하신 후(슬라이더 조작 시 합계 100% 자동 유지), 반드시 하단의 <strong>[💾 실전 거래 담당 봇 및 투자금 설정 저장]</strong>을 눌러야 실제 투자가 활성화됩니다.
                    </span>
                  </div>
                )}

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", marginBottom: "14px" }}>
                  <div style={{ fontSize: "13.5px", fontWeight: 700, color: "#e2e8f0", display: "flex", alignItems: "center", gap: "6px" }}>
                    <span style={{ background: "#10b981", color: "#fff", borderRadius: "50%", width: "20px", height: "20px", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: "11px" }}>2</span>
                    <span>선택된 실전 봇({selectedLiveBotIds.length}개) 동적 투자금 및 비율(%) 배분 (항상 합계 100% 자동 연동)</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleDistributeEvenly}
                    style={{ padding: "5px 12px", fontSize: "12px", fontWeight: 600 }}
                  >
                    ⚖️ 균등 배분 (100% N등분)
                  </button>
                </div>

                <form onSubmit={handleSaveLiveBotsAllocation}>
                  {/* 업비트 실계좌 잔고 기반 90% 자동 동적 운영 원금 대시보드 */}
                  {(() => {
                    const upbitAsset = Number(upbitAccount.total_asset_krw ?? upbitAccount.krw_total ?? upbitAccount.krw_balance ?? 0);
                    const dynamicCapital = Math.floor(upbitAsset * 0.9);
                    const safeBuffer = Math.max(0, upbitAsset - dynamicCapital);

                    return (
                      <div
                        style={{
                          marginBottom: "18px",
                          background: "linear-gradient(135deg, rgba(30, 41, 59, 0.7) 0%, rgba(15, 23, 42, 0.9) 100%)",
                          border: "1px solid rgba(56, 189, 248, 0.35)",
                          borderRadius: "10px",
                          padding: "16px 18px",
                          boxShadow: "0 4px 16px -2px rgba(0, 0, 0, 0.25)",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: "12px",
                            marginBottom: "12px",
                          }}
                        >
                          <div>
                            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                              <span style={{ fontSize: "18px" }}>⚡</span>
                              <strong style={{ fontSize: "15px", color: "#f8fafc" }}>
                                실전 운영 원금 자동 동적 설정 (업비트 실계좌 잔고 90%)
                              </strong>
                              <span
                                style={{
                                  fontSize: "11px",
                                  padding: "2px 8px",
                                  borderRadius: "10px",
                                  background: "rgba(16, 185, 129, 0.2)",
                                  color: "#6ee7b7",
                                  border: "1px solid rgba(16, 185, 129, 0.4)",
                                  fontWeight: 700,
                                }}
                              >
                                자동 90% 동적 연동
                              </span>
                            </div>
                            <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "3px" }}>
                              사용자가 수동으로 원금을 입력하지 않아도, 실제 업비트 실계좌 잔고의 90%가 실시간 자동 계산되어 선택된 봇들에게 비율대로 분배됩니다.
                            </div>
                          </div>

                          <div
                            style={{
                              padding: "4px 10px",
                              borderRadius: "6px",
                              background: "rgba(56, 189, 248, 0.15)",
                              color: "#38bdf8",
                              fontSize: "12px",
                              fontWeight: 600,
                              border: "1px solid rgba(56, 189, 248, 0.3)",
                            }}
                          >
                            🛡️ 10% 안전 버퍼: {safeBuffer.toLocaleString("ko-KR")}원 보존
                          </div>
                        </div>

                        {/* 잔고 → 90% 변환 상태 바 */}
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                            gap: "10px",
                            background: "rgba(15, 23, 42, 0.6)",
                            padding: "12px 14px",
                            borderRadius: "8px",
                            border: "1px solid rgba(255, 255, 255, 0.05)",
                          }}
                        >
                          <div>
                            <span style={{ fontSize: "11.5px", color: "#94a3b8" }}>실제 업비트 계좌 잔고 (총 자산)</span>
                            <div style={{ fontSize: "16px", fontWeight: 700, color: "#cbd5e1", marginTop: "2px" }}>
                              {upbitAccount.success && upbitAsset > 0
                                ? `${upbitAsset.toLocaleString("ko-KR")}원`
                                : "계좌 잔고 조회 중..."}
                            </div>
                          </div>
                          <div>
                            <span style={{ fontSize: "11.5px", color: "#38bdf8", fontWeight: 600 }}>
                              자동 설정된 총 운영 원금 (90%)
                            </span>
                            <div style={{ fontSize: "18px", fontWeight: 800, color: "#4ade80", marginTop: "2px" }}>
                              {dynamicCapital > 0 ? `${dynamicCapital.toLocaleString("ko-KR")}원` : "0원"}
                            </div>
                          </div>
                          <div>
                            <span style={{ fontSize: "11.5px", color: "#94a3b8" }}>실전 봇 총 배분 대상</span>
                            <div style={{ fontSize: "14px", fontWeight: 600, color: "#f1f5f9", marginTop: "4px" }}>
                              선택된 {selectedLiveBotIds.length}개 봇에 100% 비율 분배
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* 선택된 실전 봇만 동적으로 렌더링되는 자금 배분 그리드 */}
                  {selectedLiveBotIds.length === 0 ? (
                    <div style={{ padding: "20px", textAlign: "center", color: "#94a3b8", background: "#111827", borderRadius: "8px" }}>
                      상단에서 실전 거래를 담당할 봇을 최소 1개 이상 선택하십시오.
                    </div>
                  ) : (
                    <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(280px, 1fr))`, gap: "14px", marginBottom: "18px" }}>
                      {selectedLiveBotIds.map((botId) => {
                        const botObj = (algoModels.length > 0 ? algoModels : bots).find((b) => b.bot_id === botId) || {
                          bot_id: botId,
                          nickname: botId,
                          name: botId,
                        };
                        const ratio = liveAllocRatios[botId] ?? 0;
                        const upbitAsset = Number(upbitAccount.total_asset_krw ?? upbitAccount.krw_total ?? upbitAccount.krw_balance ?? 0);
                        const dynamicCap = Math.floor(upbitAsset * 0.9);
                        const numericCap = dynamicCap > 0 ? dynamicCap : parseNumericInput(totalCapitalInput) || 0;
                        const allocatedKrw = Math.floor(numericCap * (Number(ratio) / 100));

                        return (
                          <div
                            key={botId}
                            style={{
                              background: "#161f33",
                              border: "1px solid #26324d",
                              borderRadius: "10px",
                              padding: "16px",
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px", marginBottom: "8px" }}>
                              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                                <div style={{ fontWeight: 800, fontSize: "15px", color: "#93c5fd" }}>
                                  {botObj.nickname || botObj.name}
                                </div>
                                <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                                  {renderStrategyGroupBadge(botObj.bot_id ? botObj : botId, { showSubType: true, compact: true })}
                                </div>
                              </div>
                              <span style={{ fontSize: "11px", color: "#64748b", fontFamily: "monospace" }}>{botId}</span>
                            </div>

                            <div style={{ marginBottom: "12px" }}>
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "12.5px", marginBottom: "6px" }}>
                                <span style={{ color: "#94a3b8" }}>투자 비율 (%)</span>
                                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                                  <input
                                    type="number"
                                    min="0"
                                    max="100"
                                    className="form-input"
                                    value={ratio}
                                    onChange={(e) => handleLiveRatioChange(botId, e.target.value)}
                                    style={{ width: "65px", padding: "4px 8px", fontSize: "13px", fontWeight: 700, textAlign: "right" }}
                                  />
                                  <span style={{ color: "#38bdf8", fontWeight: 700 }}>%</span>
                                </div>
                              </div>
                              <input
                                type="range"
                                min="0"
                                max="100"
                                step="1"
                                value={ratio}
                                onChange={(e) => handleLiveRatioChange(botId, e.target.value)}
                                style={{ width: "100%", accentColor: "#3b82f6", cursor: "pointer", marginBottom: "4px" }}
                              />
                              <div style={{ fontSize: "10.5px", color: "#64748b" }}>
                                슬라이더 조절 시 다른 봇들의 비율이 자동 계산되어 항상 100%가 유지됩니다.
                              </div>
                            </div>

                            <div style={{ background: "#0f172a", borderRadius: "6px", padding: "10px", fontSize: "12px" }}>
                              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "3px" }}>
                                <span style={{ color: "#94a3b8" }}>실시간 배정 원금</span>
                                <strong style={{ color: "#4ade80", fontSize: "13px" }}>
                                  {allocatedKrw.toLocaleString("ko-KR")}원
                                </strong>
                              </div>
                              <div style={{ display: "flex", justifyContent: "space-between", color: "#64748b", fontSize: "11px" }}>
                                <span>적용 수식</span>
                                <span>{numericCap.toLocaleString("ko-KR")}원(90%) × {ratio}%</span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* 배분 요약 바 및 저장 버튼 */}
                  {selectedLiveBotIds.length > 0 && (() => {
                    const ratioSum = selectedLiveBotIds.reduce((sum, id) => sum + Number(liveAllocRatios[id] || 0), 0);
                    const upbitAsset = Number(upbitAccount.total_asset_krw ?? upbitAccount.krw_total ?? upbitAccount.krw_balance ?? 0);
                    const dynamicCap = Math.floor(upbitAsset * 0.9);
                    const numericCap = dynamicCap > 0 ? dynamicCap : parseNumericInput(totalCapitalInput) || 0;
                    const totalAlloc = selectedLiveBotIds.reduce((sum, id) => {
                      return sum + Math.floor(numericCap * (Number(liveAllocRatios[id] || 0) / 100));
                    }, 0);
                    const is100 = Math.abs(ratioSum - 100) < 0.1;
                    const groupRatioSplit = STRATEGY_GROUP_ORDER_UI.map((code) => {
                      const gMeta = STRATEGY_GROUP_META_UI[code];
                      const pct = selectedLiveBotIds.reduce(
                        (sum, id) =>
                          sum + (getBotStrategyMeta(id).groupCode === code ? Number(liveAllocRatios[id] || 0) : 0),
                        0
                      );
                      return { code, gMeta, pct: Math.round(pct) };
                    });

                    return (
                      <div style={{ background: "#111827", borderRadius: "8px", padding: "14px", border: "1px solid #1f2937" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", marginBottom: "12px" }}>
                          <div>
                            <div style={{ fontSize: "12px", color: "#94a3b8" }}>비율 합계 검증</div>
                            <div style={{ fontSize: "15px", fontWeight: 800, color: is100 ? "#4ade80" : "#f87171" }}>
                              {ratioSum}% {is100 ? "✓ 100% 일치" : "(정확히 100%여야 저장 가능)"}
                            </div>
                          </div>
                          <div>
                            <div style={{ fontSize: "12px", color: "#94a3b8", marginBottom: "3px" }}>전략군별 배분 비중</div>
                            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                              {groupRatioSplit.map(({ code, gMeta, pct }) => (
                                <span
                                  key={code}
                                  style={{
                                    fontSize: "11.5px",
                                    padding: "2px 8px",
                                    borderRadius: "999px",
                                    fontWeight: 700,
                                    background: pct > 0 ? gMeta.bg : "rgba(30, 41, 59, 0.7)",
                                    border: pct > 0 ? `1px solid ${gMeta.border}` : "1px solid #334155",
                                    color: pct > 0 ? gMeta.color : "#64748b",
                                  }}
                                >
                                  {gMeta.icon} {gMeta.group} {pct}%
                                </span>
                              ))}
                            </div>
                          </div>
                          <div>
                            <div style={{ fontSize: "12px", color: "#94a3b8" }}>실전 봇 총 배정 원금</div>
                            <div style={{ fontSize: "15px", fontWeight: 800, color: "#f8fafc" }}>
                              {totalAlloc.toLocaleString("ko-KR")}원
                            </div>
                          </div>
                        </div>

                        <button
                          type="submit"
                          className="btn btn-primary"
                          disabled={savingLiveBots || !is100 || !(numericCap > 0)}
                          style={{
                            width: "100%",
                            padding: "12px",
                            fontSize: "14px",
                            fontWeight: 700,
                            opacity: savingLiveBots || !is100 || !(numericCap > 0) ? 0.6 : 1,
                          }}
                        >
                          {savingLiveBots ? "실전 봇 및 자금 배분 저장 중..." : "💾 실전 거래 담당 봇 및 투자금 설정 저장"}
                        </button>
                      </div>
                    );
                  })()}
                </form>
              </div>
            </div>

            {/* [Antigravity-Doc] 개별 봇 상세 설정 카드 (별명, 최소 거래대금, 손절/익절 파라미터 수정) */}
            <div className="card">
              <h3 style={{ fontSize: "16px", fontWeight: 700, marginBottom: "14px" }}>
                2. 봇별 별명(Nickname) 및 전략 파라미터 수정 (10대 알고리즘 엔진 연동)
              </h3>
              <div className="settings-grid">
                {bots.map((b) => {
                  const form = botEditForms[b.bot_id] || {
                    nickname: b.nickname,
                    min_volume_krw: b.min_volume_krw,
                    stop_loss_pct: b.stop_loss_pct,
                    take_profit_pct: b.take_profit_pct,
                    config: b.config || {},
                  };

                  const updateField = (field, val) => {
                    setBotEditForms((prev) => ({
                      ...prev,
                      [b.bot_id]: {
                        ...form,
                        [field]: val,
                      },
                    }));
                  };

                  const updateConfigField = (cKey, val) => {
                    setBotEditForms((prev) => ({
                      ...prev,
                      [b.bot_id]: {
                        ...form,
                        config: {
                          ...(form.config || {}),
                          [cKey]: val,
                        },
                      },
                    }));
                  };

                  return (
                    <div
                      key={b.bot_id}
                      style={{
                        background: "#161f33",
                        border: "1px solid #26324d",
                        borderRadius: "12px",
                        padding: "16px",
                        boxSizing: "border-box",
                        overflow: "hidden",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "6px" }}>
                        <span style={{ fontWeight: 800, fontSize: "15px" }}>{b.name}</span>
                        {renderStrategyGroupBadge(b, { showSubType: true, compact: true })}
                      </div>
                      <div style={{ fontSize: "12px", color: "#94a3b8", marginBottom: "12px" }}>
                        알고리즘 소스: <code>backend/common/algo_lab_service.mjs (STRATEGIES.{b.bot_id})</code>
                      </div>

                      <div className="form-row">
                        <label>봇 별명 (Nickname)</label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="봇 별명을 입력하세요"
                          value={form.nickname ?? ""}
                          onChange={(e) => updateField("nickname", e.target.value)}
                        />
                      </div>

                      <div className="form-row">
                        <label>
                          최소 거래대금 유동성 필터 (min_volume_krw):{" "}
                          <strong style={{ color: "#a5b4fc" }}>
                            {formatWithCommas(form.min_volume_krw)
                              ? `${formatWithCommas(form.min_volume_krw)}원`
                              : "미설정"}
                          </strong>
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          className="form-input"
                          placeholder="최소 거래대금 입력"
                          value={formatWithCommas(form.min_volume_krw)}
                          onChange={(e) =>
                            updateField("min_volume_krw", parseNumericInput(e.target.value))
                          }
                        />
                      </div>

                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))",
                          gap: "10px",
                          width: "100%",
                          boxSizing: "border-box",
                        }}
                      >
                        <div className="form-row" style={{ minWidth: 0, width: "100%", boxSizing: "border-box" }}>
                          <label>손절 기준 (%)</label>
                          <input
                            type="number"
                            step="0.1"
                            className="form-input"
                            placeholder="손절 %"
                            value={form.stop_loss_pct ?? ""}
                            onChange={(e) =>
                              updateField(
                                "stop_loss_pct",
                                e.target.value === "" ? "" : Number(e.target.value)
                              )
                            }
                            style={{ width: "100%", minWidth: 0, boxSizing: "border-box" }}
                          />
                        </div>
                        <div className="form-row" style={{ minWidth: 0, width: "100%", boxSizing: "border-box" }}>
                          <label>익절 기준 (%)</label>
                          <input
                            type="number"
                            step="0.1"
                            className="form-input"
                            placeholder="익절 %"
                            value={form.take_profit_pct ?? ""}
                            onChange={(e) =>
                              updateField(
                                "take_profit_pct",
                                e.target.value === "" ? "" : Number(e.target.value)
                              )
                            }
                            style={{ width: "100%", minWidth: 0, boxSizing: "border-box" }}
                          />
                        </div>
                      </div>

                      {(() => {
                        const defaultRatio =
                          b.bot_id === "bot_01" || b.bot_id === "bot_volatility"
                            ? 0.3
                            : b.bot_id === "bot_03" || b.bot_id === "bot_dual_momentum"
                            ? 0.35
                            : 0.45;
                        const rawOrderRatio = form.config?.order_ratio;
                        const ratioPctVal =
                          rawOrderRatio === "" || rawOrderRatio === undefined || rawOrderRatio === null
                            ? Math.round(defaultRatio * 100)
                            : Number(rawOrderRatio) <= 1
                            ? Math.round(Number(rawOrderRatio) * 100)
                            : Number(rawOrderRatio);
                        const allocKrw = Math.floor(Number(b.allocated_capital || 0));
                        const rawPreviewKrw = Math.floor(allocKrw * (Number(ratioPctVal || 0) / 100));
                        const effectivePreviewKrw =
                          allocKrw >= 5000 && rawPreviewKrw < 5000 ? 5000 : rawPreviewKrw;

                        return (
                          <div className="form-row">
                            <label>
                              1회 매수 비중 (10% ~ 100%) → 1회 주문 예상액:{" "}
                              <strong style={{ color: "#38bdf8" }}>
                                {effectivePreviewKrw.toLocaleString("ko-KR")}원
                              </strong>
                              {allocKrw >= 5000 && rawPreviewKrw < 5000 && (
                                <span style={{ color: "#fbbf24", fontSize: "11px", marginLeft: "4px" }}>
                                  (최소주문 5,000원 자동적용)
                                </span>
                              )}
                            </label>
                            <input
                              type="number"
                              step="5"
                              min="10"
                              max="100"
                              className="form-input"
                              placeholder="1회 매수 비중(%) 입력 (예: 50, 100)"
                              value={
                                rawOrderRatio === ""
                                  ? ""
                                  : ratioPctVal
                              }
                              onChange={(e) => {
                                if (e.target.value === "") {
                                  updateConfigField("order_ratio", "");
                                } else {
                                  const pct = Math.min(100, Math.max(1, Number(e.target.value)));
                                  updateConfigField("order_ratio", Number((pct / 100).toFixed(4)));
                                }
                              }}
                            />
                          </div>
                        );
                      })()}

                      {(b.bot_id === "bot_01" || b.bot_id === "bot_volatility") && (
                        <div className="form-row">
                          <label>변동성 돌파 K 계수 (0.1 ~ 0.9 / 추천: 0.4)</label>
                          <input
                            type="number"
                            step="0.05"
                            className="form-input"
                            placeholder="K 계수 입력 (추천: 0.4)"
                            value={form.config?.k_value ?? ""}
                            onChange={(e) =>
                              updateConfigField(
                                "k_value",
                                e.target.value === "" ? "" : Number(e.target.value)
                              )
                            }
                          />
                        </div>
                      )}

                      {(b.bot_id === "bot_03" || b.bot_id === "bot_dual_momentum") && (
                        <div className="form-row">
                          <label>절대 모멘텀 최소 수익률 기준 (% / 추천: 1.5%)</label>
                          <input
                            type="number"
                            step="0.1"
                            className="form-input"
                            placeholder="최소 수익률(%) 입력 (추천: 1.5)"
                            value={form.config?.abs_momentum_threshold_pct ?? ""}
                            onChange={(e) =>
                              updateConfigField(
                                "abs_momentum_threshold_pct",
                                e.target.value === "" ? "" : Number(e.target.value)
                              )
                            }
                          />
                        </div>
                      )}

                      {(b.bot_id === "bot_05" || b.bot_id === "bot_bollinger_reversal") && (
                        <div className="form-row">
                          <label>볼린저 밴드 표준편차 배수 (σ / 추천: 2.0)</label>
                          <input
                            type="number"
                            step="0.1"
                            className="form-input"
                            placeholder="표준편차 배수 입력 (추천: 2.0)"
                            value={form.config?.bb_std ?? ""}
                            onChange={(e) =>
                              updateConfigField(
                                "bb_std",
                                e.target.value === "" ? "" : Number(e.target.value)
                              )
                            }
                          />
                        </div>
                      )}

                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ width: "100%", marginTop: "6px" }}
                        onClick={() => handleSaveBotConfig(b.bot_id)}
                      >
                        [{form.nickname || b.name}] 설정 저장
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* [Antigravity-Doc] 보안 및 일일 입장 코드(Gate Code) 변경 설정 카드 */}
            <div className="card" style={{ marginBottom: "20px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "14px",
                  flexWrap: "wrap",
                  gap: "10px",
                }}
              >
                <div>
                  <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "#f8fafc" }}>
                    3. 보안 및 입장 코드(Gate Code) 설정
                  </h3>
                  <p style={{ margin: "4px 0 0 0", fontSize: "12.5px", color: "#94a3b8" }}>
                    외부/내부 접속 시 HttpOnly 서명 쿠키 세션 발급에 사용되는 개인 전용 입장 코드를 변경합니다. (최소 4자)
                  </p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  {entryCodeSetting && (
                    <span
                      style={{
                        padding: "4px 10px",
                        borderRadius: "8px",
                        fontSize: "12px",
                        fontWeight: 600,
                        background: "rgba(56, 189, 248, 0.15)",
                        color: "#38bdf8",
                        border: "1px solid rgba(56, 189, 248, 0.3)",
                      }}
                    >
                      적용 상태: 설정됨 ({entryCodeSetting})
                    </span>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ fontSize: "12px", padding: "5px 10px" }}
                    onClick={handleLogout}
                  >
                    🔒 세션 잠금(로그아웃)
                  </button>
                </div>
              </div>

              <form onSubmit={handleSaveEntryCode} style={{ maxWidth: "600px" }}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: "12px",
                    marginBottom: "12px",
                  }}
                >
                  <div className="form-row" style={{ margin: 0 }}>
                    <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span>새 입장 코드 (최소 4자)</span>
                      <button
                        type="button"
                        onClick={() => setShowEntryCode(!showEntryCode)}
                        style={{
                          background: "none",
                          border: "none",
                          color: "#94a3b8",
                          fontSize: "11px",
                          cursor: "pointer",
                          padding: "0 2px",
                        }}
                      >
                        {showEntryCode ? "숨기기 🙈" : "입력값 보기 👁️"}
                      </button>
                    </label>
                    <input
                      type={showEntryCode ? "text" : "password"}
                      className="form-input"
                      placeholder="새 입장 코드 입력 (최소 4자)"
                      value={newEntryCodeInput}
                      onChange={(e) => setNewEntryCodeInput(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-row" style={{ margin: 0 }}>
                    <label>새 입장 코드 확인</label>
                    <input
                      type={showEntryCode ? "text" : "password"}
                      className="form-input"
                      placeholder="한 번 더 입력"
                      value={newEntryCodeConfirm}
                      onChange={(e) => setNewEntryCodeConfirm(e.target.value)}
                      required
                    />
                  </div>
                </div>

                {entryCodeMsg && (
                  <div
                    style={{
                      padding: "8px 12px",
                      borderRadius: "6px",
                      fontSize: "12.5px",
                      marginBottom: "12px",
                      background:
                        entryCodeMsg.type === "success"
                          ? "rgba(34, 197, 94, 0.15)"
                          : "rgba(239, 68, 68, 0.15)",
                      color: entryCodeMsg.type === "success" ? "#4ade80" : "#fca5a5",
                      border: `1px solid ${
                        entryCodeMsg.type === "success" ? "#22c55e" : "#ef4444"
                      }`,
                    }}
                  >
                    {entryCodeMsg.text}
                  </div>
                )}

                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={entryCodeLoading}
                  >
                    {entryCodeLoading ? "변경 저장 중..." : "🔑 입장 코드 변경 저장"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => {
                      setNewEntryCodeInput("stock");
                      setNewEntryCodeConfirm("stock");
                    }}
                    title="기본값 stock으로 입력란을 채웁니다."
                  >
                    기본값(stock)으로 입력
                  </button>
                </div>
              </form>
            </div>

            {/* [Antigravity-Doc] 로컬 Ollama(30분 단기 뉴스·시황 AI) 연동 URL·모델·타임아웃 설정 카드 */}
            <div className="card" style={{ marginBottom: "20px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "14px",
                  flexWrap: "wrap",
                  gap: "10px",
                }}
              >
                <div>
                  <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "#f8fafc" }}>
                    3-1. 로컬 Ollama AI (30분 단기 뉴스·시황) 연동 설정
                  </h3>
                  <p style={{ margin: "4px 0 0 0", fontSize: "12.5px", color: "#94a3b8" }}>
                    30분 주기 단기 뉴스 감성 및 시장 체제 분석(FLASH_30M)을 맥북 프로 로컬 Ollama(qwen3-news)로 1순위 호출하고, 장애 시 Gemini Flash → BTC 20MA 기계적 모드로 자동 전환합니다.
                  </p>
                </div>
                <span
                  style={{
                    padding: "4px 10px",
                    borderRadius: "8px",
                    fontSize: "12px",
                    fontWeight: 700,
                    background:
                      ollamaStatus?.enabled && ollamaStatus?.reachable
                        ? "rgba(16, 185, 129, 0.18)"
                        : "rgba(234, 179, 8, 0.18)",
                    color:
                      ollamaStatus?.enabled && ollamaStatus?.reachable ? "#34d399" : "#facc15",
                    border: `1px solid ${
                      ollamaStatus?.enabled && ollamaStatus?.reachable
                        ? "rgba(16, 185, 129, 0.4)"
                        : "rgba(234, 179, 8, 0.4)"
                    }`,
                  }}
                >
                  {ollamaStatus?.enabled
                    ? ollamaStatus?.reachable
                      ? `🟢 연결 정상 (${ollamaStatus.model} · ${ollamaStatus.latency_ms}ms)`
                      : `🟡 미응답 (Gemini Flash Fallback 대기)`
                    : "⚪ 비활성화 (Gemini Flash 직접 사용)"}
                </span>
              </div>

              <form onSubmit={handleSaveOllamaSettings} style={{ maxWidth: "760px" }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    marginBottom: "14px",
                    padding: "10px 14px",
                    borderRadius: "8px",
                    background: "rgba(15, 23, 42, 0.6)",
                    border: "1px solid rgba(148, 163, 184, 0.2)",
                  }}
                >
                  <input
                    id="useLocalOllamaNewsToggle"
                    type="checkbox"
                    checked={Boolean(ollamaForm.use_local_ollama_news)}
                    onChange={(e) =>
                      setOllamaForm((prev) => ({
                        ...prev,
                        use_local_ollama_news: e.target.checked,
                      }))
                    }
                    style={{ width: "18px", height: "18px", accentColor: "#10b981", cursor: "pointer" }}
                  />
                  <label
                    htmlFor="useLocalOllamaNewsToggle"
                    style={{ fontSize: "13.5px", fontWeight: 700, color: "#f8fafc", cursor: "pointer", margin: 0 }}
                  >
                    30분 단기 시황·뉴스 분석에 로컬 Ollama 1순위 사용 (use_local_ollama_news)
                  </label>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: "12px",
                    marginBottom: "12px",
                  }}
                >
                  <div className="form-row" style={{ margin: 0 }}>
                    <label>Ollama 서버 URL (ollama_base_url)</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="http://192.168.0.100:11434"
                      value={ollamaForm.ollama_base_url}
                      onChange={(e) =>
                        setOllamaForm((prev) => ({ ...prev, ollama_base_url: e.target.value }))
                      }
                      required
                    />
                  </div>
                  <div className="form-row" style={{ margin: 0 }}>
                    <label>Ollama 모델명 (ollama_news_model)</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="qwen3-news"
                      value={ollamaForm.ollama_news_model}
                      onChange={(e) =>
                        setOllamaForm((prev) => ({ ...prev, ollama_news_model: e.target.value }))
                      }
                      required
                    />
                  </div>
                  <div className="form-row" style={{ margin: 0 }}>
                    <label>타임아웃 (ms · 기본 120000)</label>
                    <input
                      type="number"
                      min="3000"
                      max="180000"
                      step="1000"
                      className="form-input"
                      value={ollamaForm.ollama_timeout_ms}
                      onChange={(e) =>
                        setOllamaForm((prev) => ({
                          ...prev,
                          ollama_timeout_ms: Number(e.target.value || 120000),
                        }))
                      }
                    />
                  </div>
                </div>

                {ollamaSaveMsg && (
                  <div
                    style={{
                      padding: "8px 12px",
                      borderRadius: "6px",
                      fontSize: "12.5px",
                      marginBottom: "12px",
                      background:
                        ollamaSaveMsg.type === "success"
                          ? "rgba(34, 197, 94, 0.15)"
                          : ollamaSaveMsg.type === "warning"
                          ? "rgba(234, 179, 8, 0.15)"
                          : "rgba(239, 68, 68, 0.15)",
                      color:
                        ollamaSaveMsg.type === "success"
                          ? "#4ade80"
                          : ollamaSaveMsg.type === "warning"
                          ? "#fde047"
                          : "#fca5a5",
                      border: `1px solid ${
                        ollamaSaveMsg.type === "success"
                          ? "#22c55e"
                          : ollamaSaveMsg.type === "warning"
                          ? "#eab308"
                          : "#ef4444"
                      }`,
                    }}
                  >
                    {ollamaSaveMsg.text}
                  </div>
                )}

                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={ollamaSaving}
                  >
                    {ollamaSaving ? "연결 확인 및 저장 중..." : "💾 로컬 Ollama 설정 저장 및 연결 테스트"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => fetchOllamaSettings(true)}
                  >
                    🔄 연결 상태 새로고침
                  </button>
                </div>
              </form>
            </div>

            {/* 요구사항 13: 데이터 마이그레이션(JSON 내보내기) 및 복원(JSON 파일 읽기) */}
            <div className="card">
              <h3 style={{ fontSize: "16px", fontWeight: 700, marginBottom: "8px" }}>
                4. 데이터 마이그레이션 및 복원 (JSON)
              </h3>
              <p style={{ fontSize: "13px", color: "#94a3b8", marginBottom: "16px" }}>
                SQLite 데이터베이스의 전체 데이터(봇 설정, 거래 내역, 포지션, 시스템 설정, 주간 로테이션 설정/이력)를 JSON 파일로 백업(마이그레이션)하거나, JSON 파일을 읽어 복원합니다.
              </p>
              <div className="btn-group">
                <button type="button" className="btn btn-primary" onClick={handleExportJson}>
                  ⬇ JSON 마이그레이션 파일 내보내기 (Export)
                </button>
                <label className="btn btn-outline" style={{ display: "inline-flex", alignItems: "center" }}>
                  ⬆ JSON 파일 읽어서 데이터 복원 (Import)
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: "none" }}
                    onChange={handleImportJsonFile}
                  />
                </label>
              </div>
            </div>

            {/* 요구사항: 웹푸시 알림 설정 및 테스트 */}
            <div className="card" style={{ marginTop: "20px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", flexWrap: "wrap", gap: "10px" }}>
                <div>
                  <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "#f8fafc" }}>
                    5. 실시간 웹푸시 알림 설정 (Web Push)
                  </h3>
                  <p style={{ margin: "4px 0 0 0", fontSize: "12.5px", color: "#94a3b8" }}>
                    AI 뉴스 분석이 완료되면 다른 작업 중이거나 브라우저가 최소화되어 있어도 <strong>'ai 분석이 완료되었습니다'</strong> 브라우저 푸시 알림을 즉시 수신합니다.
                  </p>
                </div>
                <span
                  style={{
                    padding: "4px 10px",
                    borderRadius: "8px",
                    fontSize: "12px",
                    fontWeight: 600,
                    background:
                      notificationPermission === "granted"
                        ? "rgba(34, 197, 94, 0.15)"
                        : notificationPermission === "denied"
                        ? "rgba(239, 68, 68, 0.15)"
                        : "rgba(234, 179, 8, 0.15)",
                    color:
                      notificationPermission === "granted"
                        ? "#4ade80"
                        : notificationPermission === "denied"
                        ? "#f87171"
                        : "#facc15",
                    border: `1px solid ${
                      notificationPermission === "granted"
                        ? "rgba(34, 197, 94, 0.3)"
                        : notificationPermission === "denied"
                        ? "rgba(239, 68, 68, 0.3)"
                        : "rgba(234, 179, 8, 0.3)"
                    }`,
                  }}
                >
                  권한 상태:{" "}
                  {notificationPermission === "granted"
                    ? "🔔 허용됨 (정상 작동 중)"
                    : notificationPermission === "denied"
                    ? "🚫 차단됨 (브라우저 설정 변경 필요)"
                    : "⏳ 미설정 (클릭하여 권한 허용 필요)"}
                </span>
              </div>
              <div className="btn-group" style={{ marginTop: "12px" }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => registerAndSubscribePush(true)}
                  disabled={notificationPermission === "granted"}
                >
                  {notificationPermission === "granted" ? "✓ 웹푸시 알림 허용 완료" : "🔔 웹푸시 알림 권한 허용 및 활성화"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={async () => {
                    showWebPushNotification("AI 뉴스 분석 완료", "ai 분석이 완료되었습니다", {
                      tag: `push-test-settings-${Date.now()}`,
                    });
                    try {
                      await fetch(`${API_BASE}/api/push/test`, { method: "POST" });
                    } catch (e) {}
                  }}
                >
                  📢 테스트 웹푸시 발송
                </button>
              </div>
            </div>

            {/* [Antigravity-Doc] 실시간 멀티채널 알림 허브 설정 카드 (Telegram · Discord · WebPush · AES-256-GCM 암호화) */}
            <div className="card" style={{ marginTop: "20px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "14px",
                  flexWrap: "wrap",
                  gap: "10px",
                }}
              >
                <div>
                  <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "#f8fafc" }}>
                    5-1. 실시간 멀티채널 알림 허브 (Telegram · Discord · WebPush)
                  </h3>
                  <p style={{ margin: "4px 0 0 0", fontSize: "12.5px", color: "#94a3b8" }}>
                    실전 매수·매도 체결, Graceful Drain 이관, 일일 -4.0% 서킷브레이커, 잔고 0 긴급 중지, 주간 로테이션 이벤트를 모바일로 즉시 수신합니다. (토큰/Webhook은 AES-256-GCM 암호화 보관)
                  </p>
                </div>
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                  <span
                    className={`slippage-pill ${notifForm.telegram_enabled ? "slip-good" : "slip-neutral"}`}
                    style={{ fontSize: "11.5px", padding: "3px 9px" }}
                  >
                    ✈️ Telegram {notifForm.telegram_enabled ? "ON" : "OFF"}
                  </span>
                  <span
                    className={`slippage-pill ${notifForm.discord_enabled ? "slip-good" : "slip-neutral"}`}
                    style={{ fontSize: "11.5px", padding: "3px 9px" }}
                  >
                    💬 Discord {notifForm.discord_enabled ? "ON" : "OFF"}
                  </span>
                </div>
              </div>

              <form onSubmit={handleSaveNotificationSettings} style={{ maxWidth: "820px" }}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                    gap: "14px",
                    marginBottom: "14px",
                  }}
                >
                  <div
                    style={{
                      padding: "14px",
                      borderRadius: "10px",
                      background: "rgba(15, 23, 42, 0.55)",
                      border: "1px solid rgba(56, 189, 248, 0.22)",
                    }}
                  >
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        fontSize: "13.5px",
                        fontWeight: 700,
                        color: "#38bdf8",
                        marginBottom: "10px",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(notifForm.telegram_enabled)}
                        onChange={(e) =>
                          setNotifForm((prev) => ({ ...prev, telegram_enabled: e.target.checked }))
                        }
                        style={{ width: "16px", height: "16px", accentColor: "#38bdf8" }}
                      />
                      <span>✈️ Telegram Bot 알림 사용</span>
                    </label>
                    <div className="form-row" style={{ marginBottom: "10px" }}>
                      <label>
                        Bot Token{" "}
                        {notifForm.telegram_bot_token_masked && (
                          <span style={{ color: "#34d399", fontSize: "11px" }}>
                            (저장됨: {notifForm.telegram_bot_token_masked})
                          </span>
                        )}
                      </label>
                      <input
                        type="password"
                        className="form-input"
                        placeholder={
                          notifForm.telegram_bot_token_masked
                            ? "변경 시에만 새 Bot Token 입력"
                            : "123456789:ABCdefGHIjklMNO..."
                        }
                        value={notifForm.telegram_bot_token}
                        onChange={(e) =>
                          setNotifForm((prev) => ({ ...prev, telegram_bot_token: e.target.value }))
                        }
                      />
                    </div>
                    <div className="form-row" style={{ margin: 0 }}>
                      <label>Chat ID</label>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="예: 123456789 또는 -100..."
                        value={notifForm.telegram_chat_id}
                        onChange={(e) =>
                          setNotifForm((prev) => ({ ...prev, telegram_chat_id: e.target.value }))
                        }
                      />
                    </div>
                  </div>

                  <div
                    style={{
                      padding: "14px",
                      borderRadius: "10px",
                      background: "rgba(15, 23, 42, 0.55)",
                      border: "1px solid rgba(129, 140, 248, 0.25)",
                    }}
                  >
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        fontSize: "13.5px",
                        fontWeight: 700,
                        color: "#a5b4fc",
                        marginBottom: "10px",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(notifForm.discord_enabled)}
                        onChange={(e) =>
                          setNotifForm((prev) => ({ ...prev, discord_enabled: e.target.checked }))
                        }
                        style={{ width: "16px", height: "16px", accentColor: "#818cf8" }}
                      />
                      <span>💬 Discord Webhook 알림 사용</span>
                    </label>
                    <div className="form-row" style={{ marginBottom: "10px" }}>
                      <label>
                        Webhook URL{" "}
                        {notifForm.discord_webhook_url_masked && (
                          <span style={{ color: "#34d399", fontSize: "11px" }}>
                            (저장됨: {notifForm.discord_webhook_url_masked})
                          </span>
                        )}
                      </label>
                      <input
                        type="password"
                        className="form-input"
                        placeholder={
                          notifForm.discord_webhook_url_masked
                            ? "변경 시에만 새 Discord Webhook URL 입력"
                            : "https://discord.com/api/webhooks/..."
                        }
                        value={notifForm.discord_webhook_url}
                        onChange={(e) =>
                          setNotifForm((prev) => ({ ...prev, discord_webhook_url: e.target.value }))
                        }
                      />
                    </div>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        fontSize: "12.5px",
                        color: "#cbd5e1",
                        marginTop: "12px",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(notifForm.webpush_enabled)}
                        onChange={(e) =>
                          setNotifForm((prev) => ({ ...prev, webpush_enabled: e.target.checked }))
                        }
                        style={{ width: "15px", height: "15px", accentColor: "#10b981" }}
                      />
                      <span>🔔 브라우저 WebPush 동시 브로드캐스트</span>
                    </label>
                  </div>
                </div>

                {/* 이벤트 유형 필터 토글 */}
                <div
                  style={{
                    display: "flex",
                    gap: "16px",
                    flexWrap: "wrap",
                    padding: "10px 14px",
                    borderRadius: "8px",
                    background: "rgba(15, 23, 42, 0.6)",
                    border: "1px solid rgba(148, 163, 184, 0.18)",
                    marginBottom: "14px",
                    fontSize: "12.5px",
                    color: "#e2e8f0",
                  }}
                >
                  <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={Boolean(notifForm.notify_on_trade)}
                      onChange={(e) =>
                        setNotifForm((prev) => ({ ...prev, notify_on_trade: e.target.checked }))
                      }
                    />
                    <span>🟢 실전 매수/매도 & Drain 이관</span>
                  </label>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={Boolean(notifForm.notify_on_risk)}
                      onChange={(e) =>
                        setNotifForm((prev) => ({ ...prev, notify_on_risk: e.target.checked }))
                      }
                    />
                    <span>🚨 서킷브레이커(-4%) & 잔고0 긴급중지</span>
                  </label>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={Boolean(notifForm.notify_on_daily_report)}
                      onChange={(e) =>
                        setNotifForm((prev) => ({ ...prev, notify_on_daily_report: e.target.checked }))
                      }
                    />
                    <span>🏆 주간 로테이션 & 일일 요약</span>
                  </label>
                </div>

                {notifMsg && (
                  <div
                    style={{
                      padding: "8px 12px",
                      borderRadius: "6px",
                      fontSize: "12.5px",
                      marginBottom: "12px",
                      background:
                        notifMsg.type === "success"
                          ? "rgba(34, 197, 94, 0.15)"
                          : "rgba(239, 68, 68, 0.15)",
                      color: notifMsg.type === "success" ? "#4ade80" : "#fca5a5",
                      border: `1px solid ${notifMsg.type === "success" ? "#22c55e" : "#ef4444"}`,
                    }}
                  >
                    {notifMsg.text}
                  </div>
                )}

                <div className="btn-group">
                  <button type="submit" className="btn btn-primary" disabled={notifSaving}>
                    {notifSaving ? "암호화 저장 중..." : "💾 멀티채널 알림 설정 암호화 저장"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={notifTesting}
                    onClick={handleTestMultiChannelNotification}
                  >
                    {notifTesting ? "⏳ 테스트 발송 중..." : "🔔 테스트 알림 발송"}
                  </button>
                </div>
              </form>
            </div>

            {/* 요구사항: 프로젝트 버전 및 변경 이력 (History) 정보 카드 */}
            <div className="card" style={{ marginTop: "20px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", flexWrap: "wrap", gap: "10px" }}>
                <div>
                  <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "#f8fafc" }}>
                    6. 시스템 버전 및 변경 이력 관리 (Version & History)
                  </h3>
                  <p style={{ margin: "4px 0 0 0", fontSize: "12.5px", color: "#94a3b8" }}>
                    autoCoinTrade는 <code>0.0.1</code>부터 시작하여 커밋 1건당 1씩 증가하는 <code>0.0.X</code> 버전 규칙을 엄격하게 유지합니다.
                  </p>
                </div>
                <span className="version-pill-badge" style={{ padding: "6px 14px", fontSize: "12.5px" }}>
                  현재 버전: v{appVersion}
                </span>
              </div>
              <div style={{ background: "rgba(15, 23, 42, 0.6)", padding: "14px 18px", borderRadius: "10px", border: "1px solid rgba(255, 255, 255, 0.06)", marginBottom: "14px", fontSize: "13px", color: "#cbd5e1" }}>
                <div>• <strong>현재 프로젝트 버전</strong>: <span style={{ color: "#38bdf8", fontWeight: 700 }}>v{appVersion}</span></div>
                <div style={{ marginTop: "4px" }}>• <strong>버전 정책</strong>: 별다른 지침이 없을 경우 <code>0.0.숫자</code> 증가 형태 유지 (Git Commit 1건당 1씩 증가)</div>
                <div style={{ marginTop: "4px" }}>• <strong>형상 관리 문서</strong>: <code>history.md</code>, <code>package.json</code> 및 웹 UI 동기화 완료</div>
              </div>
              <div className="btn-group">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={openHistoryModal}
                  style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}
                >
                  <span>📜</span>
                  <span>버전별 전체 수정내역(history.md) 열람</span>
                </button>
              </div>
            </div>
          </div>
        )}
        {/* [Antigravity-Doc] 하단 법적 면책 조항(Legal Disclaimer) 푸터 */}
        <footer
          style={{
            marginTop: "40px",
            padding: "20px 16px",
            borderTop: "1px solid rgba(255, 255, 255, 0.08)",
            textAlign: "center",
            color: "#64748b",
            fontSize: "12px",
            lineHeight: "1.6",
          }}
        >
          <div style={{ maxWidth: "800px", margin: "0 auto" }}>
            <div style={{ marginBottom: "6px" }}>
              <span style={{ fontWeight: 700, color: "#94a3b8" }}>autoCoinTrade v{appVersion}</span>
              {" · "}
              <span
                style={{ color: "#38bdf8", cursor: "pointer", textDecoration: "underline" }}
                onClick={openHistoryModal}
              >
                📜 버전별 수정내역(history.md) 확인
              </span>
            </div>
            <span style={{ fontWeight: 600, color: "#94a3b8" }}>⚖️ 법적 면책 조항 (Disclaimer):</span><br />
            본 프로그램은 오픈소스 소프트웨어 및 알고리즘 연구 목적의 도구일 뿐, 수익을 보장하거나 특정 종목의 매수를 권유하지 않습니다. 모든 실전 투자의 책임은 사용자 본인에게 있습니다.
          </div>
        </footer>
      </main>

      {/* [Antigravity-Doc] 우측 하단 인앱 웹푸시 토스트 팝업 (5초 자동 닫힘) */}
      {pushToast.show && (
        <div
          style={{
            position: "fixed",
            top: "24px",
            right: "24px",
            zIndex: 99999,
            background: "linear-gradient(135deg, rgba(30, 41, 59, 0.95), rgba(15, 23, 42, 0.95))",
            border: "1px solid rgba(56, 189, 248, 0.5)",
            boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.6), 0 0 15px rgba(56, 189, 248, 0.3)",
            borderRadius: "12px",
            padding: "14px 18px",
            color: "#f8fafc",
            display: "flex",
            alignItems: "center",
            gap: "12px",
            backdropFilter: "blur(10px)",
            animation: "fadeInSlide 0.3s ease-out",
            cursor: "pointer",
          }}
          onClick={() => {
            setActiveMenu("news");
            setPushToast((p) => ({ ...p, show: false }));
          }}
        >
          <span style={{ fontSize: "24px" }}>🔔</span>
          <div>
            <div style={{ fontSize: "14px", fontWeight: 700, color: "#38bdf8" }}>
              {pushToast.title}
            </div>
            <div style={{ fontSize: "13px", color: "#e2e8f0", marginTop: "2px" }}>
              {pushToast.message}
            </div>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPushToast((p) => ({ ...p, show: false }));
            }}
            style={{
              background: "transparent",
              border: "none",
              color: "#94a3b8",
              fontSize: "16px",
              cursor: "pointer",
              marginLeft: "8px",
            }}
          >
            ✕
          </button>
        </div>
      )}

      {/* [Antigravity-Doc] 공용 시스템 알림 모달 (봇 시작/중지, 잔고 0원 경고, 가드레일 비상정지, 설정 저장 결과) */}
      {modalInfo.open && (
        <div className="modal-backdrop" onClick={closeModal}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div
              className="modal-title"
              style={{
                color:
                  modalInfo.type === "danger" || modalInfo.type === "error"
                    ? "#f87171"
                    : modalInfo.type === "warning"
                    ? "#facc15"
                    : modalInfo.type === "success"
                    ? "#4ade80"
                    : "#a5b4fc",
              }}
            >
              {modalInfo.title}
            </div>
            <div className="modal-body" style={{ whiteSpace: "pre-line" }}>
              {modalInfo.message}
            </div>
            <div className="modal-actions">
              <button className="btn btn-primary" onClick={closeModal}>
                확인
              </button>
            </div>
          </div>
        </div>
      )}

      {/* [Antigravity-Doc] 모달 1: 히스토리컬 캔들 백테스팅 & Walk-Forward(70%/30%) 검증 + SVG 자산곡선 모달 */}
      {backtestModalOpen && (
        <div className="modal-backdrop" onClick={() => setBacktestModalOpen(false)}>
          <div className="quant-modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="quant-modal-header">
              <div>
                <h3 style={{ margin: 0, fontSize: "17px", fontWeight: 800, color: "#f8fafc" }}>
                  📊 정량 백테스팅 & Walk-Forward 검증소
                </h3>
                <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "3px" }}>
                  Look-Ahead Bias 0% 봉별 순차 시뮬레이션 · 수수료 0.05% + 가변 슬리피지 반영 · In-Sample(70%) / Out-of-Sample(30%)
                </div>
              </div>
              <button
                type="button"
                className="btn btn-outline"
                style={{ padding: "4px 10px", fontSize: "12px" }}
                onClick={() => setBacktestModalOpen(false)}
              >
                닫기 ✕
              </button>
            </div>

            <div className="quant-modal-body">
              <form onSubmit={handleRunBacktest} className="backtest-form-grid">
                <div>
                  <label className="quant-field-label">대상 알고리즘 봇</label>
                  <select
                    className="form-input"
                    value={backtestForm.bot_id}
                    onChange={(e) => setBacktestForm((p) => ({ ...p, bot_id: e.target.value }))}
                  >
                    {ALL_BOT_IDS_UI.map((id) => (
                      <option key={id} value={id}>
                        {id} · {BOT_SHORT_LABELS_UI[id]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="quant-field-label">대상 마켓</label>
                  <select
                    className="form-input"
                    value={backtestForm.market}
                    onChange={(e) => setBacktestForm((p) => ({ ...p, market: e.target.value }))}
                  >
                    {[
                      "KRW-BTC", "KRW-ETH", "KRW-SOL", "KRW-XRP", "KRW-DOGE",
                      "KRW-SUI", "KRW-AVAX", "KRW-SHIB", "KRW-ADA", "KRW-NEAR",
                      "KRW-ONDO", "KRW-WLD", "KRW-LINK", "KRW-PEPE",
                    ].map(
                      (m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      )
                    )}
                  </select>
                </div>
                <div>
                  <label className="quant-field-label">검증 기간</label>
                  <select
                    className="form-input"
                    value={backtestForm.days}
                    onChange={(e) => setBacktestForm((p) => ({ ...p, days: Number(e.target.value) }))}
                  >
                    <option value={7}>최근 7일</option>
                    <option value={14}>최근 14일</option>
                    <option value={30}>최근 30일</option>
                    <option value={90}>최근 90일</option>
                  </select>
                </div>
                <div>
                  <label className="quant-field-label">타임프레임</label>
                  <select
                    className="form-input"
                    value={backtestForm.timeframe}
                    onChange={(e) => setBacktestForm((p) => ({ ...p, timeframe: e.target.value }))}
                  >
                    <option value="15m">15분봉</option>
                    <option value="60m">60분봉</option>
                    <option value="240m">4시간봉</option>
                    <option value="days">일봉</option>
                  </select>
                </div>
                <div>
                  <label className="quant-field-label">슬리피지 (bps · 5=0.05%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    className="form-input"
                    value={backtestForm.slippage_bps}
                    onChange={(e) => setBacktestForm((p) => ({ ...p, slippage_bps: Number(e.target.value || 0) }))}
                  />
                </div>
                <div style={{ display: "flex", alignItems: "flex-end", gap: "8px" }}>
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      fontSize: "12px",
                      color: "#cbd5e1",
                      cursor: "pointer",
                      paddingBottom: "8px",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(backtestForm.walk_forward)}
                      onChange={(e) => setBacktestForm((p) => ({ ...p, walk_forward: e.target.checked }))}
                    />
                    <span>Walk-Forward(70/30)</span>
                  </label>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={backtestLoading}
                    style={{ width: "100%", padding: "9px 14px", fontSize: "12.5px", fontWeight: 700 }}
                  >
                    {backtestLoading ? "⏳ 시뮬레이션 실행 중..." : "🚀 백테스트 실행"}
                  </button>
                </div>
              </form>

              {backtestResult && (
                <div style={{ marginTop: "18px" }}>
                  {backtestResult.strategy_note && (
                    <div
                      style={{
                        marginBottom: "12px",
                        padding: "9px 12px",
                        borderRadius: "8px",
                        fontSize: "12px",
                        color: "#e2e8f0",
                        background:
                          backtestResult.relative_momentum_mode === "SINGLE_MARKET_ABSOLUTE_ONLY"
                            ? "rgba(245, 158, 11, 0.14)"
                            : "rgba(59, 130, 246, 0.14)",
                        border:
                          backtestResult.relative_momentum_mode === "SINGLE_MARKET_ABSOLUTE_ONLY"
                            ? "1px solid rgba(245, 158, 11, 0.45)"
                            : "1px solid rgba(59, 130, 246, 0.4)",
                      }}
                    >
                      ℹ️ {backtestResult.strategy_note}
                    </div>
                  )}
                  <div className="backtest-metrics-grid">
                    <div className="bt-metric-card">
                      <span className="bt-metric-label">총 수익률 / 최종 자산</span>
                      <span
                        className="bt-metric-val"
                        style={{
                          color:
                            Number(backtestResult.total_return_pct) > 0
                              ? "#ef4444"
                              : Number(backtestResult.total_return_pct) < 0
                              ? "#3b82f6"
                              : "#f8fafc",
                        }}
                      >
                        {Number(backtestResult.total_return_pct) >= 0
                          ? `+${backtestResult.total_return_pct}%`
                          : `${backtestResult.total_return_pct}%`}
                      </span>
                      <span className="bt-metric-sub">{formatKRW(backtestResult.final_equity)}</span>
                    </div>
                    <div className="bt-metric-card">
                      <span className="bt-metric-label">CAGR (연환산)</span>
                      <span className="bt-metric-val">{backtestResult.cagr_pct}%</span>
                      <span className="bt-metric-sub">슬리피지 {backtestResult.slippage_bps}bps</span>
                    </div>
                    <div className="bt-metric-card">
                      <span className="bt-metric-label">최대 낙폭 (MDD)</span>
                      <span className="bt-metric-val" style={{ color: "#f87171" }}>
                        -{backtestResult.mdd_pct}%
                      </span>
                      <span className="bt-metric-sub">리스크 방어 지표</span>
                    </div>
                    <div className="bt-metric-card">
                      <span className="bt-metric-label">승률 / 전적</span>
                      <span className="bt-metric-val">{backtestResult.win_rate_pct}%</span>
                      <span className="bt-metric-sub">
                        총 {backtestResult.total_trades}건 ({backtestResult.win_trades}승 {backtestResult.lose_trades}패)
                      </span>
                    </div>
                    <div className="bt-metric-card">
                      <span className="bt-metric-label">손익비 (Profit Factor)</span>
                      <span className="bt-metric-val">{backtestResult.profit_factor}</span>
                      <span className="bt-metric-sub">평균 보유 {backtestResult.avg_holding_hours}h</span>
                    </div>
                    <div className="bt-metric-card">
                      <span className="bt-metric-label">Sharpe / Sortino</span>
                      <span className="bt-metric-val">
                        {backtestResult.sharpe_ratio} / {backtestResult.sortino_ratio}
                      </span>
                      <span className="bt-metric-sub">위험조정 수익성</span>
                    </div>
                  </div>

                  {/* SVG 자산 곡선(Equity Curve) */}
                  {Array.isArray(backtestResult.equity_curve) && backtestResult.equity_curve.length > 1 && (() => {
                    const pts = backtestResult.equity_curve;
                    const W = 820;
                    const H = 200;
                    const padL = 62;
                    const padR = 16;
                    const padT = 18;
                    const padB = 26;
                    const eqVals = pts.map((p) => Number(p.equity || 0));
                    const minEq = Math.min(...eqVals) * 0.995;
                    const maxEq = Math.max(...eqVals) * 1.005;
                    const spanEq = Math.max(1, maxEq - minEq);
                    const toX = (i) => padL + (i / Math.max(1, pts.length - 1)) * (W - padL - padR);
                    const toY = (v) => padT + (1 - (v - minEq) / spanEq) * (H - padT - padB);
                    const polyPoints = pts.map((p, i) => `${toX(i).toFixed(1)},${toY(Number(p.equity)).toFixed(1)}`).join(" ");
                    const baseY = toY(Number(backtestResult.initial_capital || 1000000));
                    const isPositive = Number(backtestResult.total_return_pct) >= 0;

                    return (
                      <div className="quant-chart-shell" style={{ marginTop: "14px" }}>
                        <div style={{ fontSize: "12.5px", fontWeight: 700, color: "#cbd5e1", marginBottom: "6px" }}>
                          📈 백테스트 자산 곡선 (Equity Curve · {backtestResult.market} · {backtestResult.bot_id})
                        </div>
                        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "200px", display: "block" }}>
                          <line
                            x1={padL}
                            y1={baseY}
                            x2={W - padR}
                            y2={baseY}
                            stroke="rgba(148,163,184,0.35)"
                            strokeDasharray="4,4"
                          />
                          <polyline
                            fill="none"
                            stroke={isPositive ? "#ef4444" : "#3b82f6"}
                            strokeWidth="2.2"
                            points={polyPoints}
                          />
                          <text x={padL - 8} y={padT + 8} textAnchor="end" fill="#94a3b8" fontSize="10">
                            {formatKRW(Math.floor(maxEq))}
                          </text>
                          <text x={padL - 8} y={H - padB} textAnchor="end" fill="#94a3b8" fontSize="10">
                            {formatKRW(Math.floor(minEq))}
                          </text>
                          <text x={padL} y={H - 6} textAnchor="start" fill="#64748b" fontSize="10">
                            {String(pts[0]?.time || "").slice(0, 16)}
                          </text>
                          <text x={W - padR} y={H - 6} textAnchor="end" fill="#64748b" fontSize="10">
                            {String(pts[pts.length - 1]?.time || "").slice(0, 16)}
                          </text>
                        </svg>
                      </div>
                    );
                  })()}

                  {/* Walk-Forward 70% In-Sample -> 30% Out-of-Sample 결과 및 원클릭 적용 */}
                  {backtestResult.walk_forward && (
                    <div
                      style={{
                        marginTop: "14px",
                        padding: "14px",
                        borderRadius: "10px",
                        background: "rgba(30, 41, 59, 0.72)",
                        border: "1px solid rgba(56, 189, 248, 0.35)",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "12px",
                      }}
                    >
                      <div style={{ fontSize: "12.5px", color: "#e2e8f0", lineHeight: "1.6" }}>
                        <div style={{ fontWeight: 800, color: "#38bdf8", marginBottom: "4px" }}>
                          🧪 Walk-Forward 전진 검증 결과 (In-Sample 70% 최적화 ➔ Out-of-Sample 30% 실전 검증)
                        </div>
                        <div>
                          • 최적 탐색 파라미터: 손절{" "}
                          <strong>-{backtestResult.walk_forward.best_params?.stop_loss_pct}%</strong> / 익절{" "}
                          <strong>+{backtestResult.walk_forward.best_params?.take_profit_pct}%</strong>
                        </div>
                        <div>
                          • In-Sample(70%): 수익률{" "}
                          <strong>{backtestResult.walk_forward.in_sample?.total_return_pct}%</strong> / MDD -
                          {backtestResult.walk_forward.in_sample?.mdd_pct}% | Out-of-Sample(30%): 수익률{" "}
                          <strong style={{ color: "#34d399" }}>
                            {backtestResult.walk_forward.out_of_sample?.total_return_pct}%
                          </strong>{" "}
                          / MDD -{backtestResult.walk_forward.out_of_sample?.mdd_pct}%
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={backtestApplying}
                        onClick={() =>
                          handleApplyBacktestParams(
                            backtestResult.bot_id,
                            backtestResult.walk_forward.best_params
                          )
                        }
                        style={{ padding: "8px 14px", fontSize: "12.5px", fontWeight: 700 }}
                      >
                        {backtestApplying ? "⏳ 적용 중..." : "✨ 이 파라미터를 봇 설정에 적용"}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* 최근 백테스트 실행 이력 */}
              {backtestHistory.length > 0 && (
                <div style={{ marginTop: "18px" }}>
                  <div style={{ fontSize: "13px", fontWeight: 700, color: "#cbd5e1", marginBottom: "8px" }}>
                    🕘 최근 백테스트 실행 이력
                  </div>
                  <div className="table-container" style={{ maxHeight: "180px", overflowY: "auto" }}>
                    <table className="board-table">
                      <thead>
                        <tr>
                          <th>실행시각</th>
                          <th>봇</th>
                          <th>마켓</th>
                          <th>수익률</th>
                          <th>MDD</th>
                          <th>승률</th>
                          <th>Sharpe</th>
                          <th>거래수</th>
                        </tr>
                      </thead>
                      <tbody>
                        {backtestHistory.map((h) => (
                          <tr key={h.id}>
                            <td style={{ fontSize: "11.5px", color: "#94a3b8" }}>{h.created_at}</td>
                            <td style={{ fontWeight: 700 }}>{h.bot_id}</td>
                            <td>{h.market}</td>
                            <td style={{ fontWeight: 700, color: Number(h.total_return_pct) >= 0 ? "#ef4444" : "#3b82f6" }}>
                              {Number(h.total_return_pct) >= 0 ? `+${h.total_return_pct}%` : `${h.total_return_pct}%`}
                            </td>
                            <td style={{ color: "#f87171" }}>-{h.mdd_pct}%</td>
                            <td>{h.win_rate_pct}%</td>
                            <td>{h.sharpe_ratio}</td>
                            <td>{h.total_trades}건</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* [Antigravity-Doc] 모달 2: 인터랙티브 캔들스틱 + VWAP/LRC/20MA 지표 + BUY/SELL 체결 타점 마커 SVG 차트 모달 */}
      {chartModalOpen && (
        <div className="modal-backdrop" onClick={() => setChartModalOpen(false)}>
          <div className="quant-modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="quant-modal-header">
              <div>
                <h3 style={{ margin: 0, fontSize: "17px", fontWeight: 800, color: "#f8fafc" }}>
                  📈 인터랙티브 매매 타점 차트 ({chartQuery.market})
                </h3>
                <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "3px" }}>
                  캔들스틱 + VWAP(황색) · 20봉 선형회귀채널 LRC(하늘색) · 20MA(보라색) + 매수(▲ 빨강)/매도(▼ 파랑) 체결 마커
                </div>
              </div>
              <button
                type="button"
                className="btn btn-outline"
                style={{ padding: "4px 10px", fontSize: "12px" }}
                onClick={() => setChartModalOpen(false)}
              >
                닫기 ✕
              </button>
            </div>

            <div className="quant-modal-body">
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "14px", alignItems: "center" }}>
                <select
                  className="form-input"
                  style={{ width: "auto", minWidth: "125px" }}
                  value={chartQuery.market}
                  onChange={(e) => {
                    const next = { ...chartQuery, market: e.target.value };
                    setChartQuery(next);
                    fetchTradeMarkerChart(next);
                  }}
                >
                  {[
                    "KRW-BTC", "KRW-ETH", "KRW-SOL", "KRW-XRP", "KRW-DOGE",
                    "KRW-SUI", "KRW-AVAX", "KRW-SHIB", "KRW-ADA", "KRW-NEAR",
                    "KRW-ONDO", "KRW-WLD", "KRW-LINK", "KRW-PEPE",
                  ].map(
                    (m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    )
                  )}
                </select>
                <select
                  className="form-input"
                  style={{ width: "auto", minWidth: "130px" }}
                  value={chartQuery.bot_id}
                  onChange={(e) => {
                    const next = { ...chartQuery, bot_id: e.target.value };
                    setChartQuery(next);
                    fetchTradeMarkerChart(next);
                  }}
                >
                  <option value="all">전체 봇 마커</option>
                  {ALL_BOT_IDS_UI.map((id) => (
                    <option key={id} value={id}>
                      {id} · {BOT_SHORT_LABELS_UI[id]}
                    </option>
                  ))}
                </select>
                <select
                  className="form-input"
                  style={{ width: "auto", minWidth: "105px" }}
                  value={chartQuery.mode}
                  onChange={(e) => {
                    const next = { ...chartQuery, mode: e.target.value };
                    setChartQuery(next);
                    fetchTradeMarkerChart(next);
                  }}
                >
                  <option value="live">실거래 원장</option>
                  <option value="paper">가상거래 원장</option>
                </select>
                <select
                  className="form-input"
                  style={{ width: "auto", minWidth: "95px" }}
                  value={chartQuery.unit}
                  onChange={(e) => {
                    const next = { ...chartQuery, unit: Number(e.target.value) };
                    setChartQuery(next);
                    fetchTradeMarkerChart(next);
                  }}
                >
                  <option value={15}>15분봉</option>
                  <option value={60}>60분봉</option>
                  <option value={240}>4시간봉</option>
                </select>
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ padding: "7px 12px", fontSize: "12px" }}
                  onClick={() => fetchTradeMarkerChart(chartQuery)}
                >
                  🔄 새로고침
                </button>
              </div>

              {chartData.loading ? (
                <div style={{ padding: "60px", textAlign: "center", color: "#94a3b8" }}>
                  ⏳ 캔들 데이터와 체결 타점을 불러오는 중입니다...
                </div>
              ) : chartData.candles.length === 0 ? (
                <div style={{ padding: "60px", textAlign: "center", color: "#94a3b8" }}>
                  표시할 캔들 데이터가 없습니다.
                </div>
              ) : (() => {
                const candles = chartData.candles;
                const markers = chartData.markers || [];
                const W = 860;
                const H = 330;
                const padL = 70;
                const padR = 20;
                const padT = 22;
                const padB = 30;
                const allPrices = [];
                candles.forEach((c) => {
                  allPrices.push(c.high, c.low);
                  if (c.vwap) allPrices.push(c.vwap);
                  if (c.lrc_upper) allPrices.push(c.lrc_upper);
                  if (c.lrc_lower) allPrices.push(c.lrc_lower);
                });
                const minP = Math.min(...allPrices) * 0.997;
                const maxP = Math.max(...allPrices) * 1.003;
                const spanP = Math.max(1e-8, maxP - minP);
                const plotW = W - padL - padR;
                const plotH = H - padT - padB;
                const stepX = plotW / Math.max(1, candles.length);
                const candleW = Math.max(2, Math.min(9, stepX * 0.62));
                const getX = (i) => padL + i * stepX + stepX / 2;
                const getY = (p) => padT + (1 - (p - minP) / spanP) * plotH;

                const makeLine = (field) =>
                  candles
                    .map((c, i) => (c[field] ? `${getX(i).toFixed(1)},${getY(c[field]).toFixed(1)}` : null))
                    .filter(Boolean)
                    .join(" ");

                const activeC =
                  hoveredCandleIdx !== null && candles[hoveredCandleIdx]
                    ? candles[hoveredCandleIdx]
                    : candles[candles.length - 1];

                return (
                  <div className="quant-chart-shell">
                    {activeC && (
                      <div
                        style={{
                          display: "flex",
                          gap: "12px",
                          flexWrap: "wrap",
                          fontSize: "12px",
                          color: "#cbd5e1",
                          marginBottom: "8px",
                          padding: "6px 10px",
                          background: "rgba(15, 23, 42, 0.7)",
                          borderRadius: "8px",
                        }}
                      >
                        <strong style={{ color: "#38bdf8" }}>{String(activeC.time || "").slice(0, 16)}</strong>
                        <span>시 {Number(activeC.open).toLocaleString()}</span>
                        <span style={{ color: "#f87171" }}>고 {Number(activeC.high).toLocaleString()}</span>
                        <span style={{ color: "#60a5fa" }}>저 {Number(activeC.low).toLocaleString()}</span>
                        <span style={{ fontWeight: 700, color: "#f8fafc" }}>종 {Number(activeC.close).toLocaleString()}</span>
                        {activeC.vwap && <span style={{ color: "#f59e0b" }}>VWAP {Math.floor(activeC.vwap).toLocaleString()}</span>}
                        {activeC.ma20 && <span style={{ color: "#c084fc" }}>20MA {Math.floor(activeC.ma20).toLocaleString()}</span>}
                        <span style={{ marginLeft: "auto", color: "#94a3b8" }}>체결 마커 {markers.length}건</span>
                      </div>
                    )}
                    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "330px", display: "block" }}>
                      {[0, 0.25, 0.5, 0.75, 1].map((r, idx) => {
                        const y = padT + r * plotH;
                        const pVal = maxP - r * spanP;
                        return (
                          <g key={idx}>
                            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="rgba(148,163,184,0.12)" strokeDasharray="3,3" />
                            <text x={padL - 8} y={y + 4} textAnchor="end" fill="#94a3b8" fontSize="10">
                              {pVal >= 1000 ? Math.floor(pVal).toLocaleString() : formatCoinUnitPrice(pVal)}
                            </text>
                          </g>
                        );
                      })}

                      {/* LRC 채널 상/하단 */}
                      <polyline fill="none" stroke="rgba(56, 189, 248, 0.45)" strokeWidth="1.2" strokeDasharray="4,3" points={makeLine("lrc_upper")} />
                      <polyline fill="none" stroke="rgba(56, 189, 248, 0.45)" strokeWidth="1.2" strokeDasharray="4,3" points={makeLine("lrc_lower")} />
                      {/* 20MA */}
                      <polyline fill="none" stroke="#c084fc" strokeWidth="1.3" points={makeLine("ma20")} />
                      {/* VWAP */}
                      <polyline fill="none" stroke="#f59e0b" strokeWidth="1.8" points={makeLine("vwap")} />

                      {/* 캔들스틱 */}
                      {candles.map((c, idx) => {
                        const x = getX(idx);
                        const yHigh = getY(c.high);
                        const yLow = getY(c.low);
                        const yOpen = getY(c.open);
                        const yClose = getY(c.close);
                        const isUp = c.close >= c.open;
                        const col = isUp ? "#ef4444" : "#3b82f6";
                        const bodyTop = Math.min(yOpen, yClose);
                        const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
                        return (
                          <g key={idx} onMouseEnter={() => setHoveredCandleIdx(idx)} style={{ cursor: "crosshair" }}>
                            <line x1={x} y1={yHigh} x2={x} y2={yLow} stroke={col} strokeWidth="1.2" />
                            <rect x={x - candleW / 2} y={bodyTop} width={candleW} height={bodyH} fill={col} rx="1" />
                          </g>
                        );
                      })}

                      {/* BUY(▲ 빨강) / SELL(▼ 파랑) 체결 타점 마커 */}
                      {markers.map((m, idx) => {
                        const cIdx = Math.max(0, Math.min(candles.length - 1, Number(m.candle_index ?? candles.length - 1)));
                        const x = getX(cIdx);
                        const y = getY(Number(m.price || candles[cIdx]?.close || 0));
                        const isBuy = m.type === "BUY";
                        return (
                          <g key={`mk-${idx}`}>
                            <text
                              x={x}
                              y={isBuy ? y + 14 : y - 6}
                              textAnchor="middle"
                              fill={isBuy ? "#ef4444" : "#3b82f6"}
                              fontSize="13"
                              fontWeight="900"
                            >
                              {isBuy ? "▲" : "▼"}
                              <title>
                                {`${m.type} | ${m.bot_id} | ${m.time} | ${Number(m.price).toLocaleString()}원 | ${m.reason || ""}`}
                              </title>
                            </text>
                          </g>
                        );
                      })}
                    </svg>

                    {markers.length > 0 && (
                      <div style={{ marginTop: "10px", maxHeight: "140px", overflowY: "auto" }}>
                        <table className="board-table">
                          <thead>
                            <tr>
                              <th>구분</th>
                              <th>봇</th>
                              <th>시각</th>
                              <th>체결가</th>
                              <th>사유 / 손익</th>
                            </tr>
                          </thead>
                          <tbody>
                            {markers.slice(0, 20).map((m, i) => (
                              <tr key={i}>
                                <td>
                                  <span
                                    style={{
                                      fontWeight: 800,
                                      color: m.type === "BUY" ? "#ef4444" : "#3b82f6",
                                    }}
                                  >
                                    {m.type === "BUY" ? "▲ BUY" : "▼ SELL"}
                                  </span>
                                </td>
                                <td>{m.bot_id}</td>
                                <td style={{ fontSize: "11.5px", color: "#94a3b8" }}>{m.time}</td>
                                <td style={{ fontWeight: 700 }}>{Number(m.price || 0).toLocaleString()}원</td>
                                <td style={{ fontSize: "12px", color: "#cbd5e1" }}>
                                  {m.reason || "-"}
                                  {m.type === "SELL" && m.profit_krw !== undefined && (
                                    <span style={{ marginLeft: "6px" }}>{renderColoredProfit(m.profit_krw)}</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* [Antigravity-Doc] 모달 3: 프로젝트 버전별 변경 이력(history.md) 뷰어 모달 */}
      {renderHistoryModal()}
    </div>
  );
}

