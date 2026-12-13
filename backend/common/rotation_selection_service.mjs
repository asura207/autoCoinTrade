/**
 * [Antigravity-Doc] backend/common/rotation_selection_service.mjs
 * DB 쓰기 뮤텍스(withDbWriteLock), 실전 봇 선택/포지션 승계(applyLiveBotsSelection),
 * LLM 주간 봇 선정, 주간 전략군별 TOP 1 자동 로테이션 & Graceful Drain 엔진 통합 모듈.
 */
import {
  STRATEGY_GROUP_ORDER,
  STRATEGY_GROUP_META,
  ALLOCATION_MODE_WEIGHTS,
  MIN_LIVE_ORDER_SAFE_KRW,
  DEFAULT_CAPITAL_TIER_1_MAX,
  DEFAULT_CAPITAL_TIER_2_MAX,
  DEFAULT_MAX_DEPLOY_RATIO,
  isEquityTierAllocationMode,
  resolveTotalEquityAndSingle90Cap,
  getCapitalTierSummary,
  assertGlobal90CapInvariant,
  computeRotationAllocationsWith90Cap,
  normalizeBotId,
  getBotStrategyMeta,
  evaluateWeeklyStrategyChampions,
  getArenaLeaderboard,
} from "./algo_lab_service.mjs";
import { kst } from "./strategy_risk.mjs";
import { dispatchMultiChannelNotification } from "./notification_hub.mjs";

export function createRotationSelectionService(deps) {
  const {
    nowKSTString,
    getKstCalendarParts,
    computeNextRotationKstString,
    syncBotAccountsFromBots,
    todayDateString,
    getDb,
    broadcastWebPushNotification,
    getSetting,
    beginWriteTx,
    commitWriteTx,
    rollbackWriteTx,
    getBots,
    recalculateAndApplyBotAllocations,
    fetchUpbitAccountBalance,
    getGeminiApiKey,
    getUpbitTickersCache,
    fetchUpbitTickersMap,
    checkMarketRegimeFilter,
    executeBotSellOrder,
    getIsCapitalRebalancing = () => false,
    setIsCapitalRebalancing = () => {},
  } = deps;
  const upbitTickersCache = {
    get(k) {
      return getUpbitTickersCache()?.get?.(k);
    },
    get data() {
      return getUpbitTickersCache()?.data;
    },
  };

  // ============================================================================
  // [실전 담당 봇(1~3개) 동적 투자금 배분 및 미매도 포지션 안전 승계 함수]
  // ============================================================================
  // [Antigravity-Doc] 프로세스 내 DB 복합 쓰기 직렬화 뮤텍스(Promise 체인 기반 FIFO 큐)
  // 자본 재계산, 실전 봇 교체, 주간 로테이션, 매도 정산 등 다중 테이블 트랜잭션 간 경쟁 조건을 차단한다.
  let dbWriteMutex = Promise.resolve();

  /**
   * [Antigravity-Doc] 전달된 비동기 콜백 `fn`을 전역 `dbWriteMutex` 락 안에서 배타적으로 실행한다.
   * 주의: 외부 HTTP(업비트/LLM) 호출은 락 획득 전에 선행 수행해 락 점유 시간을 최소화해야 한다.
   * @template T
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async function withDbWriteLock(fn) {
    const prevLock = dbWriteMutex;
    let releaseLock;
    dbWriteMutex = new Promise((res) => {
      releaseLock = res;
    });
    await prevLock;
    try {
      return await fn();
    } finally {
      releaseLock();
    }
  }

  /**
   * [Antigravity-Doc] 실전 담당 봇(1~3개) 선택 및 비율 배분을 안전하게 적용한다.
   * 업비트 계좌 조회를 락 외부에서 선행 수행한 뒤 `withDbWriteLock` 내에서 `_applyLiveBotsSelectionUnsafe`를 호출한다.
   * @param {Array<{bot_id:string, allocation_ratio:number}>} selected 선택된 실전 봇 및 비율(합계 1.0)
   * @param {Array<{from_bot_id:string, to_bot_id:string}>} [handoverMap=[]] 명시적 포지션 이관 매핑 (미지정 시 Graceful Drain)
   * @param {number|null} [forcedCapital=null] 강제 지정 운용 자본(KRW)
   * @param {object} [options={}]
   * @returns {Promise<object>}
   */
  async function applyLiveBotsSelection(selected, handoverMap = [], forcedCapital = null, options = {}) {
    // 외부 네트워크 조회(업비트 실계좌)는 DB 쓰기 락 밖에서 선행 수행하여 TOCTOU 및 락 홀딩 지연 방지
    let preloadedAccountInfo = null;
    if (!(Number(forcedCapital) > 0) && !options?.skipLiveAccountSync) {
      try {
        preloadedAccountInfo = await fetchUpbitAccountBalance();
      } catch {}
    }
    return await withDbWriteLock(() =>
      _applyLiveBotsSelectionUnsafe(selected, handoverMap, forcedCapital, {
        ...options,
        preloadedAccountInfo,
      })
    );
  }

  /**
   * [Antigravity-Doc] `withDbWriteLock` 내부 전용 실전 봇 선택·배분·드레인(Drain)/이관(Handover) 트랜잭션 구현체.
   * 탈락 봇의 미청산 포지션은 기본 강제 청산 없이 `DRAINING` 상태로 보호하며, 가용 원화만 신규 선출 봇에 재배분한다.
   * @param {Array} selected
   * @param {Array} [handoverMap=[]]
   * @param {number|null} [forcedCapital=null]
   * @param {object} [options={}]
   * @returns {Promise<object>}
   */
  async function _applyLiveBotsSelectionUnsafe(selected, handoverMap = [], forcedCapital = null, options = {}) {
    const db = getDb();
    const allBots = await getBots("live");
    const ids = (selected || []).map((it) => normalizeBotId(String(it?.bot_id || "")));
    if (ids.length < 1 || ids.length > 3) {
      throw new Error(`실제 거래 담당 봇은 최소 1개 ~ 최대 3개까지 선택할 수 있습니다. (현재 ${ids.length}개)`);
    }
    if (new Set(ids).size !== ids.length) {
      throw new Error("중복 선택된 봇이 있습니다.");
    }
    const unknown = ids.filter((id) => !allBots.some((b) => b.bot_id === id));
    if (unknown.length > 0) {
      throw new Error(`존재하지 않는 봇입니다: ${unknown.join(", ")}`);
    }
    const evaluation = await evaluateWeeklyStrategyChampions(db);
    const blocked = ids.filter(id=>!evaluation.by_bot_id[id]?.live_eligible);
    if (blocked.length) throw new Error("실전 성과 기준 미달 · "+blocked.join(", "));
    const ratios = selected.map((it) => Number(it?.allocation_ratio));
    if (ratios.some((r) => !Number.isFinite(r) || r < 0 || r > 1)) {
      throw new Error("봇별 투자 비율(allocation_ratio)은 0 ~ 1 사이 값이어야 합니다.");
    }
    const ratioSum = Number(ratios.reduce((a, b) => a + b, 0).toFixed(4));
    if (Math.abs(ratioSum - 1.0) > 0.001) {
      throw new Error(`선택된 봇들의 투자 비율 합계는 정확히 100%(1.0)여야 합니다. (현재 ${(ratioSum * 100).toFixed(2)}%)`);
    }

    const existingTotalCashBefore = allBots.reduce((acc, b) => acc + Math.max(0, Math.floor(Number(b.virtual_krw || 0))), 0);
    const totalAllUsedBefore = allBots.reduce((acc, b) => acc + Math.max(0, Math.floor(Number(b.used_capital || 0))), 0);
    const poolFromCurrentBots = existingTotalCashBefore + totalAllUsedBefore;

    // 명시적 forcedCapital 우선 적용, 미지정 시 실제 Upbit 실계좌 90% -> 현재 DB 실전 풀 합산액 순으로 안전 산출
    let flooredTotal = 0;
    if (Number(forcedCapital) > 0) {
      flooredTotal = Math.floor(Number(forcedCapital));
    } else if (!options?.skipLiveAccountSync) {
      const accountInfo = options?.preloadedAccountInfo ?? (await fetchUpbitAccountBalance());
      if (accountInfo?.success) {
        const rawAsset = Number(accountInfo.total_asset_krw ?? accountInfo.krw_total ?? accountInfo.krw_balance ?? 0);
        flooredTotal = Math.floor(rawAsset * 0.9);
      }
    }
    if (!(flooredTotal > 0)) {
      const settingCap = Math.floor(Number(await getSetting("total_capital", "0")));
      flooredTotal = poolFromCurrentBots > 0 ? poolFromCurrentBots : settingCap;
    }
    if (!(flooredTotal > 0)) {
      throw new Error("업비트 실계좌 잔고를 확인할 수 없거나 잔고가 0원 이하입니다.");
    }

    const selectedIdSet = new Set(ids);
    const currentLiveBots = allBots.filter((b) => Number(b.is_selected_for_live) === 1);
    const previousBotsSnapshot = currentLiveBots.map((b) => ({
      bot_id: b.bot_id,
      nickname: b.nickname,
      name: b.name,
      ...getBotStrategyMeta(b.bot_id),
      allocation_ratio: Number(b.allocation_ratio || 0),
      allocated_capital: Math.floor(Number(b.allocated_capital || 0)),
      virtual_krw: Math.floor(Number(b.virtual_krw || 0)),
      used_capital: Math.floor(Number(b.used_capital || 0)),
      open_positions_count: (b.open_positions || []).length,
      is_running: Number(b.is_running || 0),
    }));
    const hadAnyPreviousLive = currentLiveBots.length > 0;
    const wasAnyPreviousRunning = currentLiveBots.some((b) => Number(b.is_running) === 1);
    const nextRunningFlag =
      options?.inheritRunningFromPrevious && hadAnyPreviousLive ? (wasAnyPreviousRunning ? 1 : 0) : 1;

    const removedBots = currentLiveBots.filter((b) => !selectedIdSet.has(b.bot_id));
    const addedIds = ids.filter((id) => !currentLiveBots.some((b) => b.bot_id === id));

    // 명시적 handoverMap이 전달된 경우에만 선택적으로 이관하고, 기본 동작은 보유 포지션 강제 청산/이관 없는 Graceful Drain 유지
    const handoverPairs = [];
    const usedFrom = new Set();
    const usedTo = new Set();
    if (Array.isArray(handoverMap) && handoverMap.length > 0) {
      for (const m of handoverMap) {
        const from = normalizeBotId(String(m?.from_bot_id || ""));
        const to = normalizeBotId(String(m?.to_bot_id || ""));
        const fromBot = removedBots.find((b) => b.bot_id === from);
        if (fromBot && addedIds.includes(to) && !usedFrom.has(from) && !usedTo.has(to)) {
          usedFrom.add(from);
          usedTo.add(to);
          handoverPairs.push({ from: fromBot, to });
        }
      }
    }

    const handedFromIds = new Set(handoverPairs.map((h) => h.from.bot_id));
    const inheritedByTo = {};
    for (const h of handoverPairs) inheritedByTo[h.to] = h.from;

    const drainingBots = allBots.filter(
      (b) => !selectedIdSet.has(b.bot_id) && !handedFromIds.has(b.bot_id) && (Number(b.used_capital || 0) > 0 || (b.open_positions || []).length > 0)
    );
    const drainingPositionsCount = drainingBots.reduce((acc, b) => acc + (b.open_positions || []).length, 0);
    const totalDrainingUsed = drainingBots.reduce((acc, b) => acc + Math.floor(Number(b.used_capital || 0)), 0);
    const reclaimedFromDroppedKrw = allBots
      .filter((b) => !selectedIdSet.has(b.bot_id))
      .reduce((acc, b) => acc + Math.max(0, Math.floor(Number(b.virtual_krw || 0))), 0);
    const retainedSelectedUsed = allBots
      .filter((b) => selectedIdSet.has(b.bot_id))
      .reduce((acc, b) => acc + Math.floor(Number(b.used_capital || 0)), 0)
      + handoverPairs.reduce((acc, h) => acc + Math.floor(Number(h.from.used_capital || 0)), 0);
    const availableForSelectedTotal = Math.max(0, flooredTotal - totalDrainingUsed);
    const totalTransferableKrw = Math.max(0, availableForSelectedTotal - retainedSelectedUsed);

    const selectedRatiosMap = Object.fromEntries(
      selected.map((it, idx) => [ids[idx], Number((Number(it.allocation_ratio) * 100).toFixed(4))])
    );

    const now = nowKSTString();
    let allocSummary = null;
    try {
      await beginWriteTx(db);
      for (const h of handoverPairs) {
        await db.prepare("UPDATE bot_positions SET bot_id = ? WHERE bot_id = ? AND status = 'OPEN'").run(h.to, h.from.bot_id);
        await db.prepare("UPDATE trades SET bot_id = ? WHERE bot_id = ? AND status = 'HOLDING'").run(h.to, h.from.bot_id);
      }
      // 선택 해제된 봇 중 미청산 오픈 포지션이 있는 봇은 Graceful Drain(신규 매수 차단 + 기존 포지션 고유 전략 청산 대기) 보존
      for (const b of allBots) {
        if (selectedIdSet.has(b.bot_id)) continue;
        const drainUsed = handedFromIds.has(b.bot_id) ? 0 : Math.floor(Number(b.used_capital || 0));
        const openCnt = handedFromIds.has(b.bot_id) ? 0 : (b.open_positions || []).length;
        const statusMsg =
          drainUsed > 0 || openCnt > 0
            ? `[🛡️ Graceful Drain] 실전 교체됨 · 미매도 포지션 ${openCnt}건(${drainUsed.toLocaleString("ko-KR")}원) 매도 감시 및 청산 시 활성 봇 자동 이관 대기`
            : "실전 미선택 대기 중";
        await db.prepare(`
          UPDATE bots
          SET is_selected_for_live = 0, is_running = 0, allocation_ratio = 0,
              allocated_capital = ?, virtual_krw = 0, last_status_msg = ?, updated_at = ?
          WHERE bot_id = ?
        `).run(drainUsed, statusMsg, now, b.bot_id);
      }
      for (const it of selected) {
        const botId = normalizeBotId(String(it?.bot_id || ""));
        const botRow = allBots.find((b) => b.bot_id === botId);
        const ratioPct = Number((Number(it.allocation_ratio) * 100).toFixed(2));
        const wasDrainingOrInactive = Number(botRow?.is_selected_for_live || 0) !== 1;
        const prevMsg = String(botRow?.last_status_msg || "");
        const hasDrainNotice = prevMsg.includes("Graceful Drain") || prevMsg.includes("포지션 보호");
        const openCnt = (botRow?.open_positions || []).length;
        const nextStatusMsg =
          wasDrainingOrInactive && (openCnt > 0 || hasDrainNotice)
            ? `[🔄 실전 복귀] 전략군 대표 봇 재선출 · 기존 포지션 ${openCnt}건 유지 및 정상 가동`
            : wasDrainingOrInactive
            ? "신규 실전 배정 완료 · 진입 시그널 대기 중"
            : prevMsg || "신규 실전 배정 완료 · 진입 시그널 대기 중";
        await db.prepare(`
          UPDATE bots
          SET is_selected_for_live = 1, is_running = ?, allocation_ratio = ?, last_status_msg = ?, updated_at = ?
          WHERE bot_id = ?
        `).run(nextRunningFlag, ratioPct, nextStatusMsg, now, botId);
      }

      // 동일 트랜잭션 내에서 워터필링 배분기로 draining 봇 자본 잠금 및 신규 선택 봇 자금 잔액을 1원 오차 없이 정밀 재분배
      allocSummary = await recalculateAndApplyBotAllocations(flooredTotal, selectedRatiosMap, "live", {
        rankPriorityMap: options?.rankPriorityMap,
        skipAccountSync: true,
      });

      const syncedTotalCap = Math.max(flooredTotal, Number(allocSummary?.totalAllocated || flooredTotal));
      await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('total_capital', ?, ?)").run(String(syncedTotalCap), now);
      await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('capital_configured', '1', ?)").run(now);
      await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('zero_balance_halted', '0', ?)").run(now);
      await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('zero_balance_reason', '', ?)").run(now);
      await syncBotAccountsFromBots(db);
      await commitWriteTx(db);
    } catch (err) {
      await rollbackWriteTx(db);
      throw new Error(`실전 봇 설정 저장 실패: ${err.message}`);
    }

    const liveBots = await getBots("live");
    const updatedSelected = liveBots.filter((b) => selectedIdSet.has(b.bot_id));
    const actualDistributedVirtual = updatedSelected.reduce((acc, b) => acc + Math.floor(Number(b.virtual_krw || 0)), 0);
    return {
      success: true,
      total_capital: flooredTotal,
      reclaimed_virtual_krw: reclaimedFromDroppedKrw,
      total_transferable_krw: totalTransferableKrw,
      actual_distributed_virtual_krw: actualDistributedVirtual,
      pooled_cash_before_krw: existingTotalCashBefore,
      remainder_dust_awarded: Number(allocSummary?.remainderDustAwarded || 0),
      total_available_pool_krw: availableForSelectedTotal,
      draining_positions_count: drainingPositionsCount,
      previous_bots: previousBotsSnapshot,
      handover: handoverPairs.map((h) => ({ from_bot_id: h.from.bot_id, to_bot_id: h.to })),
      draining_bots: drainingBots.map((b) => ({
        bot_id: b.bot_id,
        nickname: b.nickname,
        ...getBotStrategyMeta(b.bot_id),
        open_positions_count: (b.open_positions || []).length,
        used_capital: Math.floor(Number(b.used_capital || 0)),
      })),
      selected_bots: updatedSelected.map((b) => ({
        bot_id: b.bot_id,
        nickname: b.nickname,
        ...getBotStrategyMeta(b.bot_id),
        allocation_ratio: Number((Number(b.allocation_ratio || 0) / 100).toFixed(4)),
        allocation_ratio_pct: Number(Number(b.allocation_ratio || 0).toFixed(2)),
        allocated_capital: b.allocated_capital,
        virtual_krw: b.virtual_krw,
        is_running: Number(b.is_running || 0),
      })),
      bots: liveBots,
    };
  }

  // ============================================================================
  // [LLM 1주일 단위 실전 봇 1,2,3위 자동 평가 및 편성 엔진]
  // 기점: 매주 일요일 오전 09:00 (KST)
  // ============================================================================
  /**
   * [Antigravity-Doc] 매주 일요일 오전 09:00 KST 기점의 현재/차기 주간 슬롯 키와 잔여 일수를 계산한다.
   * @param {Date} [targetDate=new Date()]
   * @returns {{lastSundaySlot:string, nextSundaySlot:string, slotKey:string, daysRemaining:number, msRemaining:number}}
   */
  function getWeeklySundaySlotInfo(targetDate = new Date()) {
    const d = new Date(targetDate);
    const day = d.getDay(); // 0: Sun, 1: Mon, ..., 6: Sat
    const hour = d.getHours();

    // 매주 일요일 오전 9시(09:00:00)가 기점
    // 오늘이 일요일(day === 0)인데 아직 9시 이전이면, 현재 슬롯은 '지난주 일요일 09:00'임
    // 오늘이 월~토(day > 0)이면, 현재 슬롯은 '이번 주 지난 일요일 09:00'임
    let daysSinceSundaySlot = day;
    if (day === 0 && hour < 9) {
      daysSinceSundaySlot = 7;
    }

    const lastSundaySlot = new Date(d);
    lastSundaySlot.setDate(d.getDate() - daysSinceSundaySlot);
    lastSundaySlot.setHours(9, 0, 0, 0);

    // 차기 일요일 오전 9시 슬롯
    const nextSundaySlot = new Date(lastSundaySlot);
    nextSundaySlot.setDate(lastSundaySlot.getDate() + 7);

    const pad = (n) => String(n).padStart(2, "0");
    const fmt = (dt) =>
      `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
    const slotKey = `${lastSundaySlot.getFullYear()}-${pad(lastSundaySlot.getMonth() + 1)}-${pad(lastSundaySlot.getDate())}_09:00`;

    const msRemaining = Math.max(0, nextSundaySlot.getTime() - d.getTime());
    const daysRemaining = Math.max(0, Math.ceil(msRemaining / (24 * 3600 * 1000)));

    return {
      lastSundaySlot: fmt(lastSundaySlot),
      nextSundaySlot: fmt(nextSundaySlot),
      slotKey,
      daysRemaining,
      msRemaining,
    };
  }

  /**
   * [Antigravity-Doc] 최근 주간 LLM 봇 선정 결과와 차기 예정 실행 시각을 `system_settings`에서 조회한다.
   * @returns {Promise<object>}
   */
  async function getLlmWeeklyBotSelectionStatus() {
    const slotInfo = getWeeklySundaySlotInfo();
    const lastSlotKey = await getSetting("llm_weekly_bot_selection_last_slot", "");
    const lastRun = await getSetting("llm_weekly_bot_selection_last_run", "");
    const resultJson = await getSetting("llm_weekly_bot_selection_result", "null");
    let parsedResult = null;
    try {
      parsedResult = JSON.parse(resultJson);
      if (parsedResult) {
        parsedResult.schedule_rule = "매주 일요일 오전 09:00 KST";
        parsedResult.next_scheduled_run = slotInfo.nextSundaySlot;
        parsedResult.days_remaining = slotInfo.daysRemaining;
        parsedResult.slot_key = lastSlotKey || slotInfo.slotKey;
      }
    } catch {}

    return {
      success: true,
      has_selection: !!parsedResult,
      schedule_rule: "매주 일요일 오전 09:00 KST",
      current_slot: slotInfo.slotKey,
      last_slot: lastSlotKey || slotInfo.slotKey,
      last_run: lastRun || null,
      next_scheduled_run: slotInfo.nextSundaySlot,
      days_remaining: slotInfo.daysRemaining,
      selection: parsedResult || null,
    };
  }

  // [Antigravity-Doc] 주간 LLM 봇 선정 동시 실행 방지 플래그
  let isWeeklyBotSelectionRunning = false;
  /**
   * [Antigravity-Doc] 10대 아레나 모의투자 성적표와 현재 장세 필터를 바탕으로 Gemini(실패 시 퀀트 룰베이스 폴백)를 통해
   * 차주 실전 담당 봇(단일 100% 또는 상위 3봇)을 선정하고 `applyLiveBotsSelection`으로 자동 편성한다.
   * @param {boolean} [force=false] true 시 동일 주차 슬롯 캐시 무시하고 강제 재평가
   * @returns {Promise<object>}
   */
  async function runLlmWeeklyBotSelection(force = false) {
    if (isWeeklyBotSelectionRunning) {
      return { success: false, message: "AI 주간 봇 평가가 이미 실행 중입니다." };
    }
    isWeeklyBotSelectionRunning = true;
    try {
      const db = getDb();
      const nowStr = nowKSTString();
      const slotInfo = getWeeklySundaySlotInfo();

      const lastSlotKey = await getSetting("llm_weekly_bot_selection_last_slot", "");
      // force가 아니고 현재 슬롯(해당 주차 일요일 09:00)의 평가 결과가 이미 존재하면 캐시 반환
      if (!force && lastSlotKey === slotInfo.slotKey) {
        const cachedResultStr = await getSetting("llm_weekly_bot_selection_result", "null");
        try {
          const cached = JSON.parse(cachedResultStr);
          if (cached) return { success: true, cached: true, ...cached };
        } catch {}
      }

      console.log(`[LLM Weekly Bot Selection] 매주 일요일 09:00 기점 주간 봇 평가 시작 (슬롯: ${slotInfo.slotKey})...`);

      const arenaLeaderboard = await getArenaLeaderboard(db);
      const regimeFilter = await checkMarketRegimeFilter();
      const rotConfig = await getAutoRotationConfig(db);
      const isSingleBotMode = rotConfig.allocation_mode === "SINGLE_MARKET_FIT_100";
      const rotEvaluation = await evaluateWeeklyStrategyChampions(db, {
        minWeeklyTrades: rotConfig.min_weekly_trades,
        allocationMode: rotConfig.allocation_mode,
        marketRegime: {
          market_regime: regimeFilter.marketRegime,
          recommended_action: regimeFilter.finalAction,
          final_bot_overrides_json: JSON.stringify(regimeFilter.botOverrides || {}),
        },
      });
      const btcPrice = Number(regimeFilter.btcPrice || 0);
      const btcDaily20Ma = Number(regimeFilter.ma20Day || 0);
      const btc4h60Ma = Number(regimeFilter.ma60_4h || 0);
      const isBearish =
        regimeFilter.allowBuy === false ||
        regimeFilter.belowMa20Day === true ||
        regimeFilter.marketRegime === "BEAR" ||
        regimeFilter.marketRegime === "HIGH_VOLATILITY_SHOCK" ||
        regimeFilter.finalAction === "REDUCE_SIZE";

      const botSummary = arenaLeaderboard
        .map((b, idx) => {
          const evalBot = rotEvaluation?.by_bot_id?.[b.bot_id];
          const aiOverride = regimeFilter.botOverrides?.[b.bot_id] || "ALLOW";
          return (
            `${idx + 1}. [${b.bot_id}] ${b.nickname} (${b.name}) | 전략군: ${b.strategy_group || b.strategy_type} | AI필터: ${aiOverride}\n` +
            `   - 모의투자 누적손익: ${Number(b.cumulative_profit_krw || 0).toLocaleString("ko-KR")}원 (${b.profit_rate_pct}%)` +
            (evalBot ? ` | 최근 28일: ${evalBot.weekly_return_pct}% (${evalBot.weekly_trade_count}건, 평가점수 ${evalBot.rotation_score})\n` : "\n") +
            `   - 최대낙폭(MDD): ${b.mdd_pct}% | 승률: ${b.win_rate_pct}% (총 ${b.total_trades}전 ${b.win_trades}승 ${b.lose_trades}패)\n` +
            `   - 전략 상세: ${b.description}`
          );
        })
        .join("\n\n");

      const prompt = isSingleBotMode
        ? `당신은 대한민국 최고 수준의 암호화폐 퀀트 헤지펀드 수석 AI 포트폴리오 매니저입니다.
  현재 코인 시장 체제(비트코인 20일 이평선, 듀얼 AI 레짐, 변동성 등)와 10대 알고리즘 봇의 실시간 모의투자(Arena) 성적표를 심층 분석하여,
  1주일간 실전매매(Live Trading)를 100% 집중 운용할 **현재 시장 상황에 가장 적합한 단 1개의 최적 봇**만 엄정하게 선정하십시오.

  ### [실시간 시장 체제 지표]
  - 현재 시장 체제 / 액션: ${regimeFilter.marketRegime} / ${regimeFilter.finalAction}
  - 비트코인(BTC) 현재가: ${btcPrice ? btcPrice.toLocaleString("ko-KR") + "원" : "데이터 수신 중"}
  - 일봉 20일 이동평균선(20 MA): ${btcDaily20Ma ? Math.floor(btcDaily20Ma).toLocaleString("ko-KR") + "원" : "-"}
  - 4시간봉 60선: ${btc4h60Ma ? Math.floor(btc4h60Ma).toLocaleString("ko-KR") + "원" : "-"}
  - 시장 상태: ${isBearish ? "하락/약세장 (비트코인 20MA 하회 또는 방어 모드, 돌파형 BLOCK & 역추세·그리드·올라운더 최우선)" : regimeFilter.marketRegime === "BULL" ? "상승/추세장 (모멘텀·추세추종 적극 허용)" : "횡보장 (박스권·눌림목·올라운더 유리)"}

  ### [10대 알고리즘 봇 Arena 모의투자 실시간 성적표]
  ${botSummary}

  ---

  ### [필수 선정 및 배분 원칙 (단일 봇 100% 집중 모드)]
  1. AI필터가 BLOCK인 봇은 원칙적으로 제외하고, ALLOW 봇 중 현재 시장 체제에 가장 적합하며 최근 28일 거래 검증이 완료된 봇 단 1개만 선정하십시오 (약세장에서 거래 0건으로 0%인 추세봇 제외).
  2. 하락장/약세장(${isBearish ? "현재 해당" : "해당 없음"}): 역추세·그리드·VWAP 올라운더 전략군 중 손실 방어력(MDD, 28일 수익, 승률)이 가장 뛰어난 1개 봇 선정.
  3. 상승장: 추세·스윙 / 변동성 돌파 / 올라운더 중 주간 수익률 및 리스크 대비 성과 1위 봇 1개 선정.
  4. selected_bots 배열 길이는 반드시 정확히 1이어야 하며 allocation_ratio는 반드시 1.0 이어야 합니다.
  5. 반드시 다른 부가 텍스트 없이 오직 유효한 순수 JSON 형식 하나만 출력하십시오:
  {
    "market_assessment": "현재 시장 상황과 거시 체제에 대한 2~3줄 요약 평가",
    "portfolio_strategy": "단일 적합 봇 100% 집중 운용 전략 설명",
    "selected_bots": [
      { "rank": 1, "bot_id": "bot_XX", "allocation_ratio": 1.0, "reason": "현재 시장 적합성 및 1위 선정 사유" }
    ]
  }`
        : `당신은 대한민국 최고 수준의 암호화폐 퀀트 헤지펀드 수석 AI 포트폴리오 매니저입니다.
  현재 코인 시장 체제(비트코인 20일 이평선, 변동성 등)와 지난 10대 알고리즘 봇의 실시간 모의투자(Arena) 성적표를 심층 분석하여,
  매주 일요일 오전 9시부터 1주일간 실전매매(Live Trading)를 전담할 가장 적합한 최적의 봇 1위, 2위, 3위를 엄정하게 선정하십시오.

  ### [실시간 시장 체제 지표]
  - 비트코인(BTC) 현재가: ${btcPrice ? btcPrice.toLocaleString("ko-KR") + "원" : "데이터 수신 중"}
  - 일봉 20일 이동평균선(20 MA): ${btcDaily20Ma ? Math.floor(btcDaily20Ma).toLocaleString("ko-KR") + "원" : "-"}
  - 4시간봉 60선: ${btc4h60Ma ? Math.floor(btc4h60Ma).toLocaleString("ko-KR") + "원" : "-"}
  - 시장 상태: ${isBearish ? "하락/약세장 (비트코인이 일봉 20MA 밑에 위치, 휩쏘 주의 및 자산 보존 최우선)" : "상승/추세장"}

  ### [10대 알고리즘 봇 Arena 모의투자 실시간 성적표]
  ${botSummary}

  ---

  ### [필수 평가 및 배분 원칙]
  1. 하락장/횡보장(BTC 일봉 20MA 하회 시):
     - 휩쏘 손실 위험이 큰 공격적 돌파봇(변동성 돌파, 볼린저 역추세 등)을 피하고,
     - 손실 방어력이 입증된 봇(MDD가 낮고 승률이 높은 봇, 정배열 20일선 눌림목봇, 트레일링 스탑봇, 과매도 반등 스캘퍼 등)을 최우선으로 선정하십시오.
  2. 상승장(BTC 일봉 20MA 상회 시):
     - 추세 추종 및 모멘텀 전략 봇을 적극 배치하십시오.
  3. 선정된 1위, 2위, 3위 봇의 투자 배분 비율(allocation_ratio)은 합계가 반드시 정확히 1.0 (예: 1위 0.34, 2위 0.33, 3위 0.33)이어야 합니다.
  4. 반드시 다른 부가 텍스트 없이 오직 유효한 순수 JSON 형식 하나만 출력하십시오 (마크다운 따옴표 포함 금지):
  {
    "market_assessment": "현재 시장 상황과 거시 체제에 대한 2~3줄 요약 평가",
    "portfolio_strategy": "선정된 3개 봇 조합의 자산 배분 운용 전략 설명",
    "selected_bots": [
      { "rank": 1, "bot_id": "bot_XX", "allocation_ratio": 0.34, "reason": "1위 선정 사유" },
      { "rank": 2, "bot_id": "bot_YY", "allocation_ratio": 0.33, "reason": "2위 선정 사유" },
      { "rank": 3, "bot_id": "bot_ZZ", "allocation_ratio": 0.33, "reason": "3위 선정 사유" }
    ]
  }`;

      let parsed = null;
      let weeklyQuota429Count = 0;
      const apiKey = await getGeminiApiKey();
      const leaderboardIds = new Set(arenaLeaderboard.map((a) => a.bot_id));
      const hasAllowOverride = Object.values(regimeFilter.botOverrides || {}).some((v) => v === "ALLOW");

      if (apiKey) {
        const candidateModels = getDualAiCandidateModels(false);
        for (const model of candidateModels) {
          let timer = null;
          try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
            const controller = new AbortController();
            timer = setTimeout(() => controller.abort(), 12000);
            const resp = await fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: controller.signal,
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: {
                  temperature: 0.2,
                  maxOutputTokens: 4096,
                  responseMimeType: "application/json",
                },
              }),
            });
            clearTimeout(timer);
            if (resp.status === 429) {
              weeklyQuota429Count += 1;
            }
            if (resp.ok) {
              const resJson = await resp.json();
              let text = resJson.candidates?.[0]?.content?.parts?.[0]?.text || "";
              text = text.replace(/```json/gi, "").replace(/```/g, "").trim();
              const jsonMatch = text.match(/\{[\s\S]*\}/);
              if (jsonMatch) text = jsonMatch[0];
              const p = JSON.parse(text);
              if (isSingleBotMode) {
                if (Array.isArray(p.selected_bots) && p.selected_bots.length === 1) {
                  const picked = p.selected_bots[0];
                  const pickedId = picked?.bot_id;
                  const topWinner = rotEvaluation?.champions?.[0];
                  const eligibleIds = new Set(rotEvaluation?.single_eligible_bot_ids || []);
                  const topScore = Number(topWinner?.rotation_score ?? -Infinity);
                  const pickedScore = Number(rotEvaluation?.by_bot_id?.[pickedId]?.rotation_score ?? -Infinity);
                  const isAllowed = !hasAllowOverride || regimeFilter.botOverrides?.[pickedId] !== "BLOCK";
                  const isEligibleForRegime = eligibleIds.size === 0 || eligibleIds.has(pickedId);
                  const isCompetitiveScore = !topWinner || pickedScore >= topScore - 3.0;
                  if (leaderboardIds.has(pickedId) && isAllowed && isEligibleForRegime && isCompetitiveScore) {
                    p.selected_bots = [{ ...picked, rank: 1, allocation_ratio: 1.0 }];
                    parsed = p;
                    console.log(`[LLM Weekly Bot Selection] Gemini(${model}) 단일 적합 봇(${pickedId}) 평가 성공!`);
                    break;
                  }
                }
              } else if (Array.isArray(p.selected_bots) && p.selected_bots.length === 3) {
                parsed = p;
                console.log(`[LLM Weekly Bot Selection] Gemini(${model}) 봇 평가 성공!`);
                break;
              }
            }
          } catch (err) {
            if (timer) clearTimeout(timer);
            console.warn(`[LLM Weekly Bot Selection] 모델 ${model} 호출 에러:`, err.message);
          }
        }
      }

      if (!parsed) {
        if (weeklyQuota429Count > 0) {
          notifyGeminiQuotaExceeded({
            source: "주간 봇 자동 선별 (Weekly Bot Selection)",
            triggerType: "AUTO",
            fallbackTier: "QUANT_RULE_BASED",
            reason: "Gemini API 429 Quota Exceeded (주간 봇 선별 룰베이스 폴백 적용)",
          });
        }
        console.warn(`[LLM Weekly Bot Selection] Gemini 호출 실패/부적합으로 퀀트 룰베이스 알고리즘 폴백 적용`);
        if (isSingleBotMode && rotEvaluation?.champions?.length > 0) {
          const winner = rotEvaluation.champions[0];
          parsed = {
            market_assessment: `${regimeFilter.reason || "현재 시장 레짐 필터 기준"} · 시장 적합 단일 봇 자동 선별 모드가 적용됩니다.`,
            portfolio_strategy: `[${regimeFilter.marketRegime}/${regimeFilter.finalAction}] 시장 체제에 가장 적합한 '${winner.nickname}' 단일 봇 100% 집중 운용 전략`,
            selected_bots: [
              {
                rank: 1,
                bot_id: winner.bot_id,
                allocation_ratio: 1.0,
                reason:
                  rotEvaluation.selection_reason ||
                  `시장 적합도 및 주간 평가 1위 (점수 ${winner.rotation_score}, 28일 수익 ${winner.weekly_return_pct}%, MDD ${winner.mdd_pct}%)`,
              },
            ],
          };
        } else {
          const sorted = [...arenaLeaderboard].sort((a, b) => {
            if (isBearish) {
              return (Number(a.mdd_pct) - Number(b.mdd_pct)) || (Number(b.profit_rate_pct) - Number(a.profit_rate_pct));
            }
            return (Number(b.profit_rate_pct) - Number(a.profit_rate_pct)) || (Number(a.mdd_pct) - Number(b.mdd_pct));
          });

          const top3 = sorted.slice(0, 3);
          parsed = {
            market_assessment: isBearish
              ? "비트코인이 일봉 20일선 및 4시간 60선을 하회하는 약세장 국면으로, 최대 낙폭(MDD) 방어력이 입증된 봇을 최우선 배치합니다."
              : "비트코인이 추세선 상단에 위치한 정상 국면으로, 수익률 및 모멘텀이 우수한 봇을 선별 배치합니다.",
            portfolio_strategy: "자산 보존 및 리스크 최소화를 위한 상위 3대 봇 분할 자본 배분 전략",
            selected_bots: [
              { rank: 1, bot_id: top3[0].bot_id, allocation_ratio: 0.34, reason: `모의투자 검증상 손실 방어력 1위 (MDD ${top3[0].mdd_pct}%, 누적손익 ${top3[0].profit_rate_pct}%)` },
              { rank: 2, bot_id: top3[1].bot_id, allocation_ratio: 0.33, reason: `트레이딩 안정성 2위 (MDD ${top3[1].mdd_pct}%, 누적손익 ${top3[1].profit_rate_pct}%)` },
              { rank: 3, bot_id: top3[2].bot_id, allocation_ratio: 0.33, reason: `단기 과매도 반등 특화 3위 (MDD ${top3[2].mdd_pct}%, 누적손익 ${top3[2].profit_rate_pct}%)` },
            ],
          };
        }
      }

      // 실전 봇 라인업 자동 적용 (계좌 유지 로직: 90% 원금 배분, 10% 안전 버퍼 엄격 보존)
      const eligible = parsed.selected_bots.filter(b=>rotEvaluation.by_bot_id[b.bot_id]?.live_eligible);
      if (eligible.length !== parsed.selected_bots.length) {
        parsed.selected_bots=rotEvaluation.champions.map(c=>({bot_id:c.bot_id,rank:c.champion_rank,
          allocation_ratio:c.recommended_ratio/100, reason:"성과 적격 후보로 대체"}));
      }
      const applyRes = parsed.selected_bots.length ? await applyLiveBotsSelection(
        parsed.selected_bots.map((b) => ({ bot_id: b.bot_id, allocation_ratio: b.allocation_ratio }))
      ) : {cash_hold:true};

      const fullResult = {
        evaluated_at: nowStr,
        last_run: nowStr,
        slot_key: slotInfo.slotKey,
        schedule_rule: "매주 일요일 오전 09:00 KST",
        next_scheduled_run: slotInfo.nextSundaySlot,
        days_remaining: slotInfo.daysRemaining,
        market_assessment: parsed.market_assessment,
        portfolio_strategy: parsed.portfolio_strategy,
        selected_bots: parsed.selected_bots.map((b) => {
          const botInfo = arenaLeaderboard.find((a) => a.bot_id === b.bot_id);
          return {
            rank: b.rank,
            bot_id: b.bot_id,
            name: botInfo?.name || b.bot_id,
            nickname: botInfo?.nickname || b.bot_id,
            strategy_type: botInfo?.strategy_type || "",
            ...getBotStrategyMeta(b.bot_id),
            allocation_ratio: b.allocation_ratio,
            reason: b.reason,
          };
        }),
        apply_result: applyRes,
      };

      await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('llm_weekly_bot_selection_last_slot', ?, ?)").run(slotInfo.slotKey, nowStr);
      await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('llm_weekly_bot_selection_last_run', ?, ?)").run(nowStr, nowStr);
      await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('llm_weekly_bot_selection_result', ?, ?)").run(JSON.stringify(fullResult), nowStr);

      console.log(`[LLM Weekly Bot Selection] 매주 일요일 09:00 기점 최적 봇 자동 세팅 완료 (슬롯: ${slotInfo.slotKey}): ${fullResult.selected_bots.map((b) => `${b.rank}위 ${b.nickname}(${(b.allocation_ratio * 100).toFixed(0)}%)`).join(", ")}`);
      return { success: true, ...fullResult };
    } catch (err) {
      console.error(`[LLM Weekly Bot Selection] 에러:`, err.message);
      return { success: false, error: err.message };
    } finally {
      isWeeklyBotSelectionRunning = false;
    }
  }

  /**
   * [Antigravity-Doc] 레거시 일요일 09:00 LLM 주간 봇 선정 스케줄러.
   * `legacy_llm_weekly_rotation_enabled='1'` 명시적 Opt-In 및 신규 자동 로테이션 비활성 상태에서만 동작한다.
   * @returns {Promise<void>}
   */
  async function checkAndRunScheduledLlmWeeklyBotSelection() {
    if (isWeeklyBotSelectionRunning) return;
    try {
      // 주간 전략군 TOP 1 자동 로테이션 체계 전환 이후 레거시 일요일 LLM 일괄 덮어쓰기는 명시적 Opt-In 시에만 동작
      const legacyOptIn = await getSetting("legacy_llm_weekly_rotation_enabled", "0");
      if (legacyOptIn !== "1") {
        return;
      }
      try {
        const db = getDb();
        const rotCfg = await db.prepare("SELECT is_enabled FROM auto_rotation_config WHERE id = 1").get();
        if (rotCfg && Number(rotCfg.is_enabled ?? 1) === 1) {
          return;
        }
      } catch {}

      const slotInfo = getWeeklySundaySlotInfo();
      const lastSlotKey = await getSetting("llm_weekly_bot_selection_last_slot", "");
      // 현재 일요일 09:00 슬롯에 대한 자동 선정이 아직 실행되지 않았으면 실행
      if (lastSlotKey !== slotInfo.slotKey) {
        console.log(`[Weekly Bot Scheduler] 일요일 09:00 기점 주간 슬롯(${slotInfo.slotKey}) 도래로 AI 최적 봇 자동 선정을 실행합니다.`);
        await runLlmWeeklyBotSelection(false);
      }
    } catch (err) {
      console.warn("[Weekly Bot Scheduler] 스케줄러 실행 오류:", err.message);
    }
  }

  // ============================================================================
  // [주간 전략별 챔피언(3대 전략군 1위 봇) 자동 로테이션 & Graceful Drain 엔진]
  // ============================================================================
  // [Antigravity-Doc] 자동 로테이션·자본 리밸런싱 배타 실행 플래그 및 72시간 장기 미매도 Drain 일일 중복 알림 방지 캐시
  let isAutoRotationExecuting = false;
  const staleDrainAlertSentMap = new Map();

  /**
   * [Antigravity-Doc] KST 타임스탬프 문자열('YYYY-MM-DD HH:mm:ss')을 UTC 에포크 밀리초로 파싱한다.
   * @param {string} dateStr
   * @returns {number} 파싱 실패 시 NaN
   */
  function parseKstTimestampMs(dateStr) {
    if (!dateStr) return NaN;
    const normalized = String(dateStr).trim().replace("T", " ").slice(0, 19);
    const ms = Date.parse(`${normalized.replace(" ", "T")}+09:00`);
    return Number.isFinite(ms) ? ms : NaN;
  }

  /**
   * [Antigravity-Doc] `auto_rotation_config(id=1)` 테이블에서 주간 자동 로테이션 설정(요일/시각/배분모드/자본 티어/90% 상한)을 조회한다.
   * 행이 없으면 기본값(월요일 09:00 KST, `EQUAL_BY_EQUITY_TIER`, 90% 상한)을 자동 시드한다.
   * @param {object} db
   * @returns {Promise<object>}
   */
  async function getAutoRotationConfig(db) {
    let row = await db.prepare("SELECT * FROM auto_rotation_config WHERE id = 1").get();
    if (!row) {
      const nowStr = nowKSTString();
      const nextStr = computeNextRotationKstString(1, 9);
      await db
        .prepare(
          `INSERT INTO auto_rotation_config (
             id, is_enabled, rotation_day_of_week, rotation_hour_kst,
             allocation_mode, min_weekly_trades, capital_tier_1_max, capital_tier_2_max, max_deploy_ratio,
             last_rotated_at, next_rotation_at, updated_at
           ) VALUES (1, 1, 1, 9, 'EQUAL_BY_EQUITY_TIER', 5, 400000, 700000, 0.90, NULL, ?, ?)
           ON CONFLICT (id) DO NOTHING`
        )
        .run(nextStr, nowStr);
      row = await db.prepare("SELECT * FROM auto_rotation_config WHERE id = 1").get();
    }
    const dayOfWeek = Math.max(0, Math.min(6, Number(row?.rotation_day_of_week ?? 1)));
    const hourKst = Math.max(0, Math.min(23, Number(row?.rotation_hour_kst ?? 9)));
    const allocMode = ALLOCATION_MODE_WEIGHTS[row?.allocation_mode]
      ? row.allocation_mode
      : "EQUAL_BY_EQUITY_TIER";
    const tier1Max = Math.max(10000, Math.floor(Number(row?.capital_tier_1_max ?? DEFAULT_CAPITAL_TIER_1_MAX)));
    const tier2Max = Math.max(tier1Max + 1, Math.floor(Number(row?.capital_tier_2_max ?? DEFAULT_CAPITAL_TIER_2_MAX)));
    const rawDeployRatio = Number(row?.max_deploy_ratio ?? DEFAULT_MAX_DEPLOY_RATIO);
    const maxDeployRatio =
      Number.isFinite(rawDeployRatio) && rawDeployRatio > 0 && rawDeployRatio <= 1
        ? Number(rawDeployRatio.toFixed(4))
        : DEFAULT_MAX_DEPLOY_RATIO;
    return {
      id: 1,
      is_enabled: Number(row?.is_enabled ?? 1),
      rotation_day_of_week: dayOfWeek,
      rotation_hour_kst: hourKst,
      allocation_mode: allocMode,
      min_weekly_trades: Math.max(0, Number(row?.min_weekly_trades ?? 5)),
      capital_tier_1_max: tier1Max,
      capital_tier_2_max: tier2Max,
      max_deploy_ratio: maxDeployRatio,
      last_rotated_at: row?.last_rotated_at || null,
      next_rotation_at: row?.next_rotation_at || computeNextRotationKstString(dayOfWeek, hourKst),
      updated_at: row?.updated_at || nowKSTString(),
    };
  }

  /**
   * [Antigravity-Doc] 주간 자동 로테이션 설정(`auto_rotation_config`)을 유효성 클램핑 후 갱신하고 차기 실행 시각을 재계산한다.
   * @param {object} [payload={}]
   * @returns {Promise<object>} 갱신된 설정 객체
   */
  async function updateAutoRotationConfig(payload = {}) {
    const db = getDb();
    const current = await getAutoRotationConfig(db);
    const nextEnabled = payload.is_enabled !== undefined ? (Number(payload.is_enabled) ? 1 : 0) : current.is_enabled;
    const nextDow =
      payload.rotation_day_of_week !== undefined
        ? Math.max(0, Math.min(6, Math.floor(Number(payload.rotation_day_of_week))))
        : current.rotation_day_of_week;
    const nextHour =
      payload.rotation_hour_kst !== undefined
        ? Math.max(0, Math.min(23, Math.floor(Number(payload.rotation_hour_kst))))
        : current.rotation_hour_kst;
    const nextMode =
      payload.allocation_mode && ALLOCATION_MODE_WEIGHTS[payload.allocation_mode]
        ? payload.allocation_mode
        : current.allocation_mode;
    const nextMinTrades =
      payload.min_weekly_trades !== undefined
        ? Math.max(0, Math.min(100, Math.floor(Number(payload.min_weekly_trades))))
        : current.min_weekly_trades;
    const nextTier1 =
      payload.capital_tier_1_max !== undefined
        ? Math.max(10000, Math.floor(Number(payload.capital_tier_1_max)))
        : current.capital_tier_1_max;
    const nextTier2 =
      payload.capital_tier_2_max !== undefined
        ? Math.max(nextTier1 + 1, Math.floor(Number(payload.capital_tier_2_max)))
        : Math.max(nextTier1 + 1, current.capital_tier_2_max);
    const nextDeployRatio =
      payload.max_deploy_ratio !== undefined && Number(payload.max_deploy_ratio) > 0 && Number(payload.max_deploy_ratio) <= 1
        ? Number(Number(payload.max_deploy_ratio).toFixed(4))
        : current.max_deploy_ratio;

    const nowStr = nowKSTString();
    const nextRotationAt = computeNextRotationKstString(nextDow, nextHour);

    await db
      .prepare(
        `UPDATE auto_rotation_config
         SET is_enabled = ?, rotation_day_of_week = ?, rotation_hour_kst = ?,
             allocation_mode = ?, min_weekly_trades = ?,
             capital_tier_1_max = ?, capital_tier_2_max = ?, max_deploy_ratio = ?,
             next_rotation_at = ?, updated_at = ?
         WHERE id = 1`
      )
      .run(nextEnabled, nextDow, nextHour, nextMode, nextMinTrades, nextTier1, nextTier2, nextDeployRatio, nextRotationAt, nowStr);

    return await getAutoRotationConfig(db);
  }

  /**
   * [Antigravity-Doc] 로테이션 대시보드 전체 현황 페이로드를 생성한다.
   * 자본 티어(1~3봇), 90% 상한 사용률, 전략군별 챔피언 평가, Draining 포지션 실시간 평가손익 및 72시간 경과 경고 알림,
   * 후임 봇 자금 복원 대기 상태(`WAITING_CAPITAL_RESTORE`), 로테이션/이관/복원 이력을 모두 포함한다.
   * @param {{liveTotalEquityKrw?:number, skipMarketFetch?:boolean}} [options={}]
   * @returns {Promise<object>}
   */
  async function getRotationStatusPayload(options = {}) {
    const db = getDb();
    const config = await getAutoRotationConfig(db);
    const cachedEquityKrw = Math.floor(Number(await getSetting("last_synced_total_equity_krw", "0")));
    const legacyCapKrw = Math.floor(Number(await getSetting("deployable_capital_cap_krw", await getSetting("total_capital", "0"))));
    const resolvedEq = resolveTotalEquityAndSingle90Cap({
      liveTotalEquityKrw: options?.liveTotalEquityKrw ?? null,
      cachedTotalEquityKrw: cachedEquityKrw > 0 ? cachedEquityKrw : null,
      legacyAuto90PrincipalKrw: legacyCapKrw > 0 ? legacyCapKrw : null,
      maxDeployRatio: config.max_deploy_ratio,
    });
    const totalEquityKrw = resolvedEq.totalEquityKrw;
    const evaluation = await evaluateWeeklyStrategyChampions(db, {
      minWeeklyTrades: config.min_weekly_trades,
      allocationMode: config.allocation_mode,
      totalEquityKrw,
      tier1Max: config.capital_tier_1_max,
      tier2Max: config.capital_tier_2_max,
      maxDeployRatio: config.max_deploy_ratio,
    });
    const liveBots = await getBots("live");
    const drainingRawBots = liveBots.filter(
      (b) => Number(b.is_selected_for_live || 0) !== 1 && (b.open_positions || []).length > 0
    );
    const electedLiveBots = liveBots.filter((b) => Number(b.is_selected_for_live || 0) === 1);

    const tierInfo = getCapitalTierSummary(totalEquityKrw, {
      tier1Max: config.capital_tier_1_max,
      tier2Max: config.capital_tier_2_max,
      maxDeployRatio: config.max_deploy_ratio,
    });

    // Draining 보유 포지션 실시간 현재가 및 미실현 수익률 + 경과 시간(72h 경고) 산출
    const drainingMarkets = [...new Set(drainingRawBots.flatMap((b) => (b.open_positions || []).map((p) => p.market || p.ticker).filter(Boolean)))];
    let livePriceMap = new Map();
    if (drainingMarkets.length > 0) {
      for (const m of drainingMarkets) {
        const cached = upbitTickersCache.get(m);
        const cachedPrice = Number(cached?.data?.trade_price || 0);
        if (cachedPrice > 0) {
          livePriceMap.set(m, cachedPrice);
        }
      }
      if (livePriceMap.size < drainingMarkets.length && !options?.skipMarketFetch && process.env.AUTOCOIN_LIBRARY_MODE !== "1") {
        try {
          const fetched = await fetchUpbitTickersMap(drainingMarkets);
          for (const m of drainingMarkets) {
            const tk = fetched?.get(m);
            if (tk && Number(tk.trade_price) > 0) {
              livePriceMap.set(m, Number(tk.trade_price));
            }
          }
        } catch {}
      }
    }

    const nowMs = Date.now();
    const drainingPositions = [];
    const drainingBots = drainingRawBots.map((b) => {
      const meta = getBotStrategyMeta(b.bot_id);
      const botDrainStartMs = parseKstTimestampMs(b.drain_started_at);
      const enrichedPositions = (b.open_positions || []).map((pos) => {
        const mkt = pos.market || pos.ticker || "";
        const avgBuy = Number(pos.avg_buy_price || 0);
        const vol = Number(pos.volume || 0);
        const buyAmt = Math.floor(Number(pos.buy_amount || 0));
        const curPrice = livePriceMap.has(mkt) && livePriceMap.get(mkt) > 0 ? livePriceMap.get(mkt) : avgBuy;
        const evalAmt = curPrice * vol;
        const unrealizedPnlKrw = Math.floor(evalAmt - buyAmt);
        const unrealizedPnlPct = avgBuy > 0 ? Number((((curPrice - avgBuy) / avgBuy) * 100).toFixed(2)) : 0;
        const posStartMs = Number.isFinite(botDrainStartMs) ? botDrainStartMs : parseKstTimestampMs(pos.created_at);
        const elapsedHours = Number.isFinite(posStartMs) ? Math.max(0, Number(((nowMs - posStartMs) / 3600000).toFixed(1))) : 0;
        const isStaleDrain = elapsedHours >= 72;

        if (isStaleDrain && !options?.skipMarketFetch && process.env.AUTOCOIN_LIBRARY_MODE !== "1") {
          const alertKey = `${b.bot_id}|${pos.id}|${todayDateString()}`;
          if (!staleDrainAlertSentMap.has(alertKey)) {
            staleDrainAlertSentMap.set(alertKey, true);
            dispatchMultiChannelNotification(
              db,
              {
                eventType: "STALE_DRAIN_WARNING",
                botId: b.bot_id,
                botName: b.nickname || b.name,
                market: mkt,
                reason: `[⚠️ 장기 미매도 Drain 경고] ${b.nickname || b.name}(${mkt}) 포지션이 ${elapsedHours}시간(72시간 초과) 미매도 상태입니다. 묶인 원금 ${buyAmt.toLocaleString("ko-KR")}원${b.replaced_by_bot_id ? ` (후임 ${b.replaced_by_bot_id} 예산 차감 중)` : ""}. 필요 시 수동 청산 후 자금 복원을 실행하세요.`,
              },
              { webPushBroadcastFn: broadcastWebPushNotification }
            ).catch(() => {});
          }
        }

        const item = {
          position_id: pos.id,
          bot_id: b.bot_id,
          nickname: b.nickname || b.name,
          name: b.name,
          strategy_group_code: meta.strategy_group_code,
          strategy_group: meta.strategy_group,
          replaced_by_bot_id: b.replaced_by_bot_id || null,
          drain_status: b.drain_status || "DRAINING",
          drain_started_at: b.drain_started_at || pos.created_at || "",
          elapsed_hours: elapsedHours,
          is_stale_drain: isStaleDrain,
          market: mkt,
          ticker: pos.ticker || mkt,
          order_uuid: pos.order_uuid || "",
          volume: vol,
          avg_buy_price: avgBuy,
          buy_amount: buyAmt,
          current_price: curPrice,
          unrealized_pnl_krw: unrealizedPnlKrw,
          unrealized_pnl_pct: unrealizedPnlPct,
          created_at: pos.created_at || "",
        };
        drainingPositions.push(item);
        return item;
      });
      const maxElapsed = enrichedPositions.reduce((mx, p) => Math.max(mx, Number(p.elapsed_hours || 0)), 0);
      return {
        bot_id: b.bot_id,
        nickname: b.nickname,
        ...meta,
        drain_status: b.drain_status || "DRAINING",
        replaced_by_bot_id: b.replaced_by_bot_id || null,
        drain_started_at: b.drain_started_at || null,
        elapsed_hours: maxElapsed,
        is_stale_drain: maxElapsed >= 72,
        used_capital: Math.floor(Number(b.used_capital || 0)),
        open_positions_count: enrichedPositions.length,
        open_positions: enrichedPositions,
        last_status_msg: b.last_status_msg || "",
      };
    });

    const totalDrainingLockedKrw = drainingBots.reduce((acc, b) => acc + Math.max(0, Math.floor(Number(b.used_capital || 0))), 0);
    const totalElectedLockedKrw = electedLiveBots.reduce((acc, b) => acc + Math.max(0, Math.floor(Number(b.used_capital || 0))), 0);
    const totalElectedCashKrw = electedLiveBots.reduce((acc, b) => acc + Math.max(0, Math.floor(Number(b.virtual_krw || 0))), 0);
    const totalUsedKrw = totalDrainingLockedKrw + totalElectedLockedKrw + totalElectedCashKrw;
    const utilizationPct =
      totalEquityKrw > 0 ? Number(((totalUsedKrw / totalEquityKrw) * 100).toFixed(2)) : 0;

    const electedFundingStatus = electedLiveBots.map((eb) => {
      const linkedDrains = drainingBots.filter((d) => d.replaced_by_bot_id === eb.bot_id);
      const linkedDrainLockedKrw = linkedDrains.reduce((acc, d) => acc + Math.max(0, Math.floor(Number(d.used_capital || 0))), 0);
      const ownLockedKrw = Math.max(0, Math.floor(Number(eb.used_capital || 0)));
      const virtualKrw = Math.max(0, Math.floor(Number(eb.virtual_krw || 0)));
      const targetCapitalKrw = Math.max(0, Math.floor(Number(eb.target_capital_krw || tierInfo.perBotTargetKrw || 0)));
      const deficitKrw = Math.max(0, targetCapitalKrw - (ownLockedKrw + virtualKrw));
      const fundingStatus =
        virtualKrw < MIN_LIVE_ORDER_SAFE_KRW && ownLockedKrw === 0 && (linkedDrainLockedKrw > 0 || totalDrainingLockedKrw > 0)
          ? "WAITING_CAPITAL_RESTORE"
          : "READY";
      return {
        bot_id: eb.bot_id,
        nickname: eb.nickname || eb.name,
        target_capital_krw: targetCapitalKrw,
        own_locked_krw: ownLockedKrw,
        virtual_krw: virtualKrw,
        linked_drain_locked_krw: linkedDrainLockedKrw,
        linked_drain_bot_ids: linkedDrains.map((d) => d.bot_id),
        deficit_krw: deficitKrw,
        funding_status: fundingStatus,
      };
    });

    const rawHistory = await db
      .prepare("SELECT * FROM auto_rotation_history ORDER BY id DESC LIMIT 20")
      .all();
    const history = rawHistory.map((h) => {
      let previousBots = [];
      let electedBots = [];
      try {
        previousBots = JSON.parse(h.previous_bots_json || "[]");
      } catch {}
      try {
        electedBots = JSON.parse(h.elected_bots_json || "[]");
      } catch {}
      return {
        id: h.id,
        trigger_type: h.trigger_type,
        previous_bots: previousBots,
        elected_bots: electedBots,
        draining_positions_count: Number(h.draining_positions_count || 0),
        transferred_krw: Math.floor(Number(h.transferred_krw || 0)),
        summary_text: h.summary_text || "",
        created_at: h.created_at,
      };
    });

    let drainHandoffLogs = [];
    let totalDrainTransferredKrw = 0;
    try {
      const rawHandoffs = await db
        .prepare("SELECT * FROM drain_handoff_logs ORDER BY id DESC LIMIT 30")
        .all();
      drainHandoffLogs = rawHandoffs.map((d) => {
        let allocations = [];
        try {
          allocations = JSON.parse(d.allocations_json || "[]");
        } catch {}
        return {
          id: d.id,
          from_bot_id: d.from_bot_id,
          market: d.market,
          position_id: Number(d.position_id || 0),
          trade_id: Number(d.trade_id || 0),
          reason: d.reason || "",
          sell_amount: Math.floor(Number(d.sell_amount || 0)),
          sell_fee: Math.floor(Number(d.sell_fee || 0)),
          net_proceeds_krw: Math.floor(Number(d.net_proceeds_krw || 0)),
          realized_pnl_krw: Math.floor(Number(d.realized_pnl_krw || 0)),
          allocations,
          remaining_positions_count: Number(d.remaining_positions_count || 0),
          created_at: d.created_at,
        };
      });
      const sumRow = await db
        .prepare("SELECT COALESCE(SUM(net_proceeds_krw), 0) AS total_drain_krw FROM drain_handoff_logs")
        .get();
      totalDrainTransferredKrw = Math.floor(Number(sumRow?.total_drain_krw || 0));
    } catch {}

    let recentRestorations = [];
    try {
      const rawRest = await db
        .prepare("SELECT * FROM capital_restoration_logs ORDER BY id DESC LIMIT 20")
        .all();
      recentRestorations = rawRest.map((r) => ({
        id: r.id,
        source_bot_id: r.source_bot_id,
        target_bot_id: r.target_bot_id || "RESERVE",
        order_uuid: r.order_uuid || "",
        settled_net_krw: Math.floor(Number(r.settled_net_krw || 0)),
        restored_krw: Math.floor(Number(r.restored_krw || 0)),
        surplus_reserve_krw: Math.floor(Number(r.surplus_reserve_krw || 0)),
        total_used_after_krw: Math.floor(Number(r.total_used_after_krw || 0)),
        global_cap_krw: Math.floor(Number(r.global_cap_krw || 0)),
        total_equity_snapshot_krw: Math.floor(Number(r.total_equity_snapshot_krw || 0)),
        created_at: r.created_at,
      }));
    } catch {}

    let totalRotationTransferredKrw = 0;
    try {
      const rotSumRow = await db
        .prepare("SELECT COALESCE(SUM(transferred_krw), 0) AS total_rot_krw FROM auto_rotation_history")
        .get();
      totalRotationTransferredKrw = Math.floor(Number(rotSumRow?.total_rot_krw || 0));
    } catch {}

    return {
      success: true,
      config,
      total_equity_krw: tierInfo.totalEquityKrw,
      equity_source: resolvedEq.source,
      principal_krw: tierInfo.totalEquityKrw,
      global_cap_krw: tierInfo.globalCapKrw,
      reserve_min_krw: tierInfo.reserveMinKrw,
      active_tier_bot_count: tierInfo.botCount,
      tier_label: tierInfo.tierLabel,
      per_bot_target_krw: tierInfo.perBotTargetKrw,
      total_used_krw: totalUsedKrw,
      total_draining_locked_krw: totalDrainingLockedKrw,
      total_elected_locked_krw: totalElectedLockedKrw,
      total_elected_cash_krw: totalElectedCashKrw,
      utilization_pct: utilizationPct,
      utilization_pct_of_equity: utilizationPct,
      elected_funding_status: electedFundingStatus,
      strategy_groups: STRATEGY_GROUP_ORDER.map((code) => STRATEGY_GROUP_META[code]),
      allocation_modes: ALLOCATION_MODE_WEIGHTS,
      evaluation,
      champions: evaluation.champions,
      groups: evaluation.groups,
      draining_bots: drainingBots,
      draining_positions: drainingPositions,
      drain_handoff_logs: drainHandoffLogs,
      recent_restorations: recentRestorations,
      total_drain_transferred_krw: totalDrainTransferredKrw,
      total_rotation_transferred_krw: totalRotationTransferredKrw,
      total_transferred_krw: totalRotationTransferredKrw + totalDrainTransferredKrw,
      history,
    };
  }

  /**
   * [Antigravity-Doc] 주간 전략군 챔피언 자동/수동 로테이션을 실행한다.
   * 핵심 절차:
   *  1. 중복 실행 가드(`isAutoRotationExecuting`, `isCapitalRebalancing`) 설정 및 업비트 총 평가자산 선조회(락 외부).
   *  2. `evaluateWeeklyStrategyChampions`로 전략군별 챔피언 선출.
   *  3. `EQUAL_BY_EQUITY_TIER` 모드 시 `withDbWriteLock` 트랜잭션 안에서 90% 상한 불변식(`assertGlobal90CapInvariant`)을 검증하며
   *     선출 봇 배정 및 탈락 봇 Graceful Drain(`replaced_by_bot_id` 연결) 적용.
   *  4. `auto_rotation_history` 기록, 차기 로테이션 시각 갱신, 멀티채널 알림 발송.
   * @param {{triggerType?:string, forcedCapital?:number|null, skipLiveAccountSync?:boolean, actualAvailableKrwOverride?:number|null}} [params]
   * @returns {Promise<object>}
   */
  async function executeWeeklyBotRotation({
    triggerType = "MANUAL_IMMEDIATE",
    forcedCapital = null,
    skipLiveAccountSync = false,
    actualAvailableKrwOverride = null,
  } = {}) {
    if (isAutoRotationExecuting || getIsCapitalRebalancing()) {
      return { success: false, already_running: true, message: "주간 전략별 1위 봇 로테이션 또는 자금 리밸런싱이 이미 실행 중입니다." };
    }
    isAutoRotationExecuting = true;
    setIsCapitalRebalancing(true);
    try {
      const db = getDb();
      const config = await getAutoRotationConfig(db);

      // 실시간 업비트 총 평가자산(E_total) 및 실계좌 가용 원화(이중 캡용) 선조회 (DB 락 밖)
      let preloadedAccountInfo = null;
      if (!(Number(forcedCapital) > 0) && !skipLiveAccountSync && process.env.AUTOCOIN_LIBRARY_MODE !== "1") {
        try {
          preloadedAccountInfo = await fetchUpbitAccountBalance();
        } catch {}
      }

      const liveUpbitEquity =
        Number(forcedCapital) > 0
          ? Math.floor(Number(forcedCapital))
          : preloadedAccountInfo?.success
          ? Math.floor(Number(preloadedAccountInfo.total_asset_krw ?? preloadedAccountInfo.krw_total ?? preloadedAccountInfo.krw_balance ?? 0))
          : null;
      const cachedEquityKrw = Math.floor(Number(await getSetting("last_synced_total_equity_krw", "0")));
      const legacyCapKrw = Math.floor(Number(await getSetting("deployable_capital_cap_krw", await getSetting("total_capital", "0"))));

      const resolvedEquity = resolveTotalEquityAndSingle90Cap({
        liveTotalEquityKrw: liveUpbitEquity && liveUpbitEquity > 0 ? liveUpbitEquity : null,
        cachedTotalEquityKrw: cachedEquityKrw > 0 ? cachedEquityKrw : null,
        legacyAuto90PrincipalKrw: legacyCapKrw > 0 ? legacyCapKrw : null,
        maxDeployRatio: config.max_deploy_ratio,
      });
      const principalKrw = resolvedEquity.totalEquityKrw;
      const isEquityTierMode = isEquityTierAllocationMode(config.allocation_mode);

      if (isEquityTierMode && principalKrw < 10000) {
        throw new Error(
          `실시간 총 평가자산(${principalKrw.toLocaleString("ko-KR")}원)이 최소 주문 불가 기준(10,000원) 미만이어서 신규 봇 선출을 중단했습니다.`
        );
      }

      const evaluation = await evaluateWeeklyStrategyChampions(db, {
        minWeeklyTrades: config.min_weekly_trades,
        allocationMode: config.allocation_mode,
        totalEquityKrw: principalKrw,
        tier1Max: config.capital_tier_1_max,
        tier2Max: config.capital_tier_2_max,
        maxDeployRatio: config.max_deploy_ratio,
      });

      if (!evaluation.champions || evaluation.champions.length === 0) {
        const now=nowKSTString();
        const next=kst(Date.now()+86400000).slice(0,10)+" "+String(config.rotation_hour_kst).padStart(2,"0")+":00:00";
        const summary="적격 봇 없음 · 현금 대기, 기존 포지션 청산 감시 유지";
        const previous=evaluation.bots.filter(b=>b.is_selected_for_live);
        await db.prepare(`INSERT INTO auto_rotation_history(trigger_type,previous_bots_json,elected_bots_json,
          draining_positions_count,transferred_krw,summary_text,created_at) VALUES (?,?,'[]',0,0,?,?)`)
          .run(triggerType,JSON.stringify(previous.map(b=>({bot_id:b.bot_id,nickname:b.nickname}))),summary,now);
        await db.prepare("UPDATE auto_rotation_config SET last_rotated_at=?,next_rotation_at=?,updated_at=? WHERE id=1")
          .run(now,next,now);
        return {success:true,cash_hold:true,summary_text:summary,elected_bots:[],status:await getRotationStatusPayload({skipMarketFetch:true})};
      }

      let applyRes = null;
      const nowStr = nowKSTString();
      const nextRotStr = computeNextRotationKstString(config.rotation_day_of_week, config.rotation_hour_kst);

      if (isEquityTierMode) {
        // 실시간 총 평가자산 구간별 1~3개 균등 배분 + 탈락 봇 포지션 차감 + 단일 90% 상한 불변식 적용
        const actualAvailKrw =
          actualAvailableKrwOverride !== null && actualAvailableKrwOverride !== undefined
            ? Number(actualAvailableKrwOverride)
            : preloadedAccountInfo?.success && preloadedAccountInfo.orderable_krw !== null && preloadedAccountInfo.orderable_krw !== undefined
            ? Number(preloadedAccountInfo.orderable_krw)
            : null;

        applyRes = await withDbWriteLock(async () => {
          const allBots = await getBots("live");
          const currentLiveBots = allBots.filter((b) => Number(b.is_selected_for_live) === 1);
          const previousBotsSnapshot = currentLiveBots.map((b) => ({
            bot_id: b.bot_id,
            nickname: b.nickname,
            name: b.name,
            ...getBotStrategyMeta(b.bot_id),
            allocation_ratio: Number(b.allocation_ratio || 0),
            allocated_capital: Math.floor(Number(b.allocated_capital || 0)),
            virtual_krw: Math.floor(Number(b.virtual_krw || 0)),
            used_capital: Math.floor(Number(b.used_capital || 0)),
            open_positions_count: (b.open_positions || []).length,
            is_running: Number(b.is_running || 0),
          }));

          const hadAnyPreviousLive = currentLiveBots.length > 0;
          const wasAnyPreviousRunning = currentLiveBots.some((b) => Number(b.is_running) === 1);
          const nextRunningFlag =
            ["SCHEDULED_WEEKLY","DAILY_REVIEW"].includes(triggerType) && hadAnyPreviousLive ? (wasAnyPreviousRunning ? 1 : 0) : 1;

          const botsInput = allBots.map((b) => ({
            bot_id: b.bot_id,
            strategy_group: b.strategy_group_code || b.strategy_group || getBotStrategyMeta(b.bot_id).strategy_group_code,
            is_selected_for_live: Number(b.is_selected_for_live || 0),
            open_locked_krw: Math.max(0, Math.floor(Number(b.used_capital || 0))),
            replaced_by_bot_id: b.replaced_by_bot_id || null,
          }));

          const calc = computeRotationAllocationsWith90Cap({
            totalEquityKrw: principalKrw,
            allBots: botsInput,
            electedBots: evaluation.champions,
            actualAvailableKrw: actualAvailKrw,
            maxDeployRatio: config.max_deploy_ratio,
          });

          const electedMap = new Map(calc.electedAllocations.map((e) => [e.bot_id, e]));
          const drainingMap = new Map(calc.drainingAssignments.map((d) => [d.bot_id, d]));

          const reclaimedFromDroppedKrw = allBots
            .filter((b) => !electedMap.has(b.bot_id))
            .reduce((acc, b) => acc + Math.max(0, Math.floor(Number(b.virtual_krw || 0))), 0);

          try {
            await beginWriteTx(db);

            for (const b of allBots) {
              if (electedMap.has(b.bot_id)) {
                const ea = electedMap.get(b.bot_id);
                const ratioPct =
                  calc.electedAllocations.length === 1
                    ? 100
                    : calc.electedAllocations.length === 2
                    ? 50
                    : Number((100 / calc.electedAllocations.length).toFixed(2));
                const wasLive = Number(b.is_selected_for_live || 0) === 1;
                const openCnt = (b.open_positions || []).length;
                const nextAllocCap = ea.own_locked_krw + ea.virtual_krw;
                let nextMsg = b.last_status_msg || "신규 실전 배정 완료 · 진입 시그널 대기 중";
                if (ea.funding_status === "WAITING_CAPITAL_RESTORE") {
                  nextMsg = `[⏳ 자금 복원 대기 중] 가용 ${ea.virtual_krw.toLocaleString("ko-KR")}원 (< 5,050원) · 기존 탈락 봇 청산 시 자동 복원 및 매수 개시`;
                } else if (!wasLive && openCnt > 0) {
                  nextMsg = `[🔄 실전 복귀] 기존 포지션 ${openCnt}건 유지 및 정상 가동 (목표 ${ea.target_capital_krw.toLocaleString("ko-KR")}원)`;
                } else if (!wasLive && ea.linked_drain_locked_krw > 0) {
                  nextMsg = `[신규 실전 배정] 목표 ${ea.target_capital_krw.toLocaleString("ko-KR")}원 중 가용 ${ea.virtual_krw.toLocaleString("ko-KR")}원 (기존 봇 매도 시 +${ea.linked_drain_locked_krw.toLocaleString("ko-KR")}원 복원 예정)`;
                } else if (!wasLive) {
                  nextMsg = `신규 실전 배정 완료 (목표 한도 ${ea.target_capital_krw.toLocaleString("ko-KR")}원 · 진입 시그널 대기 중)`;
                }
                await db
                  .prepare(
                    `UPDATE bots
                     SET is_selected_for_live = 1, is_running = ?, allocation_ratio = ?,
                         target_capital_krw = ?, allocated_capital = ?, virtual_krw = ?,
                         drain_status = 'NONE', replaced_by_bot_id = NULL, drain_started_at = NULL,
                         last_status_msg = ?, updated_at = ?
                     WHERE bot_id = ?`
                  )
                  .run(nextRunningFlag, ratioPct, ea.target_capital_krw, nextAllocCap, ea.virtual_krw, nextMsg, nowStr, b.bot_id);
              } else if (drainingMap.has(b.bot_id)) {
                const da = drainingMap.get(b.bot_id);
                const openCnt = (b.open_positions || []).length;
                const drainStarted = b.drain_started_at || nowStr;
                const statusMsg = `[🛡️ Graceful Drain] 실전 교체됨 · 미매도 포지션 ${openCnt}건(${da.open_locked_krw.toLocaleString("ko-KR")}원) 매도 감시${da.replaced_by_bot_id ? ` → 청산 시 ${da.replaced_by_bot_id} 자동 복원` : ""}`;
                await db
                  .prepare(
                    `UPDATE bots
                     SET is_selected_for_live = 0, is_running = 0, allocation_ratio = 0,
                         target_capital_krw = 0, allocated_capital = ?, virtual_krw = 0,
                         drain_status = 'DRAINING', replaced_by_bot_id = ?, drain_started_at = ?,
                         last_status_msg = ?, updated_at = ?
                     WHERE bot_id = ?`
                  )
                  .run(da.open_locked_krw, da.replaced_by_bot_id, drainStarted, statusMsg, nowStr, b.bot_id);
              } else {
                const nextDrainStatus = b.drain_status === "DRAINING" ? "COMPLETED" : "NONE";
                await db
                  .prepare(
                    `UPDATE bots
                     SET is_selected_for_live = 0, is_running = 0, allocation_ratio = 0,
                         target_capital_krw = 0, allocated_capital = 0, virtual_krw = 0,
                         drain_status = ?, replaced_by_bot_id = NULL, drain_started_at = NULL,
                         last_status_msg = '실전 미선택 대기 중', updated_at = ?
                     WHERE bot_id = ?`
                  )
                  .run(nextDrainStatus, nowStr, b.bot_id);
              }
            }

            // 커밋 전 최종 DB 상태 90% 불변식 검증
            const verifyBots = await db.prepare("SELECT bot_id, virtual_krw FROM bots").all();
            const verifyOpenRow = await db.prepare("SELECT COALESCE(SUM(buy_amount), 0) AS total_locked FROM bot_positions WHERE status = 'OPEN'").get();
            const verifyCash = verifyBots.reduce((acc, row) => acc + Math.max(0, Math.floor(Number(row.virtual_krw || 0))), 0);
            const verifyTotalUsed = Math.max(0, Math.floor(Number(verifyOpenRow?.total_locked || 0))) + verifyCash;
            assertGlobal90CapInvariant({
              principalKrw,
              totalUsedCapital: verifyTotalUsed,
              maxDeployRatio: config.max_deploy_ratio,
              context: "executeWeeklyBotRotation:DB_COMMIT",
            });

            await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('last_synced_total_equity_krw', ?, ?)").run(String(principalKrw), nowStr);
            await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('deployable_capital_cap_krw', ?, ?)").run(String(calc.globalCapKrw), nowStr);
            await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('total_capital', ?, ?)").run(String(calc.globalCapKrw), nowStr);
            await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('capital_basis_mode', 'LIVE_TOTAL_EQUITY_90CAP', ?)").run(nowStr);
            await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('capital_configured', '1', ?)").run(nowStr);
            await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('zero_balance_halted', '0', ?)").run(nowStr);
            await db.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('zero_balance_reason', '', ?)").run(nowStr);
            await syncBotAccountsFromBots(db);
            await commitWriteTx(db);
          } catch (txErr) {
            await rollbackWriteTx(db);
            throw txErr;
          }

          const drainingPositionsCount = calc.drainingAssignments.reduce(
            (acc, d) => acc + ((allBots.find((x) => x.bot_id === d.bot_id)?.open_positions || []).length),
            0
          );
          return {
            success: true,
            principal_krw: principalKrw,
            global_cap_krw: calc.globalCapKrw,
            per_bot_target_krw: calc.perBotTargetKrw,
            total_capital: principalKrw,
            total_used_capital: calc.totalUsedCapital,
            reserved_cash_krw: calc.reservedCashKrw,
            utilization_pct: principalKrw > 0 ? Number(((calc.totalUsedCapital / principalKrw) * 100).toFixed(2)) : 0,
            reclaimed_virtual_krw: reclaimedFromDroppedKrw,
            total_transferable_krw: calc.totalAllocatedCash,
            actual_distributed_virtual_krw: calc.totalAllocatedCash,
            draining_positions_count: drainingPositionsCount,
            total_draining_locked_krw: calc.totalDrainingLocked,
            previous_bots: previousBotsSnapshot,
            elected_allocations: calc.electedAllocations,
            draining_assignments: calc.drainingAssignments,
          };
        });
      } else {
        const rankPriorityMap = Object.fromEntries(
          evaluation.champions.map((c) => [c.bot_id, Number(c.champion_rank || 999)])
        );
        const selected = evaluation.champions.map((c) => ({
          bot_id: c.bot_id,
          allocation_ratio: Number((Number(c.recommended_ratio || 0) / 100).toFixed(4)),
        }));

        applyRes = await applyLiveBotsSelection(selected, [], forcedCapital, {
          inheritRunningFromPrevious: ["SCHEDULED_WEEKLY","DAILY_REVIEW"].includes(triggerType),
          rankPriorityMap,
          skipLiveAccountSync,
        });
      }

      const electedSummaryItems = evaluation.champions.map((c) => ({
        bot_id: c.bot_id,
        nickname: c.nickname,
        name: c.name,
        strategy_group_code: c.strategy_group_code,
        strategy_group: c.strategy_group,
        strategy_group_label: c.strategy_group_label,
        champion_rank: c.champion_rank,
        allocation_ratio_pct: c.recommended_ratio,
        target_capital_krw: c.target_capital_krw || applyRes.per_bot_target_krw || 0,
        weekly_return_pct: c.weekly_return_pct,
        profit_rate_pct: c.profit_rate_pct,
        mdd_pct: c.mdd_pct,
        win_rate_pct: c.eval_win_rate_pct,
        weekly_trade_count: c.weekly_trade_count,
        rotation_score: c.rotation_score,
        evaluation_basis: c.evaluation_basis,
      }));

      const immediateTransferredKrw = Math.floor(
        Number(applyRes.total_transferable_krw ?? applyRes.reclaimed_virtual_krw ?? 0)
      );
      const champText = electedSummaryItems
        .map(
          (c) =>
            `[${c.strategy_group}] ${c.nickname}(${c.allocation_ratio_pct}%, 점수 ${c.rotation_score >= 0 ? "+" : ""}${c.rotation_score})`
        )
        .join(" · ");
      const capMetaText = isEquityTierMode
        ? ` | 기준자산 ${principalKrw.toLocaleString("ko-KR")}원 → ${electedSummaryItems.length}봇 균등(목표 ${Number(applyRes.per_bot_target_krw || 0).toLocaleString("ko-KR")}원) · 90% 상한(${Number(applyRes.global_cap_krw || 0).toLocaleString("ko-KR")}원) 중 ${Number(applyRes.utilization_pct || 0)}% 사용 · Draining 차감 ${Number(applyRes.total_draining_locked_krw || 0).toLocaleString("ko-KR")}원`
        : "";
      const summaryText = `${["SCHEDULED_WEEKLY","DAILY_REVIEW"].includes(triggerType) ? "자동" : "수동 즉시"} 로테이션 (${config.allocation_mode}): ${champText}${capMetaText}${evaluation.selection_reason ? ` | ${evaluation.selection_reason}` : ""} | 보호 포지션 ${applyRes.draining_positions_count}건 · 가용 원화 풀 ${immediateTransferredKrw.toLocaleString("ko-KR")}원(탈락 회수 ${Number(applyRes.reclaimed_virtual_krw || 0).toLocaleString("ko-KR")}원) 이관`;

      await db
        .prepare(
          `INSERT INTO auto_rotation_history (
             trigger_type, previous_bots_json, elected_bots_json,
             draining_positions_count, transferred_krw, summary_text, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          triggerType,
          JSON.stringify(applyRes.previous_bots || []),
          JSON.stringify(electedSummaryItems),
          Number(applyRes.draining_positions_count || 0),
          immediateTransferredKrw,
          summaryText,
          nowStr
        );

      await db
        .prepare(
          `UPDATE auto_rotation_config
           SET last_rotated_at = ?, next_rotation_at = ?, updated_at = ?
           WHERE id = 1`
        )
        .run(nowStr, nextRotStr, nowStr);

      console.log(`[Auto-Rotation] ${summaryText}`);
      dispatchMultiChannelNotification(
        db,
        {
          eventType: "WEEKLY_ROTATION",
          reason: summaryText,
        },
        { webPushBroadcastFn: broadcastWebPushNotification }
      ).catch(() => {});
      const status = await getRotationStatusPayload({ skipMarketFetch: skipLiveAccountSync });
      return {
        success: true,
        trigger_type: triggerType,
        summary_text: summaryText,
        elected_bots: electedSummaryItems,
        apply_result: applyRes,
        status,
      };
    } finally {
      isAutoRotationExecuting = false;
      setIsCapitalRebalancing(false);
    }
  }

  /**
   * [Antigravity-Doc] 탈락(Draining) 상태 봇의 미매도(OPEN) 포지션을 수동으로 즉시 시장가/지정가 청산하고
   * 회수된 원화를 후임 선출 봇 예산으로 자동 복원한다. (실전 담당 중인 활성 봇 포지션은 보호를 위해 거부)
   * @param {{positionId?:number|null, orderUuid?:string|null, botId?:string|null, reason?:string}} [params]
   * @returns {Promise<object>}
   */
  async function forceCloseDrainingPosition({
    positionId = null,
    orderUuid = null,
    botId = null,
    reason = "수동 즉시 청산 후 자금 복원",
  } = {}) {
    const db = getDb();
    let pos = null;
    if (positionId) {
      pos = await db.prepare("SELECT * FROM bot_positions WHERE id = ? AND status = 'OPEN'").get(Number(positionId));
    } else if (orderUuid) {
      pos = await db.prepare("SELECT * FROM bot_positions WHERE order_uuid = ? AND status = 'OPEN'").get(String(orderUuid));
    } else if (botId) {
      pos = await db.prepare("SELECT * FROM bot_positions WHERE bot_id = ? AND status = 'OPEN' ORDER BY id ASC LIMIT 1").get(normalizeBotId(botId));
    }
    if (!pos) {
      throw new Error("청산 가능한 미매도(OPEN) Draining 포지션을 찾을 수 없습니다.");
    }
    const botRow = await db.prepare("SELECT * FROM bots WHERE bot_id = ?").get(pos.bot_id);
    if (!botRow) {
      throw new Error(`봇(${pos.bot_id}) 정보를 찾을 수 없습니다.`);
    }
    if (Number(botRow.is_selected_for_live || 0) === 1) {
      throw new Error(`봇(${pos.bot_id})은 현재 실전 담당 중이며 Draining 상태가 아닙니다.`);
    }

    // 현재가 조회 (본인 volume 소수점 8자리 내림 정밀 지정 매도만 실행)
    const mkt = pos.market || pos.ticker;
    let curPrice = Number(pos.avg_buy_price || 0);
    try {
      const tkMap = await fetchUpbitTickersMap([mkt]);
      const tk = tkMap?.get(mkt);
      if (tk && Number(tk.trade_price) > 0) curPrice = Number(tk.trade_price);
    } catch {}
    const flooredVol = Math.floor(Number(pos.volume || 0) * 1e8) / 1e8;
    const targetPos = { ...pos, volume: flooredVol.toFixed(8) };

    const sold = await executeBotSellOrder(botRow, targetPos, curPrice, reason, {
      skipMarketFetch: process.env.AUTOCOIN_LIBRARY_MODE === "1",
    });
    if (!sold) {
      throw new Error(`[${botRow.nickname || botRow.bot_id}] ${mkt} 수동 청산 주문이 체결되지 않았습니다.`);
    }
    const status = await getRotationStatusPayload({ skipMarketFetch: process.env.AUTOCOIN_LIBRARY_MODE === "1" });
    return {
      success: true,
      bot_id: botRow.bot_id,
      market: mkt,
      position_id: pos.id,
      message: `[${botRow.nickname || botRow.bot_id}] ${mkt} 수동 청산 및 후임 봇 자금 자동 복원이 완료되었습니다.`,
      status,
    };
  }

  /**
   * [Antigravity-Doc] 매 분 주기 스케줄러가 호출하며, 설정된 요일/KST 시각 도달 및 당일 미실행 조건 충족 시
   * `executeWeeklyBotRotation({ triggerType: "SCHEDULED_WEEKLY" })`를 자동 트리거한다.
   * @returns {Promise<void>}
   */
  async function checkAndRunScheduledAutoRotation() {
    if (isAutoRotationExecuting) return;
    try {
      const db = getDb();
      const config = await getAutoRotationConfig(db);
      if (Number(config.is_enabled) !== 1) return;

      const kst = getKstCalendarParts(new Date());

      if (kst.hour < Number(config.rotation_hour_kst)) return;

      const lastRotated = String(config.last_rotated_at || "");
      if (lastRotated && lastRotated.slice(0, 10) === kst.dateStr) {
        const lastHour = Number(lastRotated.slice(11, 13));
        if (!Number.isNaN(lastHour) && lastHour >= Number(config.rotation_hour_kst)) {
          return;
        }
      }

      const daily = kst.dayOfWeek !== Number(config.rotation_day_of_week);
      if (daily) {
        const evaluation=await evaluateWeeklyStrategyChampions(db,{allocationMode:config.allocation_mode,minWeeklyTrades:config.min_weekly_trades});
        const selected=evaluation.bots.filter(b=>b.is_selected_for_live);
        const last=await db.prepare("SELECT elected_bots_json FROM auto_rotation_history ORDER BY id DESC LIMIT 1").get();
        if (last?.elected_bots_json!=="[]" && selected.some(b=>b.live_eligible)) return;
      }
      console.log(
        `[Auto-Rotation Scheduler] KST ${kst.timestampStr} 예약 시점 도래 (요일=${config.rotation_day_of_week}, 시=${config.rotation_hour_kst}) -> 주간 전략별 1위 봇 자동 선출 실행`
      );
      await executeWeeklyBotRotation({ triggerType: daily ? "DAILY_REVIEW" : "SCHEDULED_WEEKLY" });
    } catch (err) {
      console.warn("[Auto-Rotation Scheduler] 스케줄러 오류:", err.message);
    }
  }

  return {
    withDbWriteLock,
    applyLiveBotsSelection,
    getWeeklySundaySlotInfo,
    getLlmWeeklyBotSelectionStatus,
    runLlmWeeklyBotSelection,
    checkAndRunScheduledLlmWeeklyBotSelection,
    parseKstTimestampMs,
    getAutoRotationConfig,
    updateAutoRotationConfig,
    getRotationStatusPayload,
    executeWeeklyBotRotation,
    forceCloseDrainingPosition,
    checkAndRunScheduledAutoRotation,
  };
}
