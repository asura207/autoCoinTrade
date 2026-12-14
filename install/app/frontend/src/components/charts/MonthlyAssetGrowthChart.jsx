import React, { useEffect, useMemo, useRef, useState } from "react";
import { formatKRW } from "../../utils/formatters.jsx";

export default function MonthlyAssetGrowthChart({ history, currentMonth, onRefresh, loading }) {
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
