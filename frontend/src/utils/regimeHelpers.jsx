import React from "react";

export const ALL_BOT_IDS_UI = [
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
export const BOT_SHORT_LABELS_UI = {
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
export const LEGACY_BOT_OVERRIDE_ALIAS_UI = {
  bot_vb: "bot_01",
  bot_volatility: "bot_01",
  bot_momentum: "bot_03",
  bot_dual_momentum: "bot_03",
  bot_bb: "bot_05",
  bot_bollinger_reversal: "bot_05",
};

// [Antigravity-Doc] 3대 전략군(그룹 A 추세·스윙 / 그룹 B 변동성·돌파 / 그룹 C 역추세·그리드) 노출 순서
export const STRATEGY_GROUP_ORDER_UI = ["TREND_SWING", "VOLATILITY_BREAKOUT", "REVERSAL_GRID"];

// [Antigravity-Doc] 3대 전략군별 UI 표시 메타데이터 (라벨, 아이콘, 장세 적합도, 테마 컬러)
export const STRATEGY_GROUP_META_UI = {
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
export const BOT_STRATEGY_META_UI = {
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
export function getBotStrategyMeta(botOrId) {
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
export function renderStrategyGroupBadge(botOrId, { showSubType = false, compact = false } = {}) {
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
export function parseRegimeBotOverrides(rf) {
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
export function parseRegimeBlacklist(rf) {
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
export function getMarketRegimeMeta(regime) {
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
export function getBotGatewayBadgeInfo(rf, botId) {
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
