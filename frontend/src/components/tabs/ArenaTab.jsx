import React from "react";
import { formatKRW, formatCoinUnitPrice, renderColoredProfit } from "../../utils/formatters.jsx";
import { STRATEGY_GROUP_ORDER_UI, STRATEGY_GROUP_META_UI, getBotStrategyMeta, renderStrategyGroupBadge } from "../../utils/regimeHelpers.jsx";

export default function ArenaTab({ ctx }) {
  const {
    algoModels,
    algoTrades,
    selectedAlgoModelId,
    setSelectedAlgoModelId,
    algoLabLoading,
    algoLabCycleRunning,
    algoLabLastUpdated,
    arenaGroupFilter,
    setArenaGroupFilter,
    rotationExecuting,
    padding,
    handleExecuteRotationNow,
    fetchAlgoLabTrades,
    handleResetAlgoLab,
    handleRunAlgoLabCycle,
    count,
    m,
    handleOpenBacktestModal,
    handleMenuChange,
    text,
    isActive,
  } = ctx;

  return (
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
                      <th style={{ textAlign: "right" }}>최근 28일 수익률</th>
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
                                    title={`그룹 내 1위 챔피언 · 차기 실전 후보 (${m.evaluation_basis === "ROLLING_28D" ? "28일 평가" : "누적 폴백"})`}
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
                                28일 {m.weekly_trade_count ?? 0}회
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
  );
}
