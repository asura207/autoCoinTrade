import React, { useEffect, useRef, useState } from "react";
import { formatKRW } from "../../utils/formatters.jsx";

export default function ProfitLineChart({ series, periodLabel, selectedLabel = null, onSelectPoint = null }) {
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
