import React from "react";
import { formatKRW, formatCoinUnitPrice, renderColoredProfit } from "../../utils/formatters.jsx";
import ProfitTrendSection from "../charts/ProfitTrendSection.jsx";
import MonthlyAssetGrowthChart from "../charts/MonthlyAssetGrowthChart.jsx";

export default function StatsTab({ ctx }) {
  const {
    bots,
    trades,
    stats,
    statsPeriodTab,
    setStatsPeriodTab,
    upbitAccount,
    statsModeTab,
    setStatsModeTab,
    statsTrades,
    statsTradePage,
    statsTradeTotal,
    statsTradeTotalPages,
    statsTradeFilterBot,
    setStatsTradeFilterBot,
    statsTradeLoading,
    padding,
    openTradeMarkerChart,
    mode,
    fetchStatistics,
    fetchStatsTrades,
    form,
    chartSeries,
    periodLabel,
  } = ctx;

  return (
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
  );
}
