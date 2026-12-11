import React from "react";
import { formatCoinUnitPrice, renderColoredProfit } from "../../utils/formatters.jsx";
import { ALL_BOT_IDS_UI, BOT_SHORT_LABELS_UI } from "../../utils/regimeHelpers.jsx";

export default function TradeChartModal({
  open,
  onClose,
  chartQuery,
  setChartQuery,
  chartData,
  hoveredCandleIdx,
  setHoveredCandleIdx,
  fetchTradeMarkerChart,
}) {
  if (!open) return null;
  const setChartModalOpen = (v) => {
    if (!v) onClose();
  };
  return (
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
  );
}
