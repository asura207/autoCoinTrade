import React from "react";
import MarkdownViewer from "../common/MarkdownViewer.jsx";

export default function NewsTab({ ctx }) {
  const {
    geminiQuota,
    geminiQuotaNotice,
    isStreaming,
    ollamaStatus,
    newsList,
    newsTotal,
    newsPage,
    newsTotalPages,
    newsKeyword,
    setNewsKeyword,
    newsStartDate,
    setNewsStartDate,
    newsEndDate,
    setNewsEndDate,
    newsLoading,
    newsRefreshing,
    newsNotice,
    isNewsAiExpanded,
    setIsNewsAiExpanded,
    newsAiLoading,
    isNewsStreaming,
    newsStreamingText,
    newsStreamingMeta,
    newsAiBriefing,
    notificationPermission,
    padding,
    registerAndSubscribePush,
    showWebPushNotification,
    now,
    getShortTermAiEngineMeta,
    fetchNews,
    triggerNewsAiAnalysis,
    handleSearchNews,
    handleResetNewsFilter,
    handleQuickTagClick,
    handleRefreshNews,
    form,
    a,
    text,
  } = ctx;

  return (
          <div>
            <div className="page-header">
              <div>
                <h2 className="page-title">실시간 뉴스 & LLM 감성 피드</h2>
                <p className="page-desc">
                  주요 가상자산 언론사 및 구글 뉴스를 실시간 수집하고 호재(상승)/악재(하락)/중립 감성 분석 및 키워드를 태깅합니다.
                </p>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                {newsNotice && (
                  <span style={{ fontSize: "13px", color: "#38bdf8", fontWeight: 600 }}>
                    {newsNotice}
                  </span>
                )}
                <button
                  type="button"
                  className={`btn ${notificationPermission === "granted" ? "btn-outline" : "btn-primary"}`}
                  onClick={async () => {
                    if (notificationPermission === "granted") {
                      showWebPushNotification("AI 뉴스 분석 완료", "ai 분석이 완료되었습니다", {
                        tag: `push-test-${Date.now()}`,
                      });
                      try {
                        await fetch(`${API_BASE}/api/push/test`, { method: "POST" });
                      } catch (e) {}
                    } else {
                      await registerAndSubscribePush(true);
                    }
                  }}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    borderColor: notificationPermission === "granted" ? "rgba(74, 222, 128, 0.4)" : undefined,
                    color: notificationPermission === "granted" ? "#4ade80" : undefined,
                  }}
                  title={
                    notificationPermission === "granted"
                      ? "웹푸시 알림이 활성화되어 있습니다. 클릭 시 즉시 테스트 알림을 발송합니다."
                      : "뉴스 AI 분석 완료 시 'ai 분석이 완료되었습니다' 알림을 받으려면 클릭하여 웹푸시를 켜세요."
                  }
                >
                  <span>{notificationPermission === "granted" ? "🔔" : "🔕"}</span>
                  <span>{notificationPermission === "granted" ? "웹푸시 켜짐 (테스트)" : "웹푸시 알림 켜기"}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleRefreshNews}
                  disabled={newsRefreshing}
                  style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
                >
                  <span>{newsRefreshing ? "⏳" : "🔄"}</span>
                  <span>{newsRefreshing ? "뉴스 수집 중..." : "최신 뉴스 즉시 수집"}</span>
                </button>
              </div>
            </div>

            {/* ============================================================
                요구사항: 뉴스를 기반으로 한 AI 판단 설명 (접을 수 있는 영역 & 한 글자씩 스트리밍 타이핑 & 30분 주기 자동 분석)
               ============================================================ */}
            <div className="news-ai-box">
              <div className="news-ai-header">
                <div
                  style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer", flex: 1 }}
                  onClick={() => setIsNewsAiExpanded((prev) => !prev)}
                >
                  <span style={{ fontSize: "22px" }}>🤖</span>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "#f8fafc" }}>
                        뉴스 기반 AI 종합 시장 판단 & 퀀트 운용 전략
                      </h3>
                      {(() => {
                        const newsEngineMeta = getShortTermAiEngineMeta(newsAiBriefing?.latest, newsStreamingMeta);
                        return (
                          <span
                            style={{
                              padding: "2px 8px",
                              borderRadius: "12px",
                              fontSize: "11px",
                              fontWeight: 700,
                              background: newsEngineMeta.bg,
                              color: newsEngineMeta.color,
                              border: `1px solid ${newsEngineMeta.border}`,
                            }}
                            title={newsEngineMeta.tooltip}
                          >
                            {newsEngineMeta.badgeText}
                          </span>
                        );
                      })()}
                      <span
                        style={{
                          background: "rgba(99, 102, 241, 0.2)",
                          color: "#a5b4fc",
                          padding: "2px 8px",
                          borderRadius: "6px",
                          fontSize: "11px",
                          fontWeight: 600,
                        }}
                      >
                      {isNewsStreaming
                        ? `⚡ 스트리밍 중 (${newsStreamingMeta?.model || (ollamaStatus?.enabled && ollamaStatus?.reachable ? ollamaStatus?.model || "qwen3-news" : "Gemini Flash")})`
                        : `모델: ${
                            newsAiBriefing.latest?.model ||
                            (ollamaStatus?.enabled && ollamaStatus?.reachable
                              ? ollamaStatus?.model || "qwen3-news"
                              : "Gemini Flash")
                          }`}
                    </span>
                    <span
                      style={{
                        fontSize: "11px",
                        fontWeight: 600,
                        padding: "2px 8px",
                        borderRadius: "12px",
                        background: "rgba(56, 189, 248, 0.15)",
                        color: "#38bdf8",
                        border: "1px solid rgba(56, 189, 248, 0.35)",
                      }}
                      title={
                        geminiQuota?.next_scheduled_at
                          ? `30분 단위 뉴스 감성 & 시장 영향 종합 자동 분석 (다음 자동 분석: ${geminiQuota.next_scheduled_at})`
                          : "30분 주기 뉴스 감성 및 시장 영향 종합 자동 갱신 (매시 00분·30분)"
                      }
                    >
                      ⏰ 30분 단위 자동갱신
                    </span>
                    {!isNewsAiExpanded && newsAiBriefing.latest && (
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", marginLeft: "4px" }}>
                        <span style={{ fontSize: "11px", fontWeight: 700, padding: "2px 8px", borderRadius: "6px", background: "rgba(16, 185, 129, 0.16)", color: "#34d399" }}>
                          ▲ 호재 {newsAiBriefing.latest.bullish_count || 0}건
                        </span>
                        <span style={{ fontSize: "11px", fontWeight: 700, padding: "2px 8px", borderRadius: "6px", background: "rgba(239, 68, 68, 0.16)", color: "#f87171" }}>
                          ▼ 악재 {newsAiBriefing.latest.bearish_count || 0}건
                        </span>
                        <span style={{ fontSize: "11px", fontWeight: 600, padding: "2px 8px", borderRadius: "6px", background: "rgba(100, 116, 139, 0.2)", color: "#cbd5e1" }}>
                          ● 중립 {newsAiBriefing.latest.neutral_count || 0}건
                        </span>
                      </div>
                    )}
                  </div>
                  <p style={{ fontSize: "12px", color: "var(--text-secondary)", margin: "3px 0 0 0" }}>
                    수집된 {newsTotal > 0 ? `${newsTotal}건` : "최신"} 암호화폐 뉴스 헤드라인과 시장 감성을 분석하여 봇 운용 및 단기/중기 시황을 진단합니다.
                    {newsAiBriefing.latest?.created_at &&
                      ` (분석 시각: ${newsAiBriefing.latest.created_at} · ${
                        newsAiBriefing?.last_trigger_type === "AUTO" ? "자동 분석" : "수동 분석"
                      }${newsAiBriefing.latest?.model ? ` · 모델: ${newsAiBriefing.latest.model}` : ""})`}
                  </p>
                  </div>
                </div>

                <div className="news-ai-action-btns">
                  <span
                    style={{
                      fontSize: "11.5px",
                      fontWeight: 700,
                      padding: "6px 10px",
                      borderRadius: "8px",
                      background:
                        ollamaStatus?.enabled && ollamaStatus?.reachable
                          ? "rgba(16, 185, 129, 0.16)"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 0
                          ? "rgba(239, 68, 68, 0.18)"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 3
                          ? "rgba(234, 179, 8, 0.18)"
                          : "rgba(16, 185, 129, 0.16)",
                      color:
                        ollamaStatus?.enabled && ollamaStatus?.reachable
                          ? "#34d399"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 0
                          ? "#f87171"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 3
                          ? "#facc15"
                          : "#34d399",
                      border: `1px solid ${
                        ollamaStatus?.enabled && ollamaStatus?.reachable
                          ? "rgba(16, 185, 129, 0.35)"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 0
                          ? "rgba(239, 68, 68, 0.4)"
                          : Number(geminiQuota?.remaining_calls ?? 30) <= 3
                          ? "rgba(234, 179, 8, 0.4)"
                          : "rgba(16, 185, 129, 0.35)"
                      }`,
                    }}
                    title={`일일 Gemini 무료 한도 총 ${geminiQuota?.daily_total_limit ?? 50}건 중 자동 분석 예약(${geminiQuota?.auto_reserved_count ?? 6}건)을 제외한 수동 호출 잔여 건수`}
                  >
                    {ollamaStatus?.enabled && ollamaStatus?.reachable
                      ? `로컬 Ollama 무제한 (백업 ${geminiQuota?.remaining_calls ?? 30}건)`
                      : `무료 API 잔여: ${geminiQuota?.remaining_calls ?? 30}/${geminiQuota?.manual_limit ?? 30}건 (자동예약 ${geminiQuota?.auto_reserved_count ?? 6}건 제외)`}
                  </span>

                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerNewsAiAnalysis();
                    }}
                    disabled={isNewsStreaming || newsAiLoading}
                    style={{
                      padding: "8px 16px",
                      fontSize: "13px",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      boxShadow: "0 4px 14px rgba(99, 102, 241, 0.4)",
                    }}
                  >
                    <span>{isNewsStreaming || newsAiLoading ? "⏳" : "⚡"}</span>
                    <span>
                      {isNewsStreaming
                        ? "AI 분석 스트리밍 중..."
                        : newsAiLoading
                        ? "AI 분석 준비 중..."
                        : ollamaStatus?.enabled && ollamaStatus?.reachable
                        ? "AI 분석하기 (로컬 Ollama)"
                        : `AI 분석하기 (${geminiQuota?.remaining_calls ?? 30}건 남음)`}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => setIsNewsAiExpanded((prev) => !prev)}
                    style={{ padding: "8px 12px", fontSize: "13px" }}
                  >
                    {isNewsAiExpanded ? "▲ 접기" : "▼ 펼치기"}
                  </button>
                </div>
              </div>

              {/* 접을 수 있는 본문 영역 */}
              {isNewsAiExpanded && (
                <div className="news-ai-body">
                  {/* Gemini 무료 API 호출 잔여 건수 & 듀얼 AI(Flash 30분 / Pro 1시간) 자동 분석 스케줄 안내 바 */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "8px",
                      fontSize: "12px",
                      color: "#cbd5e1",
                      background: "rgba(15, 23, 42, 0.55)",
                      border: "1px solid rgba(99, 102, 241, 0.25)",
                      borderRadius: "8px",
                      padding: "8px 14px",
                      marginBottom: "14px",
                    }}
                  >
                    <div>
                      📊{" "}
                      <strong style={{ color: "#38bdf8" }}>
                        {geminiQuotaNotice ||
                          `금일 자동 분석 예약(${geminiQuota?.auto_reserved_count ?? 6}건) 제외 남은 무료 API 호출 건수: ${geminiQuota?.remaining_calls ?? 30}건 / ${geminiQuota?.manual_limit ?? 30}건`}
                      </strong>
                    </div>
                    <div style={{ color: "#94a3b8", fontSize: "11.5px" }}>
                      매 30분 단위(매시 00분·30분) 실시간 뉴스 종합 감성 자동 분석 실행
                      {geminiQuota?.next_scheduled_at ? ` (다음 예약: ${geminiQuota.next_scheduled_at})` : ""}
                    </div>
                  </div>

                  {/* 로딩 인디케이터 (스트리밍 시작 전 연결 단계) */}
                  {newsAiLoading && (
                    <div
                      style={{
                        padding: "28px 20px",
                        textAlign: "center",
                        background: "rgba(15, 23, 42, 0.4)",
                        borderRadius: "8px",
                        marginBottom: "14px",
                      }}
                    >
                      <div style={{ fontSize: "14px", fontWeight: 600, color: "#f8fafc", marginBottom: "6px" }}>
                        ⚡ 실시간 암호화폐 뉴스 & 감성 지표 취합 및 Gemini 연결 중...
                      </div>
                      <div style={{ fontSize: "12px", color: "#94a3b8" }}>
                        수집된 최신 뉴스 헤드라인, 호재/악재 감성 비중, 메이저 코인 시세를 취합하여 맞춤형 스트리밍 브리핑을 준비하고 있습니다.
                      </div>
                    </div>
                  )}

                  {/* 스트리밍 중이거나 완료된 브리핑이 있을 때 */}
                  {isNewsStreaming ? (
                    <div>
                      {newsStreamingMeta && (
                        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "14px", alignItems: "center" }}>
                          <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(16, 185, 129, 0.15)", color: "#34d399" }}>
                            ▲ 호재: {newsStreamingMeta.bullish_count}건
                          </span>
                          <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(239, 68, 68, 0.15)", color: "#f87171" }}>
                            ▼ 악재: {newsStreamingMeta.bearish_count}건
                          </span>
                          <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(100, 116, 139, 0.2)", color: "#94a3b8" }}>
                            ● 중립: {newsStreamingMeta.neutral_count}건
                          </span>
                          {newsStreamingMeta.model && (
                            <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(99, 102, 241, 0.15)", color: "#a5b4fc" }}>
                              엔진: {newsStreamingMeta.provider === "ollama" ? "🟢 로컬 Ollama" : "🟡 Gemini"} ({newsStreamingMeta.model})
                            </span>
                          )}
                          <div style={{ fontSize: "12px", color: "#38bdf8", marginLeft: "auto", display: "flex", alignItems: "center", gap: "6px" }}>
                            <span className="spinner" style={{ width: "12px", height: "12px" }} />
                            한 자씩 실시간 타이핑 중...
                          </div>
                        </div>
                      )}
                      <MarkdownViewer content={newsStreamingText} isStreaming={true} />
                    </div>
                  ) : !newsAiLoading && newsAiBriefing.latest?.briefing_text ? (
                    <div>
                      <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "14px" }}>
                        <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(16, 185, 129, 0.15)", color: "#34d399" }}>
                          ▲ 호재: {newsAiBriefing.latest.bullish_count || 0}건
                        </span>
                        <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(239, 68, 68, 0.15)", color: "#f87171" }}>
                          ▼ 악재: {newsAiBriefing.latest.bearish_count || 0}건
                        </span>
                        <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(100, 116, 139, 0.2)", color: "#94a3b8" }}>
                          ● 중립: {newsAiBriefing.latest.neutral_count || 0}건
                        </span>
                        <span style={{ fontSize: "12px", padding: "3px 8px", borderRadius: "6px", background: "rgba(99, 102, 241, 0.15)", color: "#a5b4fc" }}>
                          엔진: {newsAiBriefing.latest.provider === "ollama" ? "🟢 로컬 Ollama" : "🟡 Gemini"} ({newsAiBriefing.latest.model})
                        </span>
                      </div>
                      <MarkdownViewer content={newsAiBriefing.latest.briefing_text} isStreaming={false} />
                    </div>
                  ) : newsStreamingText ? (
                    <div style={{ whiteSpace: "pre-line", wordBreak: "break-word" }}>
                      {newsStreamingText}
                    </div>
                  ) : (
                    <div style={{ textAlign: "center", padding: "28px 16px", color: "var(--text-secondary)" }}>
                      <p style={{ margin: "0 0 12px 0", fontSize: "14px" }}>
                        아직 생성된 뉴스 종합 분석 리포트가 없습니다.
                      </p>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={triggerNewsAiAnalysis}
                        disabled={newsAiLoading}
                        style={{ fontSize: "13px", padding: "8px 18px" }}
                      >
                        🤖 지금 AI 실시간 뉴스 종합 분석 시작
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* [Antigravity-Doc] 뉴스 기간·키워드 검색 및 추천 해시태그 빠른 필터 카드 */}
            <div className="card" style={{ marginBottom: "16px" }}>
              <form onSubmit={handleSearchNews}>
                <div className="news-filter-grid">
                  {/* 날짜 범위: 시작일 */}
                  <div className="news-date-col">
                    <label style={{ display: "block", fontSize: "12px", color: "var(--text-secondary)", marginBottom: "4px" }}>
                      📅 시작일
                    </label>
                    <input
                      type="date"
                      className="form-input"
                      style={{ width: "100%", padding: "8px 10px", fontSize: "13px" }}
                      value={newsStartDate}
                      onChange={(e) => setNewsStartDate(e.target.value)}
                    />
                  </div>

                  {/* 날짜 범위: 종료일 */}
                  <div className="news-date-col">
                    <label style={{ display: "block", fontSize: "12px", color: "var(--text-secondary)", marginBottom: "4px" }}>
                      📅 종료일
                    </label>
                    <input
                      type="date"
                      className="form-input"
                      style={{ width: "100%", padding: "8px 10px", fontSize: "13px" }}
                      value={newsEndDate}
                      onChange={(e) => setNewsEndDate(e.target.value)}
                    />
                  </div>

                  {/* 키워드 검색창 */}
                  <div className="news-keyword-col">
                    <label style={{ display: "block", fontSize: "12px", color: "var(--text-secondary)", marginBottom: "4px" }}>
                      🔍 키워드 검색 (제목, 요약, 언론사, 해시태그)
                    </label>
                    <input
                      type="text"
                      className="form-input"
                      style={{ width: "100%", padding: "8px 12px", fontSize: "13px" }}
                      placeholder="검색어 입력 (예: 비트코인, 업비트, ETF, 급등, SEC, 해킹...)"
                      value={newsKeyword}
                      onChange={(e) => setNewsKeyword(e.target.value)}
                    />
                  </div>

                  {/* 검색 & 초기화 버튼 */}
                  <div className="news-btn-col">
                    <button
                      type="submit"
                      className="btn btn-primary"
                      style={{ padding: "8px 16px", fontSize: "13px" }}
                    >
                      검색
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={handleResetNewsFilter}
                      style={{ padding: "8px 14px", fontSize: "13px" }}
                    >
                      초기화
                    </button>
                  </div>
                </div>

                {/* 추천 키워드 태그 클릭 바로가기 */}
                <div className="news-popular-tags-wrap" style={{ marginTop: "12px", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>인기 태그:</span>
                  {[
                    "#비트코인",
                    "#이더리움",
                    "#업비트",
                    "#리플",
                    "#솔라나",
                    "#ETF",
                    "#규제/정책",
                    "#시황/전망",
                    "#해킹/보안",
                    "상승",
                    "하락",
                  ].map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => handleQuickTagClick(tag)}
                      style={{
                        background: "rgba(38, 50, 77, 0.6)",
                        border: "1px solid var(--border-color)",
                        borderRadius: "14px",
                        padding: "3px 10px",
                        fontSize: "12px",
                        color: "#93c5fd",
                        cursor: "pointer",
                        transition: "all 0.15s ease",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = "rgba(99, 102, 241, 0.3)";
                        e.currentTarget.style.borderColor = "var(--accent-indigo)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = "rgba(38, 50, 77, 0.6)";
                        e.currentTarget.style.borderColor = "var(--border-color)";
                      }}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </form>
            </div>

            {/* [Antigravity-Doc] 수집 뉴스 감성 분석 목록 테이블 및 50건 단위 페이지네이션 */}
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
                <span style={{ fontSize: "14px", color: "var(--text-secondary)" }}>
                  총 <strong style={{ color: "#f8fafc" }}>{newsTotal.toLocaleString()}</strong>건의 뉴스 중{" "}
                  {newsTotal > 0 ? (
                    <>
                      <strong style={{ color: "var(--accent-indigo)" }}>
                        {(newsPage - 1) * 50 + 1} ~ {Math.min(newsPage * 50, newsTotal)}
                      </strong>
                      건 표시 (페이지 {newsPage} / {newsTotalPages}, 한 화면 50건)
                    </>
                  ) : (
                    "0건 표시"
                  )}
                </span>
                {newsLoading && (
                  <span style={{ fontSize: "13px", color: "var(--accent-indigo)" }}>
                    ⏳ 목록 조회 중...
                  </span>
                )}
              </div>

              <div className="table-container">
                <table className="board-table news-board-table">
                  <thead>
                    <tr>
                      <th style={{ width: "55px", textAlign: "center" }}>No</th>
                      <th style={{ width: "95px", textAlign: "center" }}>감성 분석</th>
                      <th>기사 제목</th>
                      <th style={{ width: "140px" }}>주요 태그</th>
                      <th style={{ width: "130px" }}>언론사</th>
                      <th style={{ width: "150px", textAlign: "center" }}>발행 일시 (KST)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {newsList.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: "center", padding: "48px 16px", color: "var(--text-secondary)" }}>
                          {newsLoading
                            ? "뉴스를 불러오는 중입니다..."
                            : "등록된 뉴스가 없거나 검색 조건에 일치하는 뉴스가 없습니다. 검색어를 변경하거나 [최신 뉴스 즉시 수집]을 눌러보세요."}
                        </td>
                      </tr>
                    ) : (
                      newsList.map((item, idx) => {
                        const itemNumber = (newsPage - 1) * 50 + idx + 1;
                        const sentiment = item.sentiment || "NEUTRAL";
                        const isBullish = sentiment === "BULLISH";
                        const isBearish = sentiment === "BEARISH";

                        return (
                          <tr key={item.id || item.link || idx}>
                            <td style={{ textAlign: "center", color: "var(--text-secondary)", fontSize: "12px" }}>
                              {itemNumber}
                            </td>
                            <td style={{ textAlign: "center" }}>
                              <span
                                style={{
                                  display: "inline-block",
                                  padding: "3px 8px",
                                  borderRadius: "6px",
                                  fontSize: "11px",
                                  fontWeight: 700,
                                  background: isBullish
                                    ? "rgba(16, 185, 129, 0.15)"
                                    : isBearish
                                    ? "rgba(239, 68, 68, 0.15)"
                                    : "rgba(100, 116, 139, 0.18)",
                                  color: isBullish
                                    ? "#34d399"
                                    : isBearish
                                    ? "#f87171"
                                    : "#94a3b8",
                                  border: `1px solid ${
                                    isBullish
                                      ? "rgba(16, 185, 129, 0.35)"
                                      : isBearish
                                      ? "rgba(239, 68, 68, 0.35)"
                                      : "rgba(100, 116, 139, 0.3)"
                                  }`,
                                }}
                              >
                                {isBullish ? "▲ 호재" : isBearish ? "▼ 악재" : "● 중립"}
                              </span>
                            </td>
                            <td title={item.title + (item.summary ? `\n[요약] ${item.summary}` : "")}>
                              <a
                                href={item.link}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="news-title-link"
                              >
                                {item.title}
                                <span style={{ fontSize: "11px", marginLeft: "4px", color: "#64748b" }}>↗</span>
                              </a>
                            </td>
                            <td title={item.keywords || ""}>
                              <span style={{ fontSize: "12px", color: "#38bdf8" }}>
                                {item.keywords || "-"}
                              </span>
                            </td>
                            <td title={item.source || ""}>
                              <span style={{ fontSize: "12.5px", color: "#cbd5e1" }}>
                                {item.source || "Google News"}
                              </span>
                            </td>
                            <td style={{ textAlign: "center" }}>
                              <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                                {item.published_at || "-"}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* 페이지네이션 컨트롤 (한 화면 50건 단위) */}
              {newsTotalPages > 1 && (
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
                    disabled={newsPage <= 1 || newsLoading}
                    onClick={() => fetchNews(1)}
                    style={{ padding: "6px 10px", fontSize: "12px" }}
                  >
                    « 처음
                  </button>
                  {/* 이전 페이지 */}
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={newsPage <= 1 || newsLoading}
                    onClick={() => fetchNews(newsPage - 1)}
                    style={{ padding: "6px 12px", fontSize: "12px" }}
                  >
                    ‹ 이전
                  </button>

                  {/* 페이지 번호 버튼들 (현재 페이지 중심 최대 7개 노출) */}
                  {(() => {
                    const pages = [];
                    const maxButtons = 7;
                    let start = Math.max(1, newsPage - Math.floor(maxButtons / 2));
                    let end = Math.min(newsTotalPages, start + maxButtons - 1);
                    if (end - start + 1 < maxButtons) {
                      start = Math.max(1, end - maxButtons + 1);
                    }

                    for (let p = start; p <= end; p++) {
                      pages.push(
                        <button
                          key={p}
                          type="button"
                          className={p === newsPage ? "btn btn-primary" : "btn btn-outline"}
                          disabled={newsLoading}
                          onClick={() => fetchNews(p)}
                          style={{
                            padding: "6px 12px",
                            fontSize: "12px",
                            minWidth: "34px",
                            fontWeight: p === newsPage ? 700 : 500,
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
                    disabled={newsPage >= newsTotalPages || newsLoading}
                    onClick={() => fetchNews(newsPage + 1)}
                    style={{ padding: "6px 12px", fontSize: "12px" }}
                  >
                    다음 ›
                  </button>
                  {/* 맨 끝으로 */}
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={newsPage >= newsTotalPages || newsLoading}
                    onClick={() => fetchNews(newsTotalPages)}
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
