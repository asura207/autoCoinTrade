import { laneTTL, recordRequest, recordVerdict, retryDeadline } from "./operations_monitor.mjs";
/**
 * [Antigravity-Doc] backend/common/dual_ai_service.mjs
 * 듀얼 AI(로컬 Ollama qwen3-news / Gemini Flash·Pro) 시황·뉴스 분석,
 * 무료 쿼터 관리, 3-Tier 무중단 폴백, SSE 스트리밍 및 장세 필터 갱신 통합 서비스.
 */
export function createDualAiService(deps) {
  const {
    nowKSTString,
    todayDateString,
    getDb,
    ALL_BOT_IDS,
    DEFAULT_BOT_OVERRIDES,
    DEFAULT_BOT_OVERRIDES_JSON,
    BOT_STRATEGY_GUIDE,
    normalizeBotOverrides,
    normalizeLlmRegimeDecision,
    buildMechanicalFallbackRegime,
    synthesizeDualAiDecision,
    stripControlJsonFromBriefingText,
    extractStructuredRegimeFromLlmText,
    enrichRegimeFilterRow,
    loadDualAiModelMeta,
    broadcastWebPushNotification,
    getSetting,
    getBots,
    fetchUpbitAccountBalance,
    DEFAULT_OLLAMA_TIMEOUT_MS,
    getRuntimeConfig,
    getOllamaRuntimeConfig,
    checkOllamaStatus,
    getGeminiApiKey,
    invalidateRegimeCache,
    checkMarketRegimeFilter,
    parseKstDateTimeMsLocal,
    runAlwaysOnPaperArenaCycle,
    sendJson,
    pgSyncManager,
    getRecentNewsForAiAnalysis,
    getNewsSentimentStats,
    getArenaLeaderboard,
    resetArena,
    dispatchMultiChannelNotification,
  } = deps;

  // ============================================================================
  // Gemini 무료 API 일일 쿼터 및 듀얼 AI(Flash 30분 / Pro 1시간) 자동 분석 스케줄 관리
  // - Google Gemini Free Tier 일일 무료 호출 한도: 20회/일
  // - 30분 단위 Gemini Flash 빠른 분석 및 1시간 단위 Gemini Pro 심층 분석
  // - 사용자 수동 호출 가능 무료 API 한도: 20 - 6 = 14회/일 (일일 수동 안전 가이드)
  // ============================================================================
  // [Antigravity-Doc] Gemini 일일 무료 호출 한도 및 자동/수동 쿼터 배분 상수
  // - GEMINI_DAILY_TOTAL_FREE_LIMIT: 일일 총 무료 호출 상한(50회)
  // - GEMINI_DAILY_AUTO_RESERVED: 정기 자동 분석 예약분(6회)
  // - GEMINI_DAILY_MANUAL_LIMIT: 사용자 수동 분석 일일 허용 상한(30회)
  const GEMINI_DAILY_TOTAL_FREE_LIMIT = 50;
  const AI_SCHEDULE_HOURS = Array.from({ length: 24 }, (_, i) => i);
  const GEMINI_DAILY_AUTO_RESERVED = 6;
  const GEMINI_DAILY_MANUAL_LIMIT = 30;

  /**
   * [Antigravity-Doc] 다음 30분 정시/반시 정기 AI 분석 예정 시각 문자열을 계산한다.
   * @returns {string} 'YYYY-MM-DD HH:mm:00'
   */
  function getNextScheduledAiAnalysisAt() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const target = new Date(now);
    const curMinutes = now.getMinutes();
    if (curMinutes < 30) {
      target.setMinutes(30, 0, 0);
    } else {
      target.setHours(target.getHours() + 1, 0, 0, 0);
    }
    return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())} ${pad(target.getHours())}:${pad(target.getMinutes())}:00`;
  }

  /**
   * [Antigravity-Doc] 당일(KST) Gemini API 자동/수동 사용량과 잔여 쿼터를 조회한다. 날짜가 바뀌면 자동 0으로 리셋한다.
   * @returns {Promise<object>}
   */
  async function getGeminiQuotaStatus() {
    const db = getDb();
    const today = todayDateString();
    const now = nowKSTString();
    const storedDate = await getSetting("gemini_usage_date", "");

    if (storedDate !== today) {
      await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('gemini_usage_date', ?, ?)").run(today, now);
      await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('gemini_manual_used', '0', ?)").run(now);
      await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('gemini_auto_used', '0', ?)").run(now);
    }

    const manualUsed = Math.max(0, Math.floor(Number(await getSetting("gemini_manual_used", "0")) || 0));
    const autoUsed = Math.max(0, Math.floor(Number(await getSetting("gemini_auto_used", "0")) || 0));
    const remainingCalls = Math.max(0, GEMINI_DAILY_MANUAL_LIMIT - manualUsed);

    return {
      date: today,
      daily_total_limit: GEMINI_DAILY_TOTAL_FREE_LIMIT,
      auto_reserved_count: GEMINI_DAILY_AUTO_RESERVED,
      manual_limit: GEMINI_DAILY_MANUAL_LIMIT,
      manual_used: manualUsed,
      auto_used: autoUsed,
      remaining_calls: remainingCalls,
      schedule_interval: "Flash 30분 / Pro 1시간",
      schedule_hours: AI_SCHEDULE_HOURS,
      next_scheduled_at: getNextScheduledAiAnalysisAt(),
      last_auto_slot: await getSetting("ai_briefing_last_auto_slot", ""),
      last_trigger_type: await getSetting("ai_briefing_last_trigger_type", "MANUAL"),
      last_news_auto_slot: await getSetting("ai_news_briefing_last_auto_slot", ""),
      last_news_trigger_type: await getSetting("ai_news_briefing_last_trigger_type", "MANUAL"),
    };
  }

  /**
   * [Antigravity-Doc] Gemini API 호출 성공 시 자동(`AUTO`) 또는 수동(`MANUAL`) 일일 사용량 카운터를 1 증가시킨다.
   * @param {"AUTO"|"MANUAL"} [triggerType="MANUAL"]
   * @returns {Promise<object>} 갱신된 쿼터 상태
   */
  async function consumeGeminiQuota(triggerType = "MANUAL") {
    const db = getDb();
    const status = await getGeminiQuotaStatus();
    const now = nowKSTString();

    if (triggerType === "AUTO") {
      const nextAuto = status.auto_used + 1;
      await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('gemini_auto_used', ?, ?)").run(
        String(nextAuto),
        now
      );
    } else {
      const nextManual = Math.min(GEMINI_DAILY_MANUAL_LIMIT, status.manual_used + 1);
      await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('gemini_manual_used', ?, ?)").run(
        String(nextManual),
        now
      );
    }
    return await getGeminiQuotaStatus();
  }

  /**
   * [Antigravity-Doc] 최신 AI 시황 브리핑(`ai_market_briefings`), 장세 필터(`market_regime_filter`), 쿼터, Ollama 상태를 통합 조회한다.
   * @returns {Promise<object>}
   */
  async function getLatestAiBriefing() {
    const db = getDb();
    const row = await db.prepare("SELECT * FROM ai_market_briefings ORDER BY id DESC LIMIT 1").get();
    let regimeRow = null;
    try {
      regimeRow = await db.prepare("SELECT * FROM market_regime_filter WHERE id = 1").get();
    } catch (err) {
      console.warn("[getLatestAiBriefing] Failed to fetch market_regime_filter:", err.message);
    }
    const apiKey = await getGeminiApiKey();
    const maskedKey = apiKey ? `${apiKey.slice(0, 4)}••••` : "";
    const quota = await getGeminiQuotaStatus();
    const ollama = await checkOllamaStatus();
    const modelMeta = await loadDualAiModelMeta(db);
    const enrichedRegime = enrichRegimeFilterRow(regimeRow, modelMeta);
    const cleanedLatest = row
      ? {
          ...row,
          briefing_text: stripControlJsonFromBriefingText(row.briefing_text),
        }
      : null;
    return {
      has_key: !!apiKey,
      masked_key: maskedKey,
      latest: cleanedLatest,
      last_trigger_type: quota.last_trigger_type,
      regime_filter: enrichedRegime,
      quota,
      ollama,
    };
  }

  /**
   * [Antigravity-Doc] 최신 AI 뉴스 브리핑(`ai_news_briefings`)과 키 보유 여부·쿼터·Ollama 상태를 조회한다.
   * @returns {Promise<object>}
   */
  async function getLatestAiNewsBriefing() {
    const db = getDb();
    const row = await db.prepare("SELECT * FROM ai_news_briefings ORDER BY id DESC LIMIT 1").get();
    const apiKey = await getGeminiApiKey();
    const maskedKey = apiKey ? `${apiKey.slice(0, 4)}••••` : "";
    const quota = await getGeminiQuotaStatus();
    const ollama = await checkOllamaStatus();
    return {
      has_key: !!apiKey,
      masked_key: maskedKey,
      latest: row || null,
      last_trigger_type: await getSetting("ai_news_briefing_last_trigger_type", "MANUAL"),
      last_auto_slot: await getSetting("ai_news_briefing_last_auto_slot", ""),
      quota,
      ollama,
    };
  }

  /**
   * [Antigravity-Doc] AI 시황/뉴스 분석 결과(Flash 또는 Pro 트랙)를 `system_settings`에 저장한 뒤,
   * 유효 TTL(Flash 90분 / Pro 180분) 내의 상대 트랙 상태와 `synthesizeDualAiDecision`으로 교차 합성하여
   * `market_regime_filter(id=1)` 테이블과 메모리 장세 캐시(`cachedRegimeState`)를 갱신한다.
   * 부수효과: DB `system_settings`, `market_regime_filter` UPDATE 및 장세 캐시 무효화
   * @param {object} params 분석 트랙(`isPro`), 모델 정보, BTC 지표, LLM 텍스트/결정 객체
   * @returns {Promise<object|null>} 갱신된 `market_regime_filter` 확장 행
   */
  async function updateMarketRegimeFilterFromAnalysis({
    isPro = false,
    provider = "",
    model = "",
    btcPrice = 0,
    btcDaily20Ma = 0,
    btc4h60Ma = 0,
    isHoldCash = false,
    regimeReason = "",
    analysisText = "",
    decision = null,
    routed = false,
    isFallback = false,
  }) {
    const db = getDb();
    const now = nowKSTString();
    try {
      let curRow = await db.prepare("SELECT * FROM market_regime_filter WHERE id = 1").get();
      if (!curRow) {
        await db
          .prepare(
            "INSERT INTO market_regime_filter (id, bot_overrides_json, final_bot_overrides_json) VALUES (1, ?, ?) ON CONFLICT (id) DO NOTHING"
          )
          .run(DEFAULT_BOT_OVERRIDES_JSON, DEFAULT_BOT_OVERRIDES_JSON);
        curRow = await db.prepare("SELECT * FROM market_regime_filter WHERE id = 1").get();
      }

      const fallbackBase = buildMechanicalFallbackRegime({
        btcPrice,
        btcDaily20Ma,
        btc4h60Ma,
        label: isFallback ? "Mechanical Fallback" : "Technical Baseline",
      });

      const DUAL_AI_FLASH_TTL_MS = laneTTL.flash;
      const DUAL_AI_PRO_TTL_MS = laneTTL.pro;
      const loadSideState = async (settingKey, maxAgeMs) => {
        try {
          const row = await db
            .prepare("SELECT value, updated_at FROM system_settings WHERE key = ?")
            .get(settingKey);
          const raw = row?.value || "";
          if (raw) {
            if (maxAgeMs > 0) {
              const updMs = parseKstDateTimeMsLocal(row.updated_at);
              if (!Number.isFinite(updMs) || updMs > Date.now() || Date.now() - updMs >= maxAgeMs) {
                console.warn(
                  `[DualAI] Expired side state ignored (${settingKey}, updated_at=${row.updated_at}, ttlMin=${Math.round(maxAgeMs / 60000)})`
                );
                return null;
              }
            }
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === "object" && parsed.bot_overrides) {
              const normalized = normalizeLlmRegimeDecision(parsed, String(parsed.reason || ""));
              return {
                ...parsed,
                ...normalized,
                provider: parsed.provider || "",
                model: parsed.model || "",
                model_tier: parsed.model_tier || "",
              };
            }
          }
        } catch {}
        return null;
      };

      let incomingDecision = decision;
      if (!incomingDecision && analysisText) {
        const extracted = extractStructuredRegimeFromLlmText(analysisText);
        if (extracted.structured) {
          incomingDecision = extracted.structured;
        }
      }

      const usedBaseline = !incomingDecision;
      if (!incomingDecision) {
        const disparity = btcDaily20Ma > 0 ? ((btcPrice - btcDaily20Ma) / btcDaily20Ma) * 100 : 0;
        const derivedMult = fallbackBase.position_size_multiplier;
        incomingDecision = {
          ...fallbackBase,
          sentiment_score: Math.max(-0.95, Math.min(0.95, Number((disparity / 10).toFixed(2)))),
          position_size_multiplier: isHoldCash && isFallback ? derivedMult : fallbackBase.position_size_multiplier,
          reason: regimeReason || fallbackBase.reason,
        };
      } else {
        const normalizedIncoming = normalizeLlmRegimeDecision(
          incomingDecision,
          regimeReason || String(incomingDecision.reason || "듀얼 AI 장세 및 봇 스위치 판단")
        );
        incomingDecision = {
          ...incomingDecision,
          ...normalizedIncoming,
        };
      }

      let flashState = await loadSideState("dual_ai_flash_state_json", DUAL_AI_FLASH_TTL_MS);
      let proState = await loadSideState("dual_ai_pro_state_json", DUAL_AI_PRO_TTL_MS);
      let flashUpdated = curRow?.flash_updated_at || now;
      let proUpdated = curRow?.pro_updated_at || now;
      const resolvedProvider = String(provider || incomingDecision?.provider || (isFallback ? "fallback" : "")).trim();
      const resolvedModel = String(model || incomingDecision?.model || (isFallback ? "mechanical-btc-20ma" : "")).trim();

      if (isPro) {
        proState = {
          ...incomingDecision,
          provider: resolvedProvider || proState?.provider || "",
          model: resolvedModel || proState?.model || "",
        };
        proUpdated = now;
        await db
          .prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('dual_ai_pro_state_json', ?, ?)")
          .run(JSON.stringify(proState), now);
        if (proState.provider) {
          await db
            .prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('dual_ai_pro_provider', ?, ?)")
            .run(proState.provider, now);
        }
        if (proState.model) {
          await db
            .prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('dual_ai_pro_model', ?, ?)")
            .run(proState.model, now);
        }
      } else {
        flashState = {
          ...incomingDecision,
          provider: resolvedProvider || flashState?.provider || "",
          model: resolvedModel || flashState?.model || "",
        };
        flashUpdated = now;
        await db
          .prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('dual_ai_flash_state_json', ?, ?)")
          .run(JSON.stringify(flashState), now);
        if (flashState.provider) {
          await db
            .prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('dual_ai_flash_provider', ?, ?)")
            .run(flashState.provider, now);
        }
        if (flashState.model) {
          await db
            .prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('dual_ai_flash_model', ?, ?)")
            .run(flashState.model, now);
        }
      }

      // 한쪽 모델(예: Ollama 단독 운용 시 Pro 미실행)이 아직 저장된 이력이 없을 때 직전 curRow의 BLOCK/risk_alert를 복사해 영구 잠금(Sticky Latch)되는 버그 방지
      const neutralPassThrough = (refState) => ({
        sentiment_score: Number(refState?.sentiment_score ?? 0.0),
        market_regime: String(refState?.market_regime || "SIDEWAYS").toUpperCase(),
        risk_alert: false,
        recommended_action: "NORMAL",
        position_size_multiplier: 1.0,
        bot_overrides: { ...DEFAULT_BOT_OVERRIDES },
        blacklist_tickers: [],
        reason: "미실행(단독 엔진 우선 반영)",
        _isNeutralPassThrough: true,
      });
      const effectiveFlashState = flashState || neutralPassThrough(proState || fallbackBase);
      const effectiveProState = proState || neutralPassThrough(flashState || fallbackBase);
      const synthesized = synthesizeDualAiDecision(effectiveFlashState, effectiveProState);
      const botOverridesJson = JSON.stringify(synthesized.bot_overrides);
      const finalBotOverridesJson = JSON.stringify(synthesized.final_bot_overrides);
      const blacklistJson = JSON.stringify(synthesized.blacklist_tickers);

      await db.prepare(`
        UPDATE market_regime_filter
        SET sentiment_score = ?,
            market_regime = ?,
            risk_alert = ?,
            recommended_action = ?,
            position_size_multiplier = ?,
            bot_overrides_json = ?,
            blacklist_tickers_json = ?,
            reason = ?,
            updated_at = ?,
            flash_sentiment_score = ?,
            flash_recommended_action = ?,
            flash_updated_at = ?,
            pro_sentiment_score = ?,
            pro_recommended_action = ?,
            pro_updated_at = ?,
            final_risk_alert = ?,
            final_position_multiplier = ?,
            final_bot_overrides_json = ?
        WHERE id = 1
      `).run(
        synthesized.sentiment_score,
        synthesized.market_regime,
        synthesized.risk_alert,
        synthesized.recommended_action,
        synthesized.position_size_multiplier,
        botOverridesJson,
        blacklistJson,
        synthesized.reason,
        now,
        synthesized.flash_sentiment_score,
        synthesized.flash_recommended_action,
        flashUpdated,
        synthesized.pro_sentiment_score,
        synthesized.pro_recommended_action,
        proUpdated,
        synthesized.final_risk_alert,
        synthesized.final_position_multiplier,
        finalBotOverridesJson
      );

      invalidateRegimeCache();
      await recordVerdict(db,isPro ? "pro" : "flash",resolvedProvider,resolvedModel,
        isFallback || routed || usedBaseline,incomingDecision,synthesized).catch(monitorError);
      const modelMeta = {
        flash_provider: flashState?.provider || (await getSetting("dual_ai_flash_provider", "")),
        flash_model: flashState?.model || (await getSetting("dual_ai_flash_model", "")),
        pro_provider: proState?.provider || (await getSetting("dual_ai_pro_provider", "")),
        pro_model: proState?.model || (await getSetting("dual_ai_pro_model", "")),
      };
      console.log(
        `[Dual AI Update] Regime=${synthesized.market_regime}, Action=${synthesized.recommended_action}, Mult=${synthesized.final_position_multiplier}, Flash=${synthesized.flash_recommended_action}(${modelMeta.flash_model || "-"}), Pro=${synthesized.pro_recommended_action}(${modelMeta.pro_model || "-"})`
      );
      const updatedRow = await db.prepare("SELECT * FROM market_regime_filter WHERE id = 1").get();
      return enrichRegimeFilterRow(updatedRow, modelMeta);
    } catch (err) {
      console.error("[updateMarketRegimeFilterFromAnalysis] Error:", err.message);
      return null;
    }
  }

  /**
   * [Antigravity-Doc] 듀얼 AI(Flash/Pro) 시황 분석용 실시간 팩트 컨텍스트와 한국어 프롬프트를 조립한다.
   * BTC 이동평균선, 주요 5대 코인 시세, 최신 뉴스 12건, 업비트 실계좌 현황, 실전 선택/드레인 봇 포지션을 포함한다.
   * @param {{isProTarget?:boolean}} [params]
   * @returns {Promise<{regimeFilter:object, btcPrice:number, btcDaily20Ma:number, btc4h60Ma:number, isHoldCash:boolean, regimeReason:string, nowStr:string, prompt:string}>}
   */
  async function buildDualAiMarketPromptContext({ isProTarget = false } = {}) {
    const regimeFilter = await checkMarketRegimeFilter();
    const btcPrice = Number(regimeFilter.btcPrice || 0);
    const btcDaily20Ma = Number(regimeFilter.ma20Day || 0);
    const btc4h60Ma = Number(regimeFilter.ma60_4h || 0);
    const isHoldCash = regimeFilter.allowBuy === false;
    const regimeReason = regimeFilter.reason || "";

    const accInfo = await fetchUpbitAccountBalance();
    const totalBuyKrw = Number(accInfo.total_buy_krw || 0);
    const totalEvalKrw = Number(accInfo.total_eval_krw || 0);
    const evalProfitPct = accInfo.eval_profit_pct !== null ? accInfo.eval_profit_pct : 0;
    const orderableKrw = Number(accInfo.orderable_krw || 0);

    const allBots = await getBots("live");
    const db = getDb();
    const liveBotsData = [];
    const drainingBotsData = [];

    for (const b of allBots) {
      const openPositions = await db
        .prepare("SELECT * FROM bot_positions WHERE bot_id = ? AND status = 'OPEN' ORDER BY id DESC")
        .all(b.bot_id);
      const entry = {
        id: b.bot_id,
        name: b.name,
        nickname: b.nickname,
        group: BOT_STRATEGY_GUIDE[b.bot_id]?.group || "",
        strategy_type: b.strategy_type,
        allocated_capital: b.allocated_capital,
        virtual_krw: b.virtual_krw,
        used_capital: b.used_capital,
        is_selected_for_live: Number(b.is_selected_for_live || 0) === 1,
        is_running: Number(b.is_running || 0) === 1,
        open_positions: openPositions.map((p) => ({
          market: p.market,
          buy_amount: p.buy_amount,
          avg_buy_price: p.avg_buy_price,
          volume: p.volume,
          created_at: p.created_at,
        })),
      };
      if (entry.is_selected_for_live) {
        liveBotsData.push(entry);
      } else if (entry.open_positions.length > 0) {
        drainingBotsData.push(entry);
      }
    }

    let tickerInfo = "";
    try {
      const targetMarkets = ["KRW-BTC", "KRW-ETH", "KRW-SOL", "KRW-DOGE", "KRW-XRP"];
      const tResp = await fetch(`https://api.upbit.com/v1/ticker?markets=${targetMarkets.join(",")}`);
      if (tResp.ok) {
        const tickers = await tResp.json();
        tickerInfo = tickers
          .map(
            (t) =>
              `- ${t.market}: 현재가 ${Number(t.trade_price).toLocaleString("ko-KR")}원 (전일대비 ${(
                Number(t.signed_change_rate) * 100
              ).toFixed(2)}%, 24시간 거래대금 ${Math.floor(Number(t.acc_trade_price_24h) / 100000000).toLocaleString(
                "ko-KR"
              )}억원)`
          )
          .join("\n");
      }
    } catch {
      tickerInfo = "- 주요 종목 시세 수신 일시 지연";
    }

    let newsLines = "";
    try {
      const newsRows = await db
        .prepare("SELECT title, source, sentiment, published_at FROM crypto_news ORDER BY id DESC LIMIT 12")
        .all();
      if (newsRows.length > 0) {
        newsLines = newsRows
          .map((n, i) => `${i + 1}. [${n.sentiment || "NEUTRAL"}][${n.source || "NEWS"}] ${n.title} (${n.published_at || ""})`)
          .join("\n");
      }
    } catch (newsErr) {
      console.warn("[AI Prompt] Recent crypto_news query failed:", newsErr?.message || newsErr);
    }

    const allOpenPosSummary = [...liveBotsData, ...drainingBotsData]
      .flatMap((b) =>
        b.open_positions.map(
          (p) => `${p.market} (${b.id} ${b.nickname}, ${Number(p.buy_amount || 0).toLocaleString("ko-KR")}원)`
        )
      )
      .join(", ");

    const allBotProfilesText = ALL_BOT_IDS.map((id) => {
      const g = BOT_STRATEGY_GUIDE[id];
      return `- ${id} (${g.name} | ${g.group}): ${g.rule}`;
    }).join("\n");

    const nowStr = nowKSTString();
    const engineRole = isProTarget
      ? "1시간 주기 심층 거시 장세 판별 & 10대 봇 스위치 조정(Gemini Pro)"
      : "30분 주기 단기 뉴스 속보 & 돌발 악재 방패(Gemini Flash)";

    const prompt = `당신은 대한민국 최고 수준의 가상자산 퀀트 트레이딩 시스템 'Upbit AutoCoinTrade'의 수석 AI 퀀트 전략가입니다.
  현재 분석 엔진 역할: **${engineRole}**
  아래는 ${nowStr} 기준, 시스템이 업비트 실거래소·실전 선택 봇·미청산 오픈 포지션·최근 뉴스에서 수집한 실시간 팩트 데이터입니다.

  ### [절대 준수 제어 원칙 - 동적 매수 게이트웨이 & 포지션 보호]
  1. 봇 강제 교체 및 보유 포지션 강제 청산 절대 금지: 사용자가 [설정]에서 선택한 실전 담당 봇(is_selected_for_live=1) 구성을 해제하거나 보유 포지션을 시장가로 강제 청산하라고 지시하지 마십시오.
  2. 'BLOCK' 판정은 오직 해당 봇의 [신규 매수 진입]만 일시 차단하며, 기존 보유 물량은 해당 봇의 고유 청산 알고리즘(트레일링 스탑/익절/손절)에 따라 끝까지 감시·청산됩니다.
  3. 10대 알고리즘 전략 그룹별 매핑:
     - 추세·돌파·모멘텀 그룹(bot_01, bot_02, bot_03, bot_04, bot_07, bot_09): 상승 추세장(BULL)에서 'ALLOW', 박스권 횡보장(SIDEWAYS)/윗꼬리 휩소 장세에서 'BLOCK' (단 bot_04 스퀴즈 돌파, bot_09 거래량 폭발은 조건부 허용 가능).
     - 역추세·그리드·눌림목 그룹(bot_05, bot_06, bot_08, bot_10): 박스권 횡보장(SIDEWAYS) 및 과매도 반등 구간에서 'ALLOW' 유지, 해킹·상폐·패닉셀(HIGH_VOLATILITY_SHOCK/BEAR 급락) 시에만 전체 봇 'BLOCK' 및 HALT_NEW_BUYS 선언.

  ### [실시간 수집 팩트 데이터]
  1. 비트코인 시장 체제 지표:
  - 비트코인(KRW-BTC) 현재가: ${btcPrice ? btcPrice.toLocaleString("ko-KR") + "원" : "데이터 수신 중"}
  - 일봉 20일 이동평균선(20 MA): ${btcDaily20Ma ? Math.floor(btcDaily20Ma).toLocaleString("ko-KR") + "원" : "-"} (이격도: ${
      btcPrice && btcDaily20Ma ? (((btcPrice - btcDaily20Ma) / btcDaily20Ma) * 100).toFixed(2) + "%" : "-"
    }, ${btcPrice >= btcDaily20Ma ? "상회" : "하회"})
  - 4시간봉 60선(60 MA): ${btc4h60Ma ? Math.floor(btc4h60Ma).toLocaleString("ko-KR") + "원" : "-"} (이격도: ${
      btcPrice && btc4h60Ma ? (((btcPrice - btc4h60Ma) / btc4h60Ma) * 100).toFixed(2) + "%" : "-"
    }, ${btcPrice >= btc4h60Ma ? "상회" : "하회"})
  - 분석 원칙: 직전 주기의 차단 상태나 이전 판단에 편향되지 말고, 아래 실시간 가격·이동평균·뉴스 팩트만 독립적으로 재평가하십시오.

  2. 주요 코인 시세 현황:
  ${tickerInfo}

  3. 최근 암호화폐 뉴스·공지 (최대 12건):
  ${newsLines || "- 최근 특이 뉴스 없음"}

  4. 업비트 실계좌 현황:
  - 총 매수금액: ${totalBuyKrw.toLocaleString("ko-KR")}원 | 총 평가금액: ${totalEvalKrw.toLocaleString("ko-KR")}원 (${evalProfitPct}%)
  - 주문가능 현금: ${orderableKrw.toLocaleString("ko-KR")}원
  - 전체 실전 미청산 보유 포지션: ${allOpenPosSummary || "보유 포지션 없음"}

  5. 현재 사용자 선택 실전 담당 봇 (is_selected_for_live = 1, ${liveBotsData.length}개):
  ${
    liveBotsData.length > 0
      ? liveBotsData
          .map(
            (b) => `[${b.id} | ${b.nickname} (${b.name}) - ${b.group}]
  - 전략: ${b.strategy_type}
  - 상태: ${b.is_running ? "가동중" : "중지"}
  - 배정: ${b.allocated_capital.toLocaleString("ko-KR")}원 / 투자중: ${b.used_capital.toLocaleString("ko-KR")}원 / 가용: ${b.virtual_krw.toLocaleString("ko-KR")}원
  - 오픈 포지션(${b.open_positions.length}건): ${
              b.open_positions.length > 0
                ? b.open_positions.map((p) => `${p.market}(${Number(p.buy_amount).toLocaleString("ko-KR")}원)`).join(", ")
                : "없음"
            }`
          )
          .join("\n\n")
      : "- 현재 선택된 실전 봇 없음"
  }
  ${
    drainingBotsData.length > 0
      ? `\n6. 포지션 보호 청산 대기(Graceful Drain) 봇 (${drainingBotsData.length}개 · 신규 진입 중단, 기존 물량만 청산 감시중):\n` +
        drainingBotsData
          .map(
            (b) =>
              `- ${b.id} (${b.nickname}): 보유 ${b.open_positions
                .map((p) => `${p.market} ${Number(p.buy_amount).toLocaleString("ko-KR")}원`)
                .join(", ")}`
          )
          .join("\n")
      : ""
  }

  7. 전체 10대 알고리즘 봇(bot_01 ~ bot_10) 게이트웨이 매핑 기준:
  ${allBotProfilesText}

  ---

  ### [작성 요청 가이드라인 및 필수 출력 형식]
  아래 한국어 마크다운 브리핑을 작성한 뒤, **반드시 응답 맨 마지막에 표준 10대 봇 JSON 제어 블록(\`\`\`json ... \`\`\`)을 정확히 1개 포함**하십시오.

  ## ⚡ Flash 단기 진단 (30분 뉴스·공지 & 돌발 리스크 방패)
  - 최근 30분~1시간 단기 뉴스/공지(해킹, 디페깅, 유의종목·상장폐지, 급락 투매) 이상 유무
  - 돌발 악재 시 블랙리스트 지정 또는 돌파형 봇 즉시 차단 사유

  ## 🧠 Pro 심층 진단 (1시간 거시 장세 & 실전 선택 봇별 게이트웨이)
  - 비트코인 일봉 20MA(${btcDaily20Ma ? Math.floor(btcDaily20Ma).toLocaleString("ko-KR") + "원" : "-"}) 및 4시간 60MA 기준 거시 장세(BULL / SIDEWAYS / BEAR / HIGH_VOLATILITY_SHOCK) 판별
  - 선택된 실전 담당 봇(${liveBotsData.map((b) => b.id).join(", ") || "bot_01~bot_10"}) 및 10대 봇 각각의 신규 매수 허용(ALLOW) / 보류(BLOCK) 판단 (보유 포지션은 고유 로직으로 정상 감시함을 명시)

  ## 💡 향후 체크포인트 & 운용 가이드
  - 주요 BTC 지지/저항 가격선 및 실전 투입 비중(${orderableKrw.toLocaleString("ko-KR")}원 기준) 운용 조언

  ### [JSON 제어 필드 필수 규칙 - 엄수]
  1. \`risk_alert\`: **오직 거래소 해킹, 스테이블코인 디페깅, 대규모 상장폐지, 단일일 패닉 폭락(\`HIGH_VOLATILITY_SHOCK\`) 등 모든 봇의 신규 매수를 즉시 0%로 중단해야 하는 돌발 위기 시에만 \`true\`**로 설정하십시오.
  2. 단순 약세장(\`BEAR\`)이나 횡보장(\`SIDEWAYS\`)에서 추세·돌파 봇(\`bot_01~04, 07, 09\`)은 \`BLOCK\`하고 역추세·그리드·눌림목 봇(\`bot_05, 06, 08, 10\`)을 \`ALLOW\`로 방어 운용할 때는 **반드시 \`"risk_alert": false\`, \`"recommended_action": "REDUCE_SIZE"\`, \`"position_size_multiplier": 0.5\`**로 출력하십시오. (\`risk_alert: true\`는 10대 봇 전체를 강제 \`BLOCK\`하고 비중을 \`0%\`로 잠그는 비상 스위치입니다.)
  3. \`HALT_NEW_BUYS\` 또는 \`EMERGENCY_CLOSE_ALL\` 선언 시에만 \`"risk_alert": true\`, \`"position_size_multiplier": 0.0\`, 전체 봇 \`BLOCK\`으로 일치시키십시오.

  \`\`\`json
  {
    "sentiment_score": 0.0,
    "market_regime": "SIDEWAYS",
    "risk_alert": false,
    "recommended_action": "NORMAL",
    "position_size_multiplier": 1.0,
    "bot_overrides": {
      "bot_01": "BLOCK",
      "bot_02": "ALLOW",
      "bot_03": "BLOCK",
      "bot_04": "ALLOW",
      "bot_05": "ALLOW",
      "bot_06": "ALLOW",
      "bot_07": "BLOCK",
      "bot_08": "ALLOW",
      "bot_09": "BLOCK",
      "bot_10": "ALLOW"
    },
    "blacklist_tickers": [],
    "reason": "장세 요약 및 추세·돌파 vs 역추세·그리드 봇 스위칭 사유"
  }
  \`\`\``;

    return {
      regimeFilter,
      btcPrice,
      btcDaily20Ma,
      btc4h60Ma,
      isHoldCash,
      regimeReason,
      nowStr,
      prompt,
    };
  }

  // [Antigravity-Doc] Gemini Flash/Pro 후보 모델 우선순위 목록 및 HTTP 429(30분)/503(10분) 쿨다운 관리
  const GEMINI_FLASH_WORKING_MODELS = [
    "gemini-3.5-flash",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-flash-latest",
  ];
  const GEMINI_FLASH_CANDIDATE_MODELS = [...GEMINI_FLASH_WORKING_MODELS];
  const GEMINI_PRO_PREVIEW_MODELS = [
    "gemini-3.1-pro-preview",
    "gemini-pro-latest",
  ];
  // 무료 티어에서 상시 HTTP 429가 발생하는 Pro 프리뷰 모델은 GEMINI_ENABLE_PRO_PREVIEW=true 설정 시에만 최우선 배치
  const GEMINI_PRO_CANDIDATE_MODELS =
    String(process.env.GEMINI_ENABLE_PRO_PREVIEW || "").trim().toLowerCase() === "true"
      ? [...GEMINI_PRO_PREVIEW_MODELS, ...GEMINI_FLASH_WORKING_MODELS]
      : [...GEMINI_FLASH_WORKING_MODELS, ...GEMINI_PRO_PREVIEW_MODELS];
  // HTTP 429(할당량 소진) 모델 30분 쿨다운 · HTTP 503(과부하) 모델 10분 쿨다운 캐시
  const GEMINI_429_COOLDOWN_MS = 30 * 60 * 1000;
  const GEMINI_503_COOLDOWN_MS = 10 * 60 * 1000;
  const geminiModelQuotaCooldownMap = new Map();
  const cooldownStatus = new Map();
  function monitorError() { console.warn("[AI] 진단 기록 저장 실패"); }

  async function restoreCooldowns() {
    try {
      const rows=await getDb().prepare("SELECT model,status,retry_ms FROM ai_requests WHERE provider='gemini' AND retry_ms>?").all(Date.now());
      for (const r of rows) {
        if (Number(r.retry_ms) > (geminiModelQuotaCooldownMap.get(r.model)||0)) {
          cooldownStatus.set(r.model,Number(r.status));
          geminiModelQuotaCooldownMap.set(r.model,Number(r.retry_ms));
        }
      }
    } catch { monitorError(); }
  }

  async function geminiFetch(model,url,init) {
    const start=Date.now();
    let status=0, retry=0;
    try {
      const resp=await fetch(url,init);
      status=resp.status;
      if (status===429 || status===503) {
        retry=retryDeadline(resp,status===429 ? GEMINI_429_COOLDOWN_MS : GEMINI_503_COOLDOWN_MS);
      }
      return resp;
    } catch (err) {
      retry=Date.now()+GEMINI_503_COOLDOWN_MS;
      throw err;
    } finally {
      if (retry) {
        geminiModelQuotaCooldownMap.set(model,retry);
        cooldownStatus.set(model,status);
      }
      try { await recordRequest(getDb(),"gemini",model,start,status,retry); } catch { monitorError(); }
    }
  }

  function quotaSummary(models,excluded) {
    const remaining=models.filter(m=>!excluded.has(m));
    const count=remaining.filter(m=>cooldownStatus.get(m)===429 && geminiModelQuotaCooldownMap.get(m)>Date.now()).length;
    const retryAt=remaining.length ? Math.min(...remaining.map(m=>geminiModelQuotaCooldownMap.get(m)||0)) : 0;
    return {quota429Count:count, allQuota429:count>0 && count===remaining.length,retryAt};
  }

  /**
   * [Antigravity-Doc] 현재 429/503 쿨다운 중인 Gemini 모델을 후보 목록에서 제외한다.
   * @param {string[]} [candidateModels=[]]
   * @returns {string[]}
   */
  function filterGeminiModelsByCooldown(candidateModels = []) {
    const nowMs = Date.now();
    return candidateModels.filter((m) => (geminiModelQuotaCooldownMap.get(m) || 0) <= nowMs);
  }

  /**
   * [Antigravity-Doc] Pro/Flash 분석 슬롯별 우선순위 + 무료 티어 Fallback 후보 모델 목록을 반환한다.
   * @param {boolean} [isProTarget=false]
   * @param {string} [preferredModel=""] 최우선 지정 모델명
   * @returns {string[]}
   */
  function getDualAiCandidateModels(isProTarget = false, preferredModel = "") {
    const pref = String(preferredModel || "").trim();
    const baseList = isProTarget ? [...GEMINI_PRO_CANDIDATE_MODELS] : [...GEMINI_FLASH_CANDIDATE_MODELS];
    if (pref && !baseList.includes(pref)) {
      return [pref, ...baseList];
    }
    return baseList;
  }

  // [Antigravity-Doc] Alternative.me 공포·탐욕 지수 5분 메모리 캐시
  let cachedFngData = { checkedAtMs: 0, value: "N/A", classification: "N/A" };

  /**
   * [Antigravity-Doc] 암호화폐 공포·탐욕 지수(Fear & Greed Index)를 5분 캐시와 함께 조회한다.
   * @param {{skipExternalApi?:boolean}} [options={}]
   * @returns {Promise<{value:string, classification:string}>}
   */
  async function fetchQuickFearAndGreedIndex(options = {}) {
    if (options?.skipExternalApi) {
      return { value: "N/A", classification: "N/A" };
    }
    const nowMs = Date.now();
    if (nowMs - cachedFngData.checkedAtMs < 5 * 60 * 1000 && cachedFngData.value !== "N/A") {
      return { value: cachedFngData.value, classification: cachedFngData.classification };
    }
    try {
      const resp = await fetch("https://api.alternative.me/fng/?limit=1", {
        signal: AbortSignal.timeout(4000),
      });
      if (resp.ok) {
        const json = await resp.json();
        const entry = json?.data?.[0];
        if (entry) {
          cachedFngData = {
            checkedAtMs: nowMs,
            value: String(entry.value ?? "N/A"),
            classification: String(entry.value_classification ?? "N/A"),
          };
          return { value: cachedFngData.value, classification: cachedFngData.classification };
        }
      }
    } catch {}
    return { value: cachedFngData.value || "N/A", classification: cachedFngData.classification || "N/A" };
  }

  /**
   * [Antigravity-Doc] 지정 마켓 목록의 업비트 현재가 및 전일대비 등락률을 요약 문자열로 조회한다(Ollama 프롬프트 주입용).
   * @param {string[]} [markets]
   * @param {{skipUpbitApi?:boolean}} [options={}]
   * @returns {Promise<{btcPrice:number|null, btcChangePct:number|null, tickerLines:string}>}
   */
  async function fetchUpbitTickersSummary(markets = ["KRW-BTC", "KRW-ETH", "KRW-SOL", "KRW-XRP"], options = {}) {
    if (options?.skipUpbitApi) {
      return { btcPrice: null, btcChangePct: null, tickerLines: "" };
    }
    try {
      const tResp = await fetch(`https://api.upbit.com/v1/ticker?markets=${markets.join(",")}`, {
        signal: AbortSignal.timeout(4500),
      });
      if (tResp.ok) {
        const tickers = await tResp.json();
        const btcItem = Array.isArray(tickers) ? tickers.find((t) => t.market === "KRW-BTC") : null;
        const btcPrice = btcItem ? Number(btcItem.trade_price || 0) : null;
        const btcChangePct = btcItem ? Number((Number(btcItem.signed_change_rate || 0) * 100).toFixed(2)) : null;
        const tickerLines = (Array.isArray(tickers) ? tickers : [])
          .map(
            (t) =>
              `- ${t.market}: 현재가 ${Number(t.trade_price).toLocaleString("ko-KR")}원 (전일대비 ${(
                Number(t.signed_change_rate) * 100
              ).toFixed(2)}%)`
          )
          .join("\n");
        return { btcPrice, btcChangePct, tickerLines };
      }
    } catch {}
    return { btcPrice: null, btcChangePct: null, tickerLines: "" };
  }

  /**
   * [Antigravity-Doc] 로컬 Ollama 분석기에 주입할 실시간 시장 컨텍스트(BTC 이평선, 주요 시세, 공포탐욕지수, 오픈 포지션 종목, 활성 봇)를 병렬 수집한다.
   * @param {object} db
   * @param {object|null} [regimeCtx=null]
   * @param {object} [options={}]
   * @returns {Promise<{regimeFilter:object, marketContext:object, activeBots:Array<object>}>}
   */
  async function fetchLiveMarketContextForOllama(db, regimeCtx = null, options = {}) {
    const regimeFilter = regimeCtx || (await checkMarketRegimeFilter(null, options));
    const [tickerSummary, fng, allBots, posRows, tradeRows] = await Promise.all([
      fetchUpbitTickersSummary(["KRW-BTC", "KRW-ETH", "KRW-SOL", "KRW-XRP"], options),
      fetchQuickFearAndGreedIndex(options),
      getBots("live").catch(() => []),
      db.prepare("SELECT DISTINCT market FROM bot_positions WHERE status = 'OPEN'").all().catch(() => []),
      db.prepare("SELECT DISTINCT market FROM trades WHERE status = 'HOLDING'").all().catch(() => []),
    ]);

    const btcPrice = Number(regimeFilter?.btcPrice || tickerSummary.btcPrice || 0);
    const btcDaily20Ma = Number(regimeFilter?.ma20Day || 0);
    const btc4h60Ma = Number(regimeFilter?.ma60_4h || 0);
    const openTickers = Array.from(
      new Set([
        ...(posRows || []).map((r) => String(r.market || "").trim()).filter(Boolean),
        ...(tradeRows || []).map((r) => String(r.market || "").trim()).filter(Boolean),
      ])
    );
    const selectedBots = (allBots || []).filter((b) => Number(b.is_selected_for_live) === 1);
    const activeBots = selectedBots.length > 0 ? selectedBots : allBots || [];

    return {
      regimeFilter,
      marketContext: {
        btcPrice: btcPrice || null,
        btcChangePct: tickerSummary.btcChangePct,
        btcDaily20Ma: btcDaily20Ma || null,
        btc4h60Ma: btc4h60Ma || null,
        fngValue: fng.value,
        fngClass: fng.classification,
        openTickers,
        tickerLines: tickerSummary.tickerLines,
      },
      activeBots,
    };
  }

  /**
   * [Antigravity-Doc] 로컬 Ollama(`qwen3-news` 등) `/api/chat`을 호출하여 최근 암호화폐 뉴스·시황 기반 10대 봇 제어 JSON을 생성한다.
   * CPU 추론 최적화(`think: false`, `format: "json"`, `keep_alive: "35m"`, 뉴스 최대 6건 90자 압축)를 적용하고
   * 응답을 `normalizeLlmRegimeDecision`으로 검증·정규화한다.
   * @param {Array} [newsList=[]]
   * @param {object} [marketContext={}]
   * @param {Array} [activeBots=[]]
   * @param {object} [options={}]
   * @returns {Promise<object>} provider="ollama" 정규화 결정 객체
   */
  async function callLocalOllamaCoinNewsAnalyzer(newsList = [], marketContext = {}, activeBots = [], options = {}) {
    const config = typeof getRuntimeConfig === "function" ? getRuntimeConfig() : {};
    const envOverride = process.env.AUTOCOIN_LIBRARY_MODE === "1";
    const baseUrl = String(
      options?.baseUrl ||
        (envOverride ? process.env.OLLAMA_BASE_URL : "") ||
        config.ollama_base_url ||
        process.env.OLLAMA_BASE_URL ||
        "http://127.0.0.1:11434"
    ).replace(/\/+$/, "");
    const modelName = String(
      options?.model ||
        (envOverride ? process.env.OLLAMA_NEWS_MODEL : "") ||
        config.ollama_news_model ||
        process.env.OLLAMA_NEWS_MODEL ||
        "qwen3-news"
    ).trim() || "qwen3-news";
    const timeoutMs = Number(
      options?.timeoutMs ||
        (envOverride ? process.env.OLLAMA_TIMEOUT_MS : "") ||
        config.ollama_timeout_ms ||
        process.env.OLLAMA_TIMEOUT_MS ||
        DEFAULT_OLLAMA_TIMEOUT_MS
    ) || DEFAULT_OLLAMA_TIMEOUT_MS;

    // CPU 추론 최적화: 최신 코인 뉴스 최대 6건, 제목 90자 이내로 압축
    const compactNewsText = (Array.isArray(newsList) ? newsList : [])
      .slice(0, 6)
      .map((n, idx) => {
        if (typeof n === "string") {
          return `${idx + 1}.${n.replace(/\s+/g, " ").trim().slice(0, 90)}`;
        }
        const sentimentTag = n?.sentiment === "BULLISH" ? "호재" : n?.sentiment === "BEARISH" ? "악재" : "중립";
        const title = String(n?.title || "").replace(/\s+/g, " ").trim().slice(0, 90);
        return `${idx + 1}.[${sentimentTag}]${title}`;
      })
      .join("\n");

    const userPrompt = `업비트 30분 시황·뉴스 JSON 분석:
  [시황] KRW-BTC=${marketContext.btcPrice ?? "N/A"}원(24h ${marketContext.btcChangePct ?? "N/A"}%) | 일봉20MA=${marketContext.btcDaily20Ma ?? "N/A"} | 4h60MA=${marketContext.btc4h60Ma ?? "N/A"} | 공포탐욕=${marketContext.fngValue ?? "N/A"}(${marketContext.fngClass ?? "N/A"}) | 전략군=돌파형(bot_01,02,03,04,07,09)/역추세·그리드(bot_05,06,08,10) | 보유=${(marketContext.openTickers || []).join(",") || "없음"}
  [뉴스]
  ${compactNewsText || "특이 속보 없음"}
  [판단 규칙]
  - risk_alert=true 및 HALT_NEW_BUYS는 해킹·디페깅·상폐·패닉폭락(HIGH_VOLATILITY_SHOCK) 때만 사용(전체 BLOCK, mult=0.0).
  - 단순 약세(BEAR)·횡보(SIDEWAYS)는 risk_alert=false, recommended_action="REDUCE_SIZE", position_size_multiplier=0.5, 돌파형(bot_01,02,03,04,07,09)="BLOCK", 역추세·그리드(bot_05,06,08,10)="ALLOW".
  - blacklist_tickers는 뉴스에 특정 코인의 해킹·상폐·유의종목 악재가 직접 명시된 경우에만 영문 티커(예: "KRW-XRP")를 넣고, 무관하거나 불확실하면 반드시 빈 배열 []로 출력.
  [JSON 스키마]
  {"sentiment_score":-1.0~1.0,"market_regime":"BULL|SIDEWAYS|BEAR|HIGH_VOLATILITY_SHOCK","risk_alert":false,"recommended_action":"NORMAL|REDUCE_SIZE|HALT_NEW_BUYS|EMERGENCY_CLOSE_ALL","position_size_multiplier":1.0,"bot_overrides":{"bot_01":"ALLOW|BLOCK","bot_02":"ALLOW|BLOCK","bot_03":"ALLOW|BLOCK","bot_04":"ALLOW|BLOCK","bot_05":"ALLOW|BLOCK","bot_06":"ALLOW|BLOCK","bot_07":"ALLOW|BLOCK","bot_08":"ALLOW|BLOCK","bot_09":"ALLOW|BLOCK","bot_10":"ALLOW|BLOCK"},"blacklist_tickers":[],"reason":"한국어 1~2문장(70자이내) 요약"}`;

    const startedAt = Date.now();
    let status=0;
    try {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model: modelName,
          stream: false,
          think: false, // 필수: Qwen3 내부 추론 비활성화 (인텔 맥북 CPU 응답 속도 단축)
          format: "json", // 필수: 엄격한 JSON 출력 강제
          keep_alive: "35m", // 30분 슬롯 간 모델 메모리 상주 유지 (콜드로드 타임아웃 방지)
          messages: [
            { role: "system", content: "업비트 암호화폐 30분 단기 시황·뉴스 JSON 분석기. 지정 JSON 스키마만 간결히 출력." },
            { role: "user", content: userPrompt },
          ],
        }),
      });

      status=res.status;
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`Ollama HTTP ${res.status}: ${errText.slice(0, 200)}`);
      }

      const data = await res.json();
      const rawContent = String(data?.message?.content || data?.response || "").trim();
      if (!rawContent) {
        throw new Error("Ollama returned empty message content");
      }
      let cleanedJsonStr = rawContent.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```\s*$/i, "").trim();
      const firstBrace = cleanedJsonStr.indexOf("{");
      const lastBrace = cleanedJsonStr.lastIndexOf("}");
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        cleanedJsonStr = cleanedJsonStr.slice(firstBrace, lastBrace + 1);
      }
      const parsed = JSON.parse(cleanedJsonStr);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Ollama response JSON is not an object");
      }
      const hasCoreField =
        "sentiment_score" in parsed ||
        "market_regime" in parsed ||
        "recommended_action" in parsed ||
        "bot_overrides" in parsed;
      if (!hasCoreField) {
        throw new Error("Ollama response JSON missing required decision fields");
      }

      // 스키마 정규화 및 risk_alert/REDUCE_SIZE 모순 방어 검증 (Gemini 파서와 동일 규칙 적용)
      const normalized = normalizeLlmRegimeDecision(parsed, "로컬 Ollama(qwen3-news) 30분 암호화폐 뉴스·시황 분석 완료");

      return {
        provider: "ollama",
        model: modelName,
        model_tier: "OLLAMA_QWEN3_30M",
        latencyMs: Date.now() - startedAt,
        ...normalized,
      };
    } catch (err) {
      if (status>=200 && status<300) status=-1;
      throw err;
    } finally {
      try { await recordRequest(getDb(),"ollama",modelName,startedAt,status); } catch { monitorError(); }
    }
  }

  /**
   * [Antigravity-Doc] 로컬 Ollama JSON 분석 결과를 대시보드 시황 브리핑 마크다운 문서로 포맷팅한다.
   * @param {object} ollamaRes
   * @param {object} [marketContext={}]
   * @param {Array} [activeBots=[]]
   * @returns {string}
   */
  function buildOllamaMarketBriefingMarkdown(ollamaRes, marketContext = {}, activeBots = []) {
    const score = Number(ollamaRes?.sentiment_score || 0);
    const scoreStr = `${score >= 0 ? "+" : ""}${score.toFixed(2)}`;
    const multPct = Math.round(Number(ollamaRes?.position_size_multiplier ?? 1) * 100);
    const overrides = normalizeBotOverrides(ollamaRes?.bot_overrides);
    const allowBots = ALL_BOT_IDS.filter((id) => overrides[id] === "ALLOW").map(
      (id) => `${id}(${BOT_STRATEGY_GUIDE[id]?.name || id})`
    );
    const blockBots = ALL_BOT_IDS.filter((id) => overrides[id] === "BLOCK").map(
      (id) => `${id}(${BOT_STRATEGY_GUIDE[id]?.name || id})`
    );
    const btcPriceTxt = marketContext.btcPrice ? `${Number(marketContext.btcPrice).toLocaleString("ko-KR")}원` : "수신 중";
    const ma20Txt = marketContext.btcDaily20Ma ? `${Math.floor(Number(marketContext.btcDaily20Ma)).toLocaleString("ko-KR")}원` : "-";
    const ma4hTxt = marketContext.btc4h60Ma ? `${Math.floor(Number(marketContext.btc4h60Ma)).toLocaleString("ko-KR")}원` : "-";
    const liveNames =
      Array.isArray(activeBots) && activeBots.length > 0
        ? activeBots.map((b) => `${b.bot_id}(${b.nickname || b.name || b.bot_id})`).join(", ")
        : "전체 10대 봇";

    return [
      `## ⚡ Flash 단기 진단 (로컬 Ollama \`${ollamaRes.model}\` · ${ollamaRes.latencyMs}ms)`,
      `- **시장 체제**: \`${ollamaRes.market_regime}\` | **권고 액션**: \`${ollamaRes.recommended_action}\` | **투입 비중**: **${multPct}%**`,
      `- **단기 뉴스 감성 점수**: **${scoreStr}** | **돌발 리스크 경보**: ${ollamaRes.risk_alert ? "🔴 경보 발령 (신규 매수 전면 차단)" : "🟢 정상 (특이 돌발 쇼크 없음)"}`,
      `- **블랙리스트 진입 제한 종목**: ${ollamaRes.blacklist_tickers?.length ? ollamaRes.blacklist_tickers.join(", ") : "없음"}`,
      ``,
      `## 🧠 단기 시황 · 뉴스 감성 판단 근거`,
      `${ollamaRes.reason}`,
      ``,
      `## 🤖 10대 봇 신규 진입 게이트웨이 (ALLOW / BLOCK)`,
      `- **실전 가동 대상**: ${liveNames}`,
      `- **신규 매수 허용(ALLOW · ${allowBots.length}개)**: ${allowBots.length ? allowBots.join(", ") : "없음"}`,
      `- **신규 매수 보류(BLOCK · ${blockBots.length}개)**: ${blockBots.length ? blockBots.join(", ") : "없음"}`,
      `- **포지션 보호 원칙**: \`BLOCK\`은 신규 매수만 보류하며, 기존 보유 코인은 각 봇의 익절/손절/트레일링 스탑 로직으로 끝까지 감시·청산됩니다.`,
      ``,
      `## 💡 실시간 기술 지표 참고 (KRW-BTC)`,
      `- **KRW-BTC 현재가**: ${btcPriceTxt}${marketContext.btcChangePct !== null && marketContext.btcChangePct !== undefined ? ` (24h ${marketContext.btcChangePct >= 0 ? "+" : ""}${marketContext.btcChangePct}%)` : ""}`,
      `- **일봉 20MA**: ${ma20Txt} | **4시간봉 60MA**: ${ma4hTxt}`,
      `- **공포·탐욕 지수**: ${marketContext.fngValue ?? "N/A"} (${marketContext.fngClass ?? "N/A"})`,
    ].join("\n");
  }

  /**
   * [Antigravity-Doc] 로컬 Ollama JSON 분석 결과와 뉴스 통계를 대시보드 뉴스 브리핑 마크다운 문서로 포맷팅한다.
   * @param {object} ollamaRes
   * @param {object} [statsContext={}]
   * @returns {string}
   */
  function buildOllamaNewsBriefingMarkdown(ollamaRes, statsContext = {}) {
    const { totalNews = 0, bullCount = 0, bearCount = 0, neutCount = 0, topNews = [], marketContext = {} } = statsContext;
    const score = Number(ollamaRes?.sentiment_score || 0);
    const scoreStr = `${score >= 0 ? "+" : ""}${score.toFixed(2)}`;
    const multPct = Math.round(Number(ollamaRes?.position_size_multiplier ?? 1) * 100);
    const overrides = normalizeBotOverrides(ollamaRes?.bot_overrides);
    const allowBots = ALL_BOT_IDS.filter((id) => overrides[id] === "ALLOW");
    const blockBots = ALL_BOT_IDS.filter((id) => overrides[id] === "BLOCK");
    const headlinesPreview = (topNews || [])
      .slice(0, 5)
      .map((n, idx) => `${idx + 1}. [${n.sentiment || "NEUTRAL"}] ${n.title} (${n.source || "NEWS"})`)
      .join("\n");

    return [
      `## 1. 📰 실시간 뉴스 핵심 쟁점 및 센티먼트 종합 진단 (로컬 Ollama \`${ollamaRes.model}\`)`,
      `- **분석 엔진**: 맥북 프로 로컬 Ollama (\`${ollamaRes.model}\`, 응답시간 ${ollamaRes.latencyMs}ms, API 비용 0원)`,
      `- **수집 통계**: 총 ${totalNews}건 (호재 ${bullCount}건 · 악재 ${bearCount}건 · 중립 ${neutCount}건)`,
      `- **단기 감성 점수**: **${scoreStr}** | **판단 체제**: \`${ollamaRes.market_regime}\` | **리스크 경보**: ${ollamaRes.risk_alert ? "🔴 ON" : "🟢 OFF"}`,
      `- **핵심 요약**: ${ollamaRes.reason}`,
      ``,
      `## 2. ⚖️ 시장 충격도 & 단기 시황 전망`,
      `- **BTC 현재가**: ${marketContext.btcPrice ? Number(marketContext.btcPrice).toLocaleString("ko-KR") + "원" : "수신 중"} (일봉 20MA: ${marketContext.btcDaily20Ma ? Math.floor(Number(marketContext.btcDaily20Ma)).toLocaleString("ko-KR") + "원" : "-"} / 4시간 60MA: ${marketContext.btc4h60Ma ? Math.floor(Number(marketContext.btc4h60Ma)).toLocaleString("ko-KR") + "원" : "-"})`,
      `- **블랙리스트 지정 종목**: ${ollamaRes.blacklist_tickers?.length ? ollamaRes.blacklist_tickers.join(", ") : "특이 악재 종목 없음"}`,
      headlinesPreview ? `\n**최근 반영 주요 헤드라인 (상위 5건)**:\n${headlinesPreview}` : "",
      ``,
      `## 3. 🎯 퀀트 트레이딩 봇 운용 및 리스크 관리 전략`,
      `- **권고 액션**: \`${ollamaRes.recommended_action}\` (**권장 투입 비중: ${multPct}%**)`,
      `- **ALLOW 봇 (${allowBots.length}개)**: ${allowBots.length ? allowBots.join(", ") : "없음"}`,
      `- **BLOCK 봇 (${blockBots.length}개)**: ${blockBots.length ? blockBots.join(", ") : "없음"}`,
      `- **리스크 가드**: 돌발 악재 미감지 시에도 급등 추격 매수를 지양하고, 기존 보유 포지션은 각 봇의 고유 청산 알고리즘으로 안전 관리합니다.`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  /**
   * [Antigravity-Doc] 완성된 마크다운 텍스트(예: Ollama/폴백 결과)를 SSE `chunk` 이벤트로 분할 전송하여 스트리밍 UX를 제공한다.
   * @param {http.ServerResponse} res
   * @param {http.IncomingMessage} req
   * @param {string} fullText
   * @param {number} [chunkSize=12]
   * @param {number} [delayMs=4]
   */
  async function streamTextAsSseChunks(res, req, fullText, chunkSize = 12, delayMs = 4) {
    const text = String(fullText || "");
    for (let i = 0; i < text.length; i += chunkSize) {
      if (res.writableEnded || req?.destroyed) break;
      const piece = text.slice(i, i + chunkSize);
      res.write(`data: ${JSON.stringify({ type: "chunk", text: piece })}\n\n`);
      if (delayMs > 0 && i + chunkSize < text.length) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  // [Antigravity-Doc] Gemini 429 할당량 초과 멀티채널 알림 30분 중복 방지 쿨다운
  const GEMINI_QUOTA_NOTIFY_COOLDOWN_MS = 30 * 60 * 1000;
  let lastGeminiQuotaNotifyMs = 0;

  /**
   * [Antigravity-Doc] Gemini API 호출 한도 초과(HTTP 429 / 일일 무료 한도 소진) 발생 시 30분 쿨다운으로 텔레그램 등 멀티채널 알림을 발송한다.
   * @param {{source?:string, triggerType?:string, fallbackTier?:string, reason?:string}} [params]
   * @returns {boolean} 알림 발송 여부 (쿨다운 중이면 false)
   */
  function notifyGeminiQuotaExceeded({
    source = "Gemini API",
    triggerType = "AUTO",
    fallbackTier = "MECHANICAL_20MA",
    reason = "Gemini API 호출 한도 초과(HTTP 429)",
  } = {}) {
    const now = Date.now();
    if (now - lastGeminiQuotaNotifyMs < GEMINI_QUOTA_NOTIFY_COOLDOWN_MS) {
      return false;
    }
    lastGeminiQuotaNotifyMs = now;
    try {
      dispatchMultiChannelNotification(
        getDb(),
        {
          eventType: "GEMINI_QUOTA_EXCEEDED",
          source,
          trigger_type: triggerType,
          fallback_tier: fallbackTier,
          reason,
        },
        { webPushBroadcastFn: broadcastWebPushNotification }
      ).catch(() => {});
    } catch {}
    return true;
  }

  /**
   * [Antigravity-Doc] Gemini `generateContent` API를 후보 모델 순회 + 지수 백오프(1s/2s/4s) + 429/503 쿨다운 캐시와 함께 호출한다.
   * Flash 모델에서 `thinkingConfig` 400 오류가 나면 자동으로 해당 옵션을 제거해 재시도한다.
   * @param {object} params apiKey, candidateModels, prompt, temperature, timeoutMs, backoffDelaysMs, logTag
   * @returns {Promise<{chosenModel:string, analysisText:string, lastErrorMsg:string, quota429Count:number, allQuota429:boolean}>}
   */
  async function callGeminiGenerateWithBackoff({
    apiKey,
    candidateModels,
    prompt,
    temperature = 0.25,
    timeoutMs = 55000,
    backoffDelaysMs = [1000, 2000, 4000],
    logTag = "Gemini API",
  }) {
    await restoreCooldowns();
    const initialActiveModels = filterGeminiModelsByCooldown(candidateModels);
    const allInCooldown = candidateModels.length > 0 && initialActiveModels.length === 0;
    let chosenModel = initialActiveModels[0] || candidateModels[0];
    let analysisText = "";
    let lastErrorMsg = allInCooldown ? "All candidate models are in cooldown" : "";
    const unavailable404Models = new Set();
    const attemptQuota429Models = new Set();

    if (allInCooldown) {
      console.warn(`[${logTag}] All ${candidateModels.length} candidate models are in cooldown; skipping API calls for immediate fallback.`);
    }

    for (let attempt = 0; attempt < backoffDelaysMs.length + 1 && !analysisText; attempt += 1) {
      // 매 시도마다 429 쿨다운 모델과 이번 호출에서 이미 429가 발생한 모델을 제외
      const cooledModels = filterGeminiModelsByCooldown(candidateModels).filter(
        (m) => !unavailable404Models.has(m) && !attemptQuota429Models.has(m)
      );
      if (cooledModels.length === 0) break;
      for (const model of cooledModels) {
        if (unavailable404Models.has(model) || attemptQuota429Models.has(model)) continue;
        let timeoutTimer = null;
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
            apiKey
          )}`;
          const useNoThinking = model.toLowerCase().includes("flash") && !model.toLowerCase().includes("lite");
          const doPost = async (includeThinkingCfg) => {
            const controller = new AbortController();
            timeoutTimer = setTimeout(() => controller.abort(), timeoutMs);
            const generationConfig = {
              temperature,
              maxOutputTokens: 8192,
              ...(includeThinkingCfg ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
            };
            const resp = await geminiFetch(model,url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: controller.signal,
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig,
              }),
            });
            clearTimeout(timeoutTimer);
            timeoutTimer = null;
            return resp;
          };

          let response = await doPost(useNoThinking);
          if (response.status === 400 && useNoThinking) {
            const probeErr = await response.text();
            if (probeErr.toLowerCase().includes("thinking")) {
              response = await doPost(false);
            } else {
              unavailable404Models.add(model);
              console.warn(`[${logTag}] Model ${model} failed (HTTP 400, attempt ${attempt + 1}):`, probeErr.slice(0, 200));
              try {
                const errJson = JSON.parse(probeErr);
                lastErrorMsg = errJson?.error?.message || "HTTP 400";
              } catch {
                lastErrorMsg = `HTTP 400: ${probeErr.slice(0, 120)}`;
              }
              continue;
            }
          }

          if (response.ok) {
            const resJson = await response.json();
            const text = resJson.candidates?.[0]?.content?.parts?.[0]?.text;
            if (text) {
              geminiModelQuotaCooldownMap.delete(model);
              chosenModel = model;
              analysisText = text;
              break;
            }
          } else {
            const errText = await response.text();
            if (response.status === 429) {
              attemptQuota429Models.add(model);
            }
            if (response.status === 404 || response.status === 400) unavailable404Models.add(model);
            console.warn(`[${logTag}] Model ${model} failed (HTTP ${response.status}, attempt ${attempt + 1}):`, errText.slice(0, 200));
            try {
              const errJson = JSON.parse(errText);
              lastErrorMsg = errJson?.error?.message || `HTTP ${response.status}`;
            } catch {
              lastErrorMsg = `HTTP ${response.status}: ${errText.slice(0, 120)}`;
            }
          }
        } catch (reqErr) {
          if (timeoutTimer) clearTimeout(timeoutTimer);
          const errMsg = String(reqErr?.message || reqErr || "");
          if (reqErr?.name === "AbortError" || errMsg.toLowerCase().includes("abort") || errMsg.toLowerCase().includes("timeout")) {
            geminiModelQuotaCooldownMap.set(model, Date.now() + GEMINI_503_COOLDOWN_MS);
          }
          console.warn(`[${logTag}] Request exception for model ${model} (attempt ${attempt + 1}):`, errMsg);
          lastErrorMsg = errMsg;
        }
      }

      const remainingModels = filterGeminiModelsByCooldown(candidateModels).filter(
        (m) => !unavailable404Models.has(m) && !attemptQuota429Models.has(m)
      );
      if (!analysisText && remainingModels.length > 0 && attempt < backoffDelaysMs.length) {
        const waitMs = backoffDelaysMs[attempt];
        console.log(`[${logTag}] Waiting ${waitMs / 1000}s exponential backoff before retry...`);
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }

    return {
      chosenModel,
      analysisText,
      lastErrorMsg,
      ...quotaSummary(candidateModels,unavailable404Models),
    };
  }

  /**
   * [Antigravity-Doc] Gemini `streamGenerateContent?alt=sse` 스트리밍 API를 후보 모델 순회 + 지수 백오프 + 쿨다운 캐시와 함께 호출한다.
   * @param {object} params
   * @returns {Promise<{geminiResp:Response|null, chosenModel:string, quota429Count:number, allQuota429:boolean}>}
   */
  async function callGeminiStreamWithBackoff({
    apiKey,
    candidateModels,
    prompt,
    temperature = 0.25,
    timeoutMs = 55000,
    backoffDelaysMs = [1000, 2000, 4000],
    logTag = "Gemini Stream",
  }) {
    await restoreCooldowns();
    const initialActiveModels = filterGeminiModelsByCooldown(candidateModels);
    const allInCooldown = candidateModels.length > 0 && initialActiveModels.length === 0;
    let geminiResp = null;
    let chosenModel = initialActiveModels[0] || candidateModels[0];
    const unavailable404Models = new Set();
    const attemptQuota429Models = new Set();

    if (allInCooldown) {
      console.warn(`[${logTag}] All ${candidateModels.length} candidate models are in cooldown; skipping stream API calls.`);
    }

    for (let attempt = 0; attempt < backoffDelaysMs.length + 1 && !geminiResp; attempt += 1) {
      const cooledModels = filterGeminiModelsByCooldown(candidateModels).filter(
        (m) => !unavailable404Models.has(m) && !attemptQuota429Models.has(m)
      );
      if (cooledModels.length === 0) break;
      for (const model of cooledModels) {
        if (unavailable404Models.has(model) || attemptQuota429Models.has(model)) continue;
        let timeoutTimer = null;
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(
            apiKey
          )}`;
          const useNoThinking = model.toLowerCase().includes("flash") && !model.toLowerCase().includes("lite");
          const doPost = async (includeThinkingCfg) => {
            const controller = new AbortController();
            timeoutTimer = setTimeout(() => controller.abort(), timeoutMs);
            const generationConfig = {
              temperature,
              maxOutputTokens: 8192,
              ...(includeThinkingCfg ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
            };
            const r = await geminiFetch(model,url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: controller.signal,
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig,
              }),
            });
            clearTimeout(timeoutTimer);
            timeoutTimer = null;
            return r;
          };

          let resp = await doPost(useNoThinking);
          if (resp.status === 400 && useNoThinking) {
            const probeErr = await resp.text();
            if (probeErr.toLowerCase().includes("thinking")) {
              resp = await doPost(false);
            } else {
              unavailable404Models.add(model);
              console.warn(`[${logTag}] Model ${model} failed (HTTP 400, attempt ${attempt + 1}):`, probeErr.slice(0, 200));
              continue;
            }
          }
          if (resp.ok) {
            geminiModelQuotaCooldownMap.delete(model);
            geminiResp = resp;
            chosenModel = model;
            break;
          } else {
            const errTxt = await resp.text();
            if (resp.status === 429) {
              attemptQuota429Models.add(model);
            }
            if (resp.status === 404 || resp.status === 400) unavailable404Models.add(model);
            console.warn(`[${logTag}] Model ${model} failed (HTTP ${resp.status}, attempt ${attempt + 1}):`, errTxt.slice(0, 200));
          }
        } catch (e) {
          if (timeoutTimer) clearTimeout(timeoutTimer);
          const errMsg = String(e?.message || e || "");
          console.warn(`[${logTag}] Exception with model ${model} (attempt ${attempt + 1}):`, errMsg);
        }
      }
      const remainingModels = filterGeminiModelsByCooldown(candidateModels).filter(
        (m) => !unavailable404Models.has(m) && !attemptQuota429Models.has(m)
      );
      if (!geminiResp && remainingModels.length > 0 && attempt < backoffDelaysMs.length) {
        await new Promise((r) => setTimeout(r, backoffDelaysMs[attempt]));
      }
    }

    return {
      geminiResp,
      chosenModel,
      ...quotaSummary(candidateModels,unavailable404Models),
    };
  }

  /**
   * [Antigravity-Doc] Tier-3 기계적 폴백(BTC 일봉 20MA / 4시간 60MA 기반)을 실행해 `market_regime_filter`에 즉시 반영한다.
   * @param {{isPro?:boolean, btcPrice?:number, btcDaily20Ma?:number, btc4h60Ma?:number, label?:string}} [params]
   * @returns {Promise<object|null>}
   */
  async function applyTier3MechanicalFallback({ isPro = false, btcPrice = 0, btcDaily20Ma = 0, btc4h60Ma = 0, label = "Mechanical Fallback" } = {}) {
    try {
      const fbDecision = buildMechanicalFallbackRegime({ btcPrice, btcDaily20Ma, btc4h60Ma, label });
      return await updateMarketRegimeFilterFromAnalysis({
        isPro,
        provider: "fallback",
        model: "mechanical-btc-20ma",
        btcPrice,
        btcDaily20Ma,
        btc4h60Ma,
        isHoldCash: fbDecision.recommended_action === "HALT_NEW_BUYS",
        regimeReason: fbDecision.reason,
        decision: fbDecision,
        isFallback: true,
      });
    } catch (fbErr) {
      console.warn("[Tier3 Mechanical Fallback] updateMarketRegimeFilter error:", fbErr.message);
      return null;
    }
  }

  /**
   * [Antigravity-Doc] Gemini SSE 응답 스트림을 청크 단위로 읽어 클라이언트에 실시간 중계(`chunk` 이벤트)하고 전체 텍스트를 누적 반환한다.
   * @param {Response} geminiResp
   * @param {http.ServerResponse} res
   * @returns {Promise<string>}
   */
  async function consumeGeminiSseBody(geminiResp, res) {
    const reader = geminiResp.body.getReader();
    const decoder = new TextDecoder();
    let fullText = "";
    let sseBuffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });

      const lines = sseBuffer.split("\n");
      sseBuffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("data:")) {
          const jsonStr = trimmed.slice(5).trim();
          if (!jsonStr || jsonStr === "[DONE]") continue;
          try {
            const parsed = JSON.parse(jsonStr);
            const delta = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
            if (delta) {
              fullText += delta;
              res.write(`data: ${JSON.stringify({ type: "chunk", text: delta })}\n\n`);
            }
          } catch {}
        }
      }
    }

    if (sseBuffer.trim().startsWith("data:")) {
      const jsonStr = sseBuffer.trim().slice(5).trim();
      try {
        const parsed = JSON.parse(jsonStr);
        const delta = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
        if (delta) {
          fullText += delta;
          res.write(`data: ${JSON.stringify({ type: "chunk", text: delta })}\n\n`);
        }
      } catch {}
    }

    return fullText;
  }

  /**
   * [Antigravity-Doc] 시황 분석 결과를 `market_regime_filter`에 반영하고 `ai_market_briefings` 테이블에 영속화한다.
   * 필요 시 자동 슬롯 키(`ai_briefing_last_auto_slot`)와 Gemini 일일 쿼터(`consumeQuota`)를 함께 갱신한다.
   * @param {object} params
   * @returns {Promise<{updatedRegime:object|null, regimeStatus:string, briefingId:number, updatedQuota:object}>}
   */
  async function persistMarketBriefingAndUpdateRegime({
    db,
    provider,
    model,
    isProTarget,
    btcPrice,
    btcDaily20Ma,
    btc4h60Ma,
    isHoldCash,
    regimeReason,
    analysisText,
    briefingMarkdown,
    decision,
    nowStr,
    triggerType,
    slotKey,
    consumeQuota = false,
    routed = false,
  }) {
    const updatedRegime = await updateMarketRegimeFilterFromAnalysis({
      isPro: isProTarget,
      routed,
      provider,
      model,
      btcPrice,
      btcDaily20Ma,
      btc4h60Ma,
      isHoldCash,
      regimeReason,
      analysisText,
      decision,
    });

    const hasOwnDecision = Boolean(decision && typeof decision === "object");
    const ownAction = String(
      (hasOwnDecision ? decision.recommended_action : null) || updatedRegime?.recommended_action || "NORMAL"
    ).toUpperCase();
    const ownRegime = String(
      (hasOwnDecision ? decision.market_regime : null) || updatedRegime?.market_regime || "NORMAL"
    ).toUpperCase();
    const regimeStatus = !hasOwnDecision
      ? "PARSE_FALLBACK"
      : ownAction === "HALT_NEW_BUYS" || ownAction === "EMERGENCY_CLOSE_ALL"
      ? "HOLD_CASH"
      : ownRegime;

    const decisionSnapshot = hasOwnDecision
      ? normalizeLlmRegimeDecision(decision, regimeReason || String(decision.reason || ""))
      : updatedRegime
      ? {
          sentiment_score: updatedRegime.sentiment_score,
          market_regime: updatedRegime.market_regime,
          risk_alert: Boolean(Number(updatedRegime.final_risk_alert ?? updatedRegime.risk_alert ?? 0)),
          recommended_action: updatedRegime.recommended_action,
          position_size_multiplier: updatedRegime.final_position_multiplier ?? updatedRegime.position_size_multiplier,
          bot_overrides: updatedRegime.final_bot_overrides || updatedRegime.bot_overrides,
          blacklist_tickers: updatedRegime.blacklist_tickers || [],
          reason: updatedRegime.reason || regimeReason || "",
        }
      : null;
    const decisionJsonStr = decisionSnapshot ? JSON.stringify(decisionSnapshot) : null;

    const insertStmt = await db.prepare(`
      INSERT INTO ai_market_briefings (
        provider, model, btc_price, btc_daily_20ma, btc_4h_60ma, regime_status, briefing_text, decision_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const info = await insertStmt.run(
      provider,
      model,
      btcPrice,
      btcDaily20Ma,
      btc4h60Ma,
      regimeStatus,
      briefingMarkdown,
      decisionJsonStr,
      nowStr
    );

    await db
      .prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('ai_briefing_last_trigger_type', ?, ?)")
      .run(triggerType, nowStr);
    if (triggerType === "AUTO" && slotKey && !isProTarget) {
      await db
        .prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('ai_briefing_last_auto_slot', ?, ?)")
        .run(slotKey, nowStr);
    }
    const updatedQuota = consumeQuota ? await consumeGeminiQuota(triggerType) : await getGeminiQuotaStatus();

    return {
      updatedRegime,
      regimeStatus,
      briefingId: info.lastInsertRowid,
      updatedQuota,
    };
  }

  /**
   * [Antigravity-Doc] 3-Tier 폴백 구조의 AI 시황 분석 메인 오케스트레이터(비스트리밍).
   *  - Tier 1 (Flash 트랙 한정): 로컬 Ollama(`qwen3-news`) 호출 (API 비용 0원)
   *  - Tier 2: Google Gemini API (후보 모델 순회 + 지수 백오프 + 429/503 쿨다운)
   *  - Tier 3: BTC 일봉 20MA / 4시간 60MA 기반 기계적 폴백(`applyTier3MechanicalFallback`)
   * 부수효과: DB `ai_market_briefings`, `market_regime_filter`, `system_settings` 갱신 및 429 초과 시 멀티채널 알림
   * @param {{triggerType?:"AUTO"|"MANUAL", slotKey?:string, modelType?:"flash"|"pro", preferredModel?:string}} [options={}]
   * @returns {Promise<object>}
   */
  async function generateAiMarketAnalysis(options = {}) {
    const triggerType = options?.triggerType === "AUTO" ? "AUTO" : "MANUAL";
    const slotKey = options?.slotKey || null;
    const isProTarget = options?.modelType === "pro" || String(options?.preferredModel || "").includes("pro");
    const db = getDb();
    const nowStr = nowKSTString();

    const ollamaCfg = await getOllamaRuntimeConfig(options);
    const useLocalOllama =
      !isProTarget &&
      (options?.useLocalOllama !== undefined ? Boolean(options.useLocalOllama) : ollamaCfg.enabled);

    // 1순위: 30분 단기 시황·뉴스 분석(FLASH_30M) -> 맥북 프로 로컬 Ollama(qwen3-news) 호출
    let ollamaAttempted = false;
    let ollamaFallbackReason = "";
    let cachedOllamaContext = null;

    if (useLocalOllama) {
      ollamaAttempted = true;
      try {
        const [recentNews, ollamaCtxPack] = await Promise.all([
          getRecentNewsForAiAnalysis(db, 12),
          fetchLiveMarketContextForOllama(db, null, options),
        ]);
        cachedOllamaContext = ollamaCtxPack;

        const ollamaRes = await callLocalOllamaCoinNewsAnalyzer(
          recentNews,
          ollamaCtxPack.marketContext,
          ollamaCtxPack.activeBots,
          {
            baseUrl: options?.ollamaBaseUrl || ollamaCfg.baseUrl,
            model: options?.ollamaModel || ollamaCfg.model,
            timeoutMs: options?.ollamaTimeoutMs || ollamaCfg.timeoutMs,
          }
        );

        const btcPrice = Number(ollamaCtxPack.marketContext.btcPrice || 0);
        const btcDaily20Ma = Number(ollamaCtxPack.marketContext.btcDaily20Ma || 0);
        const btc4h60Ma = Number(ollamaCtxPack.marketContext.btc4h60Ma || 0);
        const briefingMarkdown = buildOllamaMarketBriefingMarkdown(
          ollamaRes,
          ollamaCtxPack.marketContext,
          ollamaCtxPack.activeBots
        );

        const saved = await persistMarketBriefingAndUpdateRegime({
          db,
          provider: "ollama",
          model: ollamaRes.model,
          isProTarget: false,
          btcPrice,
          btcDaily20Ma,
          btc4h60Ma,
          isHoldCash: ollamaRes.recommended_action === "HALT_NEW_BUYS" || ollamaRes.recommended_action === "EMERGENCY_CLOSE_ALL",
          regimeReason: ollamaRes.reason,
          analysisText: briefingMarkdown,
          briefingMarkdown,
          decision: ollamaRes,
          nowStr,
          triggerType,
          slotKey,
          consumeQuota: false,
        });

        return {
          success: true,
          provider: "ollama",
          fallback_used: false,
          trigger_type: triggerType,
          quota: saved.updatedQuota,
          ollama: await checkOllamaStatus(options),
          regime_filter: saved.updatedRegime,
          ollamaResult: ollamaRes,
          ollamaMarketContext: ollamaCtxPack.marketContext,
          briefing: {
            id: saved.briefingId,
            provider: "ollama",
            model: ollamaRes.model,
            btc_price: btcPrice,
            btc_daily_20ma: btcDaily20Ma,
            btc_4h_60ma: btc4h60Ma,
            regime_status: saved.regimeStatus,
            briefing_text: briefingMarkdown,
            created_at: nowStr,
            trigger_type: triggerType,
          },
        };
      } catch (ollamaErr) {
        ollamaFallbackReason = ollamaErr.message;
        console.warn(`[OllamaFallback] 로컬 맥북 Ollama 연결 실패 (${ollamaErr.message}) -> Gemini Flash 백업 엔진 전환`);
      }
    }

    // 2순위: Gemini API (지수 백오프 1초, 2초, 4초 포함)
    const ctx = await buildDualAiMarketPromptContext({ isProTarget });
    const { btcPrice, btcDaily20Ma, btc4h60Ma, isHoldCash, regimeReason, prompt } = ctx;
    const apiKey = await getGeminiApiKey();

    if (!apiKey) {
      const fbRegime = await applyTier3MechanicalFallback({
        isPro: isProTarget,
        btcPrice,
        btcDaily20Ma,
        btc4h60Ma,
        label: isProTarget ? "Pro Fallback" : "Flash Fallback",
      });
      return {
        success: false,
        error: "NO_API_KEY",
        fallback_tier: "MECHANICAL_20MA",
        regime_filter: fbRegime,
        message: ollamaAttempted
          ? `로컬 Ollama 연결 실패(${ollamaFallbackReason}) 및 Gemini API 키 미등록으로 BTC 20MA/60MA 기계적 Fallback이 적용되었습니다.`
          : "Gemini API 키가 등록되지 않았습니다. config/upbit_config.json 파일의 gemini_api_key 항목에 키를 입력하시거나 웹 화면에서 등록해주세요.",
        quota: await getGeminiQuotaStatus(),
      };
    }

    const quotaBefore = await getGeminiQuotaStatus();
    if (triggerType === "MANUAL" && quotaBefore.remaining_calls <= 0) {
      const fbRegime = await applyTier3MechanicalFallback({
        isPro: isProTarget,
        btcPrice,
        btcDaily20Ma,
        btc4h60Ma,
        label: isProTarget ? "Pro Quota Fallback" : "Flash Quota Fallback",
      });
      notifyGeminiQuotaExceeded({
        source: isProTarget ? "AI 시장 분석 (Pro)" : "AI 시장 분석 (Flash)",
        triggerType,
        fallbackTier: "MECHANICAL_20MA",
        reason: "일일 무료 API 호출 한도 소진 (DAILY_QUOTA_EXCEEDED)",
      });
      return {
        success: false,
        error: "DAILY_QUOTA_EXCEEDED",
        fallback_tier: "MECHANICAL_20MA",
        regime_filter: fbRegime,
        message: "금일 무료 api 호출 한도에 도달했습니다. 내일 다시 시도해주세요",
        quota: quotaBefore,
      };
    }

    const candidateModels = getDualAiCandidateModels(isProTarget, options?.preferredModel);
    const geminiRes = await callGeminiGenerateWithBackoff({
      apiKey,
      candidateModels,
      prompt,
      temperature: 0.25,
      timeoutMs: 55000,
      backoffDelaysMs: options?.backoffDelaysMs || [1000, 2000, 4000],
      logTag: "Gemini API",
    });

    if (!geminiRes.analysisText) {
      // 3순위: BTC 일봉 20MA / 4시간 60MA 기반 기계적 Fallback 적용
      const fbRegime = await applyTier3MechanicalFallback({
        isPro: isProTarget,
        btcPrice,
        btcDaily20Ma,
        btc4h60Ma,
        label: isProTarget ? "Pro Fallback" : "Flash Fallback",
      });

      if (geminiRes.quota429Count > 0) {
        notifyGeminiQuotaExceeded({
          source: isProTarget ? "AI 시장 분석 (Pro)" : "AI 시장 분석 (Flash)",
          triggerType,
          fallbackTier: "MECHANICAL_20MA",
          reason: geminiRes.lastErrorMsg || "Gemini API 429 Quota Exceeded",
        });
      }

      if (geminiRes.allQuota429) {
        const waitMinutes = Math.max(1, Math.ceil((geminiRes.retryAt-Date.now())/60000));
        return {
          success: false,
          error: "MODEL_COOLDOWN",
          fallback_tier: "MECHANICAL_20MA",
          regime_filter: fbRegime,
          message: `Gemini 요청이 일시 제한되었습니다. 약 ${waitMinutes}분 후 다시 시도할 수 있습니다.`,
          quota: await getGeminiQuotaStatus(),
        };
      }
      return {
        success: false,
        error: "API_CALL_FAILED",
        fallback_tier: "MECHANICAL_20MA",
        regime_filter: fbRegime,
        message: `Gemini API 호출 실패 (BTC 20MA 기계적 Fallback 적용): ${geminiRes.lastErrorMsg || "응답 텍스트를 생성하지 못했습니다."}`,
        quota: await getGeminiQuotaStatus(),
      };
    }

    const { cleanText, structured } = extractStructuredRegimeFromLlmText(geminiRes.analysisText);
    const briefingMarkdown = cleanText || geminiRes.analysisText;

    const saved = await persistMarketBriefingAndUpdateRegime({
      routed: ollamaAttempted,
      db,
      provider: "gemini",
      model: geminiRes.chosenModel,
      isProTarget,
      btcPrice,
      btcDaily20Ma,
      btc4h60Ma,
      isHoldCash,
      regimeReason,
      analysisText: geminiRes.analysisText,
      briefingMarkdown,
      decision: structured,
      nowStr,
      triggerType,
      slotKey,
      consumeQuota: true,
    });

    return {
      success: true,
      provider: "gemini",
      fallback_used: ollamaAttempted,
      trigger_type: triggerType,
      quota: saved.updatedQuota,
      regime_filter: saved.updatedRegime,
      briefing: {
        id: saved.briefingId,
        provider: "gemini",
        model: geminiRes.chosenModel,
        btc_price: btcPrice,
        btc_daily_20ma: btcDaily20Ma,
        btc_4h_60ma: btc4h60Ma,
        regime_status: saved.regimeStatus,
        briefing_text: briefingMarkdown,
        created_at: nowStr,
        trigger_type: triggerType,
      },
    };
  }

  /**
   * [Antigravity-Doc] 대시보드 수동 AI 시황 분석용 SSE(Server-Sent Events) 스트리밍 핸들러.
   * 1순위로 로컬 Ollama 결과를 타이프라이터 청크로 스트리밍하고, 실패 시 2순위 Gemini SSE 스트림으로 전환한다.
   * @param {http.IncomingMessage} req
   * @param {http.ServerResponse} res
   */
  async function generateAiMarketAnalysisStream(req, res) {
    const db = getDb();
    const nowStr = nowKSTString();
    const ollamaCfg = await getOllamaRuntimeConfig();

    // 1순위: 로컬 Ollama(qwen3-news) 호출 후 SSE 타이프라이터 청크 스트리밍
    let ollamaAttempted = false;
    let ollamaFallbackReason = "";
    if (ollamaCfg.enabled) {
      ollamaAttempted = true;
      try {
        const [recentNews, ollamaCtxPack] = await Promise.all([
          getRecentNewsForAiAnalysis(db, 12),
          fetchLiveMarketContextForOllama(db),
        ]);

        const ollamaRes = await callLocalOllamaCoinNewsAnalyzer(
          recentNews,
          ollamaCtxPack.marketContext,
          ollamaCtxPack.activeBots,
          {
            baseUrl: ollamaCfg.baseUrl,
            model: ollamaCfg.model,
            timeoutMs: ollamaCfg.timeoutMs,
          }
        );

        const btcPrice = Number(ollamaCtxPack.marketContext.btcPrice || 0);
        const btcDaily20Ma = Number(ollamaCtxPack.marketContext.btcDaily20Ma || 0);
        const btc4h60Ma = Number(ollamaCtxPack.marketContext.btc4h60Ma || 0);
        const briefingMarkdown = buildOllamaMarketBriefingMarkdown(
          ollamaRes,
          ollamaCtxPack.marketContext,
          ollamaCtxPack.activeBots
        );

        const saved = await persistMarketBriefingAndUpdateRegime({
          db,
          provider: "ollama",
          model: ollamaRes.model,
          isProTarget: false,
          btcPrice,
          btcDaily20Ma,
          btc4h60Ma,
          isHoldCash: ollamaRes.recommended_action === "HALT_NEW_BUYS" || ollamaRes.recommended_action === "EMERGENCY_CLOSE_ALL",
          regimeReason: ollamaRes.reason,
          analysisText: briefingMarkdown,
          briefingMarkdown,
          decision: ollamaRes,
          nowStr,
          triggerType: "MANUAL",
          slotKey: null,
          consumeQuota: false,
        });

        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          ...(res.__corsHeaders || {}),
        });

        res.write(
          `data: ${JSON.stringify({
            type: "meta",
            btc_price: btcPrice,
            btc_daily_20ma: btcDaily20Ma,
            btc_4h_60ma: btc4h60Ma,
            regime_status: saved.regimeStatus,
            provider: "ollama",
            model: ollamaRes.model,
            engine: "ollama",
            created_at: nowStr,
            trigger_type: "MANUAL",
            regime_filter: saved.updatedRegime,
            quota: saved.updatedQuota,
          })}\n\n`
        );

        await streamTextAsSseChunks(res, req, briefingMarkdown, 12, 4);

        res.write(
          `data: ${JSON.stringify({
            type: "done",
            id: saved.briefingId,
            provider: "ollama",
            model: ollamaRes.model,
            engine: "ollama",
            full_text: briefingMarkdown,
            created_at: nowStr,
            trigger_type: "MANUAL",
            regime_filter: saved.updatedRegime,
            quota: saved.updatedQuota,
          })}\n\n`
        );
        res.end();
        return;
      } catch (ollamaErr) {
        ollamaFallbackReason = ollamaErr.message;
        console.warn(`[OllamaFallback] 로컬 맥북 Ollama 연결 실패 (${ollamaErr.message}) -> Gemini Flash 백업 엔진 전환`);
      }
    }

    // 2순위: Gemini Flash 스트리밍 백업 엔진
    const ctx = await buildDualAiMarketPromptContext({ isProTarget: false });
    const { btcPrice, btcDaily20Ma, btc4h60Ma, isHoldCash, regimeReason, prompt } = ctx;
    const apiKey = await getGeminiApiKey();

    if (!apiKey) {
      const fbRegime = await applyTier3MechanicalFallback({
        isPro: false,
        btcPrice,
        btcDaily20Ma,
        btc4h60Ma,
        label: "Stream Fallback",
      });
      return sendJson(res, 400, {
        success: false,
        error: "NO_API_KEY",
        fallback_tier: "MECHANICAL_20MA",
        regime_filter: fbRegime,
        message: ollamaAttempted
          ? `로컬 Ollama 연결 실패(${ollamaFallbackReason}) 및 Gemini API 키 미등록으로 BTC 20MA 기계적 Fallback이 적용되었습니다.`
          : "Gemini API 키가 등록되지 않았습니다. config/upbit_config.json 파일의 gemini_api_key 항목에 키를 입력하시거나 웹 화면에서 등록해주세요.",
        quota: await getGeminiQuotaStatus(),
      });
    }

    const quotaBefore = await getGeminiQuotaStatus();
    if (quotaBefore.remaining_calls <= 0) {
      const fbRegime = await applyTier3MechanicalFallback({
        isPro: false,
        btcPrice,
        btcDaily20Ma,
        btc4h60Ma,
        label: "Stream Quota Fallback",
      });
      notifyGeminiQuotaExceeded({
        source: "AI 시장 분석 스트리밍",
        triggerType: "MANUAL",
        fallbackTier: "MECHANICAL_20MA",
        reason: "일일 무료 API 호출 한도 소진 (DAILY_QUOTA_EXCEEDED)",
      });
      return sendJson(res, 429, {
        success: false,
        error: "DAILY_QUOTA_EXCEEDED",
        fallback_tier: "MECHANICAL_20MA",
        regime_filter: fbRegime,
        message: "금일 무료 api 호출 한도에 도달했습니다. 내일 다시 시도해주세요",
        quota: quotaBefore,
      });
    }

    const candidateModels = getDualAiCandidateModels(false);
    const streamRes = await callGeminiStreamWithBackoff({
      apiKey,
      candidateModels,
      prompt,
      temperature: 0.25,
      timeoutMs: 30000,
      logTag: "Gemini Stream",
    });

    if (!streamRes.geminiResp) {
      const fbRegime = await applyTier3MechanicalFallback({
        isPro: false,
        btcPrice,
        btcDaily20Ma,
        btc4h60Ma,
        label: "Stream Fallback",
      });

      if (streamRes.quota429Count > 0) {
        notifyGeminiQuotaExceeded({
          source: "AI 시장 분석 스트리밍",
          triggerType: "MANUAL",
          fallbackTier: "MECHANICAL_20MA",
          reason: "Gemini API 429 Quota Exceeded (스트리밍 호출 한도 초과)",
        });
      }

      if (streamRes.allQuota429) {
        const waitMinutes = Math.max(1, Math.ceil((streamRes.retryAt-Date.now())/60000));
        return sendJson(res, 429, {
          success: false,
          error: "MODEL_COOLDOWN",
          fallback_tier: "MECHANICAL_20MA",
          regime_filter: fbRegime,
          message: `Gemini 요청이 일시 제한되었습니다. 약 ${waitMinutes}분 후 다시 시도할 수 있습니다.`,
          quota: await getGeminiQuotaStatus(),
        });
      }
      return sendJson(res, 502, {
        success: false,
        error: "API_CALL_FAILED",
        fallback_tier: "MECHANICAL_20MA",
        regime_filter: fbRegime,
        message: "사용 가능한 Gemini 스트리밍 모델 연결에 실패하여 BTC 20MA 기계적 Fallback이 적용되었습니다.",
        quota: await getGeminiQuotaStatus(),
      });
    }

    await db
      .prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('ai_briefing_last_trigger_type', 'MANUAL', ?)")
      .run(nowStr);
    const updatedQuota = await consumeGeminiQuota("MANUAL");

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      ...(res.__corsHeaders || {}),
    });

    let regimeRow = null;
    try {
      const rawRegimeRow = await db.prepare("SELECT * FROM market_regime_filter WHERE id = 1").get();
      regimeRow = enrichRegimeFilterRow(rawRegimeRow, await loadDualAiModelMeta(db));
    } catch {}

    res.write(
      `data: ${JSON.stringify({
        type: "meta",
        btc_price: btcPrice,
        btc_daily_20ma: btcDaily20Ma,
        btc_4h_60ma: btc4h60Ma,
        regime_status: isHoldCash ? "HOLD_CASH" : "NORMAL",
        provider: "gemini",
        model: streamRes.chosenModel,
        engine: "dual",
        fallback_used: ollamaAttempted,
        created_at: nowStr,
        trigger_type: "MANUAL",
        regime_filter: regimeRow,
        quota: updatedQuota,
      })}\n\n`
    );

    try {
      const fullText = await consumeGeminiSseBody(streamRes.geminiResp, res);
      const { cleanText, structured } = extractStructuredRegimeFromLlmText(fullText);
      const briefingMarkdown = cleanText || fullText;

      const saved = await persistMarketBriefingAndUpdateRegime({
        routed: ollamaAttempted,
        db,
        provider: "gemini",
        model: streamRes.chosenModel,
        isProTarget: false,
        btcPrice,
        btcDaily20Ma,
        btc4h60Ma,
        isHoldCash,
        regimeReason,
        analysisText: fullText,
        briefingMarkdown,
        decision: structured,
        nowStr,
        triggerType: "MANUAL",
        slotKey: null,
        consumeQuota: false,
      });

      res.write(
        `data: ${JSON.stringify({
          type: "done",
          id: saved.briefingId,
          provider: "gemini",
          model: streamRes.chosenModel,
          engine: "dual",
          fallback_used: ollamaAttempted,
          full_text: briefingMarkdown,
          created_at: nowStr,
          trigger_type: "MANUAL",
          regime_filter: saved.updatedRegime || regimeRow,
          quota: updatedQuota,
        })}\n\n`
      );
      res.end();
    } catch (streamErr) {
      console.error("Error during streaming Gemini response:", streamErr);
      res.write(`data: ${JSON.stringify({ type: "error", message: streamErr.message, quota: updatedQuota })}\n\n`);
      res.end();
    }
  }

  /**
   * [Antigravity-Doc] 최근 수집 뉴스 상위 25건, 감성 통계(호재/악재/중립), 주요 코인 시세를 조합해 AI 뉴스 분석 프롬프트를 생성한다.
   * @param {object} db
   * @param {object} [options={}]
   * @returns {Promise<{topNews:Array, totalNews:number, bullCount:number, bearCount:number, neutCount:number, nowStr:string, prompt:string}>}
   */
  async function buildNewsAnalysisPromptAndStats(db, options = {}) {
    const [topNews, stats, tickerSummary] = await Promise.all([
      getRecentNewsForAiAnalysis(db, 25),
      getNewsSentimentStats(db),
      fetchUpbitTickersSummary(["KRW-BTC", "KRW-ETH", "KRW-SOL", "KRW-XRP"], options),
    ]);

    const { totalNews, bullCount, bearCount, neutCount } = stats;
    const newsSummaryList = topNews
      .map(
        (n, i) =>
          `${i + 1}. [${n.sentiment}] ${n.title} (출처: ${n.source}, 일시: ${n.published_at})${
            n.keywords ? ` [태그: ${n.keywords}]` : ""
          }`
      )
      .join("\n");

    const nowStr = nowKSTString();
    const prompt = `당신은 대한민국 최고 수준의 가상자산 퀀트 투자 시스템 'Upbit AutoCoinTrade'의 수석 AI 뉴스 & 센티먼트 애널리스트입니다.
  아래는 ${nowStr} 기준, 시스템이 국내외 주요 암호화폐 언론사(Google News, TokenPost 등)로부터 실시간 수집한 최신 뉴스 및 시장 통계 데이터입니다.

  ### [실시간 수집 뉴스 데이터 및 시장 통계]
  1. 뉴스 감성 통계:
  - 총 수집 뉴스: ${totalNews}건
  - 호재(상승) 감성: ${bullCount}건 (${totalNews > 0 ? ((bullCount / totalNews) * 100).toFixed(1) : 0}%)
  - 악재(하락) 감성: ${bearCount}건 (${totalNews > 0 ? ((bearCount / totalNews) * 100).toFixed(1) : 0}%)
  - 중립(시황) 감성: ${neutCount}건 (${totalNews > 0 ? ((neutCount / totalNews) * 100).toFixed(1) : 0}%)

  2. 주요 코인 실시간 시세:
  ${tickerSummary.tickerLines || "- 시세 수신 중"}

  3. 최근 주요 뉴스 헤드라인 (상위 25건):
  ${newsSummaryList}

  ---

  ### [작성 요청 가이드라인]
  위 수집된 실시간 뉴스와 감성 데이터를 정밀 분석하여, 투자자가 현재 시장의 핵심 쟁점과 향후 가격 방향성을 한눈에 파악할 수 있도록 마크다운(Markdown) 서식으로 다음 3개 섹션을 명확하고 전문적으로 작성해주세요:

  ## 1. 📰 실시간 뉴스 핵심 쟁점 및 센티먼트 종합 진단
  - 현재 수집된 뉴스에서 가장 지배적인 이슈(예: 특정 거래소 이슈, 규제/정책, ETF 동향 등)를 명확히 짚어주세요.
  - 호재와 악재의 비중 및 시장 참여자들의 심리(탐욕 vs 공포) 상태를 분석해주세요.

  ## 2. ⚖️ 시장 충격도 & 단기 시황 전망
  - 수집된 뉴스가 비트코인(BTC) 및 메이저 알트코인에 미치는 실제 파급력(일시적 노이즈 vs 중장기 추세 영향)을 진단해주세요.
  - 단기적으로 주목해야 할 지지선 및 변동성 확대 가능성을 제시해주세요.

  ## 3. 🎯 퀀트 트레이딩 봇 운용 및 리스크 관리 전략
  - 현재와 같은 뉴스 환경에서 3개 자동매매 봇(변동성 돌파, 듀얼 모멘텀, 볼린저 역추세)이 어떤 포지션을 취해야 하는지 구체적인 가이드를 제공해주세요.
  - 무리한 추격 매수를 자제하고 리스크를 방어해야 하는 이유와 실전 투자 조언을 전달해주세요.

  문장은 신뢰감 있고 가독성 높게, 적절한 불릿포인트와 이모지를 활용해주세요.`;

    return {
      topNews,
      totalNews,
      bullCount,
      bearCount,
      neutCount,
      nowStr,
      prompt,
    };
  }

  /**
   * [Antigravity-Doc] AI 뉴스 브리핑 결과를 `ai_news_briefings` 테이블에 저장하고 Web Push 완료 알림을 비동기 브로드캐스트한다.
   * @param {object} params
   * @returns {Promise<{briefingId:number, updatedQuota:object}>}
   */
  async function persistNewsBriefingAndNotify({
    db,
    provider,
    model,
    totalNews,
    bullCount,
    bearCount,
    neutCount,
    analysisText,
    nowStr,
    triggerType,
    slotKey,
    consumeQuota = false,
    pushType = "news_analysis_done",
  }) {
    const insertStmt = await db.prepare(`
      INSERT INTO ai_news_briefings (
        provider, model, news_count, bullish_count, bearish_count, neutral_count, briefing_text, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const info = await insertStmt.run(
      provider,
      model,
      totalNews,
      bullCount,
      bearCount,
      neutCount,
      analysisText,
      nowStr
    );

    await db
      .prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('ai_news_briefing_last_trigger_type', ?, ?)")
      .run(triggerType, nowStr);
    if (triggerType === "AUTO" && slotKey) {
      await db
        .prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('ai_news_briefing_last_auto_slot', ?, ?)")
        .run(slotKey, nowStr);
    }

    const updatedQuota = consumeQuota ? await consumeGeminiQuota(triggerType) : await getGeminiQuotaStatus();

    broadcastWebPushNotification({
      title: "AI 뉴스 분석 완료",
      body: "ai 분석이 완료되었습니다",
      data: {
        type: pushType,
        trigger_type: triggerType,
        briefing_id: info.lastInsertRowid,
        timestamp: Date.now(),
      },
    }).catch((pushErr) => {
      console.warn("[WebPush] Failed to broadcast news briefing push:", pushErr.message);
    });

    return {
      briefingId: info.lastInsertRowid,
      updatedQuota,
    };
  }

  /**
   * [Antigravity-Doc] 3-Tier 폴백 구조의 AI 뉴스 감성 분석 오케스트레이터(비스트리밍).
   * 동일 30분 슬롯의 시황 분석 Ollama 결과(`precomputedOllamaResult`)가 전달되면 중복 호출 없이 재사용한다.
   * @param {object} [options={}]
   * @returns {Promise<object>}
   */
  async function generateAiNewsAnalysis(options = {}) {
    const triggerType = options?.triggerType === "AUTO" ? "AUTO" : "MANUAL";
    const slotKey = options?.slotKey || null;
    const db = getDb();

    const { topNews, totalNews, bullCount, bearCount, neutCount, nowStr, prompt } =
      await buildNewsAnalysisPromptAndStats(db, options);

    const ollamaCfg = await getOllamaRuntimeConfig(options);
    const useLocalOllama = options?.useLocalOllama !== undefined ? Boolean(options.useLocalOllama) : ollamaCfg.enabled;

    // 1순위: 맥북 프로 로컬 Ollama(qwen3-news) 뉴스 감성 분석
    let ollamaAttempted = false;
    let ollamaFallbackReason = "";
    let cachedMarketCtx = null;

    if (useLocalOllama) {
      ollamaAttempted = true;
      try {
        const reusedOllamaRes = options?.precomputedOllamaResult || null;
        const ollamaCtxPack = reusedOllamaRes && options?.precomputedMarketContext
          ? { marketContext: options.precomputedMarketContext, activeBots: [] }
          : await fetchLiveMarketContextForOllama(db, null, options);
        cachedMarketCtx = ollamaCtxPack.marketContext;

        const ollamaRes = reusedOllamaRes || (await callLocalOllamaCoinNewsAnalyzer(
          topNews,
          ollamaCtxPack.marketContext,
          ollamaCtxPack.activeBots,
          {
            baseUrl: options?.ollamaBaseUrl || ollamaCfg.baseUrl,
            model: options?.ollamaModel || ollamaCfg.model,
            timeoutMs: options?.ollamaTimeoutMs || ollamaCfg.timeoutMs,
          }
        ));

        const btcPrice = Number(ollamaCtxPack.marketContext.btcPrice || 0);
        const btcDaily20Ma = Number(ollamaCtxPack.marketContext.btcDaily20Ma || 0);
        const btc4h60Ma = Number(ollamaCtxPack.marketContext.btc4h60Ma || 0);

        // 동일 30분 슬롯 시장 분석 결과를 재사용한 경우 직전에 이미 dual_ai_flash_state_json이 갱신되었으므로 중복 덮어쓰기 방지
        const updatedRegime = reusedOllamaRes
          ? (options?.precomputedRegimeFilter || (await db.prepare("SELECT * FROM market_regime_filter WHERE id = 1").get()))
          : await updateMarketRegimeFilterFromAnalysis({
              isPro: false,
              provider: "ollama",
              model: ollamaRes.model,
              btcPrice,
              btcDaily20Ma,
              btc4h60Ma,
              isHoldCash: ollamaRes.recommended_action === "HALT_NEW_BUYS" || ollamaRes.recommended_action === "EMERGENCY_CLOSE_ALL",
              regimeReason: ollamaRes.reason,
              decision: ollamaRes,
            });

        const newsMarkdown = buildOllamaNewsBriefingMarkdown(ollamaRes, {
          totalNews,
          bullCount,
          bearCount,
          neutCount,
          topNews,
          marketContext: ollamaCtxPack.marketContext,
        });

        const saved = await persistNewsBriefingAndNotify({
          db,
          provider: "ollama",
          model: ollamaRes.model,
          totalNews,
          bullCount,
          bearCount,
          neutCount,
          analysisText: newsMarkdown,
          nowStr,
          triggerType,
          slotKey,
          consumeQuota: false,
          pushType: "news_analysis_done",
        });

        return {
          success: true,
          provider: "ollama",
          fallback_used: false,
          trigger_type: triggerType,
          quota: saved.updatedQuota,
          ollama: await checkOllamaStatus(options),
          regime_filter: updatedRegime,
          briefing: {
            id: saved.briefingId,
            provider: "ollama",
            model: ollamaRes.model,
            news_count: totalNews,
            bullish_count: bullCount,
            bearish_count: bearCount,
            neutral_count: neutCount,
            briefing_text: newsMarkdown,
            created_at: nowStr,
            trigger_type: triggerType,
          },
        };
      } catch (ollamaErr) {
        ollamaFallbackReason = ollamaErr.message;
        console.warn(`[OllamaFallback] 로컬 맥북 Ollama 연결 실패 (${ollamaErr.message}) -> Gemini Flash 백업 엔진 전환`);
      }
    }

    // 2순위: Gemini Flash API 백업 엔진 (지수 백오프 1초, 2초, 4초 포함)
    const applyMechanicalNewsGuard = async (label) => {
      const ctxPack = cachedMarketCtx
        ? { marketContext: cachedMarketCtx }
        : await fetchLiveMarketContextForOllama(db, null, options).catch(() => ({ marketContext: {} }));
      return await applyTier3MechanicalFallback({
        isPro: false,
        btcPrice: Number(ctxPack.marketContext?.btcPrice || 0),
        btcDaily20Ma: Number(ctxPack.marketContext?.btcDaily20Ma || 0),
        btc4h60Ma: Number(ctxPack.marketContext?.btc4h60Ma || 0),
        label,
      });
    };

    const apiKey = await getGeminiApiKey();
    if (!apiKey) {
      const fbRegime = await applyMechanicalNewsGuard("News Flash Fallback");
      return {
        success: false,
        error: "NO_API_KEY",
        fallback_tier: "MECHANICAL_20MA",
        regime_filter: fbRegime,
        message: ollamaAttempted
          ? `로컬 Ollama 연결 실패(${ollamaFallbackReason}) 및 Gemini API 키 미등록으로 BTC 20MA 기계적 Fallback이 적용되었습니다.`
          : "Gemini API 키가 등록되지 않았습니다. 설정 화면에서 API 키를 등록해주세요.",
        quota: await getGeminiQuotaStatus(),
      };
    }

    const quotaBefore = await getGeminiQuotaStatus();
    if (triggerType === "MANUAL" && quotaBefore.remaining_calls <= 0) {
      const fbRegime = await applyMechanicalNewsGuard("News Quota Fallback");
      notifyGeminiQuotaExceeded({
        source: "AI 뉴스 분석",
        triggerType,
        fallbackTier: "MECHANICAL_20MA",
        reason: "일일 무료 API 호출 한도 소진 (DAILY_QUOTA_EXCEEDED)",
      });
      return {
        success: false,
        error: "DAILY_QUOTA_EXCEEDED",
        fallback_tier: "MECHANICAL_20MA",
        regime_filter: fbRegime,
        message: "금일 무료 api 호출 한도에 도달했습니다. 내일 다시 시도해주세요",
        quota: quotaBefore,
      };
    }

    const candidateModels = getDualAiCandidateModels(false);
    const geminiRes = await callGeminiGenerateWithBackoff({
      apiKey,
      candidateModels,
      prompt,
      temperature: 0.3,
      timeoutMs: 60000,
      backoffDelaysMs: options?.backoffDelaysMs || [1000, 2000, 4000],
      logTag: "Gemini News API",
    });

    if (!geminiRes.analysisText) {
      const fbRegime = await applyMechanicalNewsGuard("News API Fallback");
      if (geminiRes.quota429Count > 0) {
        notifyGeminiQuotaExceeded({
          source: "AI 뉴스 분석",
          triggerType,
          fallbackTier: "MECHANICAL_20MA",
          reason: geminiRes.lastErrorMsg || "Gemini API 429 Quota Exceeded",
        });
      }

      if (geminiRes.allQuota429) {
        const waitMinutes = Math.max(1, Math.ceil((geminiRes.retryAt-Date.now())/60000));
        return {
          success: false,
          error: "MODEL_COOLDOWN",
          fallback_tier: "MECHANICAL_20MA",
          regime_filter: fbRegime,
          message: `Gemini 요청이 일시 제한되었습니다. 약 ${waitMinutes}분 후 다시 시도할 수 있습니다.`,
          quota: await getGeminiQuotaStatus(),
        };
      }
      return {
        success: false,
        error: "API_CALL_FAILED",
        fallback_tier: "MECHANICAL_20MA",
        regime_filter: fbRegime,
        message: `Gemini 뉴스 AI 분석 실패 (BTC 20MA 기계적 Fallback 적용): ${geminiRes.lastErrorMsg || "응답 텍스트를 생성하지 못했습니다."}`,
        quota: await getGeminiQuotaStatus(),
      };
    }

    const saved = await persistNewsBriefingAndNotify({
      db,
      provider: "gemini",
      model: geminiRes.chosenModel,
      totalNews,
      bullCount,
      bearCount,
      neutCount,
      analysisText: geminiRes.analysisText,
      nowStr,
      triggerType,
      slotKey,
      consumeQuota: true,
      pushType: "news_analysis_done",
    });
    // 주의: Gemini 뉴스 요약은 구조화 JSON 장세 필터(dual_ai_flash_state_json)를 갱신하지 않으므로
    // dual_ai_flash_provider/model 메타만 별도로 덮어써 실제 상태와 표시 모델이 어긋나는 현상을 방지

    return {
      success: true,
      provider: "gemini",
      fallback_used: ollamaAttempted,
      trigger_type: triggerType,
      quota: saved.updatedQuota,
      briefing: {
        id: saved.briefingId,
        provider: "gemini",
        model: geminiRes.chosenModel,
        news_count: totalNews,
        bullish_count: bullCount,
        bearish_count: bearCount,
        neutral_count: neutCount,
        briefing_text: geminiRes.analysisText,
        created_at: nowStr,
        trigger_type: triggerType,
      },
    };
  }

  /**
   * [Antigravity-Doc] 대시보드 수동 AI 뉴스 분석용 SSE 스트리밍 핸들러(1순위 Ollama 청크 -> 2순위 Gemini SSE -> 3순위 기계적 폴백).
   * @param {http.IncomingMessage} req
   * @param {http.ServerResponse} res
   */
  async function generateAiNewsAnalysisStream(req, res) {
    const db = getDb();
    const { topNews, totalNews, bullCount, bearCount, neutCount, nowStr, prompt } =
      await buildNewsAnalysisPromptAndStats(db);

    const ollamaCfg = await getOllamaRuntimeConfig();

    // 1순위: 로컬 Ollama(qwen3-news) 호출 후 SSE 타이프라이터 청크 스트리밍
    let ollamaAttempted = false;
    let ollamaFallbackReason = "";
    let cachedMarketCtx = null;

    if (ollamaCfg.enabled) {
      ollamaAttempted = true;
      try {
        const ollamaCtxPack = await fetchLiveMarketContextForOllama(db);
        cachedMarketCtx = ollamaCtxPack.marketContext;

        const ollamaRes = await callLocalOllamaCoinNewsAnalyzer(
          topNews,
          ollamaCtxPack.marketContext,
          ollamaCtxPack.activeBots,
          {
            baseUrl: ollamaCfg.baseUrl,
            model: ollamaCfg.model,
            timeoutMs: ollamaCfg.timeoutMs,
          }
        );

        const updatedRegime = await updateMarketRegimeFilterFromAnalysis({
          isPro: false,
          provider: "ollama",
          model: ollamaRes.model,
          btcPrice: Number(ollamaCtxPack.marketContext.btcPrice || 0),
          btcDaily20Ma: Number(ollamaCtxPack.marketContext.btcDaily20Ma || 0),
          btc4h60Ma: Number(ollamaCtxPack.marketContext.btc4h60Ma || 0),
          isHoldCash: ollamaRes.recommended_action === "HALT_NEW_BUYS" || ollamaRes.recommended_action === "EMERGENCY_CLOSE_ALL",
          regimeReason: ollamaRes.reason,
          decision: ollamaRes,
        });

        const fullText = buildOllamaNewsBriefingMarkdown(ollamaRes, {
          totalNews,
          bullCount,
          bearCount,
          neutCount,
          topNews,
          marketContext: ollamaCtxPack.marketContext,
        });

        const saved = await persistNewsBriefingAndNotify({
          db,
          provider: "ollama",
          model: ollamaRes.model,
          totalNews,
          bullCount,
          bearCount,
          neutCount,
          analysisText: fullText,
          nowStr,
          triggerType: "MANUAL",
          slotKey: null,
          consumeQuota: false,
          pushType: "news_briefing",
        });

        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          ...(res.__corsHeaders || {}),
        });

        res.write(
          `data: ${JSON.stringify({
            type: "meta",
            provider: "ollama",
            model: ollamaRes.model,
            engine: "ollama",
            news_count: totalNews,
            bullish_count: bullCount,
            bearish_count: bearCount,
            neutral_count: neutCount,
            created_at: nowStr,
            trigger_type: "MANUAL",
            regime_filter: updatedRegime,
            quota: saved.updatedQuota,
          })}\n\n`
        );

        await streamTextAsSseChunks(res, req, fullText, 12, 4);

        res.write(
          `data: ${JSON.stringify({
            type: "done",
            id: saved.briefingId,
            provider: "ollama",
            model: ollamaRes.model,
            engine: "ollama",
            news_count: totalNews,
            bullish_count: bullCount,
            bearish_count: bearCount,
            neutral_count: neutCount,
            full_text: fullText,
            created_at: nowStr,
            trigger_type: "MANUAL",
            regime_filter: updatedRegime,
            quota: saved.updatedQuota,
          })}\n\n`
        );
        res.end();
        return;
      } catch (ollamaErr) {
        ollamaFallbackReason = ollamaErr.message;
        console.warn(`[OllamaFallback] 로컬 맥북 Ollama 연결 실패 (${ollamaErr.message}) -> Gemini Flash 백업 엔진 전환`);
      }
    }

    // 2순위: Gemini Flash 스트리밍 백업 엔진 (지수 백오프 1초, 2초, 4초 포함)
    const applyMechanicalNewsStreamGuard = async (label) => {
      const ctxPack = cachedMarketCtx
        ? { marketContext: cachedMarketCtx }
        : await fetchLiveMarketContextForOllama(db).catch(() => ({ marketContext: {} }));
      return await applyTier3MechanicalFallback({
        isPro: false,
        btcPrice: Number(ctxPack.marketContext?.btcPrice || 0),
        btcDaily20Ma: Number(ctxPack.marketContext?.btcDaily20Ma || 0),
        btc4h60Ma: Number(ctxPack.marketContext?.btc4h60Ma || 0),
        label,
      });
    };

    const apiKey = await getGeminiApiKey();
    if (!apiKey) {
      const fbRegime = await applyMechanicalNewsStreamGuard("News Stream Fallback");
      return sendJson(res, 400, {
        success: false,
        error: "NO_API_KEY",
        fallback_tier: "MECHANICAL_20MA",
        regime_filter: fbRegime,
        message: ollamaAttempted
          ? `로컬 Ollama 연결 실패(${ollamaFallbackReason}) 및 Gemini API 키 미등록으로 BTC 20MA 기계적 Fallback이 적용되었습니다.`
          : "Gemini API 키가 등록되지 않았습니다. 설정 화면에서 API 키를 등록해주세요.",
        quota: await getGeminiQuotaStatus(),
      });
    }

    const quotaBefore = await getGeminiQuotaStatus();
    if (quotaBefore.remaining_calls <= 0) {
      const fbRegime = await applyMechanicalNewsStreamGuard("News Stream Quota Fallback");
      notifyGeminiQuotaExceeded({
        source: "AI 뉴스 분석 스트리밍",
        triggerType: "MANUAL",
        fallbackTier: "MECHANICAL_20MA",
        reason: "일일 무료 API 호출 한도 소진 (DAILY_QUOTA_EXCEEDED)",
      });
      return sendJson(res, 429, {
        success: false,
        error: "DAILY_QUOTA_EXCEEDED",
        fallback_tier: "MECHANICAL_20MA",
        regime_filter: fbRegime,
        message: "금일 무료 api 호출 한도에 도달했습니다. 내일 다시 시도해주세요",
        quota: quotaBefore,
      });
    }

    const candidateModels = getDualAiCandidateModels(false);
    const streamRes = await callGeminiStreamWithBackoff({
      apiKey,
      candidateModels,
      prompt,
      temperature: 0.3,
      timeoutMs: 60000,
      logTag: "Gemini News Stream",
    });

    if (!streamRes.geminiResp) {
      const fbRegime = await applyMechanicalNewsStreamGuard("News Stream API Fallback");
      if (streamRes.quota429Count > 0) {
        notifyGeminiQuotaExceeded({
          source: "AI 뉴스 분석 스트리밍",
          triggerType: "MANUAL",
          fallbackTier: "MECHANICAL_20MA",
          reason: "Gemini API 429 Quota Exceeded (스트리밍 호출 한도 초과)",
        });
      }

      if (streamRes.allQuota429) {
        const waitMinutes = Math.max(1, Math.ceil((streamRes.retryAt-Date.now())/60000));
        return sendJson(res, 429, {
          success: false,
          error: "MODEL_COOLDOWN",
          fallback_tier: "MECHANICAL_20MA",
          regime_filter: fbRegime,
          message: `Gemini 요청이 일시 제한되었습니다. 약 ${waitMinutes}분 후 다시 시도할 수 있습니다.`,
          quota: await getGeminiQuotaStatus(),
        });
      }
      return sendJson(res, 502, {
        success: false,
        error: "API_CALL_FAILED",
        fallback_tier: "MECHANICAL_20MA",
        regime_filter: fbRegime,
        message: "사용 가능한 Gemini 스트리밍 모델 연결에 실패하여 BTC 20MA 기계적 Fallback이 적용되었습니다.",
        quota: await getGeminiQuotaStatus(),
      });
    }

    await db
      .prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('ai_news_briefing_last_trigger_type', 'MANUAL', ?)")
      .run(nowStr);
    const updatedQuota = await consumeGeminiQuota("MANUAL");

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      ...(res.__corsHeaders || {}),
    });

    res.write(
      `data: ${JSON.stringify({
        type: "meta",
        provider: "gemini",
        model: streamRes.chosenModel,
        engine: "dual",
        fallback_used: ollamaAttempted,
        news_count: totalNews,
        bullish_count: bullCount,
        bearish_count: bearCount,
        neutral_count: neutCount,
        created_at: nowStr,
        trigger_type: "MANUAL",
        quota: updatedQuota,
      })}\n\n`
    );

    try {
      const fullText = await consumeGeminiSseBody(streamRes.geminiResp, res);
      const saved = await persistNewsBriefingAndNotify({
        db,
        provider: "gemini",
        model: streamRes.chosenModel,
        totalNews,
        bullCount,
        bearCount,
        neutCount,
        analysisText: fullText,
        nowStr,
        triggerType: "MANUAL",
        slotKey: null,
        consumeQuota: false,
        pushType: "news_briefing",
      });
      // 주의: Gemini 스트리밍 뉴스 요약은 장세 필터 상태를 갱신하지 않으므로 dual_ai_flash_provider/model 메타를 임의 덮어쓰지 않음

      res.write(
        `data: ${JSON.stringify({
          type: "done",
          id: saved.briefingId,
          provider: "gemini",
          model: streamRes.chosenModel,
          engine: "dual",
          fallback_used: ollamaAttempted,
          news_count: totalNews,
          bullish_count: bullCount,
          bearish_count: bearCount,
          neutral_count: neutCount,
          full_text: fullText,
          created_at: nowStr,
          trigger_type: "MANUAL",
          quota: updatedQuota,
        })}\n\n`
      );
      res.end();
    } catch (streamErr) {
      console.error("Error during streaming Gemini news response:", streamErr);
      res.write(`data: ${JSON.stringify({ type: "error", message: streamErr.message, quota: updatedQuota })}\n\n`);
      res.end();
    }
  }

  /**
   * [Antigravity-Doc] 가상거래 아레나 원장(`paper_trades`, `paper_bot_positions`)을 초기화하고(PostgreSQL 연동 시 원격도 동기 삭제),
   * 100ms 후 새 아레나 사이클을 즉시 1회 트리거한다.
   * @param {object} db
   * @returns {Promise<{success:boolean, message:string, leaderboard:Array}>}
   */
  async function resetPaperArenaAndNotify(db) {
    await resetArena(db);
    if (pgSyncManager.isConnected && pgSyncManager.pool) {
      try {
        await pgSyncManager.pool.query("DELETE FROM paper_trades; DELETE FROM paper_bot_positions;");
      } catch {}
    }
    setTimeout(async () => {
      try {
        await runAlwaysOnPaperArenaCycle();
      } catch {}
    }, 100);
    return {
      success: true,
      message: "가상거래 전용 원장(paper_trades)과 10대 알고리즘 가상 경쟁이 성공적으로 초기화되었습니다.",
      leaderboard: await getArenaLeaderboard(db),
    };
  }


  return {
    callGeminiGenerateWithBackoff,
    callGeminiStreamWithBackoff,
    getGeminiQuotaStatus,
    getLatestAiBriefing,
    getLatestAiNewsBriefing,
    updateMarketRegimeFilterFromAnalysis,
    buildDualAiMarketPromptContext,
    getDualAiCandidateModels,
    callLocalOllamaCoinNewsAnalyzer,
    notifyGeminiQuotaExceeded,
    generateAiMarketAnalysis,
    generateAiMarketAnalysisStream,
    generateAiNewsAnalysis,
    generateAiNewsAnalysisStream,
    resetPaperArenaAndNotify,
  };
}
