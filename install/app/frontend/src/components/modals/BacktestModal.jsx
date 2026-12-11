import React from "react";
import { formatKRW } from "../../utils/formatters.jsx";
import { ALL_BOT_IDS_UI, BOT_SHORT_LABELS_UI } from "../../utils/regimeHelpers.jsx";

export default function BacktestModal({
  open,
  onClose,
  backtestForm,
  setBacktestForm,
  backtestLoading,
  backtestResult,
  backtestHistory,
  backtestApplying,
  handleRunBacktest,
  handleApplyBacktestParams,
}) {
  if (!open) return null;
  const setBacktestModalOpen = (v) => {
    if (!v) onClose();
  };
  return (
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
  );
}
