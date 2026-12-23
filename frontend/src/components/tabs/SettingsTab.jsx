import React from "react";
import { formatWithCommas, parseNumericInput } from "../../utils/formatters.jsx";
import { BOT_SHORT_LABELS_UI, STRATEGY_GROUP_ORDER_UI, STRATEGY_GROUP_META_UI, getBotStrategyMeta, renderStrategyGroupBadge, getMarketRegimeMeta, getBotGatewayBadgeInfo } from "../../utils/regimeHelpers.jsx";

export default function SettingsTab({ ctx }) {
  const {
    API_BASE,
    appVersion,
    setShowSetupWizard,
    setWizardStep,
    bots,
    totalCapitalInput,
    botEditForms,
    setBotEditForms,
    upbitAccount,
    entryCodeSetting,
    newEntryCodeInput,
    setNewEntryCodeInput,
    newEntryCodeConfirm,
    setNewEntryCodeConfirm,
    entryCodeMsg,
    entryCodeLoading,
    showEntryCode,
    setShowEntryCode,
    ollamaStatus,
    ollamaForm,
    setOllamaForm,
    ollamaSaving,
    ollamaSaveMsg,
    notificationPermission,
    tradeMode,
    paperResetLoading,
    algoModels,
    selectedAlgoModelId,
    selectedLiveBotIds,
    isLiveConfigDirty,
    liveAllocRatios,
    savingLiveBots,
    liveBotGroupFilter,
    setLiveBotGroupFilter,
    liveBotViewMode,
    setLiveBotViewMode,
    rotationStatus,
    rotationConfigDraft,
    setRotationConfigDraft,
    rotationSaving,
    rotationExecuting,
    notifForm,
    setNotifForm,
    notifSaving,
    notifTesting,
    notifMsg,
    openHistoryModal,
    fileInputRef,
    registerAndSubscribePush,
    showWebPushNotification,
    handleToggleTradeMode,
    handleResetPaperTrades,
    handleSaveRotationConfig,
    handleExecuteRotationNow,
    handleToggleLiveBotSelection,
    handleLiveRatioChange,
    handleDistributeEvenly,
    handleSaveLiveBotsAllocation,
    fetchOllamaSettings,
    handleSaveOllamaSettings,
    handleOpenBacktestModal,
    handleSaveNotificationSettings,
    handleTestMultiChannelNotification,
    handleLogout,
    effectiveRegimeFilter,
    drainingBotsList,
    fetchUpbitAccount,
    handleSaveBotConfig,
    handleExportJson,
    handleImportJsonFile,
    handleSaveEntryCode,
  } = ctx;

  return (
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
                    최근 28일 성과를 심사한 뒤 배분 방식에 맞춰 적격 봇을 선출합니다. 적격 봇이 없으면 신규 매수를 보류하고 매일 설정 시각에 재평가합니다. 기존 보유분의 청산 감시는 유지됩니다.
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
                    28일 최소 체결 횟수 가산 기준 (+1.0점)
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
                👑 현재 3대 전략군별 28일 성과 1위 챔피언 미리보기 (실시간 시뮬레이션 기준)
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
                              28일 수익:{" "}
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
                            28일 거래 {champ.weekly_trade_count}회 · 승률 {champ.eval_win_rate_pct ?? champ.win_rate_pct}% · MDD -{champ.mdd_pct}% ·{" "}
                            <span style={{ color: champ.evaluation_basis === "ROLLING_28D" ? "#86efac" : "#93c5fd" }}>
                              {champ.evaluation_basis === "ROLLING_28D" ? "28일 기준" : "누적 폴백"}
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
                                  background: h.trigger_type === "DAILY_REVIEW" ? "일일 재평가" : h.trigger_type === "SCHEDULED_WEEKLY" ? "rgba(59, 130, 246, 0.2)" : "rgba(245, 158, 11, 0.2)",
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
                          <label>돌파 기본 K (최근 20일 기준 최대 ±0.10 조정)</label>
                          <input
                            type="number"
                            step="0.05"
                            className="form-input"
                            placeholder="기본값 0.3"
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
                          <small>4시간봉 20선이 60선보다 높고 직전 확정봉 종가가 전 봉보다 높아야 합니다. 현재가가 20선과 직전 종가 이상일 때만 진입합니다. 주문은 설정 비중과 관계없이 최대 20%입니다. 동일 종목 손실 후 24시간 동안, 또는 최근 7일 손실 합계가 기준 자금의 2% 이상이면 매수를 보류합니다.</small>
                        </div>
                      )}

                      {b.bot_id === "bot_02" && (
                        <small>새 전환은 해당 봉의 거래량과 직전 고점 돌파를 확인합니다. 이후에는 확정 양봉의 거래량과 시가 지지를 확인합니다. 확정봉 2 ATR과 예상 비용 0.25%를 반영해 주문당 예상 손실이 배정 자금의 0.6% 이내가 되도록 비중을 줄입니다. 실제 손실은 더 클 수 있습니다.</small>
                      )}
                      {b.bot_id === "bot_06" && (
                        <small>첫 매수는 1시간 확정봉 EMA20이 EMA60 이상이고 직전 15분봉이 양봉으로 마감한 뒤 현재가가 그 종가 이상일 때만 가능합니다. 배정 자금의 분할당 최대 10%, 종목 합산 최대 30%를 적용합니다.</small>
                      )}
                      {b.bot_id === "bot_08" && (
                        <small>눌림목 반등 후 1시간 확정봉 EMA20이 EMA60보다 높고 직전 15분 양봉의 종가가 유지될 때 진입합니다.</small>
                      )}
                      {b.bot_id === "bot_07" && (
                        <small>일봉 20선이 60선보다 높고 골든크로스 다음 확정봉에서 히스토그램이 커지고 EMA20 지지가 유지될 때 진입합니다. 음전과 함께 15분 또는 1시간 EMA20을 이탈하거나 두 봉 연속 음전하면 청산합니다.</small>
                      )}
                      {b.bot_id === "bot_05" && (
                        <small>반등 확정봉의 거래량이 직전 20봉 평균 이상이고 종가가 봉 범위의 상위 35%에 있을 때만 진입합니다. 손절에는 확정봉 ATR을 사용합니다.</small>
                      )}
                      {({
                        bot_01:[["ma_period","일봉 이동평균 기간",20]],
                        bot_02:[["atr_period","ATR 기간",14]],
                        bot_03:[["lookback_days","모멘텀 표본 일수 (현재 일봉 포함)",8]],
                        bot_04:[["bb_period","밴드 기간",20],["bb_std","표준편차 배수",2]],
                        bot_05:[["bb_period","밴드 기간",20]],
                        bot_06:[["grid_market_loss_pct","종목 손절 한도 (%)",6],["grid_multi_loss_pct","2개 이상 보유 시 합산 손절률 (종목 한도 이내, %)",4]],
                        bot_07:[["fast_period","MACD 단기",12],["slow_period","MACD 장기",26],["signal_period","시그널 기간",9]]
                      }[b.bot_id]||[]).map(([key,label,fallback])=>
                        <div key={key} className="form-row"><label>{label}</label>
                          <input className="form-input" type="number" step="any" value={form.config?.[key]??fallback}
                            onChange={e=>updateConfigField(key,e.target.value===""?"":Number(e.target.value))}/>
                        </div>)}
                      {b.bot_id==="bot_05" && <div className="form-row"><label>볼린저 기준 봉</label>
                        <select className="form-input" value={form.config?.candle_unit||"minutes/15"}
                          onChange={e=>updateConfigField("candle_unit",e.target.value)}>
                          {[1,3,5,10,15,30,60,240].map(n=><option key={n} value={"minutes/"+n}>{n}분</option>)}
                        </select></div>}
                      {b.bot_id === "bot_04" && (
                        <small>돌파 확정봉의 종가가 그 전 20봉 고점을 넘고 ATR이 현재가의 0.5% 이상일 때만 진입합니다.</small>
                      )}
                      {b.bot_id === "bot_09" && (
                        <small>직전 고점 돌파와 ATR 0.5% 이상을 확인합니다. 급등봉 종가 대비 0.5%와 0.5 ATR 중 작은 값까지 진입합니다. 저거래량 횡보 시 2시간부터 청산하되 EMA20 지지가 유지되면 4시간까지 기다립니다.</small>
                      )}
                      {b.bot_id === "bot_10" && (
                        <small>Setup A는 현재 양봉의 거래량과 전고점 돌파를 확인합니다. Setup B는 직전 종가를 회복한 양봉의 상단 절반에서 진입합니다. 손절은 예상 거래 비용을 반영하며 B 추가 매수에는 손절 한도까지 0.15%p 초과 여유가 필요합니다.</small>
                      )}
                      {b.bot_id==="bot_10" && ["a","b"].map(k=>{
                        const key="setup_"+k+"_enabled";
                        return <div className="form-row" key={key}><label>
                          <input type="checkbox" checked={form.config?.[key]!==false} onChange={e=>updateConfigField(key,e.target.checked)}/>
                          {" "}Setup {k.toUpperCase()} 성과 통과 시 실전 진입 허용</label></div>;
                      })}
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
                    실전 매수·매도 체결, Graceful Drain 이관, 일일 -2.0% 서킷브레이커, 잔고 0 긴급 중지, 주간 로테이션 이벤트를 모바일로 즉시 수신합니다. (토큰/Webhook은 AES-256-GCM 암호화 보관)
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
  );
}
