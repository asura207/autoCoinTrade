import React, { useEffect, useMemo, useRef, useState } from "react";
import { formatKRW, formatCoinUnitPrice, formatDateTimeKST, renderColoredProfit } from "../../utils/formatters.jsx";
import { BOT_SHORT_LABELS_UI } from "../../utils/regimeHelpers.jsx";

export default function DailyProfitBoard({ dailySeries = [], mode = "live", selectedDateSignal = null, onOpenTradeChart = null }) {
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
