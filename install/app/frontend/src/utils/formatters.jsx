import React from "react";

/**
 * [Antigravity-Doc] 숫자를 원화(KRW) 표기 문자열로 포맷한다 (소수점 이하 버림 + 천 단위 콤마 + "원").
 * @param {number|string|null|undefined} val - 변환할 원화 금액
 * @returns {string} 포맷된 원화 문자열 (유효하지 않으면 빈 문자열)
 */
export function formatKRW(val) {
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
export function formatCoinUnitPrice(val) {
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
export function formatWithCommas(val) {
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
export function parseNumericInput(val) {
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
export function formatDateTimeKST(val) {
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
export function computeAllocationPreview(rawTotalCapital, botsList, ratiosMap) {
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
export function renderColoredProfit(val) {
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

/**
 * [Antigravity-Doc] 한국 표준시(KST) 기준 오늘 날짜 문자열(`YYYY-MM-DD`)을 반환한다.
 * - 일일 입장 코드 인증 만료 기준일 비교에 사용된다.
 * @returns {string} KST 기준 `YYYY-MM-DD`
 */
export function getTodayKSTDateString() {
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
export function isDailyGateAuthValid() {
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
