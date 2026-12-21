import ReviewsTab from "./components/tabs/ReviewsTab.jsx";
import StrategyReport from "./components/StrategyReport.jsx";
/**
 * [Antigravity-Doc] autoCoinTrade 프론트엔드 메인 React 애플리케이션 (App.jsx)
 *
 * ■ 전체 아키텍처
 *   - 단일 진입점 SPA 구조로 초기 설정 마법사(Setup Wizard), 일일 입장 코드 게이트(Gate Auth),
 *     5대 핵심 메뉴 탭(거래현황/trades, 가상 Arena/arena·algo-lab, 통계/stats, 뉴스·AI/news, 설정/settings)
 *     및 각종 모달(알림, 변경이력, 백테스트, 캔들+타점 마커 차트)을 통합 관리한다.
 *   - 파일 상단부(L1~L1436)에는 전역 fetch 인터셉터, 금액/날짜 포맷터, 자금 배분 프리뷰 계산기,
 *     10대 봇 전략군 메타 상수, 장세/AI 게이트웨이 판정 헬퍼, SVG 차트 컴포넌트,
 *     SSE 마크다운 정제기(`sanitizeBriefingMarkdown`) 및 마크다운 렌더러를 배치한다.
 *   - 파일 하단부(`export default function App()`)에는 상태/Ref 선언, 콜백/핸들러/useEffect 훅,
 *     조건부 초기 게이트 렌더링, 메인 대시보드 JSX 마크업을 순차 배치한다.
 *
 * ■ 필수 불변 규칙
 *   1. TDZ(Temporal Dead Zone) 방어: `useEffect` 내부에서 참조하는 모든 `useCallback` / 상태 / 헬퍼는
 *      반드시 해당 `useEffect` 선언보다 상단에 위치해야 하며, Hook 선언 순서를 임의로 변경하면 안 된다.
 *   2. 상대경로 API 호출 규칙: `API_BASE = ""`를 유지해 모든 백엔드 요청을 `"/api/..."` 상대경로로 호출함으로써
 *      Nginx/Vite 리버스 프록시 및 동일 출처(same-origin) HttpOnly 인증 쿠키 전송을 보장한다.
 */
import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  formatKRW,
  formatCoinUnitPrice,
  formatWithCommas,
  parseNumericInput,
  formatDateTimeKST,
  computeAllocationPreview,
  renderColoredProfit,
  getTodayKSTDateString,
  isDailyGateAuthValid,
} from "./utils/formatters.jsx";
import {
  ALL_BOT_IDS_UI,
  BOT_SHORT_LABELS_UI,
  LEGACY_BOT_OVERRIDE_ALIAS_UI,
  STRATEGY_GROUP_ORDER_UI,
  STRATEGY_GROUP_META_UI,
  BOT_STRATEGY_META_UI,
  getBotStrategyMeta,
  renderStrategyGroupBadge,
  parseRegimeBotOverrides,
  parseRegimeBlacklist,
  getMarketRegimeMeta,
  getBotGatewayBadgeInfo,
} from "./utils/regimeHelpers.jsx";
import { sanitizeBriefingMarkdown, renderSimpleMarkdown } from "./utils/markdownHelpers.js";
import ProfitTrendSection from "./components/charts/ProfitTrendSection.jsx";
import MonthlyAssetGrowthChart from "./components/charts/MonthlyAssetGrowthChart.jsx";
import MarkdownViewer from "./components/common/MarkdownViewer.jsx";
import BacktestModal from "./components/modals/BacktestModal.jsx";
import TradeChartModal from "./components/modals/TradeChartModal.jsx";
import StatsTab from "./components/tabs/StatsTab.jsx";
import ArenaTab from "./components/tabs/ArenaTab.jsx";
import NewsTab from "./components/tabs/NewsTab.jsx";
import SettingsTab from "./components/tabs/SettingsTab.jsx";

// [Antigravity-Doc] 동일 출처 상대경로 API 호출 기준점 ("" 유지 → "/api/..." 형태로 호출)
const API_BASE = "";

/**
 * [Antigravity-Doc] 전역 401 미인증 응답 처리 콜백 및 window.fetch 래핑 인터셉터
 * - 동일 출처 `/api/*` 요청에 `credentials: "same-origin"`을 자동 주입해 HttpOnly 세션 쿠키를 동반한다.
 * - 인증 검증/세션/로그아웃 API 외의 요청에서 401 응답이 수신되면 클라이언트 스토리지 인증 플래그를 즉시 파기하고
 *   `onApiUnauthorizedHandler`를 호출해 로그인 게이트 화면으로 안전하게 되돌린다.
 */
let onApiUnauthorizedHandler = null;
if (typeof window !== "undefined" && !window.__autoCoinFetchWrapped) {
  window.__autoCoinFetchWrapped = true;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const urlStr = typeof input === "string" ? input : input?.url || "";
    const isSameOriginApi =
      urlStr.startsWith("/api/") ||
      (typeof window.location?.origin === "string" && urlStr.startsWith(`${window.location.origin}/api/`));
    const nextInit = isSameOriginApi ? { credentials: "same-origin", ...init } : init;
    const resp = await nativeFetch(input, nextInit);
    if (
      isSameOriginApi &&
      resp.status === 401 &&
      !urlStr.includes("/api/auth/verify") &&
      !urlStr.includes("/api/auth/session") &&
      !urlStr.includes("/api/auth/logout")
    ) {
      try {
        sessionStorage.removeItem("autoCoinTrade_auth");
        localStorage.removeItem("autoCoinTrade_auth");
        sessionStorage.removeItem("autoCoinTrade_auth_date");
        localStorage.removeItem("autoCoinTrade_auth_date");
      } catch {}
      if (typeof onApiUnauthorizedHandler === "function") {
        onApiUnauthorizedHandler();
      }
    }
    return resp;
  };
}


/**
 * [Antigravity-Doc] autoCoinTrade 메인 루트 컴포넌트 (`App`)
 * - 인증 게이트, 초기 설치 마법사, 실시간 대시보드(거래현황/가상 Arena/통계/뉴스·AI/설정) 및 모달 상태를 통합 관리한다.
 */
export default function App() {
  // [Antigravity-Doc] 1) 입장 코드 인증 상태 (백엔드 HttpOnly 서명 쿠키 세션 검증 + KST 날짜 만료)
  const [authenticated, setAuthenticated] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [entryCodeInput, setEntryCodeInput] = useState("");
  const [gateError, setGateError] = useState("");

  // [Antigravity-Doc] 프로젝트 버전 및 변경 이력(history.md) 모달 상태
  const [appVersion, setAppVersion] = useState("0.0.36");
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyContent, setHistoryContent] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);

  // [Antigravity-Doc] 1-1) 초기 설정 마법사 (Setup Wizard) 진행 및 5단계 온보딩 상태
  const [setupConfigured, setSetupConfigured] = useState(true);
  const [setupChecking, setSetupChecking] = useState(true);
  const [showSetupWizard, setShowSetupWizard] = useState(false);
  const [wizardStep, setWizardStep] = useState(1);
  const [wizardMaxStep, setWizardMaxStep] = useState(1);
  const [wizardStepError, setWizardStepError] = useState("");
  const [showWizardEntryCode, setShowWizardEntryCode] = useState(false);

  // [Antigravity-Doc] 초기 설정 마법사 5단계 폼 입력 데이터 (보안·모드, DB, 업비트 API, AI·알림, 최종 설치)
  const [wizardForm, setWizardForm] = useState({
    entryCode: "",
    tradeMode: "paper",
    initialCapital: 10000000,
    isDocker: false,
    dbType: "sqlite",
    dbConfig: {
      host: "127.0.0.1",
      port: 5432,
      database: "coin_trader",
      user: "coin_trader",
      password: "",
      hasDefaultPassword: false,
    },
    upbitAccessKey: "",
    upbitSecretKey: "",
    skipUpbit: false,
    geminiApiKey: "",
    useLocalOllamaNews: false,
    ollamaBaseUrl: "http://host.docker.internal:11434",
    ollamaNewsModel: "qwen3-news",
    telegramBotToken: "",
    telegramChatId: "",
    discordWebhookUrl: "",
  });

  const [dbTestState, setDbTestState] = useState({ loading: false, passed: false, result: null, error: null });
  const [keysTestState, setKeysTestState] = useState({ loading: false, passed: false, result: null, error: null });
  const [aiTestState, setAiTestState] = useState({ loading: false, passed: false, result: null, error: null });
  const [installState, setInstallState] = useState({
    installing: false,
    progress: 0,
    currentStepIndex: 0,
    error: null,
  });

  /**
   * [Antigravity-Doc] 초기 설치(Setup Wizard) 완료 여부 및 현재 환경 설정 요약을 백엔드에서 조회한다.
   * - 미설정(`is_configured === false`) 시 자동으로 Step 1부터 단계별 초기 설정 마법사를 연다.
   */
  const fetchSetupStatus = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/setup/status`);
      if (resp.ok) {
        const data = await resp.json();
        const configured = Boolean(data.is_configured);
        setSetupConfigured(configured);
        setShowSetupWizard(!configured);
        if (!configured) {
          setWizardStep(1);
          setWizardMaxStep(1);
        }
        if (data.version) {
          setAppVersion(data.version);
        }
        if (data.current_env) {
          const envDbCfg = data.current_env.db_config || {};
          const envOllama = data.current_env.ollama_config || {};
          setWizardForm((prev) => ({
            ...prev,
            isDocker: Boolean(data.current_env.is_docker),
            tradeMode: data.current_env.trade_mode || "paper",
            initialCapital: data.current_env.initial_capital || 10000000,
            dbType: data.current_env.db_mode === "postgres_hybrid" ? "server" : "sqlite",
            dbConfig: {
              ...prev.dbConfig,
              host: envDbCfg.host || prev.dbConfig.host,
              port: envDbCfg.port || prev.dbConfig.port,
              database: envDbCfg.database || prev.dbConfig.database,
              user: envDbCfg.user || prev.dbConfig.user,
              hasDefaultPassword: Boolean(envDbCfg.has_default_password),
            },
            useLocalOllamaNews: Boolean(envOllama.use_local_ollama_news),
            ollamaBaseUrl: envOllama.ollama_base_url || prev.ollamaBaseUrl,
            ollamaNewsModel: envOllama.ollama_news_model || prev.ollamaNewsModel,
          }));
        }
      }
    } catch (err) {
      console.warn("Setup status fetch error:", err.message);
    } finally {
      setSetupChecking(false);
    }
  }, []);

  /**
   * [Antigravity-Doc] 버전 변경 이력(`history.md`) 모달을 열고, 캐시된 내용이 없으면 `/api/version/history`에서 로드한다.
   */
  const openHistoryModal = useCallback(async () => {
    setHistoryModalOpen(true);
    if (!historyContent) {
      setHistoryLoading(true);
      try {
        const resp = await fetch(`${API_BASE}/api/version/history`);
        const data = await resp.json();
        if (data && data.history) {
          setHistoryContent(data.history);
        } else {
          setHistoryContent("버전 변경 이력(history.md)을 불러올 수 없습니다.");
        }
      } catch (err) {
        setHistoryContent(`버전 변경 이력 로드 오류: ${err.message}`);
      } finally {
        setHistoryLoading(false);
      }
    }
  }, [historyContent]);

  /**
   * [Antigravity-Doc] 마운트 시 전역 401 미인증 핸들러를 등록해 세션 만료 시 즉시 로그인 게이트로 전환한다.
   * - 언마운트 시 핸들러 참조를 null로 해제해 메모리 누수를 방지한다.
   */
  useEffect(() => {
    onApiUnauthorizedHandler = () => {
      setAuthenticated(false);
      setEntryCodeInput("");
      setGateError("인증 세션이 만료되었거나 무효화되었습니다. 입장 코드를 다시 입력해주세요.");
    };
    return () => {
      onApiUnauthorizedHandler = null;
    };
  }, []);

  /**
   * [Antigravity-Doc] 앱 최초 마운트 시 초기 설정 상태(`/api/setup/status`), HttpOnly 인증 세션(`/api/auth/session`),
   * 현재 앱 버전(`/api/version`)을 병렬 조회해 초기 화면 분기(마법사 / 게이트 / 대시보드)를 결정한다.
   */
  useEffect(() => {
    fetchSetupStatus();
    fetch(`${API_BASE}/api/auth/session`)
      .then((r) => r.json())
      .then((data) => {
        if (data && data.authenticated) {
          const today = getTodayKSTDateString();
          sessionStorage.setItem("autoCoinTrade_auth", "true");
          localStorage.setItem("autoCoinTrade_auth", "true");
          sessionStorage.setItem("autoCoinTrade_auth_date", today);
          localStorage.setItem("autoCoinTrade_auth_date", today);
          setAuthenticated(true);
        } else {
          sessionStorage.removeItem("autoCoinTrade_auth");
          localStorage.removeItem("autoCoinTrade_auth");
          sessionStorage.removeItem("autoCoinTrade_auth_date");
          localStorage.removeItem("autoCoinTrade_auth_date");
          setAuthenticated(false);
        }
      })
      .catch(() => setAuthenticated(false))
      .finally(() => setAuthChecking(false));

    fetch(`${API_BASE}/api/version`)
      .then((r) => r.json())
      .then((data) => {
        if (data && data.version) {
          setAppVersion(data.version);
        }
      })
      .catch(() => {});
  }, [fetchSetupStatus]);

  /**
   * [Antigravity-Doc] 초기 설정 마법사 Step 2: 입력된 PostgreSQL 서버 접속 정보로 DB 연결 테스트(`/api/setup/test-db`)를 수행한다.
   */
  const handleTestDbConnection = async () => {
    setWizardStepError("");
    setDbTestState({ loading: true, passed: false, result: null, error: null });
    try {
      const resp = await fetch(`${API_BASE}/api/setup/test-db`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(wizardForm.dbConfig),
      });
      const data = await resp.json();
      if (data.ok) {
        setDbTestState({ loading: false, passed: true, result: data.message, error: null });
      } else {
        setDbTestState({ loading: false, passed: false, result: null, error: data.error || "DB 서버에 연결할 수 없습니다." });
      }
    } catch (err) {
      setDbTestState({ loading: false, passed: false, result: null, error: `네트워크 오류: ${err.message}` });
    }
  };

  /**
   * [Antigravity-Doc] 초기 설정 마법사 Step 3: 업비트 Open API 키 유효성을 `/api/setup/test-keys`로 검증한다.
   */
  const handleTestApiKeys = async () => {
    setWizardStepError("");
    setKeysTestState({ loading: true, passed: false, result: null, error: null });
    try {
      const resp = await fetch(`${API_BASE}/api/setup/test-keys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          upbit_access_key: wizardForm.upbitAccessKey,
          upbit_secret_key: wizardForm.upbitSecretKey,
          skip_upbit: wizardForm.skipUpbit,
          only_upbit: true,
        }),
      });
      const data = await resp.json();
      if (data.ok) {
        setKeysTestState({
          loading: false,
          passed: true,
          result: data.upbit?.message || "업비트 Open API 연동 성공",
          error: null,
        });
      } else {
        setKeysTestState({
          loading: false,
          passed: false,
          result: null,
          error: data.upbit?.error || "업비트 API 키 검증에 실패했습니다.",
        });
      }
    } catch (err) {
      setKeysTestState({ loading: false, passed: false, result: null, error: `네트워크 오류: ${err.message}` });
    }
  };

  /**
   * [Antigravity-Doc] 초기 설정 마법사 Step 4: Gemini API, 로컬 Ollama 서버, Telegram 봇 토큰을 `/api/setup/test-ai`로 검증한다.
   */
  const handleTestAiAndNotify = async () => {
    setWizardStepError("");
    setAiTestState({ loading: true, passed: false, result: null, error: null });
    try {
      const resp = await fetch(`${API_BASE}/api/setup/test-ai`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gemini_api_key: wizardForm.geminiApiKey,
          use_local_ollama_news: wizardForm.useLocalOllamaNews,
          ollama_base_url: wizardForm.ollamaBaseUrl,
          ollama_news_model: wizardForm.ollamaNewsModel,
          telegram_bot_token: wizardForm.telegramBotToken,
        }),
      });
      const data = await resp.json();
      if (data.ok) {
        const summaryParts = [];
        if (data.gemini && !data.gemini.skipped) summaryParts.push(data.gemini.message);
        if (data.ollama && !data.ollama.skipped) summaryParts.push(data.ollama.message);
        if (data.telegram && !data.telegram.skipped) summaryParts.push(data.telegram.message);
        setAiTestState({
          loading: false,
          passed: true,
          result: summaryParts.length > 0 ? summaryParts.join(" · ") : "AI/알림 기본 구성 확인 완료",
          error: null,
        });
      } else {
        const errs = [];
        if (data.gemini && !data.gemini.ok) errs.push(`[Gemini] ${data.gemini.error}`);
        if (data.ollama && !data.ollama.ok) errs.push(`[Ollama] ${data.ollama.error}`);
        if (data.telegram && !data.telegram.ok) errs.push(`[Telegram] ${data.telegram.error}`);
        setAiTestState({
          loading: false,
          passed: false,
          result: null,
          error: errs.join(" / ") || "AI 또는 알림 연동 확인에 실패했습니다.",
        });
      }
    } catch (err) {
      setAiTestState({ loading: false, passed: false, result: null, error: `네트워크 오류: ${err.message}` });
    }
  };

  /**
   * [Antigravity-Doc] 초기 설정 마법사 단계 이동 가드 — 이미 통과한 단계로만 직접 이동 허용 (건너뛰기 차단)
   */
  const handleGoToWizardStep = (targetStep) => {
    if (installState.installing) return;
    if (targetStep <= wizardMaxStep) {
      setWizardStepError("");
      setWizardStep(targetStep);
    }
  };

  /**
   * [Antigravity-Doc] 초기 설정 마법사 현재 단계의 필수 항목을 검증하고 통과 시에만 다음 단계로 전진시킨다.
   */
  const handleNextWizardStep = () => {
    setWizardStepError("");

    if (wizardStep === 1) {
      const code = wizardForm.entryCode.trim();
      if (code.length < 4) {
        setWizardStepError("보안을 위해 웹 대시보드 입장 코드는 최소 4자 이상 입력해주세요.");
        return;
      }
      if (!Number.isFinite(Number(wizardForm.initialCapital)) || Number(wizardForm.initialCapital) < 100000) {
        setWizardStepError("초기 운용 시드는 최소 100,000원 이상으로 설정해주세요.");
        return;
      }
    } else if (wizardStep === 2) {
      if (wizardForm.dbType === "server") {
        if (!wizardForm.dbConfig.host.trim() || !wizardForm.dbConfig.database.trim() || !wizardForm.dbConfig.user.trim()) {
          setWizardStepError("PostgreSQL 호스트, 데이터베이스명, 계정 ID를 모두 입력해주세요.");
          return;
        }
        if (!dbTestState.passed) {
          setWizardStepError("PostgreSQL 서버 연동 모드는 먼저 [🔌 DB 서버 연결 테스트]를 통과해야 다음 단계로 진행할 수 있습니다.");
          return;
        }
      }
    } else if (wizardStep === 3) {
      const isLive = wizardForm.tradeMode === "live";
      if (isLive) {
        if (!wizardForm.upbitAccessKey.trim() || !wizardForm.upbitSecretKey.trim()) {
          setWizardStepError("실거래 모드에서는 업비트 Access Key와 Secret Key 입력이 필수입니다.");
          return;
        }
        if (!keysTestState.passed) {
          setWizardStepError("실거래 안전을 위해 먼저 [🔑 업비트 API 연동 테스트]를 실행하여 계좌 연결을 확인해주세요.");
          return;
        }
      } else if (!wizardForm.skipUpbit) {
        if (!wizardForm.upbitAccessKey.trim() || !wizardForm.upbitSecretKey.trim()) {
          setWizardStepError("업비트 API 키를 입력하거나, 모의투자만 먼저 시작하려면 '업비트 키 나중에 등록(건너뛰기)'을 선택해주세요.");
          return;
        }
        if (!keysTestState.passed) {
          setWizardStepError("입력하신 업비트 API 키의 정상 여부를 [🔑 업비트 API 연동 테스트]로 먼저 확인해주세요.");
          return;
        }
      }
    } else if (wizardStep === 4) {
      if (wizardForm.useLocalOllamaNews) {
        if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(wizardForm.ollamaBaseUrl.trim())) {
          setWizardStepError("로컬 Ollama 사용 시 유효한 서버 URL(예: http://host.docker.internal:11434)을 입력해주세요.");
          return;
        }
        if (!wizardForm.ollamaNewsModel.trim()) {
          setWizardStepError("사용할 로컬 Ollama 모델명(예: qwen3-news)을 입력해주세요.");
          return;
        }
      }
      const hasTgToken = Boolean(wizardForm.telegramBotToken.trim());
      const hasTgChat = Boolean(wizardForm.telegramChatId.trim());
      if (hasTgToken !== hasTgChat) {
        setWizardStepError("Telegram 알림을 연동하려면 Bot Token과 Chat ID를 모두 입력해주세요. (미사용 시 둘 다 비워두세요)");
        return;
      }
    }

    const next = Math.min(5, wizardStep + 1);
    setWizardStep(next);
    setWizardMaxStep((prev) => Math.max(prev, next));
  };

  /**
   * [Antigravity-Doc] 초기 설정 마법사 Step 5: 입력한 전체 설정을 `/api/setup/complete`에 저장하고 설치 진행률 UI를 갱신한 뒤
   * 당일 인증 세션을 활성화하고 메인 대시보드 초기 데이터를 즉시 로드한다.
   */
  const handleCompleteSetup = async () => {
    setWizardStepError("");
    setInstallState({ installing: true, progress: 15, currentStepIndex: 0, error: null });

    try {
      await new Promise((r) => setTimeout(r, 350));
      setInstallState((prev) => ({ ...prev, progress: 35, currentStepIndex: 1 }));

      const resp = await fetch(`${API_BASE}/api/setup/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entry_code: wizardForm.entryCode.trim(),
          trade_mode: wizardForm.tradeMode,
          initial_capital: wizardForm.initialCapital,
          db_type: wizardForm.dbType,
          db_config: wizardForm.dbConfig,
          upbit_access_key: wizardForm.upbitAccessKey.trim(),
          upbit_secret_key: wizardForm.upbitSecretKey.trim(),
          skip_upbit: wizardForm.tradeMode === "live" ? false : wizardForm.skipUpbit,
          gemini_api_key: wizardForm.geminiApiKey.trim(),
          use_local_ollama_news: wizardForm.useLocalOllamaNews,
          ollama_base_url: wizardForm.ollamaBaseUrl.trim(),
          ollama_news_model: wizardForm.ollamaNewsModel.trim(),
          telegram_bot_token: wizardForm.telegramBotToken.trim(),
          telegram_chat_id: wizardForm.telegramChatId.trim(),
          discord_webhook_url: wizardForm.discordWebhookUrl.trim(),
        }),
      });

      setInstallState((prev) => ({ ...prev, progress: 65, currentStepIndex: 2 }));
      await new Promise((r) => setTimeout(r, 350));
      setInstallState((prev) => ({ ...prev, progress: 85, currentStepIndex: 3 }));

      const data = await resp.json();
      if (resp.ok && data.ok) {
        setInstallState((prev) => ({ ...prev, progress: 100, currentStepIndex: 4 }));
        await new Promise((r) => setTimeout(r, 450));

        const today = getTodayKSTDateString();
        sessionStorage.setItem("autoCoinTrade_auth", "true");
        localStorage.setItem("autoCoinTrade_auth", "true");
        sessionStorage.setItem("autoCoinTrade_auth_date", today);
        localStorage.setItem("autoCoinTrade_auth_date", today);

        setAuthenticated(true);
        setSetupConfigured(true);
        setShowSetupWizard(false);
        setInstallState({ installing: false, progress: 0, currentStepIndex: 0, error: null });

        fetchOverviewAndBots(true);
        fetchUpbitStatus();
        fetchTradeMode();
        fetchEntryCode();
      } else {
        setInstallState((prev) => ({
          ...prev,
          installing: false,
          error: data.message || "설치 진행 중 오류가 발생했습니다.",
        }));
      }
    } catch (err) {
      setInstallState((prev) => ({
        ...prev,
        installing: false,
        error: `서버 통신 오류: ${err.message}`,
      }));
    }
  };

  // [Antigravity-Doc] 2) 좌측 네비게이션 메뉴 상태 (trades: 실제거래 | arena: 가상경쟁 | stats: 통계 | news: 뉴스·AI | settings: 설정)
  const [activeMenu, setActiveMenu] = useState(() => {
    if (new URLSearchParams(window.location.search).get("menu")==="reviews") return "reviews";
    const saved =
      sessionStorage.getItem("autoCoinTrade_menu") ||
      localStorage.getItem("autoCoinTrade_menu") ||
      "trades";
    return saved === "algo-lab" ? "arena" : saved;
  });

  // [Antigravity-Doc] 3) 업비트 Open API / WebSocket 통신 상태 (초록: 정상 / 노랑: 지연 / 빨강: 불가 + 지연시간·사유 툴팁)
  const [upbitStatus, setUpbitStatus] = useState({
    status: "green",
    label: "정상통신",
    latency_ms: 45,
    reason: "업비트 Open API 통신 상태 확인 중...",
    checked_at: "",
  });

  // [Antigravity-Doc] 4) 실전 봇 목록, 선택된 봇 ID, 거래내역(20건 페이징), 기간별 통계(일간/주간/월간) 상태 그룹
  const [bots, setBots] = useState([]);
  const [selectedBotId, setSelectedBotId] = useState(() => {
    const saved =
      sessionStorage.getItem("autoCoinTrade_bot") ||
      localStorage.getItem("autoCoinTrade_bot") ||
      "bot_01";
    if (saved === "bot_volatility") return "bot_01";
    if (saved === "bot_dual_momentum") return "bot_03";
    if (saved === "bot_bollinger_reversal") return "bot_05";
    return saved;
  });
  const [trades, setTrades] = useState([]);
  // 실시간 매매(실제거래 현황) 거래 내역 게시판 페이징 상태 (한 페이지 20건 고정)
  const [tradePage, setTradePage] = useState(1);
  const [tradeLimit] = useState(20);
  const [tradeTotal, setTradeTotal] = useState(0);
  const [tradeTotalPages, setTradeTotalPages] = useState(1);
  const [tradeLoading, setTradeLoading] = useState(false);
  const tradePageRef = useRef(1);
  const [stats, setStats] = useState({
    start_date: "2026.10.01",
    daily: [],
    weekly: [],
    monthly: [],
    coin_ranking: [],
    monthly_assets: null,
  });
  const [statsPeriodTab, setStatsPeriodTab] = useState(() => {
    return (
      sessionStorage.getItem("autoCoinTrade_statsTab") ||
      localStorage.getItem("autoCoinTrade_statsTab") ||
      "daily"
    );
  });

  // [Antigravity-Doc] 5) 설정 화면용 상태 그룹 (총 운용 원금, 봇별 배분 비율, 봇 설정 폼, 업비트 실계좌 조회 결과, 입장 코드 관리)
  const [totalCapitalInput, setTotalCapitalInput] = useState("");
  const [ratioInputs, setRatioInputs] = useState({});
  const [botEditForms, setBotEditForms] = useState({});
  const [upbitAccount, setUpbitAccount] = useState({
    loading: false,
    success: false,
    krw_balance: null,
    orderable_krw: null,
    total_buy_krw: null,
    total_eval_krw: null,
    total_asset_krw: null,
    eval_profit_krw: null,
    eval_profit_pct: null,
    krw_locked: null,
    krw_total: null,
    holdings: [],
    untracked_holdings: [],
    message: "",
    checked_at: "",
  });
  const fileInputRef = useRef(null);

  // 입장 코드 관리 상태 (기본: stock)
  const [entryCodeSetting, setEntryCodeSetting] = useState("");
  const [newEntryCodeInput, setNewEntryCodeInput] = useState("");
  const [newEntryCodeConfirm, setNewEntryCodeConfirm] = useState("");
  const [entryCodeMsg, setEntryCodeMsg] = useState(null);
  const [entryCodeLoading, setEntryCodeLoading] = useState(false);
  const [showEntryCode, setShowEntryCode] = useState(false);

  // [Antigravity-Doc] 6) 공용 알림 모달, 잔고 0원 경고 플래그 및 5중 실전 중복 주문 가드레일 상태 그룹
  const [modalInfo, setModalInfo] = useState({
    open: false,
    title: "",
    message: "",
    type: "info",
  });
  const [zeroBalanceAlerted, setZeroBalanceAlerted] = useState(false);

  // 6-1) 5중 실전 중복 주문 가드레일 상태 & 비상 정지 모달 추적 ref
  const [guardrailStatus, setGuardrailStatus] = useState(null);
  const [guardrailResetLoading, setGuardrailResetLoading] = useState(false);
  const guardrailAlertedAtRef = useRef("");

  // [Antigravity-Doc] 7) 듀얼 AI 마켓 브리핑, 장세 레짐 게이트웨이, Gemini 일일 쿼터, SSE 타이핑 스트리밍, 로컬 Ollama 및 주간 봇 선출 상태 그룹
  const [aiBriefing, setAiBriefing] = useState({
    has_key: false,
    masked_key: "",
    latest: null,
    last_trigger_type: "MANUAL",
  });
  const [regimeFilter, setRegimeFilter] = useState(null);
  const [geminiQuota, setGeminiQuota] = useState({
    daily_total_limit: 20,
    auto_reserved_count: 6,
    manual_limit: 14,
    manual_used: 0,
    auto_used: 0,
    remaining_calls: 14,
    schedule_hours: [0, 4, 8, 12, 16, 20],
    next_scheduled_at: "",
  });
  const [geminiQuotaNotice, setGeminiQuotaNotice] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiKeyInput, setAiKeyInput] = useState("");
  const [showAiKeyConfig, setShowAiKeyConfig] = useState(false);
  const [isAiBriefingExpanded, setIsAiBriefingExpanded] = useState(false);

  // 실시간 스트리밍 & 한 글자씩 타이핑(Typewriter) 상태
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [streamingMeta, setStreamingMeta] = useState(null);
  const typewriterQueueRef = useRef("");
  const typingTimerRef = useRef(null);
  const isStreamDoneRef = useRef(false);
  const isAiBusyRef = useRef(false);
  const activeStreamAbortControllerRef = useRef(null);

  // 7-0) 로컬 Ollama(qwen3-news) 30분 단기 엔진 상태 & 설정 폼
  const [ollamaStatus, setOllamaStatus] = useState({
    enabled: true,
    url: "http://192.168.0.100:11434",
    reachable: false,
    model: "qwen3-news",
    latency_ms: 0,
  });
  const [ollamaForm, setOllamaForm] = useState({
    use_local_ollama_news: true,
    ollama_base_url: "http://192.168.0.100:11434",
    ollama_news_model: "qwen3-news",
    ollama_timeout_ms: 120000,
  });
  const [ollamaSaving, setOllamaSaving] = useState(false);
  const [ollamaSaveMsg, setOllamaSaveMsg] = useState(null);

  // 7-1) AI 주간 봇 자동 추천 & 편성 상태 (1주일 주기)
  const [weeklyBotSelection, setWeeklyBotSelection] = useState({
    has_selection: false,
    last_run: null,
    next_scheduled_run: null,
    days_remaining: 7,
    selection: null,
  });
  const [weeklyBotLoading, setWeeklyBotLoading] = useState(false);
  const [isWeeklyBotExpanded, setIsWeeklyBotExpanded] = useState(true);

  // [Antigravity-Doc] 8~10) 뉴스 피드(50건 페이징/검색), 뉴스 기반 AI SSE 스트리밍, 웹푸시(ServiceWorker/VAPID) 및 Ref 상태 그룹
  const [newsList, setNewsList] = useState([]);
  const [newsTotal, setNewsTotal] = useState(0);
  const [newsPage, setNewsPage] = useState(1);
  const [newsTotalPages, setNewsTotalPages] = useState(1);
  const [newsKeyword, setNewsKeyword] = useState("");
  const [newsStartDate, setNewsStartDate] = useState("");
  const [newsEndDate, setNewsEndDate] = useState("");
  const [newsLoading, setNewsLoading] = useState(false);
  const [newsRefreshing, setNewsRefreshing] = useState(false);
  const [newsNotice, setNewsNotice] = useState("");

  // 9) 뉴스 기반 AI 종합 판단 및 실시간 스트리밍 상태 (요구사항: 접을 수 있는 영역, 한 글자씩 스트리밍 타이핑)
  const [isNewsAiExpanded, setIsNewsAiExpanded] = useState(true);
  const [newsAiLoading, setNewsAiLoading] = useState(false);
  const [isNewsStreaming, setIsNewsStreaming] = useState(false);
  const [newsStreamingText, setNewsStreamingText] = useState("");
  const [newsStreamingMeta, setNewsStreamingMeta] = useState(null);
  const [newsAiBriefing, setNewsAiBriefing] = useState({
    has_key: false,
    masked_key: "",
    latest: null,
    last_trigger_type: "MANUAL",
  });
  const newsTypewriterQueueRef = useRef("");
  const newsTypingTimerRef = useRef(null);
  const isNewsStreamDoneRef = useRef(false);
  const isNewsAiBusyRef = useRef(false);
  const activeNewsStreamAbortControllerRef = useRef(null);

  // 10) 웹푸시(Web Push) 알림 상태
  const [notificationPermission, setNotificationPermission] = useState(
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "default"
  );
  const [isPushSubscribed, setIsPushSubscribed] = useState(false);
  const [pushToast, setPushToast] = useState({ show: false, title: "", message: "" });
  const lastBriefingIdRef = useRef(null);
  const lastPushNotifiedTimeRef = useRef(0);
  const pushToastTimerRef = useRef(null);
  const newsNoticeTimerRef = useRef(null);
  const newsFilterRef = useRef({ keyword: "", startDate: "", endDate: "" });
  const isLiveConfigDirtyRef = useRef(false);

  /**
   * [Antigravity-Doc] 뉴스 검색/날짜 필터 변경 시 최신 필터 값을 ref에 동기화해 폴링·비동기 콜백에서 stale closure를 방지한다.
   */
  useEffect(() => {
    newsFilterRef.current = {
      keyword: newsKeyword,
      startDate: newsStartDate,
      endDate: newsEndDate,
    };
  }, [newsKeyword, newsStartDate, newsEndDate]);

  /**
   * [Antigravity-Doc] 뉴스 AI SSE 스트리밍 버퍼(`newsTypewriterQueueRef`)를 18ms 간격으로 1~4글자씩 꺼내 타자기 효과를 연출한다.
   * - 큐가 비고 스트림 종료 플래그가 true가 되면 인터벌을 해제하고 `isNewsStreaming`을 false로 전환한다.
   */
  useEffect(() => {
    if (!isNewsStreaming) {
      if (newsTypingTimerRef.current) clearInterval(newsTypingTimerRef.current);
      return;
    }

    newsTypingTimerRef.current = setInterval(() => {
      if (newsTypewriterQueueRef.current.length > 0) {
        const qLen = newsTypewriterQueueRef.current.length;
        const take = qLen > 80 ? 4 : qLen > 30 ? 2 : 1;
        const nextChars = newsTypewriterQueueRef.current.slice(0, take);
        newsTypewriterQueueRef.current = newsTypewriterQueueRef.current.slice(take);
        setNewsStreamingText((prev) => prev + nextChars);
      } else if (isNewsStreamDoneRef.current) {
        clearInterval(newsTypingTimerRef.current);
        setIsNewsStreaming(false);
      }
    }, 18);

    return () => {
      if (newsTypingTimerRef.current) clearInterval(newsTypingTimerRef.current);
    };
  }, [isNewsStreaming]);

  /**
   * [Antigravity-Doc] 메인 시황 AI SSE 스트리밍 버퍼(`typewriterQueueRef`)를 18ms 간격으로 소비해 부드러운 타이핑 출력을 제공한다.
   */
  useEffect(() => {
    if (!isStreaming) {
      if (typingTimerRef.current) clearInterval(typingTimerRef.current);
      return;
    }

    typingTimerRef.current = setInterval(() => {
      if (typewriterQueueRef.current.length > 0) {
        const qLen = typewriterQueueRef.current.length;
        // 큐 크기에 따라 1~4글자씩 꺼내어 지연 없이 부드럽게 한 글자씩 타이핑
        const take = qLen > 80 ? 4 : qLen > 30 ? 2 : 1;
        const nextChars = typewriterQueueRef.current.slice(0, take);
        typewriterQueueRef.current = typewriterQueueRef.current.slice(take);
        setStreamingText((prev) => prev + nextChars);
      } else if (isStreamDoneRef.current) {
        clearInterval(typingTimerRef.current);
        setIsStreaming(false);
      }
    }, 18);

    return () => {
      if (typingTimerRef.current) clearInterval(typingTimerRef.current);
    };
  }, [isStreaming]);

  /**
   * [Antigravity-Doc] 컴포넌트 언마운트 시 진행 중인 모든 SSE `AbortController` 요청과 토스트/알림 타이머를 일괄 정리한다.
   */
  useEffect(() => {
    return () => {
      if (activeStreamAbortControllerRef.current) {
        activeStreamAbortControllerRef.current.abort();
      }
      if (activeNewsStreamAbortControllerRef.current) {
        activeNewsStreamAbortControllerRef.current.abort();
      }
      if (pushToastTimerRef.current) {
        clearTimeout(pushToastTimerRef.current);
      }
      if (newsNoticeTimerRef.current) {
        clearTimeout(newsNoticeTimerRef.current);
      }
    };
  }, []);

  // [Antigravity-Doc] 공용 알림 모달 열기/닫기 헬퍼
  const showModal = (title, message, type = "info") => {
    setModalInfo({ open: true, title, message, type });
  };

  const closeModal = () => {
    setModalInfo((prev) => ({ ...prev, open: false }));
  };

  /**
   * [Antigravity-Doc] 버전별 변경 이력(`history.md`)을 마크다운 HTML로 렌더링하는 모달 뷰 함수
   */
  const renderHistoryModal = () => {
    if (!historyModalOpen) return null;
    return (
      <div className="modal-backdrop" onClick={() => setHistoryModalOpen(false)}>
        <div className="history-modal-box" onClick={(e) => e.stopPropagation()}>
          <div className="history-modal-header">
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span style={{ fontSize: "20px" }}>📜</span>
              <div>
                <strong style={{ fontSize: "16px", color: "#f8fafc" }}>
                  autoCoinTrade 프로젝트 변경 이력 (History)
                </strong>
                <span
                  className="version-pill-badge"
                  style={{ marginLeft: "10px", fontSize: "11px" }}
                >
                  현재 v{appVersion}
                </span>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-outline"
              style={{ padding: "4px 10px", fontSize: "12px" }}
              onClick={() => setHistoryModalOpen(false)}
            >
              닫기 ✕
            </button>
          </div>
          <div className="history-modal-body">
            {historyLoading ? (
              <div style={{ padding: "40px", textAlign: "center", color: "#94a3b8" }}>
                ⏳ 버전 변경 내역(history.md)을 불러오는 중입니다...
              </div>
            ) : (
              <div
                dangerouslySetInnerHTML={{
                  __html: renderSimpleMarkdown(historyContent),
                }}
              />
            )}
          </div>
          <div
            style={{
              padding: "12px 24px",
              borderTop: "1px solid rgba(255, 255, 255, 0.08)",
              background: "rgba(15, 23, 42, 0.95)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontSize: "12px",
              color: "#64748b",
              flexWrap: "wrap",
              gap: "10px",
            }}
          >
            <span>* 별다른 언급이 없다면 git commit 1건당 0.0.X 증가 규칙이 유지됩니다.</span>
            <button
              type="button"
              className="btn btn-primary"
              style={{ padding: "6px 16px", fontSize: "12.5px" }}
              onClick={() => setHistoryModalOpen(false)}
            >
              확인 완료
            </button>
          </div>
        </div>
      </div>
    );
  };

  /**
   * [Antigravity-Doc] Web Audio API 오실레이터로 짧은 2음 상승 알림 차임(587Hz → 880Hz)을 재생한다.
   */
  const playNotificationChime = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.onended = () => {
        try {
          ctx.close();
        } catch {}
      };
      osc.start();
      osc.stop(ctx.currentTime + 0.5);
    } catch (e) {}
  }, []);

  /**
   * [Antigravity-Doc] URL-safe Base64 문자열(VAPID 공개키)을 PushManager 구독용 `Uint8Array`로 디코딩한다.
   */
  const urlBase64ToUint8Array = (base64String) => {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  };

  /**
   * [Antigravity-Doc] 브라우저 알림 권한을 확인/요청하고 Service Worker(`/sw.js`) 등록 및 VAPID Web Push 구독을 서버에 등록한다.
   * @param {boolean} [promptUser=false] - 권한이 default일 때 사용자 권한 팝업을 띄울지 여부
   */
  const registerAndSubscribePush = useCallback(async (promptUser = false) => {
    if (!("Notification" in window)) {
      if (promptUser) {
        showModal("알림 미지원", "현재 브라우저는 웹 알림(Web Push)을 지원하지 않습니다.", "warning");
      }
      return false;
    }

    let perm = Notification.permission;
    if (perm === "default" && promptUser) {
      try {
        perm = await Notification.requestPermission();
        setNotificationPermission(perm);
      } catch (e) {
        console.warn("Permission request failed:", e);
      }
    }

    if (perm !== "granted") {
      if (promptUser && perm === "denied") {
        showModal(
          "웹푸시 권한 차단됨",
          "브라우저 설정에서 알림 권한이 차단되어 있습니다. 주소창 좌측 사이트 설정(자물쇠 아이콘)에서 알림을 허용으로 변경해주세요.",
          "warning"
        );
      }
      return false;
    }

    setNotificationPermission("granted");

    if ("serviceWorker" in navigator) {
      try {
        const registration = await navigator.serviceWorker.register("/sw.js");
        await navigator.serviceWorker.ready;

        if ("PushManager" in window && registration.pushManager) {
          try {
            const vapidResp = await fetch(`${API_BASE}/api/push/vapid-public-key`);
            if (vapidResp.ok) {
              const { publicKey } = await vapidResp.json();
              if (publicKey) {
                let subscription = await registration.pushManager.getSubscription();
                if (!subscription) {
                  subscription = await registration.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlBase64ToUint8Array(publicKey),
                  });
                }
                await fetch(`${API_BASE}/api/push/subscribe`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    subscription: subscription.toJSON(),
                    userAgent: navigator.userAgent,
                  }),
                });
                setIsPushSubscribed(true);
              }
            }
          } catch (e) {
            console.warn("PushManager subscription warning:", e);
          }
        }
        return true;
      } catch (swErr) {
        console.warn("ServiceWorker registration warning:", swErr);
      }
    }
    return true;
  }, []);

  /**
   * [Antigravity-Doc] 통합 웹푸시 알림 발송기 (2초 중복 방지 + 차임 사운드 + 5초 인앱 토스트 + ServiceWorker/OS Notification)
   */
  const showWebPushNotification = useCallback(
    async (title = "AI 뉴스 분석 완료", body = "ai 분석이 완료되었습니다", options = {}) => {
      // 중복 방지 (최근 2초 이내 동일 알림 방지)
      const now = Date.now();
      if (now - lastPushNotifiedTimeRef.current < 2000 && options.tag === "ai-news-analysis-done") {
        return;
      }
      lastPushNotifiedTimeRef.current = now;

      // 1. 소리 알림
      playNotificationChime();

      // 2. 인앱 토스트 팝업 (5초)
      setPushToast({
        show: true,
        title,
        message: body,
      });
      if (pushToastTimerRef.current) clearTimeout(pushToastTimerRef.current);
      pushToastTimerRef.current = setTimeout(() => {
        setPushToast((prev) => ({ ...prev, show: false }));
        pushToastTimerRef.current = null;
      }, 5000);

      // 3. 브라우저 OS 알림 발송
      if (!("Notification" in window) || Notification.permission !== "granted") {
        return;
      }

      const notifOptions = {
        body,
        icon: "/coin-icon.svg",
        badge: "/coin-icon.svg",
        tag: options.tag || "ai-news-analysis-done",
        renotify: true,
        data: {
          url: "/?menu=news",
          timestamp: now,
          ...options.data,
        },
        ...options,
      };

      // Service Worker showNotification 우선 시도 (백그라운드/모바일 최적화)
      if ("serviceWorker" in navigator) {
        try {
          const reg = await navigator.serviceWorker.ready;
          if (reg && reg.showNotification) {
            await reg.showNotification(title, notifOptions);
            return;
          }
        } catch (e) {
          console.warn("SW showNotification error, falling back:", e);
        }
      }

      // 일반 Notification 인스턴스 폴백
      try {
        const notif = new Notification(title, notifOptions);
        notif.onclick = () => {
          window.focus();
          setActiveMenu("news");
          notif.close();
        };
      } catch (e) {
        console.warn("Desktop Notification constructor error:", e);
      }
    },
    [playNotificationChime]
  );

  // 10) 거래 모드 상태 (가상거래 모의투자 'paper' vs 실거래 'live')
  const [tradeMode, setTradeMode] = useState({
    mode: "live",
    is_live: true,
    has_keys: true,
    loading: false,
    message: "",
  });

  /**
   * [Antigravity-Doc] 현재 거래 실행 모드(`paper` vs `live`) 및 업비트 키 보유 여부를 `/api/trade-mode`에서 조회한다.
   */
  const fetchTradeMode = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/trade-mode`);
      if (!resp.ok) return;
      const data = await resp.json();
      setTradeMode((prev) => ({
        ...prev,
        mode: data.mode || "live",
        is_live: !!data.is_live,
        has_keys: !!data.has_keys,
        message: data.message || "",
      }));
    } catch {}
  }, []);

  /**
   * [Antigravity-Doc] 설정 화면 표시용 입장 코드 마스킹 상태를 `/api/settings/entry-code`에서 조회한다.
   */
  const fetchEntryCode = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/settings/entry-code`);
      if (!resp.ok) return;
      const data = await resp.json();
      if (data.success && data.configured) {
        setEntryCodeSetting(data.masked || "••••••••");
      }
    } catch (err) {
      console.warn("Failed to fetch entry code status:", err);
    }
  }, []);

  /**
   * [Antigravity-Doc] 가상거래(`paper`) ↔ 실거래(`live`) 모드 전환 핸들러
   * - 사용자 확인 후 `/api/trade-mode`를 갱신하고 봇 현황·거래내역·통계·아레나 데이터를 새 모드로 재조회한다.
   */
  const handleToggleTradeMode = async (targetMode) => {
    const nextMode = targetMode || (tradeMode.mode === "live" ? "paper" : "live");
    const confirmMsg =
      nextMode === "live"
        ? "⚠️ [실거래 모드]로 전환하시겠습니까?\n실제 업비트 계좌의 자금으로 실제 매수/매도 주문이 전송됩니다."
        : "🧪 [가상거래(모의투자) 모드]로 전환하시겠습니까?\n실제 코인 시세와 호가를 바탕으로 모의 체결이 이루어지며, 실제 계좌 잔고는 소진되지 않습니다.";
    if (!window.confirm(confirmMsg)) return;

    setTradeMode((prev) => ({ ...prev, loading: true }));
    try {
      const resp = await fetch(`${API_BASE}/api/trade-mode`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: nextMode }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        setTradeMode((prev) => ({
          ...prev,
          mode: data.mode,
          is_live: data.mode === "live" && prev.has_keys,
          loading: false,
          message: data.message,
        }));
        showModal(
          data.mode === "live" ? "⚡ 실거래 모드 전환 완료" : "🧪 가상거래 모드 전환 완료",
          data.message,
          data.mode === "live" ? "warning" : "info"
        );
        fetchOverviewAndBots(false, data.mode);
        fetchTrades(selectedBotId, data.mode);
        fetchStatistics(data.mode);
        fetchAlgoLabModels();
      } else {
        alert(data.message || "모드 변경에 실패했습니다.");
        setTradeMode((prev) => ({ ...prev, loading: false }));
      }
    } catch (err) {
      alert("모드 변경 중 통신 오류가 발생했습니다: " + err.message);
      setTradeMode((prev) => ({ ...prev, loading: false }));
    }
  };

  // 11) 가상거래(Paper Trading) 전용 초기화 상태 및 핸들러
  const [paperResetLoading, setPaperResetLoading] = useState(false);

  /**
   * [Antigravity-Doc] 가상거래 원장(`paper_trades`) 및 10대 아레나 모델 초기 자금(100만 원)을 일괄 초기화한다.
   * - 실거래 계좌·원장에는 일절 영향을 주지 않는다.
   */
  const handleResetPaperTrades = async () => {
    const confirmMsg =
      "⚠️ [가상거래 초기화]\n가상거래 체결 이력(paper_trades)과 가상 포지션을 모두 삭제하고,\n알고리즘 검증소 모델(100만 원)을 초기화하여 처음부터 다시 거래를 시작하시겠습니까?\n\n* 실제 계좌의 거래 내역과 잔고에는 일절 영향을 주지 않습니다.";
    if (!window.confirm(confirmMsg)) return;

    setPaperResetLoading(true);
    try {
      const resp = await fetch(`${API_BASE}/api/paper-trades/reset`, { method: "POST" });
      const data = await resp.json();
      if (resp.ok && data.success) {
        showModal("가상거래 초기화 완료", data.message, "success");
        await fetchOverviewAndBots(false, "paper");
        await fetchTrades(selectedBotId, "paper");
        await fetchStatistics("paper");
        await fetchAlgoLabModels();
        await fetchAlgoLabTrades(selectedAlgoModelId);
      } else {
        showModal("초기화 실패", data.message || "오류가 발생했습니다.", "danger");
      }
    } catch (err) {
      showModal("오류", `초기화 요청 중 오류: ${err.message}`, "danger");
    } finally {
      setPaperResetLoading(false);
    }
  };

  // [Antigravity-Doc] 12~13) 10대 알고리즘 상시 가상 경쟁(Arena), 실전 봇(1~3개) 배분, 주간 자동 로테이션 및 통계 원장 페이징 상태 그룹
  const [algoModels, setAlgoModels] = useState([]);
  const [algoTrades, setAlgoTrades] = useState([]);
  const [selectedAlgoModelId, setSelectedAlgoModelId] = useState("all");
  const [algoLabLoading, setAlgoLabLoading] = useState(false);
  const [algoLabCycleRunning, setAlgoLabCycleRunning] = useState(false);
  const [algoLabLastUpdated, setAlgoLabLastUpdated] = useState("");
  const [arenaStatusInfo, setArenaStatusInfo] = useState({ last_cycle_at: "", last_cycle_summary: "" });

  // 13) 설정 화면: 실전 담당 봇(1~3개) 선택 및 동적 투자금 배분 상태 + 주간 자동 로테이션 상태
  const [selectedLiveBotIds, setSelectedLiveBotIds] = useState(["bot_01", "bot_03", "bot_05"]);
  const [savedLiveBotIds, setSavedLiveBotIds] = useState(["bot_01", "bot_03", "bot_05"]);
  const [isLiveConfigDirty, setIsLiveConfigDirty] = useState(false);
  useEffect(() => {
    isLiveConfigDirtyRef.current = isLiveConfigDirty;
  }, [isLiveConfigDirty]);
  const [liveAllocRatios, setLiveAllocRatios] = useState({ bot_01: 40, bot_03: 40, bot_05: 20 });
  const [savingLiveBots, setSavingLiveBots] = useState(false);
  const [liveBotGroupFilter, setLiveBotGroupFilter] = useState("ALL"); // 'ALL' | 'TREND_SWING' | 'VOLATILITY_BREAKOUT' | 'REVERSAL_GRID'
  const [liveBotViewMode, setLiveBotViewMode] = useState("group"); // 'group' | 'rank'
  const [arenaGroupFilter, setArenaGroupFilter] = useState("ALL"); // 'ALL' | 'TREND_SWING' | 'VOLATILITY_BREAKOUT' | 'REVERSAL_GRID'
  const [rotationStatus, setRotationStatus] = useState(null);
  const [rotationConfigDraft, setRotationConfigDraft] = useState({
    is_enabled: 1,
    rotation_day_of_week: 1,
    rotation_hour_kst: 9,
    allocation_mode: "EQUAL_BY_EQUITY_TIER",
    min_weekly_trades: 2,
  });
  const [rotationSaving, setRotationSaving] = useState(false);
  const [rotationExecuting, setRotationExecuting] = useState(false);
  const [forceDrainClosingId, setForceDrainClosingId] = useState(null);
  const [statsModeTab, setStatsModeTab] = useState("live"); // 'live' | 'paper'
  // 통계 메뉴 최하단 실제 거래내역 페이징 상태 (한 페이지 50건 고정, 실거래 전용)
  const [statsTrades, setStatsTrades] = useState([]);
  const [statsTradePage, setStatsTradePage] = useState(1);
  const [statsTradeLimit] = useState(50);
  const [statsTradeTotal, setStatsTradeTotal] = useState(0);
  const [statsTradeTotalPages, setStatsTradeTotalPages] = useState(1);
  const [statsTradeFilterBot, setStatsTradeFilterBot] = useState("all");
  const [statsTradeLoading, setStatsTradeLoading] = useState(false);

  /**
   * [Antigravity-Doc] 10대 알고리즘 가상 경쟁(Arena) 리더보드 및 상시 사이클 상태를 `/api/arena/leaderboard`에서 조회한다.
   */
  const fetchAlgoLabModels = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/arena/leaderboard`);
      if (!resp.ok) return;
      const data = await resp.json();
      const list = Array.isArray(data.leaderboard) ? data.leaderboard : Array.isArray(data.models) ? data.models : [];
      setAlgoModels(list);
      setAlgoLabLastUpdated(data.updated_at || "");
      if (data.status) {
        setArenaStatusInfo(data.status);
      }
    } catch {}
  }, []);

  /**
   * [Antigravity-Doc] 주간 전략별 1위 봇 자동 로테이션 설정·챔피언 프리뷰·Graceful Drain 현황을 `/api/rotation/status`에서 조회한다.
   */
  const fetchRotationStatus = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/rotation/status`);
      if (!resp.ok) return;
      const data = await resp.json();
      if (data && data.success) {
        setRotationStatus(data);
        if (data.config) {
          setRotationConfigDraft({
            is_enabled: Number(data.config.is_enabled ?? 1),
            rotation_day_of_week: Number(data.config.rotation_day_of_week ?? 1),
            rotation_hour_kst: Number(data.config.rotation_hour_kst ?? 9),
            allocation_mode: data.config.allocation_mode || "RANK_WEIGHTED_40_35_25",
            min_weekly_trades: Number(data.config.min_weekly_trades ?? 2),
          });
        }
      }
    } catch {}
  }, []);

  /**
   * [Antigravity-Doc] 주간 자동 로테이션 스케줄/배분모드/최소거래횟수 설정을 `/api/rotation/config`에 저장한다.
   */
  const handleSaveRotationConfig = async (overrideDraft = null) => {
    const payload = overrideDraft || rotationConfigDraft;
    setRotationSaving(true);
    try {
      const resp = await fetch(`${API_BASE}/api/rotation/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        setRotationStatus(data);
        if (data.config) {
          setRotationConfigDraft({
            is_enabled: Number(data.config.is_enabled ?? 1),
            rotation_day_of_week: Number(data.config.rotation_day_of_week ?? 1),
            rotation_hour_kst: Number(data.config.rotation_hour_kst ?? 9),
            allocation_mode: data.config.allocation_mode || "RANK_WEIGHTED_40_35_25",
            min_weekly_trades: Number(data.config.min_weekly_trades ?? 2),
          });
        }
        await fetchAlgoLabModels();
        showModal("주간 자동 로테이션 설정 저장", data.message || "설정이 저장되었습니다.", "success");
      } else {
        showModal("설정 저장 실패", data.detail || data.message || "오류가 발생했습니다.", "error");
      }
    } catch (err) {
      showModal("통신 오류", err.message, "error");
    } finally {
      setRotationSaving(false);
    }
  };

  /**
   * [Antigravity-Doc] 3대 전략군별 주간 1위 봇 3개를 즉시 실전 배치(`/api/rotation/execute-now`)하고
   * 기존 봇의 미매도 포지션은 Graceful Drain 보호 모드로 전환한 뒤 UI 상태를 동기화한다.
   */
  const handleExecuteRotationNow = async () => {
    if (
      !window.confirm(
        "3대 전략군(추세·스윙 / 변동성·돌파 / 역추세·그리드)별 주간 1위 봇 3개를 즉시 선출하여 실전 거래 봇으로 교체 및 자금 리밸런싱하시겠습니까?\n(기존 봇이 보유 중인 미매도 코인은 강제 손절 없이 Graceful Drain으로 안전 청산됩니다)"
      )
    ) {
      return;
    }
    setRotationExecuting(true);
    try {
      const resp = await fetch(`${API_BASE}/api/rotation/execute-now`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        const selectedBots = data.apply_result?.selected_bots || [];
        if (selectedBots.length > 0) {
          const nextIds = selectedBots.map((b) => b.bot_id);
          const nextRatios = {};
          selectedBots.forEach((b) => {
            nextRatios[b.bot_id] = Math.round(Number(b.allocation_ratio || 0) * 100);
          });
          setSelectedLiveBotIds(nextIds);
          setSavedLiveBotIds(nextIds);
          setLiveAllocRatios(nextRatios);
          setIsLiveConfigDirty(false);
        }
        if (data.status) {
          setRotationStatus(data.status);
        } else {
          await fetchRotationStatus();
        }
        await fetchAlgoLabModels();
        await fetchOverviewAndBots(true);

        const champLines = (data.elected_bots || [])
          .map(
            (c) =>
              `• [${c.strategy_group}] ${c.nickname} (${c.allocation_ratio_pct}%) — 28일 ${c.weekly_return_pct >= 0 ? "+" : ""}${c.weekly_return_pct}% / 종합점수 ${c.rotation_score}`
          )
          .join("\n");
        const drainCnt = Number(data.apply_result?.draining_positions_count || 0);
        const reclaimedKrw = Math.floor(Number(data.apply_result?.reclaimed_virtual_krw || 0));
        showModal(
          "🏆 전략별 1위 봇 실전 자동 배치 완료",
          `${champLines}\n\n• 보호된 미매도 포지션(Graceful Drain): ${drainCnt}건\n• 즉시 회수·이관된 가용 원화: ${reclaimedKrw.toLocaleString("ko-KR")}원`,
          "success"
        );
      } else {
        showModal("전략별 로테이션 실행 실패", data.detail || data.message || "실전 배치에 실패했습니다.", "error");
      }
    } catch (err) {
      showModal("통신 오류", err.message, "error");
    } finally {
      setRotationExecuting(false);
    }
  };

  /**
   * [Antigravity-Doc] Graceful Drain 대기 중인 특정 미매도 포지션을 수동 시장가 청산하고 회수 원화를 후임 봇으로 즉시 복원한다.
   */
  const handleForceDrainClose = async (pos) => {
    if (!pos) return;
    const confirmText =
      `⚠️ [수동 즉시 청산 후 자금 복원]\n\n` +
      `• 대상 봇: ${pos.nickname || pos.bot_id} (${pos.bot_id})\n` +
      `• 대상 종목: ${pos.market} (수량 ${Number(pos.volume || 0).toFixed(6)}개)\n` +
      `• 묶인 매수 원금: ${Math.floor(Number(pos.buy_amount || 0)).toLocaleString("ko-KR")}원\n` +
      `• 경과 시간: ${Number(pos.elapsed_hours || 0).toFixed(1)}시간${pos.replaced_by_bot_id ? `\n• 자금 복원 후임 봇: ${pos.replaced_by_bot_id}` : ""}\n\n` +
      `해당 포지션의 본인 수량만 즉시 시장가 매도하고 회수 원화를 후임 봇에 자동 복원하시겠습니까?`;
    if (!window.confirm(confirmText)) return;

    setForceDrainClosingId(pos.position_id || pos.order_uuid);
    try {
      const resp = await fetch(`${API_BASE}/api/rotation/force-drain-close`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          position_id: pos.position_id,
          order_uuid: pos.order_uuid,
          bot_id: pos.bot_id,
          reason: "수동 즉시 청산 후 자금 복원",
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        if (data.status) setRotationStatus(data.status);
        else await fetchRotationStatus();
        await fetchOverviewAndBots(false, "live");
        await fetchTrades(selectedBotId, "live", 1);
        showModal("수동 청산 및 자금 복원 완료", data.message || "청산 및 자금 복원이 완료되었습니다.", "success");
      } else {
        showModal("수동 청산 실패", data.detail || data.message || "청산 처리에 실패했습니다.", "error");
      }
    } catch (err) {
      showModal("통신 오류", err.message, "error");
    } finally {
      setForceDrainClosingId(null);
    }
  };

  /**
   * [Antigravity-Doc] 가상 Arena 체결 일지(`paper_trades`) 최근 80건을 모델 필터에 맞춰 `/api/arena/trades`에서 조회한다.
   */
  const fetchAlgoLabTrades = useCallback(async (modelId = null) => {
    try {
      const targetId = modelId !== undefined && modelId !== null ? modelId : selectedAlgoModelId;
      const url =
        targetId && targetId !== "all"
          ? `${API_BASE}/api/arena/trades?bot_id=${encodeURIComponent(targetId)}&limit=80`
          : `${API_BASE}/api/arena/trades?limit=80`;
      const resp = await fetch(url);
      if (!resp.ok) return;
      const data = await resp.json();
      if (data.success && Array.isArray(data.trades)) {
        setAlgoTrades(data.trades);
      }
    } catch {}
  }, [selectedAlgoModelId]);

  /**
   * [Antigravity-Doc] 가상 Arena 전용 원장 및 10대 봇 가상 시드(100만 원)를 `/api/arena/reset`으로 초기화한다.
   */
  const handleResetAlgoLab = async () => {
    if (!window.confirm("가상거래 전용 원장(paper_trades)과 10대 알고리즘 가상 경쟁을 초기화하시겠습니까?\n(각 봇의 초기 투자자금이 100만 원으로 재설정되고 모든 가상 거래 내역이 삭제된 후 처음부터 다시 경쟁합니다)")) {
      return;
    }
    setAlgoLabLoading(true);
    try {
      const resp = await fetch(`${API_BASE}/api/arena/reset`, { method: "POST" });
      const data = await resp.json();
      if (resp.ok && data.success) {
        await fetchAlgoLabModels();
        await fetchAlgoLabTrades(selectedAlgoModelId);
        showModal("가상거래 경쟁 초기화 완료", data.message, "success");
      } else {
        alert(data.message || "초기화에 실패했습니다.");
      }
    } catch (err) {
      alert("초기화 중 오류: " + err.message);
    } finally {
      setAlgoLabLoading(false);
    }
  };

  /**
   * [Antigravity-Doc] 10대 알고리즘 가상 시뮬레이션 1사이클을 `/api/arena/run-cycle`로 수동 즉시 실행한다.
   */
  const handleRunAlgoLabCycle = async () => {
    setAlgoLabCycleRunning(true);
    try {
      const resp = await fetch(`${API_BASE}/api/arena/run-cycle`, { method: "POST" });
      const data = await resp.json();
      if (resp.ok && data.success) {
        await fetchAlgoLabModels();
        await fetchAlgoLabTrades(selectedAlgoModelId);
        showModal("가상 시뮬레이션 완료", "10대 알고리즘 순수 시뮬레이션 1사이클이 즉시 실행되었습니다.", "success");
      }
    } catch (err) {
      console.warn("Run cycle error:", err);
    } finally {
      setAlgoLabCycleRunning(false);
    }
  };

  /**
   * [Antigravity-Doc] 설정 화면에서 실전 담당 봇 선택을 토글한다 (최소 1개 ~ 최대 3개 제한).
   * - 구성 변경 시 합계가 정확히 100%가 되도록 비율을 자동 균등 재배분하고 `isLiveConfigDirty`를 활성화한다.
   */
  const handleToggleLiveBotSelection = (botId) => {
    setSelectedLiveBotIds((prev) => {
      const validBotList = (algoModels.length > 0 ? algoModels : bots).map((b) => b.bot_id);
      const sanitized = validBotList.length > 0 ? prev.filter((id) => validBotList.includes(id)) : [...prev];

      const isAlready = sanitized.includes(botId);
      let next;
      if (isAlready) {
        if (sanitized.length <= 1) {
          showModal("실전 봇 선택 제한", "실제 거래 담당 봇은 최소 1개 이상 선택해야 합니다.", "warning");
          return sanitized;
        }
        next = sanitized.filter((id) => id !== botId);
      } else {
        if (sanitized.length >= 3) {
          showModal(
            "실전 봇 선택 제한 (최대 3개)",
            "실제 거래 담당 봇은 최대 3개까지만 선택할 수 있습니다.\n기존에 선택된 봇 하나를 클릭하여 해제한 뒤 새로운 봇을 선택해주세요.",
            "warning"
          );
          return sanitized;
        }
        next = [...sanitized, botId];
      }

      // 봇 구성이 변경되었으므로 비율을 자동 재배분(합계 100%)하고 dirty 플래그를 세웁니다.
      const count = next.length;
      const base = Math.floor(100 / count);
      const rem = 100 - base * count;
      const nextRatios = {};
      next.forEach((id, idx) => {
        nextRatios[id] = idx === 0 ? base + rem : base;
      });
      setLiveAllocRatios(nextRatios);
      setIsLiveConfigDirty(true);
      return next;
    });
  };

  /**
   * [Antigravity-Doc] 실전 봇 투자 비중 슬라이더/입력 변경 시 나머지 봇 비율을 비례 재조정해 총합 100%를 항상 유지한다.
   */
  const handleLiveRatioChange = (changedBotId, newRawVal) => {
    const val = Math.max(0, Math.min(100, Math.round(Number(newRawVal) || 0)));
    setIsLiveConfigDirty(true);

    setLiveAllocRatios((prev) => {
      const ids = selectedLiveBotIds;
      if (ids.length <= 1) {
        return { [changedBotId]: 100 };
      }
      if (ids.length === 2) {
        const otherId = ids.find((id) => id !== changedBotId);
        return {
          [changedBotId]: val,
          [otherId]: 100 - val,
        };
      }
      if (ids.length === 3) {
        const others = ids.filter((id) => id !== changedBotId);
        const [botB, botC] = others;
        const rem = 100 - val;
        const oldB = Number(prev[botB] ?? 0);
        const oldC = Number(prev[botC] ?? 0);
        const oldSum = oldB + oldC;

        let newB, newC;
        if (oldSum > 0) {
          newB = Math.round(rem * (oldB / oldSum));
          newC = rem - newB;
          if (newB < 0) {
            newB = 0;
            newC = rem;
          } else if (newC < 0) {
            newC = 0;
            newB = rem;
          }
        } else {
          newB = Math.floor(rem / 2);
          newC = rem - newB;
        }

        return {
          ...prev,
          [changedBotId]: val,
          [botB]: newB,
          [botC]: newC,
        };
      }
      return { ...prev, [changedBotId]: val };
    });
  };

  /**
   * [Antigravity-Doc] 선택된 실전 봇(1~3개)에 투자 비중 100%를 정수 N등분(나머지는 첫 번째 봇에 가산)한다.
   */
  const handleDistributeEvenly = () => {
    const count = selectedLiveBotIds.length;
    if (count === 0) return;
    const base = Math.floor(100 / count);
    const rem = 100 - base * count;
    const nextRatios = {};
    selectedLiveBotIds.forEach((id, idx) => {
      nextRatios[id] = idx === 0 ? base + rem : base;
    });
    setLiveAllocRatios(nextRatios);
    setIsLiveConfigDirty(true);
  };

  /**
   * [Antigravity-Doc] 선택된 실전 봇(1~3개)과 배분 비율을 `PUT /api/settings/live-bots`로 저장한다.
   * - 총 운용 원금은 업비트 실계좌 총자산의 90%를 자동 산출하며, 교체 제외된 봇의 미매도 포지션은 Graceful Drain 안내로 표시한다.
   */
  const handleSaveLiveBotsAllocation = async (e) => {
    if (e) e.preventDefault();
    if (selectedLiveBotIds.length < 1 || selectedLiveBotIds.length > 3) {
      showModal("설정 오류", "실제 거래 담당 봇은 1개 ~ 3개 사이로 선택해야 합니다.", "warning");
      return;
    }
    const ratioSum = selectedLiveBotIds.reduce((acc, id) => acc + Number(liveAllocRatios[id] || 0), 0);
    if (Math.abs(ratioSum - 100) > 0.1) {
      showModal("비율 설정 오류", `선택된 실전 봇들의 투자 비율 합계는 정확히 100%여야 합니다. (현재 ${ratioSum.toFixed(1)}%)`, "danger");
      return;
    }
    // 요구사항: 총 실전 운영 원금은 수동 입력이 아닌 실제 upbit 실계좌 잔고의 90% 자동 산출
    const liveAsset = Number(upbitAccount?.total_asset_krw ?? upbitAccount?.krw_total ?? upbitAccount?.krw_balance ?? 0);
    const dynamicCapital = Math.floor(liveAsset * 0.9);
    const fallbackCapital = Math.floor(parseNumericInput(totalCapitalInput) || 0);
    const numericCapital = dynamicCapital > 0 ? dynamicCapital : fallbackCapital;

    if (!(numericCapital > 0)) {
      showModal("원금 설정 오류", "업비트 실계좌 잔고를 확인할 수 없거나 잔고가 0원 이하입니다.", "danger");
      return;
    }

    setSavingLiveBots(true);
    try {
      const payload = {
        total_capital: numericCapital,
        selected_bots: selectedLiveBotIds.map((id) => ({
          bot_id: id,
          allocation_ratio: Number(((liveAllocRatios[id] || 0) / 100).toFixed(4)),
        })),
      };
      const resp = await fetch(`${API_BASE}/api/settings/live-bots`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        setSavedLiveBotIds([...selectedLiveBotIds]);
        setIsLiveConfigDirty(false);
        await fetchOverviewAndBots(false, "live");
        await fetchAlgoLabModels();
        const drainSummary =
          Array.isArray(data.draining_bots) && data.draining_bots.length > 0
            ? `\n\n🛡️ 포지션 보호(Graceful Drain) 모드 활성:\n${data.draining_bots
                .map((d) => `- ${d.nickname || d.bot_id} [${getBotStrategyMeta(d).group}]: 보유 포지션 ${Math.floor(Number(d.used_capital || 0)).toLocaleString("ko-KR")}원 (강제 매도 없이 고유 청산 로직으로 안전 마무리)`)
                .join("\n")}`
            : "";
        showModal(
          "실전 봇 및 투자금 설정 저장 완료",
          `${data.message}\n총 운용 원금: ${numericCapital.toLocaleString("ko-KR")}원 (실계좌 잔고 90% 자동 적용)\n선택된 실전 봇: ${data.selected_bots?.map((b) => `${b.nickname || b.bot_id} [${getBotStrategyMeta(b).group}]`).join(", ")}${drainSummary}`,
          "success"
        );
      } else {
        showModal("저장 실패", data.detail || data.message || "요청 처리에 실패했습니다.", "danger");
      }
    } catch (err) {
      showModal("통신 오류", `설정 저장 중 오류: ${err.message}`, "danger");
    } finally {
      setSavingLiveBots(false);
    }
  };

  /**
   * [Antigravity-Doc] 30분 단기 뉴스·시황 AI 분석 엔진(로컬 Ollama / Gemini Flash Fallback / 기계적 안전모드)의
   * 현재 활성 상태 배지 메타정보(색상, 라벨, 툴팁)를 우선순위에 따라 판별한다.
   */
  const getShortTermAiEngineMeta = useCallback((latestRecord = null, streamMetaObj = null, regimeObj = null) => {
    const defaultOllamaModel = ollamaStatus?.model || "qwen3-news";
    const isEnabled = Boolean(ollamaStatus?.enabled);
    const isReachable = Boolean(ollamaStatus?.reachable);

    const streamProvider = streamMetaObj?.provider || "";
    const streamModel = streamMetaObj?.model || "";
    const regimeProvider = regimeObj?.flash_provider || "";
    const regimeModel = regimeObj?.flash_model || "";
    const latestProvider = latestRecord?.provider || "";
    const latestModel = latestRecord?.model || "";

    const activeProvider =
      streamProvider ||
      regimeProvider ||
      (latestModel && !String(latestModel).includes("pro") ? latestProvider : "");
    const activeModel =
      streamModel ||
      regimeModel ||
      (latestModel && !String(latestModel).includes("pro") ? latestModel : "");

    if (activeProvider === "ollama") {
      const m = activeModel || defaultOllamaModel;
      return {
        isOllama: true,
        provider: "ollama",
        model: m,
        badgeText: `🟢 로컬 Ollama (${m})`,
        bg: "rgba(16, 185, 129, 0.18)",
        color: "#34d399",
        border: "rgba(16, 185, 129, 0.45)",
        tooltip: `최근 30분 분석 모델: 로컬 Ollama ${m} (${ollamaStatus?.url || ""}${
          ollamaStatus?.latency_ms ? ` · ${ollamaStatus.latency_ms}ms` : ""
        })`,
      };
    }

    if (activeProvider === "fallback") {
      const m = activeModel || "mechanical-btc-20ma";
      return {
        isOllama: false,
        provider: "fallback",
        model: m,
        badgeText: `🟠 기계적 안전모드 (${m})`,
        bg: "rgba(249, 115, 22, 0.18)",
        color: "#fb923c",
        border: "rgba(249, 115, 22, 0.45)",
        tooltip: `최근 30분 분석: BTC 20MA/60MA 기계적 안전모드 (${m})`,
      };
    }

    if (activeProvider === "gemini" || activeProvider === "openai") {
      const m = activeModel || "Gemini Flash";
      return {
        isOllama: false,
        provider: activeProvider,
        model: m,
        badgeText: `🟡 Gemini Flash (${m})`,
        bg: "rgba(234, 179, 8, 0.18)",
        color: "#facc15",
        border: "rgba(234, 179, 8, 0.45)",
        tooltip: `최근 30분 분석 모델: ${m} (백업 엔진)`,
      };
    }

    if (isEnabled && isReachable) {
      return {
        isOllama: true,
        provider: "ollama",
        model: defaultOllamaModel,
        badgeText: `🟢 로컬 Ollama (${defaultOllamaModel})`,
        bg: "rgba(16, 185, 129, 0.18)",
        color: "#34d399",
        border: "rgba(16, 185, 129, 0.45)",
        tooltip: `맥북 프로 로컬 Ollama(${ollamaStatus?.url || ""}) 1순위 연동 중${
          ollamaStatus?.latency_ms ? ` · ${ollamaStatus.latency_ms}ms` : ""
        } · API 비용 0원`,
      };
    }

    return {
      isOllama: false,
      provider: "gemini",
      model: "Gemini Flash",
      badgeText: "🟡 Gemini Flash (Fallback)",
      bg: "rgba(234, 179, 8, 0.18)",
      color: "#facc15",
      border: "rgba(234, 179, 8, 0.45)",
      tooltip: isEnabled
        ? `로컬 Ollama(${ollamaStatus?.url || ""}) 미응답 -> Gemini Flash 백업 엔진 자동 전환 모드`
        : "로컬 Ollama 비활성화 -> Gemini Flash 백업 엔진 사용 중",
    };
  }, [ollamaStatus]);

  /**
   * [Antigravity-Doc] 로컬 Ollama 연동 설정 및 헬스체크 결과를 `/api/settings/ollama`에서 조회한다.
   */
  const fetchOllamaSettings = useCallback(async (forceRefresh = false) => {
    try {
      const resp = await fetch(`${API_BASE}/api/settings/ollama${forceRefresh ? "?refresh=1" : ""}`);
      if (resp.ok) {
        const data = await resp.json();
        if (data.ollama) {
          setOllamaStatus(data.ollama);
        }
        setOllamaForm({
          use_local_ollama_news: Boolean(data.use_local_ollama_news),
          ollama_base_url: data.ollama_base_url || "http://192.168.0.100:11434",
          ollama_news_model: data.ollama_news_model || "qwen3-news",
          ollama_timeout_ms: Number(data.ollama_timeout_ms || 120000),
        });
      }
    } catch (err) {
      console.warn("Failed to fetch Ollama settings:", err);
    }
  }, []);

  /**
   * [Antigravity-Doc] 로컬 Ollama 활성화 여부, 서버 URL, 모델명, 타임아웃 설정을 `PUT /api/settings/ollama`에 저장한다.
   */
  const handleSaveOllamaSettings = async (e) => {
    if (e) e.preventDefault();
    setOllamaSaving(true);
    setOllamaSaveMsg(null);
    try {
      const resp = await fetch(`${API_BASE}/api/settings/ollama`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          use_local_ollama_news: Boolean(ollamaForm.use_local_ollama_news),
          ollama_base_url: String(ollamaForm.ollama_base_url || "").trim(),
          ollama_news_model: String(ollamaForm.ollama_news_model || "").trim(),
          ollama_timeout_ms: Number(ollamaForm.ollama_timeout_ms || 120000),
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        if (data.ollama) {
          setOllamaStatus(data.ollama);
        }
        setOllamaForm({
          use_local_ollama_news: Boolean(data.use_local_ollama_news),
          ollama_base_url: data.ollama_base_url,
          ollama_news_model: data.ollama_news_model,
          ollama_timeout_ms: Number(data.ollama_timeout_ms || 120000),
        });
        setOllamaSaveMsg({
          type: data.use_local_ollama_news && !data.ollama?.reachable ? "warning" : "success",
          text: data.message || "로컬 Ollama 설정이 저장되었습니다.",
        });
      } else {
        setOllamaSaveMsg({
          type: "danger",
          text: data.message || "로컬 Ollama 설정 저장에 실패했습니다.",
        });
      }
    } catch (err) {
      setOllamaSaveMsg({
        type: "danger",
        text: `설정 저장 오류: ${err.message}`,
      });
    } finally {
      setOllamaSaving(false);
    }
  };

  // ------------------------------------------------------------------
  // [고도화 2] 히스토리컬 캔들 백테스팅 & Walk-Forward 검증 모달 상태 및 핸들러
  // ------------------------------------------------------------------
  const [backtestModalOpen, setBacktestModalOpen] = useState(false);
  const [backtestForm, setBacktestForm] = useState({
    bot_id: "bot_10",
    market: "KRW-BTC",
    timeframe: "15m",
    days: 30,
    initial_capital: 1000000,
    slippage_bps: 5,
    walk_forward: true,
  });
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [backtestResult, setBacktestResult] = useState(null);
  const [backtestHistory, setBacktestHistory] = useState([]);
  const [backtestApplying, setBacktestApplying] = useState(false);

  // [Antigravity-Doc] 백테스트 모달 실행 폼, 결과, 최근 이력 조회 및 최적 파라미터 원클릭 적용 핸들러 그룹
  const fetchBacktestHistory = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/backtest/history?limit=15`);
      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data.history)) {
          setBacktestHistory(data.history);
        }
      }
    } catch {}
  }, []);

  const handleOpenBacktestModal = useCallback(
    (defaultBotId = null) => {
      if (defaultBotId && defaultBotId !== "all") {
        setBacktestForm((prev) => ({ ...prev, bot_id: defaultBotId }));
      }
      setBacktestModalOpen(true);
      fetchBacktestHistory();
    },
    [fetchBacktestHistory]
  );

  const handleRunBacktest = async (e) => {
    if (e) e.preventDefault();
    setBacktestLoading(true);
    try {
      const resp = await fetch(`${API_BASE}/api/backtest/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(backtestForm),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        setBacktestResult(data);
        fetchBacktestHistory();
      } else {
        showModal("백테스트 실행 실패", data.message || "백테스트 중 오류가 발생했습니다.", "danger");
      }
    } catch (err) {
      showModal("백테스트 통신 오류", err.message, "danger");
    } finally {
      setBacktestLoading(false);
    }
  };

  const handleApplyBacktestParams = async (targetBotId, paramsToApply) => {
    if (!targetBotId || !paramsToApply) return;
    setBacktestApplying(true);
    try {
      const resp = await fetch(`${API_BASE}/api/backtest/apply-params`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bot_id: targetBotId,
          params: paramsToApply,
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        await fetchOverviewAndBots(false);
        await fetchAlgoLabModels();
        showModal("백테스트 파라미터 적용 완료", data.message, "success");
      } else {
        showModal("파라미터 적용 실패", data.message || "적용 중 오류가 발생했습니다.", "danger");
      }
    } catch (err) {
      showModal("통신 오류", err.message, "danger");
    } finally {
      setBacktestApplying(false);
    }
  };

  // ------------------------------------------------------------------
  // [고도화 4-A] 인터랙티브 캔들스틱 + VWAP/LRC/20MA + BUY/SELL 타점 차트 모달 상태 및 핸들러
  // ------------------------------------------------------------------
  const [chartModalOpen, setChartModalOpen] = useState(false);
  const [chartQuery, setChartQuery] = useState({
    market: "KRW-BTC",
    bot_id: "all",
    mode: "live",
    unit: 15,
    count: 72,
  });
  const [chartData, setChartData] = useState({
    candles: [],
    markers: [],
    loading: false,
  });
  const [hoveredCandleIdx, setHoveredCandleIdx] = useState(null);

  /**
   * [Antigravity-Doc] 캔들스틱(OHLCV) + 기술지표(VWAP/LRC/20MA) + BUY/SELL 체결 타점 마커 데이터를 `/api/chart/trade-markers`에서 조회한다.
   */
  const fetchTradeMarkerChart = useCallback(async (override = {}) => {
    setChartData((prev) => ({ ...prev, loading: true }));
    try {
      const mkt = override.market || chartQuery.market || "KRW-BTC";
      const bId = override.bot_id || chartQuery.bot_id || "all";
      const md = override.mode || chartQuery.mode || "live";
      const un = Number(override.unit || chartQuery.unit || 15);
      const cnt = Number(override.count || chartQuery.count || 72);
      const qs = new URLSearchParams({
        market: mkt,
        bot_id: bId,
        mode: md,
        unit: String(un),
        count: String(cnt),
      });
      const resp = await fetch(`${API_BASE}/api/chart/trade-markers?${qs.toString()}`);
      if (resp.ok) {
        const data = await resp.json();
        setChartData({
          candles: Array.isArray(data.candles) ? data.candles : [],
          markers: Array.isArray(data.markers) ? data.markers : [],
          loading: false,
        });
      } else {
        setChartData((prev) => ({ ...prev, loading: false }));
      }
    } catch {
      setChartData((prev) => ({ ...prev, loading: false }));
    }
  }, [chartQuery.market, chartQuery.bot_id, chartQuery.mode, chartQuery.unit, chartQuery.count]);

  /**
   * [Antigravity-Doc] 특정 마켓/봇/모드/타임프레임 조건으로 인터랙티브 타점 차트 모달을 열고 즉시 데이터를 로드한다.
   */
  const openTradeMarkerChart = useCallback(
    ({ market = "KRW-BTC", bot_id = "all", mode = "live", unit = 15 } = {}) => {
      const next = {
        market: market || "KRW-BTC",
        bot_id: bot_id || "all",
        mode: mode || "live",
        unit: Number(unit || 15),
        count: 72,
      };
      setChartQuery(next);
      setHoveredCandleIdx(null);
      setChartModalOpen(true);
      fetchTradeMarkerChart(next);
    },
    [fetchTradeMarkerChart]
  );

  // ------------------------------------------------------------------
  // [고도화 4-B] 멀티채널 실시간 알림 허브 (Telegram · Discord · WebPush) 설정 상태 및 핸들러
  // ------------------------------------------------------------------
  const [notifForm, setNotifForm] = useState({
    telegram_enabled: false,
    telegram_bot_token: "",
    telegram_bot_token_masked: "",
    telegram_chat_id: "",
    discord_enabled: false,
    discord_webhook_url: "",
    discord_webhook_url_masked: "",
    webpush_enabled: true,
    notify_on_trade: true,
    notify_on_risk: true,
    notify_on_daily_report: true,
  });
  const [notifSaving, setNotifSaving] = useState(false);
  const [notifTesting, setNotifTesting] = useState(false);
  const [notifMsg, setNotifMsg] = useState(null);

  /**
   * [Antigravity-Doc] 멀티채널 알림 허브(Telegram · Discord · WebPush) 설정 및 마스킹 키를 `/api/settings/notifications`에서 조회한다.
   */
  const fetchNotificationSettings = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/settings/notifications`);
      if (resp.ok) {
        const data = await resp.json();
        if (data.settings) {
          setNotifForm((prev) => ({
            ...prev,
            ...data.settings,
            telegram_bot_token: "",
            discord_webhook_url: "",
          }));
        }
      }
    } catch {}
  }, []);

  /**
   * [Antigravity-Doc] 멀티채널 알림 허브 설정을 `PUT /api/settings/notifications`로 저장한다 (토큰/웹훅은 백엔드 AES-256-GCM 암호화).
   */
  const handleSaveNotificationSettings = async (e) => {
    if (e) e.preventDefault();
    setNotifSaving(true);
    setNotifMsg(null);
    try {
      const payload = {
        telegram_enabled: Boolean(notifForm.telegram_enabled),
        telegram_chat_id: String(notifForm.telegram_chat_id || "").trim(),
        discord_enabled: Boolean(notifForm.discord_enabled),
        webpush_enabled: Boolean(notifForm.webpush_enabled),
        notify_on_trade: Boolean(notifForm.notify_on_trade),
        notify_on_risk: Boolean(notifForm.notify_on_risk),
        notify_on_daily_report: Boolean(notifForm.notify_on_daily_report),
      };
      if (String(notifForm.telegram_bot_token || "").trim()) {
        payload.telegram_bot_token = String(notifForm.telegram_bot_token).trim();
      }
      if (String(notifForm.discord_webhook_url || "").trim()) {
        payload.discord_webhook_url = String(notifForm.discord_webhook_url).trim();
      }
      const resp = await fetch(`${API_BASE}/api/settings/notifications`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        if (data.settings) {
          setNotifForm((prev) => ({
            ...prev,
            ...data.settings,
            telegram_bot_token: "",
            discord_webhook_url: "",
          }));
        }
        setNotifMsg({
          type: "success",
          text: data.message || "멀티채널 알림 설정이 AES-256-GCM 암호화 저장되었습니다.",
        });
      } else {
        setNotifMsg({
          type: "danger",
          text: data.message || "알림 설정 저장에 실패했습니다.",
        });
      }
    } catch (err) {
      setNotifMsg({
        type: "danger",
        text: `알림 설정 저장 오류: ${err.message}`,
      });
    } finally {
      setNotifSaving(false);
    }
  };

  /**
   * [Antigravity-Doc] 설정된 모든 활성 채널(Telegram · Discord · WebPush)로 연동 테스트 알림을 즉시 발송한다.
   */
  const handleTestMultiChannelNotification = async () => {
    setNotifTesting(true);
    setNotifMsg(null);
    try {
      const resp = await fetch(`${API_BASE}/api/settings/notifications/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bot_id: selectedBotId || "bot_10",
          market: "KRW-BTC",
          message: "autoCoinTrade 멀티채널 실시간 알림(Telegram · Discord · WebPush) 연동 테스트 발송입니다.",
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        showWebPushNotification("🔔 멀티채널 알림 테스트", "Telegram · Discord · WebPush 테스트 알림이 발송되었습니다.", {
          tag: `multi-channel-test-${Date.now()}`,
        });
        const ch = data.result?.channels || {};
        const tgStatus = ch.telegram?.sent ? "Telegram 성공" : `Telegram(${ch.telegram?.reason || "미전송"})`;
        const dcStatus = ch.discord?.sent ? "Discord 성공" : `Discord(${ch.discord?.reason || "미전송"})`;
        const wpStatus = ch.webpush?.sent ? `WebPush(${ch.webpush?.count ?? 0}명)` : "WebPush(인앱 표시)";
        setNotifMsg({
          type: "success",
          text: `${data.message} [${tgStatus} · ${dcStatus} · ${wpStatus}]`,
        });
      } else {
        setNotifMsg({
          type: "danger",
          text: data.message || "테스트 알림 발송에 실패했습니다.",
        });
      }
    } catch (err) {
      setNotifMsg({
        type: "danger",
        text: `테스트 발송 오류: ${err.message}`,
      });
    } finally {
      setNotifTesting(false);
    }
  };

  /**
   * [Antigravity-Doc] 최신 듀얼 AI 마켓 브리핑, 장세 레짐 필터, Gemini 쿼터 및 Ollama 상태를 `/api/ai/briefing`에서 조회한다.
   * - 스트리밍 진행 중(`isAiBusyRef.current === true`)일 때 백그라운드 silent 폴링 덮어쓰기를 방지한다.
   */
  const fetchAiBriefing = async (silent = false) => {
    if (silent && isAiBusyRef.current) return;
    try {
      const resp = await fetch(`${API_BASE}/api/ai/briefing`);
      if (resp.ok) {
        const data = await resp.json();
        setAiBriefing(data);
        if (data.regime_filter) {
          setRegimeFilter(data.regime_filter);
        }
        if (data.quota) {
          setGeminiQuota(data.quota);
        }
        if (data.ollama) {
          setOllamaStatus(data.ollama);
        }
      }
    } catch (err) {
      if (!silent) {
        console.error("Failed to fetch AI briefing:", err);
      }
    }
  };

  /**
   * [Antigravity-Doc] 최신 뉴스 기반 AI 브리핑을 `/api/ai/news-briefing`에서 조회하고, 신규 자동 분석 ID 감지 시 웹푸시 알림을 발송한다.
   */
  const fetchNewsAiBriefing = async (silent = false) => {
    if (silent && isNewsAiBusyRef.current) return;
    try {
      const resp = await fetch(`${API_BASE}/api/ai/news-briefing`);
      if (resp.ok) {
        const data = await resp.json();
        setNewsAiBriefing(data);
        if (data.quota) {
          setGeminiQuota(data.quota);
        }
        if (data.ollama) {
          setOllamaStatus(data.ollama);
        }
        if (data.latest?.id) {
          if (lastBriefingIdRef.current !== null && Number(data.latest.id) > Number(lastBriefingIdRef.current)) {
            showWebPushNotification("AI 뉴스 분석 완료", "ai 분석이 완료되었습니다", {
              tag: `news-auto-${data.latest.id}`,
            });
          }
          lastBriefingIdRef.current = Number(data.latest.id);
        }
      }
    } catch (err) {
      if (!silent) {
        console.warn("Failed to fetch news AI briefing:", err);
      }
    }
  };

  /**
   * [Antigravity-Doc] AI 주간 최적 봇 편성 현황 및 다음 자동 실행 일정을 `/api/ai/weekly-bot-selection`에서 조회한다.
   */
  const fetchWeeklyBotSelection = async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/ai/weekly-bot-selection`);
      if (resp.ok) {
        const data = await resp.json();
        setWeeklyBotSelection(data);
      }
    } catch (err) {
      console.warn("Failed to fetch weekly bot selection:", err);
    }
  };

  /**
   * [Antigravity-Doc] AI 주간 최적 봇 평가 및 실전 자동 편성(`/api/ai/weekly-bot-selection/run`)을 수동 트리거한다.
   */
  const triggerWeeklyBotSelection = async () => {
    setWeeklyBotLoading(true);
    try {
      const resp = await fetch(`${API_BASE}/api/ai/weekly-bot-selection/run`, { method: "POST" });
      const data = await resp.json();
      if (resp.ok && data.success) {
        await fetchWeeklyBotSelection();
        await fetchOverviewAndBots(true);
        const medals = ["🥇", "🥈", "🥉"];
        const botLines = (Array.isArray(data.selected_bots) ? data.selected_bots : [])
          .map((b, idx) => {
            const pct = Number(b?.allocation_ratio || 0) <= 1 ? Number(b?.allocation_ratio || 0) * 100 : Number(b?.allocation_ratio || 0);
            return `${medals[idx] || "•"} ${idx + 1}위: ${b?.nickname || b?.bot_id || ""} (${pct.toFixed(0)}%)`;
          })
          .join("\n");
        showModal(
          "AI 주간 봇 자동 편성 완료",
          `매주 일요일 09:00 기점 최적 봇이 실전 매매 담당으로 자동 세팅되었습니다.\n\n` +
            `${botLines || "선출된 봇 정보가 반영되었습니다."}\n\n` +
            `전략: ${data.portfolio_strategy || "방어형 포트폴리오"}`,
          "success"
        );
      } else {
        showModal("AI 주간 봇 평가 실패", data.error || data.message || "평가 실행 중 오류가 발생했습니다.", "danger");
      }
    } catch (err) {
      showModal("통신 오류", `AI 주간 봇 평가 실행 실패: ${err.message}`, "danger");
    } finally {
      setWeeklyBotLoading(false);
    }
  };

  /**
   * [Antigravity-Doc] 실시간 AI 시황 분석 SSE 스트리밍(`/api/ai/stream-analyze`) 요청 핸들러
   * - 로컬 Ollama 미연결 시 Gemini 무료 일일 잔여 쿼터를 사전 점검하고, 기존 진행 중 스트림은 `AbortController`로 취소한다.
   * - SSE 블록(`meta`, `chunk`, `done`, `error`)을 파싱해 `typewriterQueueRef`로 흘려보내며 장세 레짐 필터와 쿼터를 실시간 갱신한다.
   */
  const triggerAiAnalysis = async () => {
    const canUseLocalOllama = Boolean(ollamaStatus?.enabled && ollamaStatus?.reachable);
    if (!canUseLocalOllama && geminiQuota && Number(geminiQuota.remaining_calls) <= 0) {
      showModal(
        "무료 API 호출 한도 안내",
        "금일 무료 api 호출 한도에 도달했습니다. 내일 다시 시도해주세요",
        "warning"
      );
      return;
    }

    setIsAiBriefingExpanded(true);
    setAiLoading(true);
    isAiBusyRef.current = true;
    setAiError("");
    setStreamingText("");
    setStreamingMeta(null);
    typewriterQueueRef.current = "";
    isStreamDoneRef.current = false;

    if (activeStreamAbortControllerRef.current) {
      activeStreamAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    activeStreamAbortControllerRef.current = controller;

    try {
      const resp = await fetch(`${API_BASE}/api/ai/stream-analyze`, {
        method: "POST",
        signal: controller.signal,
      });

      if (!resp.ok) {
        let errMsg = `분석 요청 실패 (HTTP ${resp.status})`;
        let isQuotaExceeded = resp.status === 429;
        try {
          const errData = await resp.json();
          errMsg = errData.message || errMsg;
          if (errData.quota) {
            setGeminiQuota(errData.quota);
          }
          if (errData.error === "MODEL_COOLDOWN") {
            isQuotaExceeded = false;
          } else if (errData.error === "DAILY_QUOTA_EXCEEDED" || resp.status === 429) {
            isQuotaExceeded = true;
          } else if (errData.error === "NO_API_KEY") {
            setShowAiKeyConfig(true);
          }
        } catch {}

        setAiLoading(false);
        isAiBusyRef.current = false;

        if (isQuotaExceeded) {
          showModal(
            "무료 API 호출 한도 안내",
            "금일 무료 api 호출 한도에 도달했습니다. 내일 다시 시도해주세요",
            "warning"
          );
          return;
        }

        setAiError(errMsg);
        return;
      }

      setIsStreaming(true);
      setAiLoading(false);

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      let capturedMeta = null;

      const processAiSseBlock = (block) => {
        const trimmed = String(block || "").trim();
        if (!trimmed.startsWith("data:")) return;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) return;
        try {
          const data = JSON.parse(jsonStr);
          if (data.type === "meta") {
            capturedMeta = data;
            setStreamingMeta(data);
            if (data.regime_filter) {
              setRegimeFilter(data.regime_filter);
            }
            if (data.quota) {
              setGeminiQuota(data.quota);
              setGeminiQuotaNotice(
                `금일 자동 분석 예약(${data.quota.auto_reserved_count}건) 제외 남은 무료 API 호출 건수: ${data.quota.remaining_calls}건 (일일 수동 한도 ${data.quota.manual_limit}건 중 ${data.quota.manual_used}건 사용)`
              );
            }
          } else if (data.type === "chunk" && data.text) {
            typewriterQueueRef.current += data.text;
          } else if (data.type === "done") {
            isStreamDoneRef.current = true;
            isAiBusyRef.current = false;
            if (data.quota) {
              setGeminiQuota(data.quota);
              setGeminiQuotaNotice(
                `금일 자동 분석 예약(${data.quota.auto_reserved_count}건) 제외 남은 무료 API 호출 건수: ${data.quota.remaining_calls}건 (일일 수동 한도 ${data.quota.manual_limit}건 중 ${data.quota.manual_used}건 사용)`
              );
            }
            const nextRegimeFilter = data.regime_filter || capturedMeta?.regime_filter || null;
            if (nextRegimeFilter) {
              setRegimeFilter(nextRegimeFilter);
            }
            setAiBriefing((prev) => ({
              ...prev,
              last_trigger_type: data.trigger_type || "MANUAL",
              quota: data.quota || prev.quota,
              regime_filter: nextRegimeFilter || prev.regime_filter,
              latest: {
                id: data.id,
                provider: data.provider || capturedMeta?.provider || "gemini",
                model: data.model,
                btc_price: capturedMeta?.btc_price,
                btc_daily_20ma: capturedMeta?.btc_daily_20ma,
                btc_4h_60ma: capturedMeta?.btc_4h_60ma,
                regime_status: capturedMeta?.regime_status,
                briefing_text: data.full_text,
                created_at: data.created_at,
              },
            }));
          } else if (data.type === "error") {
            setAiError(data.message || "스트리밍 중 오류가 발생했습니다.");
            isStreamDoneRef.current = true;
            isAiBusyRef.current = false;
          }
        } catch {}
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          sseBuffer += decoder.decode();
          break;
        }

        sseBuffer += decoder.decode(value, { stream: true });
        const blocks = sseBuffer.split(/\r?\n\r?\n/);
        sseBuffer = blocks.pop() || "";
        for (const block of blocks) {
          processAiSseBlock(block);
        }
      }
      if (sseBuffer.trim()) {
        for (const remBlock of sseBuffer.split(/\r?\n\r?\n/)) {
          processAiSseBlock(remBlock);
        }
      }

      isStreamDoneRef.current = true;
      isAiBusyRef.current = false;
      activeStreamAbortControllerRef.current = null;
    } catch (err) {
      if (err?.name === "AbortError") {
        isStreamDoneRef.current = true;
        setIsStreaming(false);
        setAiLoading(false);
        isAiBusyRef.current = false;
        return;
      }
      setAiError(`서버 연결 오류: ${err.message}`);
      setIsStreaming(false);
      setAiLoading(false);
      isAiBusyRef.current = false;
      activeStreamAbortControllerRef.current = null;
    }
  };

  /**
   * [Antigravity-Doc] 사용자가 입력한 Gemini API 키를 `/api/ai/save-key`로 저장하고 마스킹 상태와 쿼터를 갱신한다.
   */
  const handleSaveAiKey = async () => {
    if (!aiKeyInput.trim()) {
      setAiError("Gemini API 키를 입력해주세요.");
      return;
    }
    setAiLoading(true);
    setAiError("");
    try {
      const resp = await fetch(`${API_BASE}/api/ai/save-key`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gemini_api_key: aiKeyInput.trim() }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        setAiBriefing((prev) => ({
          ...prev,
          has_key: data.has_key,
          masked_key: data.masked_key,
        }));
        if (data.quota) {
          setGeminiQuota(data.quota);
        }
        setAiKeyInput("");
        setShowAiKeyConfig(false);
        showModal(
          "Gemini API 키 저장 완료",
          "Gemini API 키가 config/upbit_config.json에 성공적으로 저장되었습니다. 이제 [AI 시황 분석 요청]을 실행하실 수 있습니다.",
          "success"
        );
      } else {
        setAiError("API 키 저장에 실패했습니다.");
      }
    } catch (err) {
      setAiError(`저장 중 오류: ${err.message}`);
    } finally {
      setAiLoading(false);
    }
  };

  /**
   * [Antigravity-Doc] 입장 코드 검증(`/api/auth/verify`) 핸들러: 성공 시 HttpOnly 세션 쿠키가 발급되며 당일 KST 인증 날짜를 저장한다.
   */
  const handleVerifyEntryCode = async (e) => {
    e.preventDefault();
    setGateError("");
    const trimmed = entryCodeInput.trim();
    if (!trimmed) {
      setGateError("입장 코드를 입력해주세요.");
      return;
    }
    const today = getTodayKSTDateString();

    try {
      const resp = await fetch(`${API_BASE}/api/auth/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: trimmed }),
      });
      if (resp.ok) {
        sessionStorage.setItem("autoCoinTrade_auth", "true");
        localStorage.setItem("autoCoinTrade_auth", "true");
        sessionStorage.setItem("autoCoinTrade_auth_date", today);
        localStorage.setItem("autoCoinTrade_auth_date", today);
        setEntryCodeInput("");
        setAuthenticated(true);
      } else {
        const err = await resp.json().catch(() => ({}));
        setGateError(err.message || "입장 코드가 일치하지 않습니다.");
      }
    } catch {
      setGateError("백엔드 서버와 통신할 수 없습니다. 잠시 후 다시 시도해주세요.");
    }
  };

  /**
   * [Antigravity-Doc] 로그아웃 핸들러: 백엔드 세션을 폐기(`/api/auth/logout`)하고 클라이언트 인증 스토리지를 정리한다.
   */
  const handleLogout = async () => {
    try {
      await fetch(`${API_BASE}/api/auth/logout`, { method: "POST" });
    } catch {}
    sessionStorage.removeItem("autoCoinTrade_auth");
    localStorage.removeItem("autoCoinTrade_auth");
    sessionStorage.removeItem("autoCoinTrade_auth_date");
    localStorage.removeItem("autoCoinTrade_auth_date");
    setEntryCodeInput("");
    setGateError("");
    setAuthenticated(false);
  };

  // [Antigravity-Doc] 현재 유효한 AI 장세 레짐 필터 (실시간 스트리밍 메타 → 최신 브리핑 → 전역 상태 순 우선 적용)
  const effectiveRegimeFilter = useMemo(
    () => streamingMeta?.regime_filter || aiBriefing?.regime_filter || regimeFilter || null,
    [streamingMeta, aiBriefing, regimeFilter]
  );

  // [Antigravity-Doc] 실전 선택에서 해제되었으나 잔여 미매도 포지션/투자금이 남아 Graceful Drain 감시 중인 봇 목록
  const drainingBotsList = useMemo(
    () =>
      (bots || []).filter(
        (b) =>
          Number(b.is_selected_for_live) !== 1 &&
          ((Array.isArray(b.open_positions) && b.open_positions.length > 0) ||
            Number(b.used_capital || 0) > 0)
      ),
    [bots]
  );

  /**
   * [Antigravity-Doc] 인증 완료 시 브라우저 Notification 권한 확인·VAPID 구독 갱신 및 Service Worker 클릭 네비게이션 메시지를 수신한다.
   * - 언마운트 시 `message` 이벤트 리스너를 제거한다.
   */
  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setNotificationPermission(Notification.permission);
      if (authenticated && Notification.permission === "granted") {
        registerAndSubscribePush(false);
      }
    }
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      const handleSwMessage = (event) => {
        if (event.data?.type === "NAVIGATE_MENU" && event.data.menu) {
          setActiveMenu(event.data.menu);
        }
      };
      navigator.serviceWorker.addEventListener("message", handleSwMessage);
      return () => {
        navigator.serviceWorker.removeEventListener("message", handleSwMessage);
      };
    }
  }, [authenticated, registerAndSubscribePush]);

  /**
   * [Antigravity-Doc] KST 자정 경과(날짜 변경) 실시간 감지 훅: 5초 주기 + 창 포커스/가시성 전환 시 당일 인증 유효성을 검증한다.
   * - 만료 시 즉시 로그아웃 상태로 전환하며 클린업에서 타이머 및 윈도우/도큐먼트 리스너를 해제한다.
   */
  useEffect(() => {
    if (!authenticated) return;
    const checkDateExpiration = () => {
      if (!isDailyGateAuthValid()) {
        setAuthenticated(false);
        setEntryCodeInput("");
        setGateError("날짜가 변경되어 보안을 위해 인증이 만료되었습니다. 입장 코드를 다시 입력해주세요.");
      }
    };
    const dateTimer = setInterval(checkDateExpiration, 5000);
    const handleVisibilityOrFocus = () => checkDateExpiration();
    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    return () => {
      clearInterval(dateTimer);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    };
  }, [authenticated]);

  /**
   * [Antigravity-Doc] 업비트 Open API·WebSocket 통신 상태 및 로컬 Ollama 헬스 정보를 `/api/upbit/status`에서 조회한다.
   */
  const fetchUpbitStatus = async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/upbit/status`);
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.ollama) {
          setOllamaStatus(data.ollama);
        }
        if (data && data.status) {
          setUpbitStatus(data);
        } else {
          setUpbitStatus({
            status: "red",
            label: "통신불가",
            latency_ms: 0,
            reason: "업비트 통신 상태 응답 형식이 올바르지 않습니다.",
            checked_at: new Date().toLocaleTimeString(),
          });
        }
      } else {
        setUpbitStatus({
          status: "red",
          label: "통신불가",
          latency_ms: 0,
          reason: `업비트/백엔드 API 통신 오류 (HTTP ${resp.status})`,
          checked_at: new Date().toLocaleTimeString(),
        });
      }
    } catch (err) {
      setUpbitStatus({
        status: "red",
        label: "통신불가",
        latency_ms: 0,
        reason: `백엔드 API 서버(Port 8001) 연결 불가: ${err.message}`,
        checked_at: new Date().toLocaleTimeString(),
      });
    }
  };

  /**
   * [Antigravity-Doc] 5중 실전 중복 주문 가드레일 상태 반영 및 비상 정지 모달 표출 (TDZ 방지를 위해 useEffect 상단에 선언)
   */
  const applyGuardrailPayload = useCallback((payload) => {
    if (!payload || typeof payload !== "object") return;
    setGuardrailStatus(payload);
    if (payload.emergency_halted) {
      const alertKey = `${payload.emergency_at || "active"}|${payload.emergency_code || ""}`;
      if (guardrailAlertedAtRef.current !== alertKey) {
        guardrailAlertedAtRef.current = alertKey;
        const botSummary =
          Array.isArray(payload.emergency_bots) && payload.emergency_bots.length > 0
            ? `\n대상 봇: ${payload.emergency_bots.map((b) => b.bot_id).join(", ")}`
            : "";
        showModal(
          "🚨 실전 주문 가드레일 비상 정지 발동",
          `${payload.emergency_reason || "이상 연속 매수 시도 또는 미해결 타임아웃 인텐트 누적으로 실전 봇이 자동 정지되었습니다."}${botSummary}\n발동 시각: ${payload.emergency_at || "-"}\n(참고: 10대 가상거래 Arena 경쟁 루프는 영향 없이 정상 가동 중입니다.)`,
          "danger"
        );
      }
    } else {
      guardrailAlertedAtRef.current = "";
    }
  }, []);

  /**
   * [Antigravity-Doc] 가드레일 상태를 `/api/guardrail/status`에서 단건 조회해 `applyGuardrailPayload`로 반영한다.
   */
  const fetchGuardrailStatus = useCallback(async () => {
    try {
      const resp = await fetch("/api/guardrail/status");
      if (!resp.ok) return;
      const data = await resp.json();
      if (data && data.ok) {
        applyGuardrailPayload(data);
      }
    } catch {}
  }, [applyGuardrailPayload]);

  /**
   * [Antigravity-Doc] 가드레일 비상 정지 플래그를 `/api/guardrail/reset-emergency`로 초기화해 수동 재가동이 가능하도록 해제한다.
   */
  const handleResetGuardrailEmergency = useCallback(async () => {
    setGuardrailResetLoading(true);
    try {
      const resp = await fetch("/api/guardrail/reset-emergency", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data?.guardrail) {
          applyGuardrailPayload(data.guardrail);
        } else {
          await fetchGuardrailStatus();
        }
        showModal(
          "가드레일 비상 정지 경고 해제 완료",
          "비상 정지 알림 플래그가 초기화되었습니다. 원인 점검 후 각 봇의 시작 버튼으로 실전 매매를 재개할 수 있습니다.",
          "info"
        );
      }
    } catch (err) {
      console.error("Failed to reset guardrail emergency:", err);
    } finally {
      setGuardrailResetLoading(false);
    }
  }, [applyGuardrailPayload, fetchGuardrailStatus]);

  /**
   * [Antigravity-Doc] 시스템 전체 개요(`/api/system/overview`)를 조회해 10대 봇 상태, 자금 배분, 장세 필터, 가드레일을 동기화한다.
   * - 사용자가 설정 화면에서 실전 봇 구성을 편집 중(`isLiveConfigDirtyRef.current`)이면 편집 중인 입력값을 덮어쓰지 않는다.
   * - 잔고 0원 이하 자동 정지(`zero_balance_halted`) 감지 시 경고 모달을 표시한다.
   */
  const fetchOverviewAndBots = async (triggerZeroModalOnTrades = false, targetMode = null) => {
    try {
      const mode = targetMode || tradeMode.mode;
      const resp = await fetch(`${API_BASE}/api/system/overview?mode=${encodeURIComponent(mode)}`);
      if (!resp.ok) return;
      const data = await resp.json();
      const botList = data.bots || [];
      setBots(botList);
      if (data.regime_filter) {
        setRegimeFilter(data.regime_filter);
      }
      if (data.ollama) {
        setOllamaStatus(data.ollama);
      }
      if (data.guardrail) {
        applyGuardrailPayload(data.guardrail);
      }
      setTotalCapitalInput(
        data.total_capital !== null && data.total_capital !== undefined && data.total_capital !== 0
          ? data.total_capital
          : ""
      );

      const newRatios = {};
      const newEditForms = {};
      const liveIds = [];
      const liveRats = {};
      botList.forEach((b) => {
        newRatios[b.bot_id] = b.allocation_ratio ? b.allocation_ratio : "";
        newEditForms[b.bot_id] = {
          nickname: b.nickname || "",
          min_volume_krw: b.min_volume_krw ? b.min_volume_krw : "",
          stop_loss_pct: b.stop_loss_pct ? b.stop_loss_pct : "",
          take_profit_pct: b.take_profit_pct ? b.take_profit_pct : "",
          config: b.config || {},
        };
        if (Number(b.is_selected_for_live) === 1) {
          liveIds.push(b.bot_id);
          liveRats[b.bot_id] = Number(b.allocation_ratio || 0);
        }
      });
      setRatioInputs(newRatios);
      setBotEditForms(newEditForms);
      if (liveIds.length > 0) {
        setSavedLiveBotIds(liveIds);
        if (!isLiveConfigDirtyRef.current) {
          setSelectedLiveBotIds(liveIds);
          setLiveAllocRatios(liveRats);
          setIsLiveConfigDirty(false);
        }
      } else if (botList.length > 0) {
        const fallbackIds = botList.slice(0, 3).map((b) => b.bot_id);
        setSavedLiveBotIds(fallbackIds);
        if (!isLiveConfigDirtyRef.current) {
          setSelectedLiveBotIds(fallbackIds);
          const fbRats = {};
          fallbackIds.forEach((id, i) => { fbRats[id] = i === 0 ? 34 : 33; });
          setLiveAllocRatios(fbRats);
          setIsLiveConfigDirty(false);
        }
      }

      // 요구사항 21: 설정된 잔고가 0 이하로 떨어져 모든 봇이 거래 중지된 경우 거래현황 진입 시 Modal Popup 표시
      if (data.zero_balance_halted && (triggerZeroModalOnTrades || !zeroBalanceAlerted)) {
        setZeroBalanceAlerted(true);
        showModal(
          "잔고 0원 이하 도달 - 전체 봇 자동 거래 중지",
          data.zero_balance_reason ||
            "설정된 잔고가 0원 이하로 떨어져 모든 봇이 자동으로 거래 중지되었습니다. 설정 메뉴에서 원금 및 자금 분배 비율을 재설정해주세요.",
          "danger"
        );
      }
    } catch (err) {
      console.error("Failed to fetch overview:", err);
    }
  };

  /**
   * [Antigravity-Doc] 선택된 봇의 거래 체결 원장을 `/api/trades`에서 20건 단위 페이징으로 조회한다.
   */
  const fetchTrades = async (botId, targetMode = null, page = null, silent = false) => {
    if (!silent) setTradeLoading(true);
    try {
      const targetBot = botId || selectedBotId;
      const mode = targetMode || tradeMode.mode;
      const targetPage = page !== null ? Math.max(1, Number(page) || 1) : (tradePageRef.current || 1);
      const params = new URLSearchParams();
      if (targetBot) params.append("bot_id", targetBot);
      if (mode) params.append("mode", mode);
      params.append("page", String(targetPage));
      params.append("limit", String(tradeLimit));
      const resp = await fetch(`${API_BASE}/api/trades?${params.toString()}`);
      if (!resp.ok) return;
      const data = await resp.json();
      const fetchedTrades = Array.isArray(data.trades) ? data.trades : [];
      const totalCount = Number(data.total ?? fetchedTrades.length);
      const totalPages = Math.max(1, Number(data.total_pages) || Math.ceil(totalCount / tradeLimit) || 1);
      const resolvedPage = Math.min(Math.max(1, Number(data.page) || targetPage), totalPages);
      setTrades(fetchedTrades);
      setTradeTotal(totalCount);
      setTradeTotalPages(totalPages);
      setTradePage(resolvedPage);
      tradePageRef.current = resolvedPage;
      if (data.zero_balance_halted && activeMenu === "trades" && !zeroBalanceAlerted) {
        setZeroBalanceAlerted(true);
        showModal(
          "잔고 0원 이하 도달 - 전체 봇 자동 거래 중지",
          data.zero_balance_reason ||
            "설정된 잔고가 0원 이하로 떨어져 모든 봇이 거래 중지 상태입니다.",
          "danger"
        );
      }
    } catch (err) {
      console.error("Failed to fetch trades:", err);
    } finally {
      if (!silent) setTradeLoading(false);
    }
  };

  /**
   * [Antigravity-Doc] 일간/주간/월간 차익 추이, 코인별 손익 순위, 월별 자산 증감 통계를 `/api/statistics`에서 조회한다.
   */
  const fetchStatistics = async (targetMode = null) => {
    try {
      const mode = targetMode || tradeMode.mode;
      const resp = await fetch(`${API_BASE}/api/statistics?mode=${encodeURIComponent(mode)}`);
      if (!resp.ok) return;
      const data = await resp.json();
      setStats(data);
    } catch (err) {
      console.error("Failed to fetch statistics:", err);
    }
  };

  /**
   * [Antigravity-Doc] 통계 화면 하단 전체 체결 원장(50건 페이징, 봇/모드 필터 연동)을 `/api/trades`에서 조회한다.
   */
  const fetchStatsTrades = useCallback(
    async (page = 1, botId = null, targetMode = null) => {
      setStatsTradeLoading(true);
      try {
        const targetBot = botId !== null ? botId : statsTradeFilterBot;
        const currentMode = targetMode !== null ? targetMode : statsModeTab;
        const params = new URLSearchParams();
        params.append("page", String(page));
        params.append("limit", "50");
        params.append("mode", currentMode); // 통계 상단 선택 탭(live / paper)과 자동 연동
        if (targetBot && targetBot !== "all") {
          params.append("bot_id", targetBot);
        }
        const resp = await fetch(`${API_BASE}/api/trades?${params.toString()}`);
        if (resp.ok) {
          const data = await resp.json();
          setStatsTrades(Array.isArray(data.trades) ? data.trades : []);
          setStatsTradeTotal(data.total || 0);
          setStatsTradeTotalPages(data.total_pages || 1);
          setStatsTradePage(data.page || page);
        }
      } catch (err) {
        console.error("Failed to fetch stats trades:", err);
      } finally {
        setStatsTradeLoading(false);
      }
    },
    [statsTradeFilterBot, statsModeTab]
  );

  /**
   * [Antigravity-Doc] 실제 업비트 계좌의 원화 잔고·주문 가능 금액·코인 총 매수/평가액·총 보유자산을 `/api/upbit/account`에서 조회한다.
   */
  const fetchUpbitAccount = async (silent = false) => {
    if (!silent) {
      setUpbitAccount((prev) => ({ ...prev, loading: true }));
    }
    try {
      const resp = await fetch(`${API_BASE}/api/upbit/account`);
      if (resp.ok) {
        const data = await resp.json();
        const krwTotal = data.krw_total ?? data.krw_balance ?? null;
        const evalKrw = data.total_eval_krw ?? 0;
        const computedTotalAsset =
          data.total_asset_krw ??
          (krwTotal !== null ? Math.floor(Number(krwTotal) + Number(evalKrw)) : null);
        setUpbitAccount({
          loading: false,
          success: Boolean(data.success),
          krw_balance: data.krw_balance ?? null,
          orderable_krw: data.orderable_krw ?? data.krw_balance ?? null,
          total_buy_krw: data.total_buy_krw ?? null,
          total_eval_krw: data.total_eval_krw ?? null,
          total_asset_krw: computedTotalAsset,
          eval_profit_krw: data.eval_profit_krw ?? null,
          eval_profit_pct: data.eval_profit_pct ?? null,
          krw_locked: data.krw_locked ?? null,
          krw_total: krwTotal,
          holdings: Array.isArray(data.holdings) ? data.holdings : [],
          untracked_holdings: Array.isArray(data.untracked_holdings) ? data.untracked_holdings : [],
          message: data.message || "",
          checked_at: data.checked_at || "",
        });
      } else {
        setUpbitAccount({
          loading: false,
          success: false,
          krw_balance: null,
          orderable_krw: null,
          total_buy_krw: null,
          total_eval_krw: null,
          total_asset_krw: null,
          eval_profit_krw: null,
          eval_profit_pct: null,
          krw_locked: null,
          krw_total: null,
          holdings: [],
          untracked_holdings: [],
          message: `업비트 계좌 잔고 조회 실패 (HTTP ${resp.status})`,
          checked_at: "",
        });
      }
    } catch (err) {
      setUpbitAccount({
        loading: false,
        success: false,
        krw_balance: null,
        orderable_krw: null,
        total_buy_krw: null,
        total_eval_krw: null,
        total_asset_krw: null,
        eval_profit_krw: null,
        eval_profit_pct: null,
        krw_locked: null,
        krw_total: null,
        holdings: [],
        untracked_holdings: [],
        message: `백엔드 서버 연결 실패: ${err.message}`,
        checked_at: "",
      });
    }
  };

  /**
   * [Antigravity-Doc] 6초 폴링용 경량 봇 상태 갱신(`/api/bots`): 설정 폼 입력값을 건드리지 않고 실시간 봇·레짐·가드레일 상태만 갱신한다.
   */
  const refreshBotsStatusOnly = async (targetMode = null) => {
    try {
      const mode = targetMode || tradeMode.mode;
      const resp = await fetch(`${API_BASE}/api/bots?mode=${encodeURIComponent(mode)}`);
      if (!resp.ok) return;
      const data = await resp.json();
      if (Array.isArray(data.bots)) {
        setBots(data.bots);
      }
      if (data.regime_filter) {
        setRegimeFilter(data.regime_filter);
      }
      if (data.ollama) {
        setOllamaStatus(data.ollama);
      }
      if (data.guardrail) {
        applyGuardrailPayload(data.guardrail);
      }
    } catch {}
  };

  /**
   * [Antigravity-Doc] 메인 실시간 데이터 초기 로드 및 6초 주기 백그라운드 폴링 훅
   * - 인증 완료 시 모든 대시보드 데이터를 1회 일괄 로드한 뒤 6초마다 업비트 상태·계좌·봇·가드레일·로테이션·거래내역·AI 브리핑을 갱신한다.
   * - 의존성 변경 또는 언마운트 시 `clearInterval`로 타이머를 정리한다.
   */
  useEffect(() => {
    if (!authenticated) return;
    fetchUpbitStatus();
    fetchUpbitAccount();
    fetchOverviewAndBots(true, "live");
    fetchGuardrailStatus();
    fetchTrades(selectedBotId, "live");
    fetchStatistics(statsModeTab);
    fetchStatsTrades(1, null, statsModeTab);
    fetchAiBriefing();
    fetchNewsAiBriefing();
    fetchWeeklyBotSelection();
    fetchTradeMode();
    fetchAlgoLabModels();
    fetchRotationStatus();
    fetchEntryCode();
    fetchOllamaSettings();
    fetchNotificationSettings();

    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchUpbitStatus();
      fetchUpbitAccount(true);
      refreshBotsStatusOnly("live");
      fetchGuardrailStatus();
      fetchRotationStatus();
      fetchTrades(selectedBotId, "live", null, true);
      fetchTradeMode();
    }, 6000);
    // AI 시황/뉴스 브리핑은 30분/1시간 배치 성격이므로 6초 폴링에서 분리해 5분 주기로만 경량 갱신
    const aiTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchAiBriefing(true);
      fetchNewsAiBriefing(true);
    }, 300000);
    const onVisible = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        fetchUpbitStatus();
        fetchUpbitAccount(true);
        refreshBotsStatusOnly("live");
        fetchGuardrailStatus();
        fetchRotationStatus();
        fetchTrades(selectedBotId, "live", null, true);
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisible);
    }
    return () => {
      clearInterval(timer);
      clearInterval(aiTimer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
    };
  }, [authenticated, selectedBotId, tradeMode.mode, statsModeTab, fetchTradeMode, fetchAlgoLabModels, fetchRotationStatus, fetchEntryCode, fetchOllamaSettings, fetchGuardrailStatus]);

  /**
   * [Antigravity-Doc] 가상거래 경쟁(Arena) 탭 활성화 시 5초 주기로 10대 봇 리더보드, 체결 일지, 로테이션 현황을 실시간 폴링한다.
   */
  useEffect(() => {
    if (!authenticated || (activeMenu !== "arena" && activeMenu !== "algo-lab")) return;
    fetchAlgoLabModels();
    fetchAlgoLabTrades(selectedAlgoModelId);
    fetchRotationStatus();

    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchAlgoLabModels();
      fetchAlgoLabTrades(selectedAlgoModelId);
      fetchRotationStatus();
    }, 5000);
    return () => clearInterval(timer);
  }, [authenticated, activeMenu, selectedAlgoModelId, fetchAlgoLabModels, fetchAlgoLabTrades, fetchRotationStatus]);

  /**
   * [Antigravity-Doc] 활성 메뉴 변경 시 스토리지에 현재 탭을 영속화하고, 이탈한 탭의 진행 중 SSE 스트림을 `AbortController`로 안전 중단한다.
   * - 설정(`settings`) 탭 진입 시 입장코드·로테이션·Ollama·알림 설정을 최신 상태로 재조회한다.
   */
  useEffect(() => {
    sessionStorage.setItem("autoCoinTrade_menu", activeMenu);
    localStorage.setItem("autoCoinTrade_menu", activeMenu);
    if (activeMenu !== "trades" && activeStreamAbortControllerRef.current) {
      activeStreamAbortControllerRef.current.abort();
      activeStreamAbortControllerRef.current = null;
      isStreamDoneRef.current = true;
      isAiBusyRef.current = false;
      setIsStreaming(false);
      setAiLoading(false);
    }
    if (activeMenu !== "news" && activeNewsStreamAbortControllerRef.current) {
      activeNewsStreamAbortControllerRef.current.abort();
      activeNewsStreamAbortControllerRef.current = null;
      isNewsStreamDoneRef.current = true;
      isNewsAiBusyRef.current = false;
      setIsNewsStreaming(false);
      setNewsAiLoading(false);
    }
    if (activeMenu === "settings") {
      fetchEntryCode();
      fetchRotationStatus();
      fetchOllamaSettings(true);
      fetchNotificationSettings();
    }
  }, [activeMenu, fetchEntryCode, fetchRotationStatus, fetchOllamaSettings, fetchNotificationSettings]);

  // [Antigravity-Doc] 선택된 봇 ID 및 통계 기간 탭(daily/weekly/monthly)을 세션/로컬 스토리지에 동기화한다.
  useEffect(() => {
    sessionStorage.setItem("autoCoinTrade_bot", selectedBotId);
    localStorage.setItem("autoCoinTrade_bot", selectedBotId);
  }, [selectedBotId]);

  useEffect(() => {
    sessionStorage.setItem("autoCoinTrade_statsTab", statsPeriodTab);
    localStorage.setItem("autoCoinTrade_statsTab", statsPeriodTab);
  }, [statsPeriodTab]);

  /**
   * [Antigravity-Doc] 뉴스 피드 목록을 `/api/news`에서 50건 페이징 및 날짜·키워드 필터로 조회한다.
   * - 입력 타이핑마다 재호출되지 않도록 `newsFilterRef.current`에서 최신 필터 조건을 참조한다.
   */
  const fetchNews = useCallback(async (page = 1, options = {}) => {
    setNewsLoading(true);
    try {
      const latestFilters = newsFilterRef.current || {};
      const kw = options.keyword !== undefined ? options.keyword : latestFilters.keyword;
      const sDate = options.startDate !== undefined ? options.startDate : latestFilters.startDate;
      const eDate = options.endDate !== undefined ? options.endDate : latestFilters.endDate;

      const params = new URLSearchParams();
      params.append("page", String(page));
      params.append("limit", "50");
      if (kw && kw.trim()) params.append("keyword", kw.trim());
      if (sDate) params.append("start_date", sDate);
      if (eDate) params.append("end_date", eDate);

      const resp = await fetch(`${API_BASE}/api/news?${params.toString()}`);
      if (resp.ok) {
        const data = await resp.json();
        setNewsList(data.items || []);
        setNewsTotal(data.total || 0);
        setNewsPage(data.page || 1);
        setNewsTotalPages(data.total_pages || 1);
      }
    } catch (err) {
      console.warn("Failed to fetch news:", err);
    } finally {
      setNewsLoading(false);
    }
  }, []);

  /**
   * [Antigravity-Doc] 뉴스 기반 실시간 AI 종합 분석 SSE 스트리밍(`/api/ai/stream-news-analyze`) 핸들러
   * - 스트림 완료(`done`) 시 웹푸시 알림("ai 분석이 완료되었습니다")을 발송하고 `newsAiBriefing` 상태를 업데이트한다.
   */
  const triggerNewsAiAnalysis = async () => {
    const canUseLocalOllama = Boolean(ollamaStatus?.enabled && ollamaStatus?.reachable);
    if (!canUseLocalOllama && geminiQuota && Number(geminiQuota.remaining_calls) <= 0) {
      showModal(
        "무료 API 호출 한도 안내",
        "금일 무료 api 호출 한도에 도달했습니다. 내일 다시 시도해주세요",
        "warning"
      );
      return;
    }

    setIsNewsAiExpanded(true);
    setNewsAiLoading(true);
    isNewsAiBusyRef.current = true;
    setNewsStreamingText("");
    setNewsStreamingMeta(null);
    newsTypewriterQueueRef.current = "";
    isNewsStreamDoneRef.current = false;

    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
      registerAndSubscribePush(true);
    }

    if (activeNewsStreamAbortControllerRef.current) {
      activeNewsStreamAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    activeNewsStreamAbortControllerRef.current = controller;

    try {
      const resp = await fetch(`${API_BASE}/api/ai/stream-news-analyze`, {
        method: "POST",
        signal: controller.signal,
      });

      if (!resp.ok) {
        let errMsg = `AI 분석 요청 실패 (HTTP ${resp.status})`;
        let isQuotaExceeded = resp.status === 429;
        try {
          const errData = await resp.json();
          errMsg = errData.message || errMsg;
          if (errData.quota) {
            setGeminiQuota(errData.quota);
          }
          if (errData.error === "MODEL_COOLDOWN") {
            isQuotaExceeded = false;
          } else if (errData.error === "DAILY_QUOTA_EXCEEDED" || resp.status === 429) {
            isQuotaExceeded = true;
          } else if (errData.error === "NO_API_KEY") {
            setShowAiKeyConfig(true);
          }
        } catch {}

        setNewsAiLoading(false);
        isNewsAiBusyRef.current = false;
        if (isQuotaExceeded) {
          showModal(
            "무료 API 호출 한도 안내",
            "금일 무료 api 호출 한도에 도달했습니다. 내일 다시 시도해주세요",
            "warning"
          );
          return;
        }
        setNewsStreamingText(`⚠️ ${errMsg}`);
        return;
      }

      setIsNewsStreaming(true);
      setNewsAiLoading(false);

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      let capturedNewsMeta = null;

      const processNewsSseBlock = (block) => {
        const trimmed = String(block || "").trim();
        if (!trimmed.startsWith("data:")) return;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) return;
        try {
          const data = JSON.parse(jsonStr);
          if (data.type === "meta") {
            capturedNewsMeta = data;
            setNewsStreamingMeta(data);
            if (data.regime_filter) {
              setRegimeFilter(data.regime_filter);
            }
            if (data.quota) {
              setGeminiQuota(data.quota);
              setGeminiQuotaNotice(
                `금일 자동 분석 예약(${data.quota.auto_reserved_count}건) 제외 남은 무료 API 호출 건수: ${data.quota.remaining_calls}건 (일일 수동 한도 ${data.quota.manual_limit}건 중 ${data.quota.manual_used}건 사용)`
              );
            }
          } else if (data.type === "chunk" && data.text) {
            newsTypewriterQueueRef.current += data.text;
          } else if (data.type === "done") {
            isNewsStreamDoneRef.current = true;
            isNewsAiBusyRef.current = false;
            if (data.id) {
              lastBriefingIdRef.current = Number(data.id);
            }
            if (data.regime_filter) {
              setRegimeFilter(data.regime_filter);
            }
            // 웹푸시 알림 발송: "ai 분석이 완료되었습니다"
            showWebPushNotification("AI 뉴스 분석 완료", "ai 분석이 완료되었습니다", {
              tag: `news-manual-${data.id || Date.now()}`,
            });
            if (data.quota) {
              setGeminiQuota(data.quota);
              setGeminiQuotaNotice(
                `금일 자동 분석 예약(${data.quota.auto_reserved_count}건) 제외 남은 무료 API 호출 건수: ${data.quota.remaining_calls}건 (일일 수동 한도 ${data.quota.manual_limit}건 중 ${data.quota.manual_used}건 사용)`
              );
            }
            setNewsAiBriefing((prev) => ({
              ...prev,
              last_trigger_type: data.trigger_type || "MANUAL",
              quota: data.quota || prev.quota,
              latest: {
                id: data.id,
                provider: data.provider || capturedNewsMeta?.provider || "gemini",
                model: data.model,
                news_count: data.news_count,
                bullish_count: data.bullish_count,
                bearish_count: data.bearish_count,
                neutral_count: data.neutral_count,
                briefing_text: data.full_text,
                created_at: data.created_at,
              },
            }));
          } else if (data.type === "error") {
            setNewsStreamingText((prev) => prev + `\n\n[오류] ${data.message || "스트리밍 중단"}`);
            isNewsStreamDoneRef.current = true;
            isNewsAiBusyRef.current = false;
          }
        } catch {}
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          sseBuffer += decoder.decode();
          break;
        }

        sseBuffer += decoder.decode(value, { stream: true });
        const blocks = sseBuffer.split(/\r?\n\r?\n/);
        sseBuffer = blocks.pop() || "";
        for (const block of blocks) {
          processNewsSseBlock(block);
        }
      }
      if (sseBuffer.trim()) {
        for (const remBlock of sseBuffer.split(/\r?\n\r?\n/)) {
          processNewsSseBlock(remBlock);
        }
      }
      isNewsStreamDoneRef.current = true;
      isNewsAiBusyRef.current = false;
      activeNewsStreamAbortControllerRef.current = null;
    } catch (err) {
      if (err?.name === "AbortError") {
        isNewsStreamDoneRef.current = true;
        setIsNewsStreaming(false);
        setNewsAiLoading(false);
        isNewsAiBusyRef.current = false;
        return;
      }
      setNewsStreamingText(`⚠️ 서버 연결 오류: ${err.message}`);
      setIsNewsStreaming(false);
      setNewsAiLoading(false);
      isNewsAiBusyRef.current = false;
      activeNewsStreamAbortControllerRef.current = null;
    }
  };

  /**
   * [Antigravity-Doc] 뉴스 탭 진입 시 1페이지 뉴스 피드와 최신 뉴스 AI 브리핑을 자동 로드한다.
   */
  useEffect(() => {
    if (activeMenu === "news") {
      fetchNews(1);
      fetchNewsAiBriefing();
    }
  }, [activeMenu, fetchNews]);

  // [Antigravity-Doc] 뉴스 검색, 필터 초기화, 추천 해시태그 클릭 및 수동 RSS 수집(`/api/news/refresh`) 핸들러 그룹
  const handleSearchNews = (e) => {
    if (e) e.preventDefault();
    fetchNews(1);
  };

  const handleResetNewsFilter = () => {
    setNewsKeyword("");
    setNewsStartDate("");
    setNewsEndDate("");
    fetchNews(1, { keyword: "", startDate: "", endDate: "" });
  };

  const handleQuickTagClick = (tag) => {
    const cleanTag = tag.replace(/^#/, "");
    setNewsKeyword(cleanTag);
    fetchNews(1, { keyword: cleanTag });
  };

  const handleRefreshNews = async () => {
    setNewsRefreshing(true);
    setNewsNotice("최신 뉴스를 실시간 수집 및 감성 분석 중입니다...");
    try {
      const resp = await fetch(`${API_BASE}/api/news/refresh`, { method: "POST" });
      if (resp.ok) {
        const data = await resp.json();
        setNewsNotice(`뉴스 수집 완료: 신규 ${data.newly_inserted || 0}건 추가`);
        await fetchNews(1);
      } else {
        setNewsNotice("뉴스 수집 요청 중 오류가 발생했습니다.");
      }
    } catch (err) {
      setNewsNotice(`뉴스 수집 중 오류: ${err.message}`);
    } finally {
      setNewsRefreshing(false);
      if (newsNoticeTimerRef.current) clearTimeout(newsNoticeTimerRef.current);
      newsNoticeTimerRef.current = setTimeout(() => {
        setNewsNotice("");
        newsNoticeTimerRef.current = null;
      }, 6000);
    }
  };

  /**
   * [Antigravity-Doc] 좌측 사이드바 메뉴 전환 핸들러: 탭 상태를 갱신하고 각 탭에 필요한 최신 데이터를 즉시 프리페치한다.
   */
  const handleMenuChange = (menuKey) => {
    const targetKey = menuKey === "algo-lab" ? "arena" : menuKey;
    setActiveMenu(targetKey);
    sessionStorage.setItem("autoCoinTrade_menu", targetKey);
    localStorage.setItem("autoCoinTrade_menu", targetKey);
    if (targetKey === "trades") {
      fetchOverviewAndBots(true, "live");
      fetchUpbitAccount();
      fetchTrades(selectedBotId, "live");
    } else if (targetKey === "arena") {
      fetchAlgoLabModels();
      fetchAlgoLabTrades(selectedAlgoModelId);
    } else if (targetKey === "stats") {
      fetchStatistics(statsModeTab);
      fetchStatsTrades(1, statsTradeFilterBot, statsModeTab);
    } else if (targetKey === "news") {
      // activeMenu === "news" useEffect에서 중복 없이 자동 로드
    } else if (targetKey === "settings") {
      fetchOverviewAndBots(false, "live");
      fetchUpbitAccount();
      fetchAlgoLabModels();
    }
  };

  /**
   * [Antigravity-Doc] 개별 실전 봇 자동매매 시작/중지 제어(`/api/bots/{botId}/start|stop`) 핸들러
   * - 미저장 설정 변경(`isLiveConfigDirty`) 상태에서 시작 요청 시 저장을 먼저 요구하는 가드를 적용한다.
   */
  const handleBotStartStop = async (botId, start) => {
    if (start && isLiveConfigDirty) {
      showModal(
        "설정 저장 필수",
        "실전 거래 담당 봇 구성 또는 투자금 비율이 변경되었습니다.\n설정(⚙️) 메뉴에서 먼저 [실전 거래 담당 봇 및 투자금 설정 저장]을 완료해야 거래를 시작할 수 있습니다.",
        "warning"
      );
      return;
    }
    const endpoint = start ? "start" : "stop";
    try {
      const resp = await fetch(`${API_BASE}/api/bots/${botId}/${endpoint}`, {
        method: "POST",
      });
      const data = await resp.json();
      await fetchOverviewAndBots(false);
      await fetchTrades(botId);

      if (data.success) {
        showModal(
          start ? "거래 시작 완료" : "거래 중지 완료",
          data.message ||
            (start
              ? "선택한 봇의 자동매매 거래가 정상적으로 시작되었습니다."
              : "선택한 봇의 자동매매 거래가 정상적으로 중지되었습니다."),
          start ? "success" : "info"
        );
      } else {
        showModal("거래 상태 변경 실패", data.message || "요청을 처리할 수 없습니다.", "danger");
      }
    } catch (err) {
      showModal("통신 오류", `봇 제어 요청 중 오류가 발생했습니다: ${err.message}`, "danger");
    }
  };

  /**
   * [Antigravity-Doc] 특정 봇의 수동 즉시 매수/보유 지분 분할 매도 테스트(`/api/bots/{botId}/manual-trade`) 실행 핸들러
   */
  const handleManualTradeTest = async (botId, action) => {
    try {
      const resp = await fetch(`${API_BASE}/api/bots/${botId}/manual-trade`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, market: "KRW-BTC" }),
      });
      const data = await resp.json();
      await fetchOverviewAndBots(false);
      await fetchTrades(botId);
      await fetchStatistics();
      showModal(
        action === "buy" ? "즉시 매수 실행 결과" : "보유 지분 분할 매도 결과",
        data.message,
        data.success ? "success" : "danger"
      );
    } catch (err) {
      showModal("오류", err.message, "danger");
    }
  };

  /**
   * [Antigravity-Doc] 전체 운용 원금(실계좌 90% 자동 적용) 및 봇별 자금 분배 비율을 검증 후 `PUT /api/settings/allocation`에 저장한다.
   */
  const handleSaveAllocation = async (e) => {
    e.preventDefault();
    const liveAsset = Number(upbitAccount?.total_asset_krw ?? upbitAccount?.krw_total ?? upbitAccount?.krw_balance ?? 0);
    const dynamicCapital = Math.floor(liveAsset * 0.9);
    const numericCapital = dynamicCapital > 0 ? dynamicCapital : Math.floor(parseNumericInput(totalCapitalInput));
    const ratioSum = Number(
      Object.values(ratioInputs)
        .reduce((acc, v) => acc + Number(v || 0), 0)
        .toFixed(2)
    );

    if (ratioSum > 100) {
      showModal(
        "자금 분배 설정 오류",
        `봇별 자금 분배 비율의 합계(${ratioSum}%)는 100%를 초과할 수 없습니다.`,
        "danger"
      );
      return;
    }

    const maxAssetLimit = Number(upbitAccount.total_asset_krw ?? upbitAccount.krw_balance ?? 0);
    if (!upbitAccount.success || upbitAccount.total_asset_krw === null) {
      showModal(
        "운용 원금 저장 불가",
        `업비트 실계좌 및 총 보유 자산이 조회되지 않아 전체 운용 원금을 저장할 수 없습니다.\n(${upbitAccount.message || "업비트 실계좌 조회 필요"})`,
        "danger"
      );
      return;
    }

    if (numericCapital > maxAssetLimit) {
      showModal(
        "운용 원금 설정 오류 — 총 보유 자산 한도 초과",
        `입력한 전체 운용 원금(${numericCapital.toLocaleString("ko-KR")}원)이 업비트 총 보유 자산(${maxAssetLimit.toLocaleString(
          "ko-KR"
        )}원)의 한도를 초과합니다.\n전체 운용 원금은 총 보유 자산 이하로만 저장할 수 있습니다.`,
        "danger"
      );
      return;
    }

    const previewPlan = computeAllocationPreview(numericCapital, bots, ratioInputs);
    if (numericCapital > 0 && numericCapital < previewPlan.totalUsed) {
      showModal(
        "운용 원금 설정 오류 — 이미 사용된 투자금 미달",
        `입력한 전체 운용 원금(${numericCapital.toLocaleString("ko-KR")}원)이 현재 이미 매수에 사용된 투자금(${previewPlan.totalUsed.toLocaleString(
          "ko-KR"
        )}원)보다 적습니다.\n최소 ${previewPlan.totalUsed.toLocaleString("ko-KR")}원 이상으로 설정해주세요.`,
        "danger"
      );
      return;
    }

    try {
      const resp = await fetch(`${API_BASE}/api/settings/allocation`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          total_capital: numericCapital,
          ratios: ratioInputs,
        }),
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data || !data.success) {
        const errMsg =
          data?.detail ||
          data?.message ||
          `운용 원금 설정 저장 중 서버 오류가 발생했습니다 (HTTP ${resp.status}).`;
        showModal("운용 원금 및 자금 분배 저장 오류", errMsg, "danger");
        return;
      }
      setZeroBalanceAlerted(false);
      await fetchOverviewAndBots(true);
      showModal(
        "자금 분배 비율 설정 완료",
        data.zero_balance_halted
          ? data.zero_balance_reason
          : `${data.message}\n총 운용 원금: ${numericCapital.toLocaleString("ko-KR")}원`,
        data.zero_balance_halted ? "danger" : "success"
      );
    } catch (err) {
      showModal(
        "운용 원금 및 자금 분배 저장 오류",
        `백엔드 서버(${API_BASE})와 통신할 수 없어 운용 원금 설정이 저장되지 않았습니다.\n사유: ${err.message}`,
        "danger"
      );
    }
  };

  /**
   * [Antigravity-Doc] 개별 봇의 별명(Nickname), 최소 거래대금, 손절/익절 파라미터를 `PUT /api/bots/{botId}`로 저장한다.
   */
  const handleSaveBotConfig = async (botId) => {
    const form = botEditForms[botId];
    if (!form) return;
    try {
      const resp = await fetch(`${API_BASE}/api/bots/${botId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await resp.json();
      if (!resp.ok) {
        showModal("봇 설정 저장 실패", data.detail || "입력값을 확인해주세요.", "danger");
        return;
      }
      await fetchOverviewAndBots(false);
      showModal("봇 설정 저장 완료", data.message, "success");
    } catch (err) {
      showModal("오류", err.message, "danger");
    }
  };

  /**
   * [Antigravity-Doc] DB 전체 봇 설정·거래내역·포지션을 JSON 파일로 내보내기(`/api/settings/export`)한다.
   */
  const handleExportJson = async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/settings/export`);
      if (!resp.ok) throw new Error("데이터 내보내기 실패");
      const data = await resp.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `autoCoinTrade_migration_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showModal(
        "데이터 마이그레이션(JSON) 완료",
        "현재 DB의 모든 봇 설정, 거래 내역, 포지션 정보가 JSON 파일로 저장되었습니다.",
        "success"
      );
    } catch (err) {
      showModal("마이그레이션 오류", err.message, "danger");
    }
  };

  /**
   * [Antigravity-Doc] 업로드한 마이그레이션 JSON 파일을 파싱해 `/api/settings/import-json`으로 DB를 복원하고 전체 상태를 재동기화한다.
   */
  const handleImportJsonFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const resp = await fetch(`${API_BASE}/api/settings/import-json`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const data = await resp.json();
      if (!resp.ok) {
        showModal("데이터 복원 실패", data.detail || "유효하지 않은 파일입니다.", "danger");
        return;
      }
      setBotEditForms({});
      setIsLiveConfigDirty(false);
      isLiveConfigDirtyRef.current = false;
      await fetchOverviewAndBots(false, "live");
      await fetchTrades(selectedBotId, "live");
      await fetchStatistics(statsModeTab);
      await fetchAlgoLabModels();
      await fetchRotationStatus();
      await fetchEntryCode();
      await fetchOllamaSettings(true);
      showModal("데이터 복원 완료", data.message, "success");
    } catch (err) {
      showModal("JSON 파일 읽기 오류", `파일 복원 중 오류가 발생했습니다: ${err.message}`, "danger");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  /**
   * [Antigravity-Doc] 새 보안 입장 코드(최소 4자)를 검증 후 `/api/settings/entry-code`로 변경 저장한다 (기존 타 기기 세션 즉시 무효화).
   */
  const handleSaveEntryCode = async (e) => {
    if (e) e.preventDefault();
    setEntryCodeMsg(null);
    const trimmed = newEntryCodeInput.trim();
    if (!trimmed) {
      setEntryCodeMsg({ type: "error", text: "새 입장 코드를 입력해주세요." });
      return;
    }
    if (trimmed.length < 4) {
      setEntryCodeMsg({ type: "error", text: "입장 코드는 보안을 위해 최소 4자 이상이어야 합니다." });
      return;
    }
    if (trimmed !== newEntryCodeConfirm.trim()) {
      setEntryCodeMsg({ type: "error", text: "입장 코드 확인 값이 일치하지 않습니다." });
      return;
    }
    setEntryCodeLoading(true);
    try {
      const resp = await fetch(`${API_BASE}/api/settings/entry-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entry_code: trimmed }),
      });
      const data = await resp.json();
      if (resp.ok && data.success) {
        setEntryCodeSetting(data.masked || "••••••••");
        setNewEntryCodeInput("");
        setNewEntryCodeConfirm("");
        setEntryCodeMsg({
          type: "success",
          text: data.message || "보안 입장 코드가 변경되었으며 기존 다른 세션은 즉시 무효화되었습니다.",
        });
        showModal(
          "입장 코드 변경 완료",
          "새 보안 입장 코드가 적용되었습니다.\n다음 접속부터 변경된 코드를 입력해야 하며, 다른 기기의 기존 로그인 세션은 즉시 만료되었습니다.",
          "success"
        );
      } else {
        setEntryCodeMsg({ type: "error", text: data.message || "입장 코드 변경에 실패했습니다." });
      }
    } catch (err) {
      setEntryCodeMsg({ type: "error", text: `서버 통신 오류: ${err.message}` });
    } finally {
      setEntryCodeLoading(false);
    }
  };

  // [Antigravity-Doc] 현재 거래현황 탭에서 선택된 봇 객체 (목록에 없으면 첫 번째 실전 선택 봇으로 폴백)
  const currentBot = useMemo(() => {
    const matched = bots.find((b) => b.bot_id === selectedBotId);
    if (matched) return matched;
    const firstLive = bots.find((b) => Number(b.is_selected_for_live) === 1);
    return firstLive || bots[0] || null;
  }, [bots, selectedBotId]);

  /**
   * [Antigravity-Doc] 실전 봇 구성이나 Drain 봇 목록이 변경되어 현재 `selectedBotId`가 유효 풀에서 사라지면
   * 자동으로 첫 번째 활성 봇으로 전환하고 1페이지 거래내역을 재조회한다.
   */
  useEffect(() => {
    if (!Array.isArray(bots) || bots.length === 0) return;
    const selectablePool = bots.filter(
      (b) =>
        Number(b.is_selected_for_live) === 1 ||
        selectedLiveBotIds.includes(b.bot_id) ||
        (Array.isArray(b.open_positions) && b.open_positions.length > 0) ||
        Number(b.used_capital || 0) > 0
    );
    const pool = selectablePool.length > 0 ? selectablePool : bots.slice(0, 3);
    if (pool.length > 0 && !pool.some((b) => b.bot_id === selectedBotId)) {
      const nextBotId = pool[0].bot_id;
      setSelectedBotId(nextBotId);
      setTradePage(1);
      tradePageRef.current = 1;
      fetchTrades(nextBotId, "live", 1, true);
    }
  }, [bots, selectedLiveBotIds, selectedBotId]);

  // [Antigravity-Doc] 최초 마운트 시 초기 설정 여부(/api/setup/status) 확인 대기 게이트 (로그인 화면 깜빡임 방지)
  if (setupChecking) {
    return (
      <div className="gate-wrapper">
        <div className="gate-card" style={{ textAlign: "center", padding: "40px 28px" }}>
          <span className="gate-badge">AUTO COIN TRADE</span>
          <h2 style={{ fontSize: "18px", fontWeight: 700, color: "#f8fafc", marginTop: "14px", marginBottom: "8px" }}>
            시스템 초기 상태를 확인하는 중입니다...
          </h2>
          <p style={{ fontSize: "13px", color: "#94a3b8", margin: 0 }}>
            최초 실행 환경인 경우 단계별 설정 마법사로 자동 연결됩니다.
          </p>
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------
  // [Antigravity-Doc] 초기 설정 마법사 화면 분기 (Step 1 보안·모드 → Step 2 DB → Step 3 업비트 API → Step 4 AI·알림 → Step 5 설치)
  // ------------------------------------------------------------------
  if (showSetupWizard) {
    const wizardStepsMeta = [
      { num: 1, title: "기본 & 보안" },
      { num: 2, title: "데이터베이스" },
      { num: 3, title: "거래소 API" },
      { num: 4, title: "AI & 알림" },
      { num: 5, title: "설치 및 구동" },
    ];
    return (
      <div className="wizard-wrapper">
        {/* [Antigravity-Doc] 초기 설정 마법사(Setup Wizard) 메인 카드 컨테이너 */}
        <div className="wizard-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "10px" }}>
            <div>
              <span className="wizard-top-badge">🚀 STEP-BY-STEP INITIAL ONBOARDING · STEP {wizardStep} / 5</span>
              <h1 className="wizard-title">초기 환경 설정 마법사</h1>
              <p className="wizard-desc">
                최초 구동에 필요한 필수 정보를 1단계부터 5단계까지 순서대로 확인하고 안전하게 암호화 저장합니다.
              </p>
            </div>
            {setupConfigured && (
              <button
                type="button"
                onClick={() => setShowSetupWizard(false)}
                className="btn btn-outline"
                style={{ padding: "6px 14px", fontSize: "12.5px" }}
              >
                ✕ 대시보드로 돌아가기
              </button>
            )}
          </div>

          {/* Stepper Header (건너뛰기 방지: 검증 완료된 단계까지만 이동 가능) */}
          <div className="wizard-stepper">
            {wizardStepsMeta.map((step) => {
              const isActive = wizardStep === step.num;
              const isDone = wizardStep > step.num || (step.num < wizardMaxStep && !isActive);
              const isLocked = step.num > wizardMaxStep;
              return (
                <button
                  key={step.num}
                  type="button"
                  className={`wizard-step-node ${isActive ? "active" : ""} ${isDone ? "completed" : ""}`}
                  onClick={() => handleGoToWizardStep(step.num)}
                  disabled={installState.installing || isLocked}
                  style={isLocked ? { opacity: 0.45, cursor: "not-allowed" } : undefined}
                  title={isLocked ? "이전 단계 입력을 먼저 완료해주세요" : `${step.num}단계: ${step.title}`}
                >
                  <div className="wizard-step-circle">
                    {wizardStep > step.num ? "✔" : step.num}
                  </div>
                  <span className="wizard-step-label">{step.title}</span>
                </button>
              );
            })}
          </div>

          {/* 단계별 유효성 검사 안내 배너 */}
          {wizardStepError && (
            <div
              style={{
                padding: "12px 16px",
                marginBottom: "18px",
                background: "rgba(239, 68, 68, 0.14)",
                border: "1px solid rgba(248, 113, 113, 0.5)",
                borderRadius: "10px",
                color: "#fca5a5",
                fontSize: "13px",
                fontWeight: 600,
              }}
            >
              ⚠️ {wizardStepError}
            </div>
          )}

          {/* Step 1: 보안 입장 코드 & 시작 거래 모드 & 초기 시드 */}
          {wizardStep === 1 && (
            <div>
              <div style={{ marginBottom: "16px" }}>
                <h3 style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc", marginBottom: "4px" }}>
                  Step 1. 보안 입장 코드 및 운용 모드 설정
                </h3>
                <p style={{ fontSize: "13px", color: "#94a3b8", margin: 0 }}>
                  대시보드 접근을 보호할 나만의 입장 코드를 지정하고, 시작할 매매 방식(모의투자/실거래)을 선택하세요.
                </p>
              </div>

              <div className="wizard-form-group">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", flexWrap: "wrap", gap: "8px" }}>
                  <label className="wizard-label" style={{ margin: 0 }}>🔒 웹 대시보드 보안 입장 코드 (필수 · 4자 이상)</label>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button
                      type="button"
                      className="btn btn-outline"
                      style={{ padding: "3px 10px", fontSize: "11.5px" }}
                      onClick={() => setShowWizardEntryCode((v) => !v)}
                    >
                      {showWizardEntryCode ? "숨기기" : "보기"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline"
                      style={{ padding: "3px 10px", fontSize: "11.5px" }}
                      onClick={() => {
                        setWizardStepError("");
                        setWizardForm({ ...wizardForm, entryCode: "stock" });
                      }}
                    >
                      기본값(stock) 입력
                    </button>
                  </div>
                </div>
                <input
                  type={showWizardEntryCode ? "text" : "password"}
                  className="wizard-input"
                  value={wizardForm.entryCode}
                  onChange={(e) => {
                    setWizardStepError("");
                    setWizardForm({ ...wizardForm, entryCode: e.target.value });
                  }}
                  placeholder="나만의 보안 입장 코드 입력 (최소 4자 이상)"
                  autoFocus
                />
                <p className="wizard-hint">
                  웹 대시보드 로그인 시 사용되는 개인 비밀번호입니다. 외부 노출 환경이라면 반드시 고유한 비밀번호를 설정하세요.
                </p>
              </div>

              <div className="wizard-form-group">
                <label className="wizard-label">⚡ 시작 거래 모드 선택</label>
                <div className="wizard-choice-grid" style={{ marginBottom: "10px" }}>
                  <div
                    className={`wizard-choice-card ${wizardForm.tradeMode === "paper" ? "selected" : ""}`}
                    onClick={() => {
                      setWizardStepError("");
                      setWizardForm({ ...wizardForm, tradeMode: "paper" });
                    }}
                  >
                    <div className="wizard-choice-header">
                      <div className="wizard-choice-title">
                        <span>🟢 안전 가상거래(모의투자)</span>
                      </div>
                      <span className="wizard-choice-badge">권장</span>
                    </div>
                    <p className="wizard-choice-desc">
                      실제 자금 소모 없이 실시간 업비트 시세 기반 10대 알고리즘 봇 경쟁 및 전략을 안전하게 검증합니다.
                    </p>
                  </div>

                  <div
                    className={`wizard-choice-card ${wizardForm.tradeMode === "live" ? "selected" : ""}`}
                    onClick={() => {
                      setWizardStepError("");
                      setWizardForm({ ...wizardForm, tradeMode: "live", skipUpbit: false });
                    }}
                  >
                    <div className="wizard-choice-header">
                      <div className="wizard-choice-title">
                        <span>⚡ 업비트 실거래 모드</span>
                      </div>
                      <span className="wizard-choice-badge" style={{ background: "rgba(239, 68, 68, 0.2)", color: "#fca5a5", borderColor: "rgba(239, 68, 68, 0.4)" }}>
                        실전 (3단계 키 필수)
                      </span>
                    </div>
                    <p className="wizard-choice-desc">
                      실제 업비트 원화 계좌와 연동하여 선출된 챔피언 봇이 실전 매수·매도 주문을 집행합니다.
                    </p>
                  </div>
                </div>
              </div>

              <div className="wizard-form-group">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", flexWrap: "wrap", gap: "6px" }}>
                  <label className="wizard-label" style={{ margin: 0 }}>💰 초기 운용 시드 (KRW · 최소 100,000원)</label>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    {[1000000, 5000000, 10000000, 50000000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className="btn btn-outline"
                        style={{ padding: "3px 9px", fontSize: "11.5px" }}
                        onClick={() => {
                          setWizardStepError("");
                          setWizardForm({ ...wizardForm, initialCapital: preset });
                        }}
                      >
                        {(preset / 10000).toLocaleString("ko-KR")}만원
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  className="wizard-input"
                  value={wizardForm.initialCapital}
                  min={100000}
                  step={100000}
                  onChange={(e) => {
                    setWizardStepError("");
                    setWizardForm({ ...wizardForm, initialCapital: Number(e.target.value) || 0 });
                  }}
                  placeholder="10000000"
                />
                <p className="wizard-hint">
                  설정 금액: <strong>{Number(wizardForm.initialCapital || 0).toLocaleString("ko-KR")}원</strong> (모의투자 기준 자본금 · 실전 전환 시에는 업비트 실제 자산 90% 상한으로 자동 동기화됨)
                </p>
              </div>

              <div className="wizard-footer">
                <div></div>
                <button
                  type="button"
                  className="wizard-btn-next"
                  onClick={handleNextWizardStep}
                >
                  다음 단계 (Step 2. 데이터베이스 설정) ➔
                </button>
              </div>
            </div>
          )}

          {/* Step 2: 데이터베이스(DB) 환경 선택 */}
          {wizardStep === 2 && (
            <div>
              <div style={{ marginBottom: "18px" }}>
                <h3 style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc", marginBottom: "6px" }}>
                  Step 2. 데이터베이스(DB) 저장소 선택
                </h3>
                <p style={{ fontSize: "13px", color: "#94a3b8", margin: 0 }}>
                  무설치 내장 파일 DB(SQLite WAL) 또는 PostgreSQL 서버(Docker 내장 DB 포함) 하이브리드 연동 중 선택하세요.
                </p>
              </div>

              <div className="wizard-choice-grid">
                <div
                  className={`wizard-choice-card ${wizardForm.dbType === "sqlite" ? "selected" : ""}`}
                  onClick={() => {
                    setWizardStepError("");
                    setWizardForm({ ...wizardForm, dbType: "sqlite" });
                  }}
                >
                  <div className="wizard-choice-header">
                    <div className="wizard-choice-title">
                      <span>📂 내장 SQLite 단독 모드</span>
                    </div>
                    <span className="wizard-choice-badge">간편 권장</span>
                  </div>
                  <p className="wizard-choice-desc">
                    별도의 DB 설정 없이 영구 볼륨 파일 DB(<code>data/auto_coin_trade.db</code>, SQLite WAL 고속 모드)를 자동 생성하여 모든 기능을 즉시 사용합니다.
                  </p>
                </div>

                <div
                  className={`wizard-choice-card ${wizardForm.dbType === "server" ? "selected" : ""}`}
                  onClick={() => {
                    setWizardStepError("");
                    setWizardForm({ ...wizardForm, dbType: "server" });
                  }}
                >
                  <div className="wizard-choice-header">
                    <div className="wizard-choice-title">
                      <span>🗄️ PostgreSQL 서버 연동</span>
                    </div>
                    <span className="wizard-choice-badge" style={{ background: "rgba(59, 130, 246, 0.2)", color: "#93c5fd", borderColor: "rgba(59, 130, 246, 0.4)" }}>
                      {wizardForm.isDocker ? "Docker 내장 DB 지원" : "고급 하이브리드"}
                    </span>
                  </div>
                  <p className="wizard-choice-desc">
                    {wizardForm.isDocker && wizardForm.dbConfig.host === "postgres"
                      ? "함께 실행된 Docker 내장 PostgreSQL 16 컨테이너(postgres:5432) 또는 외부 DB 서버에 테이블을 자동 생성하고 실시간 동기화합니다."
                      : "외부 또는 로컬 PostgreSQL 서버에 필수 테이블을 자동 설치하고 SQLite WAL과 실시간 동기화합니다."}
                  </p>
                </div>
              </div>

              {wizardForm.dbType === "server" && (
                <div style={{ background: "#0e1526", border: "1px solid #23314f", borderRadius: "12px", padding: "20px", marginBottom: "20px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "14px" }}>
                    <h4 style={{ fontSize: "14px", fontWeight: 700, color: "#93c5fd", margin: 0 }}>
                      🔌 PostgreSQL 서버 접속 정보 입력 (연결 테스트 필수)
                    </h4>
                    {wizardForm.isDocker && wizardForm.dbConfig.hasDefaultPassword && (
                      <span style={{ fontSize: "11.5px", color: "#34d399", fontWeight: 600 }}>
                        🐳 Docker 내장 PostgreSQL 기본 접속정보 감지됨 (바로 연결 테스트 가능)
                      </span>
                    )}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: "12px", marginBottom: "12px" }}>
                    <div>
                      <label className="wizard-label">호스트 IP / 컨테이너명</label>
                      <input
                        type="text"
                        className="wizard-input"
                        value={wizardForm.dbConfig.host}
                        onChange={(e) => {
                          setDbTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({
                            ...wizardForm,
                            dbConfig: { ...wizardForm.dbConfig, host: e.target.value },
                          });
                        }}
                        placeholder="postgres 또는 127.0.0.1"
                      />
                    </div>
                    <div>
                      <label className="wizard-label">포트 (기본 5432)</label>
                      <input
                        type="number"
                        className="wizard-input"
                        value={wizardForm.dbConfig.port}
                        onChange={(e) => {
                          setDbTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({
                            ...wizardForm,
                            dbConfig: { ...wizardForm.dbConfig, port: Number(e.target.value) || 5432 },
                          });
                        }}
                        placeholder="5432"
                      />
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "12px", marginBottom: "14px" }}>
                    <div>
                      <label className="wizard-label">데이터베이스명</label>
                      <input
                        type="text"
                        className="wizard-input"
                        value={wizardForm.dbConfig.database}
                        onChange={(e) => {
                          setDbTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({
                            ...wizardForm,
                            dbConfig: { ...wizardForm.dbConfig, database: e.target.value },
                          });
                        }}
                        placeholder="coin_trader"
                      />
                    </div>
                    <div>
                      <label className="wizard-label">계정 ID</label>
                      <input
                        type="text"
                        className="wizard-input"
                        value={wizardForm.dbConfig.user}
                        onChange={(e) => {
                          setDbTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({
                            ...wizardForm,
                            dbConfig: { ...wizardForm.dbConfig, user: e.target.value },
                          });
                        }}
                        placeholder="coin_trader"
                      />
                    </div>
                    <div>
                      <label className="wizard-label">비밀번호</label>
                      <input
                        type="password"
                        className="wizard-input"
                        value={wizardForm.dbConfig.password}
                        onChange={(e) => {
                          setDbTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({
                            ...wizardForm,
                            dbConfig: { ...wizardForm.dbConfig, password: e.target.value },
                          });
                        }}
                        placeholder={wizardForm.dbConfig.hasDefaultPassword ? "비워두면 컨테이너 기본 암호 사용" : "DB 비밀번호 입력"}
                      />
                    </div>
                  </div>

                  <div className="wizard-test-box">
                    <button
                      type="button"
                      className="wizard-btn-test"
                      onClick={handleTestDbConnection}
                      disabled={dbTestState.loading}
                    >
                      {dbTestState.loading ? "연결 확인 중..." : "🔌 DB 서버 연결 테스트"}
                    </button>
                    {dbTestState.result && (
                      <span style={{ fontSize: "12.5px", color: "#34d399", fontWeight: 600 }}>
                        ✔ {dbTestState.result}
                      </span>
                    )}
                    {dbTestState.error && (
                      <span style={{ fontSize: "12.5px", color: "#f87171", fontWeight: 600 }}>
                        ✕ {dbTestState.error}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="wizard-footer">
                <button
                  type="button"
                  className="wizard-btn-prev"
                  onClick={() => handleGoToWizardStep(1)}
                >
                  ◀ 이전 단계
                </button>
                <button
                  type="button"
                  className="wizard-btn-next"
                  onClick={handleNextWizardStep}
                >
                  다음 단계 (Step 3. 업비트 거래소 연동) ➔
                </button>
              </div>
            </div>
          )}

          {/* Step 3: 업비트(Upbit) Open API 키 설정 */}
          {wizardStep === 3 && (
            <div>
              <div style={{ marginBottom: "18px" }}>
                <h3 style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc", marginBottom: "6px" }}>
                  Step 3. 업비트(Upbit) 거래소 Open API 연동
                </h3>
                <p style={{ fontSize: "13px", color: "#94a3b8", margin: 0 }}>
                  {wizardForm.tradeMode === "live"
                    ? "1단계에서 [실거래 모드]를 선택하셨으므로 업비트 API 키 입력 및 연동 테스트 통과가 필수입니다."
                    : "업비트 계좌를 연동하거나, 모의투자만 먼저 체험할 경우 건너뛰기를 선택할 수 있습니다. (AES-256-GCM 암호화 저장)"}
                </p>
              </div>

              <div style={{ background: "#151d30", border: "1px solid #24304d", borderRadius: "12px", padding: "18px", marginBottom: "18px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", flexWrap: "wrap", gap: "8px" }}>
                  <label className="wizard-label" style={{ margin: 0 }}>
                    🪙 업비트(Upbit) Open API 키 {wizardForm.tradeMode === "live" ? "(실거래 필수)" : ""}
                  </label>
                  {wizardForm.tradeMode === "paper" ? (
                    <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12.5px", color: "#93c5fd", cursor: "pointer", fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={wizardForm.skipUpbit}
                        onChange={(e) => {
                          setWizardStepError("");
                          setWizardForm({ ...wizardForm, skipUpbit: e.target.checked });
                        }}
                      />
                      <span>업비트 키 나중에 등록하기 (모의투자 전용 시작)</span>
                    </label>
                  ) : (
                    <span style={{ fontSize: "12px", color: "#fca5a5", fontWeight: 600 }}>
                      ⚡ 실거래 모드에서는 건너뛸 수 없습니다
                    </span>
                  )}
                </div>

                {!wizardForm.skipUpbit ? (
                  <>
                    <div style={{ marginBottom: "10px" }}>
                      <label className="wizard-label" style={{ fontSize: "12px" }}>Access Key</label>
                      <input
                        type="text"
                        className="wizard-input"
                        value={wizardForm.upbitAccessKey}
                        onChange={(e) => {
                          setWizardStepError("");
                          setKeysTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({ ...wizardForm, upbitAccessKey: e.target.value });
                        }}
                        placeholder="Upbit Access Key 입력"
                      />
                    </div>
                    <div style={{ marginBottom: "12px" }}>
                      <label className="wizard-label" style={{ fontSize: "12px" }}>Secret Key</label>
                      <input
                        type="password"
                        className="wizard-input"
                        value={wizardForm.upbitSecretKey}
                        onChange={(e) => {
                          setWizardStepError("");
                          setKeysTestState({ loading: false, passed: false, result: null, error: null });
                          setWizardForm({ ...wizardForm, upbitSecretKey: e.target.value });
                        }}
                        placeholder="Upbit Secret Key 입력"
                      />
                    </div>
                    <p className="wizard-hint" style={{ marginBottom: "12px" }}>
                      * 업비트 [고객센터 ➔ Open API 관리]에서 <strong>자산조회·주문조회·주문하기</strong> 권한 및 현재 서버 공인 IP를 허용 목록에 등록해주세요.
                    </p>

                    <div className="wizard-test-box">
                      <button
                        type="button"
                        className="wizard-btn-test"
                        onClick={handleTestApiKeys}
                        disabled={keysTestState.loading || !wizardForm.upbitAccessKey.trim() || !wizardForm.upbitSecretKey.trim()}
                      >
                        {keysTestState.loading ? "업비트 계좌 확인 중..." : "🔑 업비트 API 연동 테스트"}
                      </button>
                      {keysTestState.result && (
                        <span style={{ fontSize: "12.5px", color: "#34d399", fontWeight: 600 }}>
                          ✔ {keysTestState.result}
                        </span>
                      )}
                      {keysTestState.error && (
                        <span style={{ fontSize: "12.5px", color: "#f87171", fontWeight: 600 }}>
                          ✕ {keysTestState.error}
                        </span>
                      )}
                    </div>
                  </>
                ) : (
                  <div style={{ padding: "12px 14px", background: "rgba(59, 130, 246, 0.1)", borderRadius: "8px", border: "1px solid rgba(96, 165, 250, 0.3)" }}>
                    <p style={{ margin: 0, fontSize: "13px", color: "#93c5fd" }}>
                      ℹ️ 업비트 API 키 입력을 건너뛰고 공개 실시간 시세 기반 <strong>10대 봇 가상거래(Arena)</strong>로 시작합니다. 추후 대시보드 [⚙️ 설정] 메뉴에서 언제든 키를 등록해 실거래로 전환할 수 있습니다.
                    </p>
                  </div>
                )}
              </div>

              <div className="wizard-footer">
                <button
                  type="button"
                  className="wizard-btn-prev"
                  onClick={() => handleGoToWizardStep(2)}
                >
                  ◀ 이전 단계
                </button>
                <button
                  type="button"
                  className="wizard-btn-next"
                  onClick={handleNextWizardStep}
                >
                  다음 단계 (Step 4. AI 분석 & 알림 설정) ➔
                </button>
              </div>
            </div>
          )}

          {/* Step 4: AI 시황·뉴스 엔진 & 실시간 알림 연동 */}
          {wizardStep === 4 && (
            <div>
              <div style={{ marginBottom: "18px" }}>
                <h3 style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc", marginBottom: "6px" }}>
                  Step 4. AI 시황·뉴스 엔진 & 알림 채널 설정 (선택)
                </h3>
                <p style={{ fontSize: "13px", color: "#94a3b8", margin: 0 }}>
                  듀얼 AI 시장 체제 필터(Gemini / 로컬 Ollama) 및 실시간 체결 알림(Telegram / Discord)을 구성합니다. 미입력 항목은 기본 모드로 안전하게 동작합니다.
                </p>
              </div>

              {/* Gemini Key Group */}
              <div style={{ background: "#151d30", border: "1px solid #24304d", borderRadius: "12px", padding: "16px 18px", marginBottom: "14px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px", flexWrap: "wrap", gap: "8px" }}>
                  <label className="wizard-label" style={{ margin: 0 }}>
                    🤖 Google Gemini AI API 키 (권장 · 미입력 시 기술적 룰베이스 폴백)
                  </label>
                  <a
                    href="https://aistudio.google.com/app/apikey"
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: "12px", color: "#818cf8", textDecoration: "none", fontWeight: 600 }}
                  >
                    Google AI Studio 무료 키 발급 ➔
                  </a>
                </div>
                <input
                  type="password"
                  className="wizard-input"
                  value={wizardForm.geminiApiKey}
                  onChange={(e) => {
                    setAiTestState({ loading: false, passed: false, result: null, error: null });
                    setWizardForm({ ...wizardForm, geminiApiKey: e.target.value });
                  }}
                  placeholder="Gemini API Key 입력 (선택 사항)"
                />
                <p className="wizard-hint">
                  1시간 주기 거시 시황 분석 및 30분 단기 방패 교차검증에 활용되며 볼트에 암호화 저장됩니다.
                </p>
              </div>

              {/* Local Ollama Group */}
              <div style={{ background: "#151d30", border: "1px solid #24304d", borderRadius: "12px", padding: "16px 18px", marginBottom: "14px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                  <label className="wizard-label" style={{ margin: 0 }}>
                    🦙 로컬 Ollama 30분 뉴스 분석 서버 연동 (선택)
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12.5px", color: "#cbd5e1", cursor: "pointer", fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={wizardForm.useLocalOllamaNews}
                      onChange={(e) => {
                        setWizardStepError("");
                        setAiTestState({ loading: false, passed: false, result: null, error: null });
                        setWizardForm({ ...wizardForm, useLocalOllamaNews: e.target.checked });
                      }}
                    />
                    <span>로컬 Ollama 서버 사용</span>
                  </label>
                </div>

                {wizardForm.useLocalOllamaNews ? (
                  <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: "12px", marginTop: "12px" }}>
                    <div>
                      <label className="wizard-label" style={{ fontSize: "12px" }}>Ollama 서버 URL</label>
                      <input
                        type="text"
                        className="wizard-input"
                        value={wizardForm.ollamaBaseUrl}
                        onChange={(e) => {
                          setWizardStepError("");
                          setWizardForm({ ...wizardForm, ollamaBaseUrl: e.target.value });
                        }}
                        placeholder="http://host.docker.internal:11434"
                      />
                    </div>
                    <div>
                      <label className="wizard-label" style={{ fontSize: "12px" }}>뉴스 분석 모델명</label>
                      <input
                        type="text"
                        className="wizard-input"
                        value={wizardForm.ollamaNewsModel}
                        onChange={(e) => {
                          setWizardStepError("");
                          setWizardForm({ ...wizardForm, ollamaNewsModel: e.target.value });
                        }}
                        placeholder="qwen3-news"
                      />
                    </div>
                  </div>
                ) : (
                  <p style={{ margin: "8px 0 0 0", fontSize: "12px", color: "#64748b" }}>
                    별도의 로컬 LLM(Ollama) 서버가 없는 환경에서는 비활성화 상태로 두면 클라우드 AI 또는 내장 지표 룰 엔진이 자동 처리합니다.
                  </p>
                )}
              </div>

              {/* Telegram & Discord Optional Alerts */}
              <div style={{ background: "#151d30", border: "1px solid #24304d", borderRadius: "12px", padding: "16px 18px", marginBottom: "16px" }}>
                <label className="wizard-label" style={{ marginBottom: "10px", display: "block" }}>
                  🔔 실시간 매매·리스크 알림 연동 (Telegram / Discord · 선택)
                </label>
                <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr", gap: "10px", marginBottom: "10px" }}>
                  <input
                    type="password"
                    className="wizard-input"
                    value={wizardForm.telegramBotToken}
                    onChange={(e) => {
                      setWizardStepError("");
                      setWizardForm({ ...wizardForm, telegramBotToken: e.target.value });
                    }}
                    placeholder="Telegram Bot Token (선택)"
                  />
                  <input
                    type="text"
                    className="wizard-input"
                    value={wizardForm.telegramChatId}
                    onChange={(e) => {
                      setWizardStepError("");
                      setWizardForm({ ...wizardForm, telegramChatId: e.target.value });
                    }}
                    placeholder="Telegram Chat ID (선택)"
                  />
                </div>
                <input
                  type="password"
                  className="wizard-input"
                  value={wizardForm.discordWebhookUrl}
                  onChange={(e) => setWizardForm({ ...wizardForm, discordWebhookUrl: e.target.value })}
                  placeholder="Discord Webhook URL (선택)"
                />
              </div>

              {/* AI / Notification Test Action */}
              {(wizardForm.geminiApiKey.trim() || wizardForm.useLocalOllamaNews || wizardForm.telegramBotToken.trim()) && (
                <div className="wizard-test-box">
                  <button
                    type="button"
                    className="wizard-btn-test"
                    onClick={handleTestAiAndNotify}
                    disabled={aiTestState.loading}
                  >
                    {aiTestState.loading ? "연동 상태 점검 중..." : "🧪 입력한 AI · 알림 연동 테스트"}
                  </button>
                  {aiTestState.result && (
                    <span style={{ fontSize: "12.5px", color: "#34d399", fontWeight: 600 }}>
                      ✔ {aiTestState.result}
                    </span>
                  )}
                  {aiTestState.error && (
                    <span style={{ fontSize: "12.5px", color: "#f87171", fontWeight: 600 }}>
                      ✕ {aiTestState.error}
                    </span>
                  )}
                </div>
              )}

              <div className="wizard-footer">
                <button
                  type="button"
                  className="wizard-btn-prev"
                  onClick={() => handleGoToWizardStep(3)}
                >
                  ◀ 이전 단계
                </button>
                <button
                  type="button"
                  className="wizard-btn-next"
                  onClick={handleNextWizardStep}
                >
                  다음 단계 (Step 5. 최종 확인 및 자동 설치) ➔
                </button>
              </div>
            </div>
          )}

          {/* Step 5: 요약 확인 및 원클릭 자동 설치 & 서비스 시작 */}
          {wizardStep === 5 && (
            <div>
              <div style={{ marginBottom: "18px" }}>
                <h3 style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc", marginBottom: "6px" }}>
                  Step 5. 단계별 설정 최종 확인 & 자동 설치·구동
                </h3>
                <p style={{ fontSize: "13px", color: "#94a3b8", margin: 0 }}>
                  1~4단계에서 입력하신 구성을 확인하고 아래 버튼을 누르면 암호화 저장, DB 테이블 자동 생성 및 매매 엔진 기동이 완료됩니다.
                </p>
              </div>

              {/* Summary Card */}
              <div style={{ background: "#151d30", border: "1px solid #24304d", borderRadius: "12px", padding: "18px", marginBottom: "20px" }}>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "14px" }}>
                  <div>
                    <span style={{ fontSize: "11.5px", color: "#64748b", display: "block" }}>1. 보안 입장 코드</span>
                    <strong style={{ fontSize: "14px", color: "#f8fafc" }}>
                      {showWizardEntryCode ? wizardForm.entryCode : "•".repeat(Math.max(4, wizardForm.entryCode.length))} ({wizardForm.entryCode.length}자)
                    </strong>
                  </div>
                  <div>
                    <span style={{ fontSize: "11.5px", color: "#64748b", display: "block" }}>1. 시작 거래 모드 / 시드</span>
                    <strong style={{ fontSize: "14px", color: wizardForm.tradeMode === "paper" ? "#34d399" : "#f87171" }}>
                      {wizardForm.tradeMode === "paper" ? "🟢 모의투자" : "⚡ 실거래"} · {Number(wizardForm.initialCapital).toLocaleString("ko-KR")}원
                    </strong>
                  </div>
                  <div>
                    <span style={{ fontSize: "11.5px", color: "#64748b", display: "block" }}>2. 데이터베이스(DB)</span>
                    <strong style={{ fontSize: "14px", color: "#93c5fd" }}>
                      {wizardForm.dbType === "sqlite" ? "📂 내장 SQLite (WAL)" : `🗄️ PostgreSQL (${wizardForm.dbConfig.host}:${wizardForm.dbConfig.port})`}
                    </strong>
                  </div>
                  <div>
                    <span style={{ fontSize: "11.5px", color: "#64748b", display: "block" }}>3. 업비트 거래소 API</span>
                    <strong style={{ fontSize: "14px", color: wizardForm.skipUpbit ? "#94a3b8" : "#34d399" }}>
                      {wizardForm.skipUpbit ? "건너뜀 (모의투자 전용)" : "✔ 연동 테스트 통과"}
                    </strong>
                  </div>
                  <div>
                    <span style={{ fontSize: "11.5px", color: "#64748b", display: "block" }}>4. AI 시황·뉴스 엔진</span>
                    <strong style={{ fontSize: "14px", color: wizardForm.geminiApiKey || wizardForm.useLocalOllamaNews ? "#818cf8" : "#94a3b8" }}>
                      {[
                        wizardForm.geminiApiKey ? "Gemini ON" : "Gemini 미등록",
                        wizardForm.useLocalOllamaNews ? `Ollama(${wizardForm.ollamaNewsModel})` : "Ollama OFF",
                      ].join(" · ")}
                    </strong>
                  </div>
                  <div>
                    <span style={{ fontSize: "11.5px", color: "#64748b", display: "block" }}>4. 실시간 알림 채널</span>
                    <strong style={{ fontSize: "14px", color: wizardForm.telegramBotToken || wizardForm.discordWebhookUrl ? "#34d399" : "#94a3b8" }}>
                      {[
                        wizardForm.telegramBotToken ? "Telegram" : null,
                        wizardForm.discordWebhookUrl ? "Discord" : null,
                      ]
                        .filter(Boolean)
                        .join(" + ") || "웹 대시보드 기본 알림"}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Installation Progress & Checklist */}
              {installState.installing ? (
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                    <span style={{ fontSize: "13.5px", fontWeight: 700, color: "#818cf8" }}>
                      ⚙️ 시스템 자동 설치 및 백그라운드 엔진 기동 중...
                    </span>
                    <span style={{ fontSize: "13px", fontWeight: 700, color: "#cbd5e1" }}>
                      {installState.progress}%
                    </span>
                  </div>
                  <div className="wizard-progress-track">
                    <div className="wizard-progress-bar" style={{ width: `${installState.progress}%` }}></div>
                  </div>

                  <div className="wizard-checklist">
                    {[
                      "보안 볼트 암호화 저장 완료 (config/upbit_config.json & config/runtime.env)",
                      "데이터베이스 스키마 및 인덱스 자동 설치 완료",
                      "10대 알고리즘 봇 계좌 및 전략 엔진 초기화 완료",
                      "백그라운드 AI 브리핑 및 실시간 시세 워커 기동 완료",
                      "인증 세션 발급 및 웹 대시보드 진입 준비 완료",
                    ].map((stepText, idx) => {
                      const isDone = installState.currentStepIndex > idx;
                      const isCur = installState.currentStepIndex === idx;
                      return (
                        <div
                          key={idx}
                          className={`wizard-check-item ${isDone ? "done" : ""} ${isCur ? "active" : ""}`}
                        >
                          <span>{isDone ? "✔" : isCur ? "⏳" : "○"}</span>
                          <span>{stepText}</span>
                        </div>
                      );
                    })}
                  </div>

                  {installState.error && (
                    <div style={{ padding: "12px", background: "rgba(239, 68, 68, 0.15)", border: "1px solid #ef4444", borderRadius: "8px", color: "#fca5a5", fontSize: "13px", marginTop: "12px" }}>
                      ✕ {installState.error}
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ textAlign: "center", padding: "10px 0" }}>
                  {installState.error && (
                    <div style={{ padding: "12px", background: "rgba(239, 68, 68, 0.15)", border: "1px solid #ef4444", borderRadius: "8px", color: "#fca5a5", fontSize: "13px", marginBottom: "14px", textAlign: "left" }}>
                      ✕ {installState.error}
                    </div>
                  )}
                  <button
                    type="button"
                    className="wizard-btn-next"
                    style={{
                      width: "100%",
                      justifyContent: "center",
                      padding: "16px 24px",
                      fontSize: "16px",
                      background: "linear-gradient(135deg, #4f46e5, #059669)",
                      borderColor: "#34d399",
                      boxShadow: "0 8px 24px rgba(16, 185, 129, 0.35)",
                    }}
                    onClick={handleCompleteSetup}
                  >
                    <span>🚀 설정 저장 및 프로그램 자동 설치·구동 시작</span>
                  </button>
                  <p style={{ fontSize: "12px", color: "#64748b", marginTop: "10px" }}>
                    클릭 시 영구 볼륨에 설정이 암호화 저장되고 DB 초기화 후 대시보드로 즉시 이동합니다.
                  </p>
                </div>
              )}

              <div className="wizard-footer">
                <button
                  type="button"
                  className="wizard-btn-prev"
                  onClick={() => handleGoToWizardStep(4)}
                  disabled={installState.installing}
                >
                  ◀ 이전 단계
                </button>
                <div></div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------
  // [Antigravity-Doc] 일일 보안 입장 코드 게이트 화면 분기 (HttpOnly 세션 쿠키 인증 통과 전 노출)
  // ------------------------------------------------------------------
  if (!authenticated) {
    return (
      <div className="gate-wrapper">
        {/* [Antigravity-Doc] 입장 코드 인증 게이트 카드 (버전 배지, 코드 입력 폼, 변경 이력 모달 포함) */}
        <div className="gate-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
            <span className="gate-badge" style={{ margin: 0 }}>UPBIT QUANT AUTO TRADER</span>
            <button
              type="button"
              className="version-pill-badge"
              onClick={openHistoryModal}
              title="클릭하여 버전별 수정내역(history.md) 확인"
            >
              v{appVersion}
            </button>
          </div>
          <h1 className="gate-title">코인 자동매매 시스템</h1>
          <p className="gate-subtitle">
            개인 전용 보안 화면입니다. 진입을 위해 입장 코드를 입력해주세요.
          </p>
          <form onSubmit={handleVerifyEntryCode}>
            <input
              type="password"
              className="gate-input"
              placeholder="보안 입장 코드 입력"
              value={entryCodeInput}
              onChange={(e) => setEntryCodeInput(e.target.value)}
              disabled={authChecking}
              autoFocus
            />
            {gateError && <div className="gate-error">{gateError}</div>}
            <button type="submit" className="btn btn-primary" style={{ width: "100%" }} disabled={authChecking}>
              {authChecking ? "세션 확인 중..." : "입장하기"}
            </button>
          </form>
          <div style={{ marginTop: "16px", textAlign: "center" }}>
            <button
              type="button"
              onClick={openHistoryModal}
              style={{
                background: "none",
                border: "none",
                color: "#64748b",
                fontSize: "12px",
                cursor: "pointer",
                textDecoration: "underline",
              }}
            >
              📜 버전 변경 이력 (history.md v{appVersion}) 확인
            </button>
          </div>
        </div>
        {renderHistoryModal()}
      </div>
    );
  }

  // [Antigravity-Doc] 통계 기간 탭(daily/weekly/monthly)에 대응하는 차트 시계열 데이터 및 기간 라벨 계산
  const chartSeries =
    statsPeriodTab === "daily"
      ? stats.daily
      : statsPeriodTab === "weekly"
      ? stats.weekly
      : stats.monthly;

  const periodLabel =
    statsPeriodTab === "daily" ? "일간" : statsPeriodTab === "weekly" ? "주간" : "월간";

  // ------------------------------------------------------------------
  // 내부 메인 화면 (요구사항 7: 좌측 메뉴 2 : 우측 상세 화면 8 비율)
  // ------------------------------------------------------------------
  return (
    <div className="app-layout">
      {/* [Antigravity-Doc] 좌측 사이드바 영역 (20%): 업비트 API/WS 통신 상태 배지, 실전/가상 모드 전환, 5대 메뉴 네비게이션, 버전/로그아웃 */}
      <aside className="left-sidebar">
        <div className="sidebar-top-section">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "0 4px 14px 4px",
              borderBottom: "1px solid var(--border-color)",
              marginBottom: "16px",
            }}
          >
            <div className="brand-header" style={{ margin: 0, padding: 0, border: "none" }}>
              Upbit AutoTrade
            </div>
            <button
              type="button"
              className="version-pill-badge"
              onClick={openHistoryModal}
              title="클릭하여 프로젝트 버전별 상세 변경이력(history.md) 확인"
            >
              v{appVersion}
            </button>
          </div>

          {/* 요구사항 19: 메뉴 상단 업비트 통신 상태 식별 영역 (초록/노랑/빨강 + WebSocket 실시간 배지 + 마우스 오버 사유 표기) */}
          <div className="upbit-status-box">
            <div className="status-header-row">
              <span className="status-title">업비트 Open API 통신 상태</span>
              <div className="status-indicator-wrap" style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span className={`status-dot ${upbitStatus.status || "green"}`} />
                <span className={`status-label-text ${upbitStatus.status || "green"}`}>
                  {upbitStatus.label || "정상통신"}
                </span>
                <span
                  className={`ws-mode-badge ${
                    upbitStatus.transport_mode === "WS" || upbitStatus.ws_connected ? "ws-live" : "ws-rest"
                  }`}
                >
                  {upbitStatus.transport_mode === "WS" || upbitStatus.ws_connected ? "WS 실시간" : "REST 폴백"}
                </span>
              </div>
            </div>
            <div className="status-help-hint" style={{ fontSize: "11.5px", color: "#94a3b8" }}>
              마우스를 올리면 상세 통신 사유 및 WebSocket 스트림 상태를 확인합니다.
            </div>

            {/* 마우스 오버 시 나타나는 상세 이유 툴팁 */}
            <div className="status-Tooltip">
              <div style={{ fontWeight: 700, marginBottom: "6px", color: "#fff" }}>
                [통신 상태 상세 사유]
              </div>
              <div>• 상태: {upbitStatus.label}</div>
              <div>• 사유: {upbitStatus.reason}</div>
              <div>• 응답속도: {upbitStatus.latency_ms ?? 0} ms</div>
              <div>
                • 시세 스트림:{" "}
                {upbitStatus.transport_mode === "WS" || upbitStatus.ws_connected
                  ? `WebSocket 실시간 (구독 ${upbitStatus.ws_status?.subscribed_count ?? 0}종목 · 틱 반응형 청산 활성)`
                  : "REST API 자동 폴백 동작 중"}
              </div>
              <div>• 최근확인: {upbitStatus.checked_at || "-"}</div>
            </div>
          </div>

          {/* 실시간 거래 모드 전환 버튼 (가상거래 모의투자 ↔ 실거래) */}
          <div className="trade-mode-chip-container">
            <button
              type="button"
              className={`mode-toggle-chip ${tradeMode.mode === "paper" ? "chip-paper" : "chip-live"}`}
              onClick={() => handleToggleTradeMode()}
              disabled={tradeMode.loading}
              title="클릭하여 실거래 / 가상거래(모의투자) 모드를 전환합니다."
            >
              <span className={`mode-dot ${tradeMode.mode === "paper" ? "paper" : "live"}`} />
              <span className="mode-text">
                {tradeMode.mode === "paper" ? "🧪 가상거래(모의)" : "⚡ 업비트 실거래"}
              </span>
              <span className="mode-switch-hint">전환 ⇄</span>
            </button>
          </div>
        </div>

        {/* 메뉴 구성 (거래현황, 통계, 알고리즘 검증소, 뉴스, 일별 점검, 설정) */}
        <nav className="menu-list">
          <button
            className={`menu-btn ${activeMenu === "trades" ? "active" : ""}`}
            onClick={() => handleMenuChange("trades")}
            title="내가 선택한 1~3개 실전 담당 봇 전용 제어 및 업비트 실계좌 체결 현황"
          >
            <span>⚡</span>
            <span>실제거래 현황</span>
          </button>
          <button
            className={`menu-btn ${activeMenu === "arena" || activeMenu === "algo-lab" ? "active" : ""}`}
            onClick={() => handleMenuChange("arena")}
            title="10개 봇 상시 무중단 거래 및 순수 알고리즘 수익률 리더보드"
          >
            <span>🏆</span>
            <span>가상거래 경쟁</span>
          </button>
          <button
            className={`menu-btn ${activeMenu === "stats" ? "active" : ""}`}
            onClick={() => handleMenuChange("stats")}
          >
            <span>📈</span>
            <span>통계</span>
          </button>
          <button
            className={`menu-btn ${activeMenu === "news" ? "active" : ""}`}
            onClick={() => handleMenuChange("news")}
          >
            <span>📰</span>
            <span>뉴스</span>
          </button>
          <button className={`menu-btn ${activeMenu === "reviews" ? "active" : ""}`}
            onClick={() => handleMenuChange("reviews")}>
            <span>📋</span><span>일별 점검</span>
          </button>
          <button
            className={`menu-btn ${activeMenu === "settings" ? "active" : ""}`}
            onClick={() => handleMenuChange("settings")}
            title="실전 담당 봇 1~3개 선택 및 동적 투자금 비율 설정 패널"
          >
            <span>⚙️</span>
            <span>설정</span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
            <span>모드:</span>
            <span
              style={{
                fontWeight: 700,
                color: tradeMode.mode === "paper" ? "#a5b4fc" : "#ef4444",
                cursor: "pointer",
              }}
              onClick={() => handleToggleTradeMode()}
              title="클릭하여 모드 전환"
            >
              {tradeMode.mode === "paper" ? "🧪 가상거래(모의)" : "⚡ 업비트 실거래"}
            </span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
            <span>시스템 버전:</span>
            <span
              style={{ color: "#38bdf8", fontWeight: 700, cursor: "pointer", textDecoration: "underline" }}
              onClick={openHistoryModal}
              title="클릭하여 상세 변경이력(history.md) 확인"
            >
              v{appVersion}
            </span>
          </div>
          <div>DB: SQLite (WAL / 자동 재접속)</div>
          <div style={{ marginTop: "4px" }}>Rate Limit: 0.12s 방어 적용</div>
        </div>
      </aside>

      {/* 우측 상세 화면 영역 (80%) */}
      <main className="right-content">
        {activeMenu === "reviews" && <ReviewsTab />}
        {/* ============================================================
            [메뉴 1] 거래현황 (요구사항 9, 20, 21)
           ============================================================ */}
        {/* [Antigravity-Doc] 탭 1: 실제거래 현황 대시보드 (가드레일 배너, 실계좌 요약, 주간 AI 봇 편성, 듀얼 AI 브리핑, 1~3대 실전 봇 제어, Graceful Drain, 보유 현황, 20건 페이징 거래내역) */}
        {activeMenu === "trades" && (
          <div>
            {isLiveConfigDirty && (
              <div
                className="card"
                style={{
                  marginBottom: "16px",
                  background: "linear-gradient(135deg, rgba(239, 68, 68, 0.2), rgba(185, 28, 28, 0.35))",
                  border: "2px solid #ef4444",
                  padding: "16px 20px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "12px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                  <span style={{ fontSize: "24px" }}>⚠️</span>
                  <div>
                    <strong style={{ color: "#fca5a5", fontSize: "15px" }}>
                      실전 봇 구성 또는 투자금 비율 설정이 변경되었습니다! (저장 미완료)
                    </strong>
                    <div style={{ fontSize: "12.5px", color: "#f1f5f9", marginTop: "4px" }}>
                      설정 메뉴에서 비율(합계 100%)을 확인하시고 <strong>[💾 실전 거래 담당 봇 및 투자금 설정 저장]</strong> 버튼을 완료해야 실제 투자를 진행할 수 있습니다.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => handleMenuChange("settings")}
                  style={{ padding: "8px 16px", fontSize: "13px", fontWeight: 700 }}
                >
                  ⚙️ 설정으로 이동하여 저장 완료하기
                </button>
              </div>
            )}

            <div className="page-header">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                  <h2 className="page-title">⚡ 실제거래 현황</h2>
                  <span
                    style={{
                      fontSize: "12px",
                      padding: "3px 10px",
                      borderRadius: "12px",
                      background: "rgba(239, 68, 68, 0.2)",
                      color: "#fca5a5",
                      border: "1px solid rgba(239, 68, 68, 0.4)",
                      fontWeight: 700,
                    }}
                  >
                    실계좌 연동 · 실전 전용
                  </span>
                  {guardrailStatus && (
                    <span
                      style={{
                        fontSize: "12px",
                        padding: "3px 10px",
                        borderRadius: "12px",
                        fontWeight: 700,
                        background: guardrailStatus.emergency_halted
                          ? "rgba(220, 38, 38, 0.28)"
                          : (guardrailStatus.counters?.unresolved_timeout_count || 0) > 0 || !guardrailStatus.is_owner_match
                          ? "rgba(245, 158, 11, 0.22)"
                          : "rgba(16, 185, 129, 0.18)",
                        color: guardrailStatus.emergency_halted
                          ? "#fecaca"
                          : (guardrailStatus.counters?.unresolved_timeout_count || 0) > 0 || !guardrailStatus.is_owner_match
                          ? "#fde68a"
                          : "#6ee7b7",
                        border: guardrailStatus.emergency_halted
                          ? "1px solid rgba(239, 68, 68, 0.75)"
                          : (guardrailStatus.counters?.unresolved_timeout_count || 0) > 0 || !guardrailStatus.is_owner_match
                          ? "1px solid rgba(245, 158, 11, 0.6)"
                          : "1px solid rgba(16, 185, 129, 0.45)",
                      }}
                      title={`단일 실행 주체: ${String(guardrailStatus.live_executor_owner || "node").toUpperCase()} | 금일 실전 매수: ${guardrailStatus.counters?.today_total_buys || 0}/${guardrailStatus.limits?.max_total_buys_day || 30}회 | 5분 차단: ${guardrailStatus.counters?.recent_blocks_5m || 0}회 | 타임아웃 대기: ${guardrailStatus.counters?.unresolved_timeout_count || 0}건`}
                    >
                      {guardrailStatus.emergency_halted
                        ? "🚨 5중 가드레일 비상 정지 발동"
                        : (guardrailStatus.counters?.unresolved_timeout_count || 0) > 0
                        ? `⚠️ 타임아웃 정산 대기 ${guardrailStatus.counters.unresolved_timeout_count}건`
                        : !guardrailStatus.is_owner_match
                        ? `⚠️ 실행 주체 불일치 (${String(guardrailStatus.live_executor_owner || "").toUpperCase()})`
                        : `🛡️ 5중 가드레일 정상 (${String(guardrailStatus.live_executor_owner || "node").toUpperCase()} · 금일 ${guardrailStatus.counters?.today_total_buys || 0}/${guardrailStatus.limits?.max_total_buys_day || 30})`}
                    </span>
                  )}
                </div>
                <p className="page-desc">
                  설정에서 선택된 1~3개의 실전 담당 봇만 노출되며, 실제 업비트 계좌의 자금과 연동되어 안전하게 매매를 수행합니다.
                </p>
              </div>
            </div>

            <StrategyReport />
            {/* [Antigravity-Doc] 5중 실전 중복 주문 가드레일 비상 정지 / 타임아웃 경고 배너 및 수동 경고 해제 버튼 */}
            {guardrailStatus &&
              (guardrailStatus.emergency_halted ||
                (guardrailStatus.counters?.unresolved_timeout_count || 0) > 0 ||
                !guardrailStatus.is_owner_match) && (
                <div
                  className="card"
                  style={{
                    marginBottom: "16px",
                    padding: "14px 18px",
                    background: guardrailStatus.emergency_halted
                      ? "linear-gradient(135deg, rgba(185, 28, 28, 0.3) 0%, rgba(69, 10, 10, 0.55) 100%)"
                      : "linear-gradient(135deg, rgba(180, 83, 9, 0.25) 0%, rgba(69, 26, 3, 0.45) 100%)",
                    borderColor: guardrailStatus.emergency_halted
                      ? "rgba(248, 113, 113, 0.75)"
                      : "rgba(251, 191, 36, 0.65)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "12px",
                  }}
                >
                  <div style={{ flex: "1 1 360px" }}>
                    <div style={{ fontSize: "14.5px", fontWeight: 700, color: guardrailStatus.emergency_halted ? "#fecaca" : "#fde68a" }}>
                      {guardrailStatus.emergency_halted
                        ? "🚨 [5중 가드레일 비상 정지] 이상 주문 시도 감지로 실전 봇이 자동 중지되었습니다"
                        : !guardrailStatus.is_owner_match
                        ? `⚠️ [실전 실행 주체 불일치] LIVE_EXECUTOR_OWNER=${guardrailStatus.live_executor_owner} (현재 Node 백엔드 주문 차단 중)`
                        : `⏳ [타임아웃 정산 대기] 업비트 identifier 체결 확인 대기 중인 주문 ${guardrailStatus.counters?.unresolved_timeout_count || 0}건`}
                    </div>
                    <div style={{ fontSize: "12.5px", color: "#e2e8f0", marginTop: "4px", lineHeight: 1.5 }}>
                      {guardrailStatus.emergency_halted
                        ? `${guardrailStatus.emergency_reason || "가드레일 이상 감지로 실전 매수가 자동 정지되었습니다."} (발동 시각: ${guardrailStatus.emergency_at || "-"})`
                        : "업비트 거래소 중복 결제 방지를 위해 해당 종목의 추가 매수가 잠금 상태이며, 다음 정산 사이클에서 identifier 조회로 자동 확정됩니다."}
                    </div>
                    <div style={{ fontSize: "11.5px", color: "#cbd5e1", marginTop: "4px" }}>
                      금일 실전 매수: {guardrailStatus.counters?.today_total_buys || 0}/{guardrailStatus.limits?.max_total_buys_day || 30}회 · 최근 5분 차단: {guardrailStatus.counters?.recent_blocks_5m || 0}회 · 미해결 타임아웃: {guardrailStatus.counters?.unresolved_timeout_count || 0}건
                    </div>
                  </div>
                  {guardrailStatus.emergency_halted && (
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn btn-outline"
                        style={{ padding: "7px 12px", fontSize: "12px", borderColor: "#fca5a5", color: "#fecaca" }}
                        onClick={() =>
                          showModal(
                            "🚨 실전 주문 가드레일 비상 정지 상세",
                            `${guardrailStatus.emergency_reason || "이상 주문 시도 감지로 실전 봇이 자동 정지되었습니다."}\n발동 시각: ${guardrailStatus.emergency_at || "-"}\n정지 대상 봇: ${(guardrailStatus.emergency_bots || []).map((b) => b.bot_id).join(", ") || "실전 봇"}\n미해결 타임아웃: ${guardrailStatus.counters?.unresolved_timeout_count || 0}건 · 최근 5분 차단: ${guardrailStatus.counters?.recent_blocks_5m || 0}회`,
                            "danger"
                          )
                        }
                      >
                        📋 상세 알림 보기
                      </button>
                      <button
                        type="button"
                        className="btn btn-stop"
                        style={{ padding: "7px 12px", fontSize: "12px" }}
                        disabled={guardrailResetLoading}
                        onClick={handleResetGuardrailEmergency}
                      >
                        {guardrailResetLoading ? "해제 중..." : "✅ 비상 정지 경고 해제"}
                      </button>
                    </div>
                  )}
                </div>
              )}

            {/* 가상거래 / 실거래 모드 상태 안내 카드 */}
            <div
              className="card"
              style={{
                marginBottom: "16px",
                padding: "12px 18px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "10px",
                background:
                  tradeMode.mode === "paper"
                    ? "linear-gradient(135deg, rgba(99, 102, 241, 0.15) 0%, rgba(30, 27, 75, 0.35) 100%)"
                    : "linear-gradient(135deg, rgba(239, 68, 68, 0.12) 0%, rgba(69, 10, 10, 0.25) 100%)",
                borderColor: tradeMode.mode === "paper" ? "rgba(99, 102, 241, 0.45)" : "rgba(239, 68, 68, 0.45)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <span style={{ fontSize: "22px" }}>{tradeMode.mode === "paper" ? "🧪" : "⚡"}</span>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <strong style={{ fontSize: "15px", color: tradeMode.mode === "paper" ? "#c7d2fe" : "#fca5a5" }}>
                      {tradeMode.mode === "paper" ? "현재 [가상거래 모의투자] 모드 동작 중" : "현재 [업비트 실거래] 모드 동작 중"}
                    </strong>
                    <span
                      style={{
                        fontSize: "11px",
                        padding: "2px 8px",
                        borderRadius: "10px",
                        fontWeight: 700,
                        background: tradeMode.mode === "paper" ? "#4338ca" : "#b91c1c",
                        color: "#ffffff",
                      }}
                    >
                      {tradeMode.mode === "paper" ? "PAPER" : "LIVE"}
                    </span>
                  </div>
                  <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "3px" }}>
                    {tradeMode.mode === "paper"
                      ? "실거래와 분리된 전용 가상 원장(paper_trades)에 체결 내역이 안전하게 기록됩니다. 초기화 후 처음부터 다시 거래하며 실시간 랭킹을 관찰할 수 있습니다."
                      : "업비트 실계좌 API 키를 통해 실제 원화 잔고로 매수/매도 주문이 거래소에 직접 전송됩니다."}
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                {tradeMode.mode === "paper" && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={handleResetPaperTrades}
                    disabled={paperResetLoading}
                    style={{ padding: "8px 14px", fontSize: "12.5px", borderColor: "#818cf8", color: "#c7d2fe" }}
                    title="가상거래 체결 이력 및 포지션을 삭제하고 알고리즘 검증소 모델(100만 원)을 초기화하여 처음부터 다시 거래합니다."
                  >
                    {paperResetLoading ? "초기화 중..." : "🔄 가상거래 이력 초기화"}
                  </button>
                )}
                <button
                  type="button"
                  className={`btn ${tradeMode.mode === "paper" ? "btn-primary" : "btn-stop"}`}
                  onClick={() => handleToggleTradeMode()}
                  disabled={tradeMode.loading}
                  style={{ padding: "8px 16px", fontSize: "12.5px" }}
                >
                  {tradeMode.loading ? "모드 전환 중..." : tradeMode.mode === "paper" ? "⚡ 실거래 모드로 전환" : "🧪 가상거래 모드로 전환"}
                </button>
              </div>
            </div>

            {/* 거래현황 상단: 업비트 실계좌 조회 요약 (총 매수금액 / 총 평가금액 / 주문 가능 금액) */}
            <div className="card" style={{ marginBottom: "18px" }}>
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
                <div style={{ fontSize: "15px", fontWeight: 700, color: "#f8fafc" }}>
                  업비트 실계좌 자산 현황{" "}
                  {upbitAccount.checked_at && (
                    <span style={{ fontSize: "12px", fontWeight: 400, color: "#94a3b8", marginLeft: "8px" }}>
                      (조회 시각: {upbitAccount.checked_at})
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: "5px 12px", fontSize: "12px" }}
                  onClick={fetchUpbitAccount}
                  disabled={upbitAccount.loading}
                >
                  {upbitAccount.loading ? "조회 중..." : "업비트 자산 새로고침"}
                </button>
              </div>

              {!upbitAccount.success && (
                <div
                  style={{
                    fontSize: "12.5px",
                    color: "#f87171",
                    background: "rgba(239, 68, 68, 0.1)",
                    border: "1px solid rgba(239, 68, 68, 0.3)",
                    borderRadius: "8px",
                    padding: "8px 12px",
                    marginBottom: "12px",
                  }}
                >
                  {upbitAccount.message || "업비트 실계좌 정보를 불러오지 못했습니다."}
                </div>
              )}

              <div
                className="bot-meta-grid"
                style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}
              >
                <div className="meta-item">
                  <span className="meta-label">총 매수금액</span>
                  <span className="meta-value" style={{ fontSize: "18px", color: "#f8fafc" }}>
                    {upbitAccount.success && upbitAccount.total_buy_krw !== null
                      ? `${Number(upbitAccount.total_buy_krw).toLocaleString("ko-KR")}원`
                      : "-"}
                  </span>
                </div>

                <div className="meta-item">
                  <span className="meta-label">총 평가금액</span>
                  <span
                    className="meta-value"
                    style={{
                      fontSize: "18px",
                      color:
                        upbitAccount.success && upbitAccount.eval_profit_krw > 0
                          ? "#ef4444"
                          : upbitAccount.success && upbitAccount.eval_profit_krw < 0
                          ? "#3b82f6"
                          : "#f8fafc",
                    }}
                  >
                    {upbitAccount.success && upbitAccount.total_eval_krw !== null
                      ? `${Number(upbitAccount.total_eval_krw).toLocaleString("ko-KR")}원`
                      : "-"}
                    {upbitAccount.success && upbitAccount.eval_profit_krw !== null && (
                      <span style={{ fontSize: "12.5px", marginLeft: "6px", fontWeight: 600 }}>
                        ({upbitAccount.eval_profit_krw > 0 ? "+" : ""}
                        {Number(upbitAccount.eval_profit_krw).toLocaleString("ko-KR")}원 /{" "}
                        {upbitAccount.eval_profit_pct > 0 ? "+" : ""}
                        {upbitAccount.eval_profit_pct}%)
                      </span>
                    )}
                  </span>
                </div>

                <div className="meta-item">
                  <span className="meta-label">주문 가능 금액</span>
                  <span className="meta-value" style={{ fontSize: "18px", color: "#38bdf8" }}>
                    {upbitAccount.success && upbitAccount.orderable_krw !== null
                      ? `${Number(upbitAccount.orderable_krw).toLocaleString("ko-KR")}원`
                      : "-"}
                  </span>
                </div>
              </div>

              {/* 업비트 실계좌 미추적 코인 목록 (봇 DB OPEN 포지션에 등록되지 않은 실계좌 보유 잔고) */}
              {upbitAccount.success && (
                <div
                  style={{
                    marginTop: "14px",
                    paddingTop: "12px",
                    borderTop: "1px solid rgba(148, 163, 184, 0.18)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: "8px",
                      flexWrap: "wrap",
                      gap: "6px",
                    }}
                  >
                    <div style={{ fontSize: "13px", fontWeight: 700, color: "#fbbf24" }}>
                      ⚠️ 업비트 미추적 코인 목록 ({(upbitAccount.untracked_holdings || []).length}건)
                    </div>
                    <span style={{ fontSize: "11.5px", color: "#94a3b8" }}>
                      업비트 실계좌에 보유 중이지만 봇 DB에 미등록된 코인 (극소액 10원 미만 제외)
                    </span>
                  </div>

                  {(upbitAccount.untracked_holdings || []).length === 0 ? (
                    <div
                      style={{
                        fontSize: "12px",
                        color: "#94a3b8",
                        background: "rgba(15, 23, 42, 0.45)",
                        border: "1px solid rgba(148, 163, 184, 0.15)",
                        borderRadius: "8px",
                        padding: "8px 12px",
                      }}
                    >
                      미추적 코인이 없습니다. (업비트 실계좌 보유 코인이 모두 봇에 정상 추적 중입니다)
                    </div>
                  ) : (
                    <div className="table-container" style={{ marginTop: "4px" }}>
                      <table className="board-table" style={{ fontSize: "12.5px" }}>
                        <thead>
                          <tr>
                            <th>코인(마켓)</th>
                            <th style={{ textAlign: "right" }}>미추적 수량</th>
                            <th style={{ textAlign: "right" }}>평단가 / 현재가</th>
                            <th style={{ textAlign: "right" }}>매수금액 / 평가금액</th>
                            <th style={{ textAlign: "right" }}>평가손익</th>
                            <th style={{ textAlign: "center" }}>거래 가능 여부</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(upbitAccount.untracked_holdings || []).map((item) => {
                            const isProfit = Number(item.profit_krw || 0) > 0;
                            const isLoss = Number(item.profit_krw || 0) < 0;
                            return (
                              <tr key={`untracked-${item.market}`}>
                                <td>
                                  <strong style={{ color: "#f8fafc" }}>{item.market}</strong>
                                </td>
                                <td style={{ textAlign: "right", fontFamily: "monospace", color: "#e2e8f0" }}>
                                  {Number(item.untracked_volume || 0).toLocaleString("ko-KR", {
                                    maximumFractionDigits: 8,
                                  })}
                                </td>
                                <td style={{ textAlign: "right" }}>
                                  <div style={{ color: "#cbd5e1" }}>
                                    평단 {formatCoinUnitPrice(item.avg_buy_price)}원
                                  </div>
                                  <div style={{ color: "#38bdf8", fontSize: "11.5px" }}>
                                    현재 {formatCoinUnitPrice(item.current_price)}원
                                  </div>
                                </td>
                                <td style={{ textAlign: "right" }}>
                                  <div style={{ color: "#cbd5e1" }}>
                                    {Number(item.buy_amount_krw || 0).toLocaleString("ko-KR")}원
                                  </div>
                                  <div style={{ color: "#f8fafc", fontWeight: 600 }}>
                                    {Number(item.eval_amount_krw || 0).toLocaleString("ko-KR")}원
                                  </div>
                                </td>
                                <td
                                  style={{
                                    textAlign: "right",
                                    fontWeight: 600,
                                    color: isProfit ? "#ef4444" : isLoss ? "#3b82f6" : "#94a3b8",
                                  }}
                                >
                                  {isProfit ? "+" : ""}
                                  {Number(item.profit_krw || 0).toLocaleString("ko-KR")}원 (
                                  {isProfit ? "+" : ""}
                                  {Number(item.profit_pct || 0)}%)
                                </td>
                                <td style={{ textAlign: "center" }}>
                                  {item.tradable ? (
                                    <span
                                      style={{
                                        fontSize: "11px",
                                        padding: "2px 8px",
                                        borderRadius: "6px",
                                        background: "rgba(34, 197, 94, 0.15)",
                                        border: "1px solid rgba(34, 197, 94, 0.35)",
                                        color: "#86efac",
                                        fontWeight: 700,
                                      }}
                                    >
                                      매도 가능 (5,000원 이상)
                                    </span>
                                  ) : (
                                    <span
                                      style={{
                                        fontSize: "11px",
                                        padding: "2px 8px",
                                        borderRadius: "6px",
                                        background: "rgba(251, 191, 36, 0.15)",
                                        border: "1px solid rgba(251, 191, 36, 0.35)",
                                        color: "#fde68a",
                                        fontWeight: 700,
                                      }}
                                    >
                                      5,000원 미만 (부족{" "}
                                      {Number(item.min_order_shortfall_krw || 0).toLocaleString("ko-KR")}원)
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* [Antigravity-Doc] AI 주간 최적 봇 자동 편성 카드 (1주일 주기 TOP 3 봇 추천 및 즉시 재평가 트리거) */}
            <div
              className="card"
              style={{
                marginBottom: "18px",
                background: "linear-gradient(135deg, rgba(30, 27, 75, 0.55) 0%, rgba(15, 23, 42, 0.85) 100%)",
                border: "1px solid rgba(168, 85, 247, 0.35)",
                boxShadow: "0 8px 24px -4px rgba(168, 85, 247, 0.12)",
                borderRadius: "12px",
                padding: "16px 20px",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: isWeeklyBotExpanded ? "14px" : "0" }}>
                <div
                  style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer" }}
                  onClick={() => setIsWeeklyBotExpanded((prev) => !prev)}
                >
                  <span style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc" }}>
                    🤖 AI 주간 봇 자동 추천 & 편성 (매주 일요일 09:00)
                  </span>
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 700,
                      padding: "2px 8px",
                      borderRadius: "10px",
                      background: "rgba(168, 85, 247, 0.2)",
                      color: "#c084fc",
                      border: "1px solid rgba(168, 85, 247, 0.4)",
                    }}
                  >
                    {weeklyBotSelection?.days_remaining !== undefined ? `차기 갱신 D-${weeklyBotSelection.days_remaining}일` : "매주 일요일 09:00"}
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <button
                    className="btn btn-secondary"
                    style={{ fontSize: "11.5px", padding: "4px 10px", borderColor: "rgba(168, 85, 247, 0.4)", color: "#c084fc" }}
                    onClick={triggerWeeklyBotSelection}
                    disabled={weeklyBotLoading}
                  >
                    {weeklyBotLoading ? "AI 평가 중..." : "⚡ 지금 AI 평가 실행"}
                  </button>
                  <button
                    style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: "16px" }}
                    onClick={() => setIsWeeklyBotExpanded((prev) => !prev)}
                  >
                    {isWeeklyBotExpanded ? "▲" : "▼"}
                  </button>
                </div>
              </div>

              {isWeeklyBotExpanded && (
                <div style={{ fontSize: "13px", color: "#e2e8f0" }}>
                  {weeklyBotSelection?.selection?.market_assessment && (
                    <div style={{ marginBottom: "12px", padding: "10px 14px", background: "rgba(15, 23, 42, 0.6)", borderRadius: "8px", border: "1px solid rgba(255, 255, 255, 0.08)" }}>
                      <div style={{ fontSize: "11.5px", fontWeight: 700, color: "#94a3b8", marginBottom: "4px" }}>
                        📊 AI 시장 체제 진단 & 포트폴리오 전략:
                      </div>
                      <div style={{ color: "#cbd5e1", lineHeight: 1.5 }}>
                        {weeklyBotSelection.selection.market_assessment}
                      </div>
                      {weeklyBotSelection.selection.portfolio_strategy && (
                        <div style={{ fontSize: "12px", color: "#a5b4fc", marginTop: "4px" }}>
                          💡 운용 방향: {weeklyBotSelection.selection.portfolio_strategy}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 1, 2, 3위 봇 리스트 */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "10px" }}>
                    {(weeklyBotSelection?.selection?.selected_bots || []).map((b) => (
                      <div
                        key={b.bot_id}
                        style={{
                          padding: "10px 14px",
                          background: "rgba(15, 23, 42, 0.7)",
                          borderRadius: "8px",
                          border: `1px solid ${b.rank === 1 ? "rgba(251, 191, 36, 0.4)" : b.rank === 2 ? "rgba(148, 163, 184, 0.3)" : "rgba(180, 83, 9, 0.3)"}`,
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
                          <span style={{ fontSize: "13px", fontWeight: 800, color: b.rank === 1 ? "#fbbf24" : b.rank === 2 ? "#e2e8f0" : "#d97706" }}>
                            {b.rank === 1 ? "🥇 1위" : b.rank === 2 ? "🥈 2위" : "🥉 3위"} {b.nickname}
                          </span>
                          <span style={{ fontSize: "11px", fontWeight: 700, padding: "2px 6px", borderRadius: "4px", background: "rgba(99, 102, 241, 0.2)", color: "#a5b4fc" }}>
                            비중 {(Number(b.allocation_ratio) * 100).toFixed(0)}%
                          </span>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", marginBottom: "6px" }}>
                          {renderStrategyGroupBadge(b, { showSubType: true, compact: true })}
                          <span style={{ fontSize: "11px", color: "#94a3b8" }}>
                            {b.strategy_type || b.name}
                          </span>
                        </div>
                        <div style={{ fontSize: "11.5px", color: "#cbd5e1", lineHeight: 1.4 }}>
                          {b.reason}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", color: "#64748b", marginTop: "10px" }}>
                    <span>최근 편성 일시: {formatDateTimeKST(weeklyBotSelection?.last_run)}</span>
                    <span>차기 자동 갱신: {weeklyBotSelection?.next_scheduled_run ? `${formatDateTimeKST(weeklyBotSelection.next_scheduled_run)} (매주 일요일 09:00)` : "매주 일요일 09:00"}</span>
                  </div>
                </div>
              )}
            </div>

            {/* [Antigravity-Doc] 듀얼 AI 실시간 시장 분석 & 봇 진단 카드 (로컬 Ollama/Gemini Flash 30분 + Pro 1시간 교차 검증, SSE 스트리밍, 10대 봇 스위치 요약) */}
            <div
              className="card"
              style={{
                marginBottom: "18px",
                background: "linear-gradient(135deg, rgba(30, 41, 59, 0.7) 0%, rgba(15, 23, 42, 0.85) 100%)",
                border: "1px solid rgba(99, 102, 241, 0.3)",
                boxShadow: "0 8px 24px -4px rgba(99, 102, 241, 0.12)",
                borderRadius: "12px",
                padding: isAiBriefingExpanded ? "18px 20px" : "12px 18px",
                transition: "all 0.25s ease-in-out",
              }}
            >
              {/* 상단 헤더: 타이틀 + 뱃지 + 간략정보 + 액션 버튼 */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "12px",
                  borderBottom: isAiBriefingExpanded ? "1px solid rgba(255, 255, 255, 0.08)" : "none",
                  paddingBottom: isAiBriefingExpanded ? "12px" : "0",
                  marginBottom: isAiBriefingExpanded ? "14px" : "0",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: "32px",
                      height: "32px",
                      borderRadius: "8px",
                      background: "linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)",
                      fontSize: "16px",
                      cursor: "pointer",
                    }}
                    onClick={() => setIsAiBriefingExpanded((prev) => !prev)}
                    title={isAiBriefingExpanded ? "분석 영역 접기" : "분석 영역 펼치기"}
                  >
                    🤖
                  </div>
                  <div
                    style={{ cursor: "pointer" }}
                    onClick={() => setIsAiBriefingExpanded((prev) => !prev)}
                    title={isAiBriefingExpanded ? "분석 영역 접기" : "분석 영역 펼치기"}
                  >
                    <span style={{ fontSize: "16px", fontWeight: 700, color: "#f8fafc" }}>
                      AI 실시간 시장 분석 & 봇 진단
                    </span>
                    {(() => {
                      const engineMeta = getShortTermAiEngineMeta(aiBriefing?.latest, streamingMeta, effectiveRegimeFilter);
                      return (
                        <span
                          style={{
                            marginLeft: "8px",
                            fontSize: "11px",
                            fontWeight: 700,
                            padding: "2px 8px",
                            borderRadius: "12px",
                            background: engineMeta.bg,
                            color: engineMeta.color,
                            border: `1px solid ${engineMeta.border}`,
                          }}
                          title={engineMeta.tooltip}
                        >
                          {engineMeta.badgeText}
                        </span>
                      );
                    })()}
                    <span
                      style={{
                        marginLeft: "6px",
                        fontSize: "11px",
                        fontWeight: 600,
                        padding: "2px 8px",
                        borderRadius: "12px",
                        background: "rgba(99, 102, 241, 0.2)",
                        color: "#a5b4fc",
                        border: "1px solid rgba(99, 102, 241, 0.4)",
                      }}
                      title="30분 단위 로컬 Ollama(qwen3-news)/Gemini Flash 단기 분석과 1시간 단위 Gemini Pro 심층 퀀트 분석 듀얼 엔진"
                    >
                      ⚡ 30m 단기 & Pro(1h) 듀얼 엔진
                    </span>
                    <span
                      style={{
                        marginLeft: "6px",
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
                          ? `Flash 30분 및 Pro 1시간 자동 교차 검증 (다음 자동 분석: ${geminiQuota.next_scheduled_at})`
                          : "Flash 30분 / Pro 1시간 주기 자동 교차 검증"
                      }
                    >
                      ⏰ Flash 30분 · Pro 1시간 자동 교차 검증
                    </span>
                  </div>
                  {aiBriefing?.latest && (
                    <span style={{ fontSize: "12px", color: "#94a3b8" }}>
                      (분석 시각: {aiBriefing.latest.created_at} ·{" "}
                      {aiBriefing?.last_trigger_type === "AUTO" ? "자동 분석" : "수동 분석"}
                      {aiBriefing.latest.model ? ` · 모델: ${aiBriefing.latest.model}` : ""})
                    </span>
                  )}
                  {/* 접혀있을 때 듀얼 AI 교차검증 간략 요약 뱃지 표시 */}
                  {!isAiBriefingExpanded && (aiBriefing?.latest || effectiveRegimeFilter) && (
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginLeft: "4px" }}>
                      {(() => {
                        const rf = effectiveRegimeFilter;
                        if (rf) {
                          const isBlocked = Boolean(rf.final_risk_alert) || Number(rf.final_position_multiplier) === 0;
                          const isReduced = !isBlocked && Number(rf.final_position_multiplier) <= 0.5;
                          const multPct = isBlocked ? 0 : Math.round(Number(rf.final_position_multiplier ?? 1) * 100);
                          const regimeMeta = getMarketRegimeMeta(rf.market_regime || aiBriefing?.latest?.regime_status);
                          const blacklist = parseRegimeBlacklist(rf);
                          return (
                            <>
                              <span
                                style={{
                                  fontSize: "11px",
                                  fontWeight: 700,
                                  padding: "2px 7px",
                                  borderRadius: "6px",
                                  background: regimeMeta.bg,
                                  color: regimeMeta.color,
                                  border: `1px solid ${regimeMeta.border}`,
                                }}
                                title={`현재 시장 체제: ${regimeMeta.label}`}
                              >
                                📊 체제: {regimeMeta.code}
                              </span>
                                <span
                                  style={{
                                    fontSize: "11px",
                                    fontWeight: 700,
                                    padding: "2px 6px",
                                    borderRadius: "6px",
                                    background: "rgba(56, 189, 248, 0.15)",
                                    color: "#38bdf8",
                                    border: "1px solid rgba(56, 189, 248, 0.35)",
                                  }}
                                  title={`Flash 30분 단기 분석 (${rf.flash_model || (ollamaStatus?.enabled && ollamaStatus?.reachable ? ollamaStatus?.model || "qwen3-news" : "Gemini Flash")}): ${rf.flash_recommended_action} (점수: ${(Number(rf.flash_sentiment_score) || 0).toFixed(2)})`}
                                >
                                  ⚡ Flash: {rf.flash_recommended_action || "NORMAL"}{rf.flash_model ? ` (${rf.flash_model})` : ""}
                                </span>
                                <span
                                  style={{
                                    fontSize: "11px",
                                    fontWeight: 700,
                                    padding: "2px 6px",
                                    borderRadius: "6px",
                                    background: "rgba(168, 85, 247, 0.15)",
                                    color: "#c084fc",
                                    border: "1px solid rgba(168, 85, 247, 0.35)",
                                  }}
                                  title={`Pro 1시간 심층 퀀트 분석 (${rf.pro_model || "Gemini Pro"}): ${rf.pro_recommended_action} (점수: ${(Number(rf.pro_sentiment_score) || 0).toFixed(2)})`}
                                >
                                  🧠 Pro: {rf.pro_recommended_action || "NORMAL"}{rf.pro_model ? ` (${rf.pro_model})` : ""}
                                </span>
                              <span
                                style={{
                                  fontSize: "11px",
                                  fontWeight: 700,
                                  padding: "2px 8px",
                                  borderRadius: "6px",
                                  background: isBlocked
                                    ? "rgba(239, 68, 68, 0.2)"
                                    : isReduced
                                    ? "rgba(234, 179, 8, 0.2)"
                                    : "rgba(34, 197, 94, 0.2)",
                                  color: isBlocked ? "#f87171" : isReduced ? "#facc15" : "#4ade80",
                                  border: `1px solid ${
                                    isBlocked
                                      ? "rgba(239, 68, 68, 0.4)"
                                      : isReduced
                                      ? "rgba(234, 179, 8, 0.4)"
                                      : "rgba(34, 197, 94, 0.4)"
                                  }`,
                                }}
                                title={`듀얼 AI 교차검증 결론: ${rf.reason || ""}`}
                              >
                                {isBlocked
                                  ? "🛡️ 최종 비중: 0% (신규매수 차단)"
                                  : `🛡️ 최종 비중: ${multPct}%`}
                              </span>
                              <span
                                style={{
                                  fontSize: "11px",
                                  fontWeight: 700,
                                  padding: "2px 7px",
                                  borderRadius: "6px",
                                  background: blacklist.length > 0 ? "rgba(239, 68, 68, 0.18)" : "rgba(100, 116, 139, 0.18)",
                                  color: blacklist.length > 0 ? "#fca5a5" : "#94a3b8",
                                  border: `1px solid ${blacklist.length > 0 ? "rgba(239, 68, 68, 0.4)" : "rgba(100, 116, 139, 0.35)"}`,
                                }}
                                title={blacklist.length > 0 ? `진입 금지 코인: ${blacklist.join(", ")}` : "블랙리스트 진입 제한 종목 없음"}
                              >
                                ⛔ 블랙리스트: {blacklist.length > 0 ? blacklist.join(", ") : "없음"}
                              </span>
                            </>
                          );
                        }
                        if (!aiBriefing?.latest) return null;
                        return (
                          <span
                            style={{
                              fontSize: "11px",
                              fontWeight: 700,
                              padding: "2px 8px",
                              borderRadius: "6px",
                              background:
                                aiBriefing.latest.regime_status === "HOLD_CASH"
                                  ? "rgba(239, 68, 68, 0.2)"
                                  : "rgba(34, 197, 94, 0.2)",
                              color:
                                aiBriefing.latest.regime_status === "HOLD_CASH" ? "#f87171" : "#4ade80",
                              border: `1px solid ${
                                aiBriefing.latest.regime_status === "HOLD_CASH"
                                  ? "rgba(239, 68, 68, 0.4)"
                                  : "rgba(34, 197, 94, 0.4)"
                              }`,
                            }}
                          >
                            {aiBriefing.latest.regime_status === "HOLD_CASH" ? "🔴 신규매수차단" : "🟢 정상거래 허용"}
                          </span>
                        );
                      })()}
                      {aiBriefing?.latest?.btc_price && (
                        <span style={{ fontSize: "12px", color: "#cbd5e1" }}>
                          BTC {Number(aiBriefing.latest.btc_price).toLocaleString("ko-KR")}원
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="ai-briefing-action-btns">
                  <span
                    style={{
                      fontSize: "11.5px",
                      fontWeight: 700,
                      padding: "5px 10px",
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
                      ? `로컬 Ollama 무제한 (Gemini 백업 ${geminiQuota?.remaining_calls ?? 30}건)`
                      : `무료 API 잔여: ${geminiQuota?.remaining_calls ?? 30}/${geminiQuota?.manual_limit ?? 30}건 (자동예약 ${geminiQuota?.auto_reserved_count ?? 6}건 제외)`}
                  </span>

                  <button
                    type="button"
                    className="btn"
                    style={{
                      background: "linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)",
                      color: "#fff",
                      border: "none",
                      padding: "6px 14px",
                      fontSize: "12.5px",
                      fontWeight: 600,
                      borderRadius: "8px",
                      cursor: aiLoading || isStreaming ? "not-allowed" : "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      boxShadow: "0 4px 12px rgba(99, 102, 241, 0.3)",
                      opacity: aiLoading || isStreaming ? 0.75 : 1,
                    }}
                    onClick={triggerAiAnalysis}
                    disabled={aiLoading || isStreaming}
                  >
                    {isStreaming ? (
                      <>
                        <span className="spinner" style={{ width: "13px", height: "13px" }} />
                        실시간 스트리밍 중...
                      </>
                    ) : aiLoading ? (
                      <>
                        <span className="spinner" style={{ width: "13px", height: "13px" }} />
                        {ollamaStatus?.enabled && ollamaStatus?.reachable ? "로컬 Ollama 연결 중..." : "Gemini 연결 중..."}
                      </>
                    ) : (
                      <>
                        ⚡ AI 시황 분석 요청 (
                        {ollamaStatus?.enabled && ollamaStatus?.reachable
                          ? "로컬 Ollama"
                          : `${geminiQuota?.remaining_calls ?? 30}건 남음`}
                        )
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{
                      padding: "6px 12px",
                      fontSize: "12px",
                      background: "rgba(51, 65, 85, 0.6)",
                      border: "1px solid rgba(148, 163, 184, 0.2)",
                    }}
                    onClick={() => {
                      setShowAiKeyConfig((prev) => {
                        const next = !prev;
                        if (next) setIsAiBriefingExpanded(true);
                        return next;
                      });
                    }}
                  >
                    ⚙️ {aiBriefing?.has_key ? "API 키 설정됨" : "API 키 등록"}
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{
                      padding: "6px 12px",
                      fontSize: "12.5px",
                      fontWeight: 600,
                      background: isAiBriefingExpanded
                        ? "rgba(99, 102, 241, 0.25)"
                        : "rgba(51, 65, 85, 0.7)",
                      color: isAiBriefingExpanded ? "#c7d2fe" : "#f1f5f9",
                      border: isAiBriefingExpanded
                        ? "1px solid rgba(129, 140, 248, 0.5)"
                        : "1px solid rgba(148, 163, 184, 0.3)",
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                      cursor: "pointer",
                    }}
                    onClick={() => setIsAiBriefingExpanded((prev) => !prev)}
                    title={isAiBriefingExpanded ? "분석 영역 접기" : "분석 영역 펼치기"}
                  >
                    {isAiBriefingExpanded ? "▲ 분석 접기" : "▼ 분석 펼치기"}
                  </button>
                </div>
              </div>

              {/* 분석 영역 본문 (접힘/펼침 제어) */}
              {isAiBriefingExpanded && (
                <div>
                  {/* API 키 설정 패널 (접힘/펼침) */}
                  {showAiKeyConfig && (
                    <div
                      style={{
                        background: "rgba(15, 23, 42, 0.6)",
                        border: "1px solid rgba(148, 163, 184, 0.15)",
                        borderRadius: "8px",
                        padding: "14px 16px",
                        marginBottom: "14px",
                      }}
                    >
                      <div style={{ fontSize: "13px", fontWeight: 600, color: "#f8fafc", marginBottom: "6px" }}>
                        Google Gemini API 키 설정 (Method A)
                      </div>
                      <div style={{ fontSize: "12px", color: "#94a3b8", marginBottom: "10px", lineHeight: "1.5" }}>
                        Google AI Studio에서 발급받으신 Gemini API 키를 입력하세요. 저장을 누르시면 프로젝트 내{" "}
                        <code style={{ color: "#38bdf8" }}>config/upbit_config.json</code>의{" "}
                        <code style={{ color: "#38bdf8" }}>gemini_api_key</code> 항목에 안전하게 저장됩니다.
                        {aiBriefing?.has_key && (
                          <span style={{ color: "#4ade80", marginLeft: "6px", fontWeight: 600 }}>
                            (현재 등록된 키: {aiBriefing.masked_key})
                          </span>
                        )}
                      </div>
                      <div style={{ display: "flex", gap: "8px", maxWidth: "600px" }}>
                        <input
                          type="password"
                          placeholder="AIzaSy로 시작하는 Gemini API Key 입력..."
                          value={aiKeyInput}
                          onChange={(e) => setAiKeyInput(e.target.value)}
                          style={{
                            flex: 1,
                            padding: "7px 12px",
                            fontSize: "13px",
                            background: "#0f172a",
                            border: "1px solid rgba(148, 163, 184, 0.3)",
                            borderRadius: "6px",
                            color: "#fff",
                          }}
                        />
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ padding: "7px 16px", fontSize: "13px" }}
                          onClick={handleSaveAiKey}
                        >
                          저장
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ padding: "7px 12px", fontSize: "13px" }}
                          onClick={() => setShowAiKeyConfig(false)}
                        >
                          닫기
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 에러 메시지 알림 */}
                  {aiError && (
                    <div
                      style={{
                        fontSize: "12.5px",
                        color: "#f87171",
                        background: "rgba(239, 68, 68, 0.12)",
                        border: "1px solid rgba(239, 68, 68, 0.3)",
                        borderRadius: "8px",
                        padding: "10px 14px",
                        marginBottom: "14px",
                        lineHeight: "1.5",
                      }}
                    >
                      ⚠️ {aiError}
                    </div>
                  )}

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
                      Flash 30분(단기 감지) · Pro 1시간(심층 퀀트) 자동 교차 검증 실행
                      {geminiQuota?.next_scheduled_at ? ` (다음 예약: ${geminiQuota.next_scheduled_at})` : ""}
                    </div>
                  </div>

                  {/* 아직 API 키가 없고 분석 기록도 없을 때의 안내 */}
                  {!aiBriefing?.has_key && !(ollamaStatus?.enabled && ollamaStatus?.reachable) && !aiBriefing?.latest && !aiLoading && !isStreaming && (
                    <div
                      style={{
                        padding: "20px",
                        textAlign: "center",
                        background: "rgba(15, 23, 42, 0.4)",
                        borderRadius: "8px",
                        border: "1px dashed rgba(99, 102, 241, 0.3)",
                      }}
                    >
                      <div style={{ fontSize: "24px", marginBottom: "8px" }}>💡</div>
                      <div style={{ fontSize: "14px", fontWeight: 600, color: "#f8fafc", marginBottom: "4px" }}>
                        Gemini API 키를 등록하고 AI 마켓 브리핑을 시작하세요
                      </div>
                      <div style={{ fontSize: "12.5px", color: "#94a3b8", maxWidth: "600px", margin: "0 auto 14px", lineHeight: "1.5" }}>
                        비트코인 일봉 20MA, 4시간 60MA 수급 현황과 3개 자동매매 봇들의 진입/대기 이유를 Gemini 3.5 Flash가 실시간으로 분석해 드립니다.
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: "6px 16px", fontSize: "13px" }}
                        onClick={() => setShowAiKeyConfig(true)}
                      >
                        Gemini API 키 등록하기
                      </button>
                    </div>
                  )}

                  {/* 로딩 인디케이터 (스트리밍 시작 전 연결 단계) */}
                  {aiLoading && (
                    <div
                      style={{
                        padding: "28px 20px",
                        textAlign: "center",
                        background: "rgba(15, 23, 42, 0.4)",
                        borderRadius: "8px",
                      }}
                    >
                      <div style={{ fontSize: "14px", fontWeight: 600, color: "#f8fafc", marginBottom: "6px" }}>
                        ⚡ 업비트 실시간 호가 & 봇 지표 취합 및 Gemini 연결 중...
                      </div>
                      <div style={{ fontSize: "12px", color: "#94a3b8" }}>
                        비트코인 이평선 이격도, 변동성 지표, 실전 담당 봇 포지션을 취합하여 맞춤형 스트리밍 브리핑을 준비하고 있습니다.
                      </div>
                    </div>
                  )}

                  {/* 분석 결과 리포트 표시 (스트리밍 작성 중이거나, 완료된 브리핑이 있을 때) */}
                  {(isStreaming || (!aiLoading && (aiBriefing?.latest || effectiveRegimeFilter))) && (
                    <div>
                      {/* 주요 지표 요약 바 & 듀얼 AI 교차 검증 매트릭스 */}
                      {(() => {
                        const currentMeta = isStreaming && streamingMeta ? streamingMeta : aiBriefing?.latest;
                        const rf = effectiveRegimeFilter;
                        if (!currentMeta && !rf) return null;
                        const regimeMeta = getMarketRegimeMeta(rf?.market_regime || currentMeta?.regime_status);
                        const blacklist = parseRegimeBlacklist(rf);
                        const overridesMap = parseRegimeBotOverrides(rf);
                        const finalMultPct = rf
                          ? (Boolean(rf.final_risk_alert) || Number(rf.final_position_multiplier) === 0
                              ? 0
                              : Math.round(Number(rf.final_position_multiplier ?? 1) * 100))
                          : 100;
                        const liveBotIdSet = new Set(
                          (bots || []).filter((b) => Number(b.is_selected_for_live) === 1).map((b) => b.bot_id)
                        );
                        return (
                          <div>
                            {/* 1. 기본 시장 지표 요약 바 */}
                            {currentMeta && (
                              <div
                                style={{
                                  display: "flex",
                                  flexWrap: "wrap",
                                  gap: "12px",
                                  marginBottom: "10px",
                                  padding: "10px 14px",
                                  background: "rgba(15, 23, 42, 0.5)",
                                  borderRadius: "8px",
                                  border: "1px solid rgba(255, 255, 255, 0.05)",
                                  alignItems: "center",
                                }}
                              >
                                <div style={{ fontSize: "12.5px", color: "#94a3b8" }}>
                                  🪙 <strong style={{ color: "#f8fafc" }}>BTC 현재가:</strong>{" "}
                                  {currentMeta.btc_price ? Number(currentMeta.btc_price).toLocaleString("ko-KR") + "원" : "-"}
                                </div>
                                <div style={{ fontSize: "12.5px", color: "#94a3b8" }}>
                                  📈 <strong style={{ color: "#f8fafc" }}>일봉 20MA:</strong>{" "}
                                  {currentMeta.btc_daily_20ma ? Math.floor(Number(currentMeta.btc_daily_20ma)).toLocaleString("ko-KR") + "원" : "-"}
                                </div>
                                <div style={{ fontSize: "12.5px", color: "#94a3b8" }}>
                                  ⏱️ <strong style={{ color: "#f8fafc" }}>4시간 60MA:</strong>{" "}
                                  {currentMeta.btc_4h_60ma ? Math.floor(Number(currentMeta.btc_4h_60ma)).toLocaleString("ko-KR") + "원" : "-"}
                                </div>
                                <div style={{ fontSize: "12.5px" }}>
                                  {currentMeta.regime_status === "HOLD_CASH" ? (
                                    <span style={{ color: "#f87171", fontWeight: 700 }}>🔴 기술 체제: 신규매수차단 (현금보유)</span>
                                  ) : (
                                    <span style={{ color: "#4ade80", fontWeight: 700 }}>🟢 기술 체제: 정상거래 허용 (상승추세)</span>
                                  )}
                                </div>
                                {currentMeta.model && (
                                  <div style={{ fontSize: "12px", color: "#a5b4fc", fontWeight: 600 }}>
                                    🤖 분석 모델:{" "}
                                    <code style={{ color: "#e0e7ff" }}>
                                      {currentMeta.provider === "ollama" ? "로컬 Ollama · " : ""}
                                      {currentMeta.model}
                                    </code>
                                  </div>
                                )}
                                {isStreaming && (
                                  <div style={{ fontSize: "12px", color: "#38bdf8", marginLeft: "auto", display: "flex", alignItems: "center", gap: "6px" }}>
                                    <span className="spinner" style={{ width: "12px", height: "12px" }} />
                                    한 자씩 실시간 타이핑 중...
                                  </div>
                                )}
                              </div>
                            )}

                            {/* 2. 듀얼 AI 엔진 (30분 Flash & 1시간 Pro) 교차 검증 매트릭스 카드 */}
                            {rf && (() => {
                              const flashMeta = getShortTermAiEngineMeta(aiBriefing?.latest, streamingMeta, rf);
                              const flashTitle =
                                flashMeta.provider === "ollama"
                                  ? `🟢 로컬 Ollama (${flashMeta.model} · 30분)`
                                  : flashMeta.provider === "fallback"
                                  ? `🟠 BTC 20MA Fallback (${flashMeta.model} · 30분)`
                                  : `🟡 Gemini Flash (${flashMeta.model} · 30분)`;
                              const flashColor =
                                flashMeta.provider === "ollama"
                                  ? "#34d399"
                                  : flashMeta.provider === "fallback"
                                  ? "#fb923c"
                                  : "#facc15";
                              return (
                              <div
                                style={{
                                  display: "grid",
                                  gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                                  gap: "10px",
                                  marginBottom: "14px",
                                  padding: "12px 14px",
                                  background: "linear-gradient(135deg, rgba(30, 27, 75, 0.45) 0%, rgba(15, 23, 42, 0.7) 100%)",
                                  borderRadius: "8px",
                                  border: "1px solid rgba(99, 102, 241, 0.28)",
                                }}
                              >
                                {/* Flash 30분 단기 분석 */}
                                <div style={{ padding: "8px 12px", background: "rgba(15, 23, 42, 0.6)", borderRadius: "6px", border: "1px solid rgba(56, 189, 248, 0.25)" }}>
                                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", gap: "6px" }}>
                                    <span style={{ fontSize: "12px", fontWeight: 700, color: flashColor }}>
                                      {flashTitle}
                                    </span>
                                    <span
                                      style={{
                                        fontSize: "11px",
                                        fontWeight: 700,
                                        padding: "2px 7px",
                                        borderRadius: "4px",
                                        background: rf.flash_recommended_action === "NORMAL" ? "rgba(34, 197, 94, 0.2)" : "rgba(239, 68, 68, 0.2)",
                                        color: rf.flash_recommended_action === "NORMAL" ? "#4ade80" : "#f87171",
                                        border: `1px solid ${rf.flash_recommended_action === "NORMAL" ? "rgba(34, 197, 94, 0.4)" : "rgba(239, 68, 68, 0.4)"}`,
                                      }}
                                    >
                                      {rf.flash_recommended_action || "NORMAL"}
                                    </span>
                                  </div>
                                  <div style={{ fontSize: "11.5px", color: "#cbd5e1" }}>
                                    단기 투심 점수:{" "}
                                    <strong style={{ color: (Number(rf.flash_sentiment_score) || 0) >= 0 ? "#4ade80" : "#f87171" }}>
                                      {(Number(rf.flash_sentiment_score) || 0) > 0 ? "+" : ""}{(Number(rf.flash_sentiment_score) || 0).toFixed(2)}
                                    </strong>
                                  </div>
                                  <div style={{ fontSize: "11px", color: "#94a3b8", marginTop: "3px" }}>
                                    분석 모델: <strong style={{ color: "#e2e8f0" }}>{flashMeta.model}</strong> · 최근 갱신: {formatDateTimeKST(rf.flash_updated_at)}
                                  </div>
                                </div>

                                {/* Pro 1시간 심층 퀀트 분석 */}
                                <div style={{ padding: "8px 12px", background: "rgba(15, 23, 42, 0.6)", borderRadius: "6px", border: "1px solid rgba(168, 85, 247, 0.25)" }}>
                                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                                    <span style={{ fontSize: "12px", fontWeight: 700, color: "#c084fc" }}>
                                      🧠 Gemini Pro ({rf.pro_model || "1시간 심층"})
                                    </span>
                                    <span
                                      style={{
                                        fontSize: "11px",
                                        fontWeight: 700,
                                        padding: "2px 7px",
                                        borderRadius: "4px",
                                        background: rf.pro_recommended_action === "NORMAL" ? "rgba(34, 197, 94, 0.2)" : "rgba(239, 68, 68, 0.2)",
                                        color: rf.pro_recommended_action === "NORMAL" ? "#4ade80" : "#f87171",
                                        border: `1px solid ${rf.pro_recommended_action === "NORMAL" ? "rgba(34, 197, 94, 0.4)" : "rgba(239, 68, 68, 0.4)"}`,
                                      }}
                                    >
                                      {rf.pro_recommended_action || "NORMAL"}
                                    </span>
                                  </div>
                                  <div style={{ fontSize: "11.5px", color: "#cbd5e1" }}>
                                    거시 체제 점수:{" "}
                                    <strong style={{ color: (Number(rf.pro_sentiment_score) || 0) >= 0 ? "#4ade80" : "#f87171" }}>
                                      {(Number(rf.pro_sentiment_score) || 0) > 0 ? "+" : ""}{(Number(rf.pro_sentiment_score) || 0).toFixed(2)}
                                    </strong>
                                  </div>
                                  <div style={{ fontSize: "11px", color: "#94a3b8", marginTop: "3px" }}>
                                    {rf.pro_model ? <>분석 모델: <strong style={{ color: "#e2e8f0" }}>{rf.pro_model}</strong> · </> : null}최근 갱신: {formatDateTimeKST(rf.pro_updated_at)}
                                  </div>
                                </div>

                                {/* 교차 검증 최종 종합 판정 */}
                                <div style={{ padding: "8px 12px", background: "rgba(15, 23, 42, 0.6)", borderRadius: "6px", border: "1px solid rgba(99, 102, 241, 0.35)" }}>
                                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                                    <span style={{ fontSize: "12px", fontWeight: 700, color: "#a5b4fc" }}>🛡️ 다중 모델 교차검증 결론</span>
                                    <span
                                      style={{
                                        fontSize: "11px",
                                        fontWeight: 700,
                                        padding: "2px 7px",
                                        borderRadius: "4px",
                                        background:
                                          rf.final_risk_alert || Number(rf.final_position_multiplier) === 0
                                            ? "rgba(239, 68, 68, 0.2)"
                                            : Number(rf.final_position_multiplier) <= 0.5
                                            ? "rgba(234, 179, 8, 0.2)"
                                            : "rgba(34, 197, 94, 0.2)",
                                        color:
                                          rf.final_risk_alert || Number(rf.final_position_multiplier) === 0
                                            ? "#f87171"
                                            : Number(rf.final_position_multiplier) <= 0.5
                                            ? "#facc15"
                                            : "#4ade80",
                                        border: `1px solid ${
                                          rf.final_risk_alert || Number(rf.final_position_multiplier) === 0
                                            ? "rgba(239, 68, 68, 0.4)"
                                            : Number(rf.final_position_multiplier) <= 0.5
                                            ? "rgba(234, 179, 8, 0.4)"
                                            : "rgba(34, 197, 94, 0.4)"
                                        }`,
                                      }}
                                    >
                                      {rf.final_risk_alert || Number(rf.final_position_multiplier) === 0
                                        ? "신규 매수 전면 차단 (0%)"
                                        : Number(rf.final_position_multiplier) <= 0.5
                                        ? `비중 ${finalMultPct}% 축소 운용`
                                        : `비중 ${finalMultPct}% 정상 진입 허용`}
                                    </span>
                                  </div>
                                  <div style={{ fontSize: "11px", color: "#cbd5e1", lineHeight: "1.4" }} title={rf.reason || ""}>
                                    {rf.reason ? (rf.reason.length > 72 ? rf.reason.slice(0, 72) + "..." : rf.reason) : "보수적 리스크 우선 원칙 및 단기 쇼크 방어 적용"}
                                  </div>
                                </div>

                                {/* 현재 시장 체제 / 최종 투입 비중 / 블랙리스트 / 10대 봇 스위치 요약 */}
                                <div
                                  style={{
                                    gridColumn: "1 / -1",
                                    padding: "10px 12px",
                                    background: "rgba(15, 23, 42, 0.72)",
                                    borderRadius: "6px",
                                    border: "1px solid rgba(148, 163, 184, 0.2)",
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: "8px",
                                  }}
                                >
                                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px", fontSize: "12px" }}>
                                    <span
                                      style={{
                                        padding: "3px 9px",
                                        borderRadius: "6px",
                                        fontWeight: 700,
                                        background: regimeMeta.bg,
                                        color: regimeMeta.color,
                                        border: `1px solid ${regimeMeta.border}`,
                                      }}
                                    >
                                      📊 현재 시장 체제: {regimeMeta.label}
                                    </span>
                                    <span
                                      style={{
                                        padding: "3px 9px",
                                        borderRadius: "6px",
                                        fontWeight: 700,
                                        background: finalMultPct === 0 ? "rgba(239, 68, 68, 0.18)" : finalMultPct <= 50 ? "rgba(234, 179, 8, 0.18)" : "rgba(34, 197, 94, 0.18)",
                                        color: finalMultPct === 0 ? "#fca5a5" : finalMultPct <= 50 ? "#fde047" : "#4ade80",
                                        border: `1px solid ${finalMultPct === 0 ? "rgba(239, 68, 68, 0.4)" : finalMultPct <= 50 ? "rgba(234, 179, 8, 0.4)" : "rgba(34, 197, 94, 0.4)"}`,
                                      }}
                                    >
                                      ⚖️ 최종 투입 비중: {finalMultPct}%
                                    </span>
                                    <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                      <span style={{ color: "#94a3b8", fontWeight: 700 }}>⛔ 블랙리스트 코인:</span>
                                      {blacklist.length === 0 ? (
                                        <span
                                          style={{
                                            padding: "2px 8px",
                                            borderRadius: "6px",
                                            background: "rgba(100, 116, 139, 0.18)",
                                            color: "#cbd5e1",
                                            fontSize: "11.5px",
                                            fontWeight: 600,
                                          }}
                                        >
                                          없음 (전체 대상 허용)
                                        </span>
                                      ) : (
                                        blacklist.map((ticker) => (
                                          <span
                                            key={ticker}
                                            style={{
                                              padding: "2px 8px",
                                              borderRadius: "6px",
                                              background: "rgba(239, 68, 68, 0.22)",
                                              color: "#fca5a5",
                                              border: "1px solid rgba(239, 68, 68, 0.45)",
                                              fontSize: "11.5px",
                                              fontWeight: 700,
                                            }}
                                          >
                                            {ticker}
                                          </span>
                                        ))
                                      )}
                                    </div>
                                  </div>

                                  <div style={{ display: "flex", flexDirection: "column", gap: "6px", paddingTop: "6px", borderTop: "1px solid rgba(255, 255, 255, 0.06)" }}>
                                    <span style={{ fontSize: "11px", color: "#94a3b8", fontWeight: 700 }}>
                                      🤖 10대 봇 전략군별 AI 게이트웨이(bot_overrides):
                                    </span>
                                    {STRATEGY_GROUP_ORDER_UI.map((groupCode) => {
                                      const gMeta = STRATEGY_GROUP_META_UI[groupCode];
                                      const groupBotIds = ALL_BOT_IDS_UI.filter(
                                        (bid) => getBotStrategyMeta(bid).groupCode === groupCode
                                      );
                                      return (
                                        <div key={groupCode} style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                          <span
                                            style={{
                                              fontSize: "10.5px",
                                              fontWeight: 700,
                                              padding: "2px 7px",
                                              borderRadius: "5px",
                                              background: gMeta.bg,
                                              color: gMeta.color,
                                              border: `1px solid ${gMeta.border}`,
                                              minWidth: "130px",
                                              textAlign: "center",
                                            }}
                                            title={gMeta.detailDesc}
                                          >
                                            {gMeta.icon} {gMeta.group}
                                          </span>
                                          {groupBotIds.map((bid) => {
                                            const st = overridesMap[bid] || "ALLOW";
                                            const isBlk = st === "BLOCK" || finalMultPct === 0 || Boolean(rf.final_risk_alert);
                                            const isLive = liveBotIdSet.has(bid);
                                            const bMeta = getBotStrategyMeta(bid);
                                            return (
                                              <span
                                                key={bid}
                                                style={{
                                                  fontSize: "10.5px",
                                                  fontWeight: 700,
                                                  padding: "2px 7px",
                                                  borderRadius: "5px",
                                                  background: isBlk ? "rgba(234, 179, 8, 0.16)" : "rgba(34, 197, 94, 0.16)",
                                                  color: isBlk ? "#fde047" : "#4ade80",
                                                  border: isLive
                                                    ? `1.5px solid ${isBlk ? "#f59e0b" : "#3b82f6"}`
                                                    : `1px solid ${isBlk ? "rgba(234, 179, 8, 0.35)" : "rgba(34, 197, 94, 0.35)"}`,
                                                }}
                                                title={`${bid} (${BOT_SHORT_LABELS_UI[bid]} · ${bMeta.group} / ${bMeta.subType}): ${isBlk ? "BLOCK (신규매수 보류 · 보유분 정상 감시)" : "ALLOW (신규매수 허용)"}${isLive ? " [현재 실전 선택 봇]" : ""}`}
                                              >
                                                {isLive ? "★" : ""}
                                                {bid} {BOT_SHORT_LABELS_UI[bid]} · {isBlk ? "BLOCK" : "ALLOW"}
                                              </span>
                                            );
                                          })}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              </div>
                              );
                            })()}
                          </div>
                        );
                      })()}

                      {/* 마크다운 텍스트 뷰어 */}
                      <div
                        style={{
                          background: "rgba(15, 23, 42, 0.4)",
                          borderRadius: "8px",
                          padding: "16px 20px",
                          border: "1px solid rgba(255, 255, 255, 0.04)",
                        }}
                      >
                        <MarkdownViewer
                          content={isStreaming ? streamingText : aiBriefing?.latest?.briefing_text}
                          isStreaming={isStreaming}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* [Antigravity-Doc] 실전 담당 봇(1~3개) 선택 탭, AI 게이트웨이 ALLOW/BLOCK 배지 및 봇 시작/중단 제어 패널 */}
            {(() => {
              const matched = bots.filter((b) => Number(b.is_selected_for_live) === 1 || selectedLiveBotIds.includes(b.bot_id));
              const liveBots = matched.length > 0 ? matched : bots.slice(0, 3);
              if (liveBots.length === 0) {
                return (
                  <div
                    className="card"
                    style={{
                      padding: "16px 20px",
                      marginBottom: "16px",
                      background: "rgba(239, 68, 68, 0.1)",
                      border: "1px dashed rgba(239, 68, 68, 0.4)",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "10px",
                    }}
                  >
                    <div>
                      <strong style={{ color: "#fca5a5" }}>⚡ 현재 실제 거래를 담당하는 실전 봇이 선택되지 않았습니다.</strong>
                      <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "3px" }}>
                        설정 화면에서 실제 거래를 담당할 봇(1~3개)을 선택하고 운용 원금을 배분해주세요.
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => handleMenuChange("settings")}
                      style={{ padding: "8px 14px", fontSize: "12.5px" }}
                    >
                      ⚙️ 설정으로 이동하여 실전 봇 선택하기
                    </button>
                  </div>
                );
              }

              return (
                <>
                  <div className="tab-bar">
                    {liveBots.map((bot) => {
                      const gw = getBotGatewayBadgeInfo(effectiveRegimeFilter, bot.bot_id);
                      const stratMeta = getBotStrategyMeta(bot);
                      const arenaEntry = algoModels.find((m) => m.bot_id === bot.bot_id);
                      const isGroupChamp =
                        Boolean(arenaEntry?.is_group_champion) ||
                        Boolean((rotationStatus?.champions || []).some((c) => c.bot_id === bot.bot_id));
                      return (
                        <button
                          key={bot.bot_id}
                          className={`tab-btn ${selectedBotId === bot.bot_id ? "active" : ""}`}
                          title={`${bot.nickname || bot.name} · ${stratMeta.groupTitle} (${stratMeta.subType})`}
                          onClick={() => {
                            setSelectedBotId(bot.bot_id);
                            setTradePage(1);
                            tradePageRef.current = 1;
                            fetchTrades(bot.bot_id, "live", 1);
                          }}
                        >
                          <span
                            className={`status-dot ${bot.is_running ? "green" : "red"}`}
                            style={{ width: "8px", height: "8px" }}
                          />
                          <span>{stratMeta.icon} {bot.nickname || bot.name}</span>
                          <span
                            style={{
                              fontSize: "10px",
                              marginLeft: "4px",
                              padding: "1px 6px",
                              borderRadius: "6px",
                              background: stratMeta.bg,
                              color: stratMeta.color,
                              border: `1px solid ${stratMeta.border}`,
                              fontWeight: 700,
                            }}
                          >
                            {isGroupChamp ? `👑 ${stratMeta.championLabel}` : stratMeta.group}
                          </span>
                          <span
                            style={{
                              fontSize: "10.5px",
                              marginLeft: "4px",
                              padding: "1px 6px",
                              borderRadius: "8px",
                              background: "rgba(239, 68, 68, 0.25)",
                              color: "#fca5a5",
                              fontWeight: 700,
                            }}
                          >
                            실전 {bot.allocation_ratio}%
                          </span>
                          <span
                            style={{
                              fontSize: "10px",
                              marginLeft: "4px",
                              padding: "1px 6px",
                              borderRadius: "6px",
                              background: gw.bg,
                              color: gw.color,
                              border: `1px solid ${gw.border}`,
                              fontWeight: 700,
                            }}
                            title={gw.badgeText}
                          >
                            {gw.shortText}
                          </span>
                          {bot.circuit_breaker_active && (
                            <span
                              style={{
                                fontSize: "10px",
                                marginLeft: "4px",
                                padding: "1px 5px",
                                borderRadius: "4px",
                                background: "rgba(239, 68, 68, 0.35)",
                                color: "#fca5a5",
                                fontWeight: 700,
                              }}
                              title="일일 손실 방어 서킷 브레이커 발동 (-2.0% 도달, 자정까지 신규 매수 차단)"
                            >
                              ⚡ 서킷차단
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* 선택된 1~3개 실전 담당 봇 제어 카드 각각에 AI 게이트웨이(ALLOW/BLOCK) 판정 상태 배지 표시 */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                      gap: "12px",
                      marginBottom: "14px",
                    }}
                  >
                    {liveBots.map((bot) => {
                      const gw = getBotGatewayBadgeInfo(effectiveRegimeFilter, bot.bot_id);
                      const isActiveTab = selectedBotId === bot.bot_id;
                      const openCount = Array.isArray(bot.open_positions) ? bot.open_positions.length : 0;
                      const usedCap = Math.floor(Number(bot.used_capital || 0));
                      return (
                        <div
                          key={`gw-card-${bot.bot_id}`}
                          onClick={() => {
                            setSelectedBotId(bot.bot_id);
                            setTradePage(1);
                            tradePageRef.current = 1;
                            fetchTrades(bot.bot_id, "live", 1);
                          }}
                          style={{
                            cursor: "pointer",
                            padding: "12px 14px",
                            borderRadius: "10px",
                            background: isActiveTab
                              ? "linear-gradient(135deg, rgba(30, 58, 138, 0.35), rgba(15, 23, 42, 0.9))"
                              : "rgba(15, 23, 42, 0.78)",
                            border: isActiveTab
                              ? "1.5px solid #3b82f6"
                              : `1px solid ${gw.allowed ? "rgba(34, 197, 94, 0.28)" : "rgba(234, 179, 8, 0.35)"}`,
                            transition: "all 0.2s ease",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", gap: "8px" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                              <span
                                className={`status-dot ${bot.is_running ? "green" : "red"}`}
                                style={{ width: "8px", height: "8px", flexShrink: 0 }}
                              />
                              <strong style={{ fontSize: "13.5px", color: "#f8fafc", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {bot.nickname || bot.name}
                              </strong>
                              <span style={{ fontSize: "11px", color: "#94a3b8" }}>({bot.bot_id})</span>
                            </div>
                            <span style={{ fontSize: "11px", fontWeight: 700, color: "#93c5fd", flexShrink: 0 }}>
                              비중 {bot.allocation_ratio}% · 보유 {openCount}건
                            </span>
                          </div>

                          <div style={{ marginBottom: "6px", display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
                            {renderStrategyGroupBadge(bot, { showSubType: true, compact: true })}
                            {(algoModels.find((m) => m.bot_id === bot.bot_id)?.is_group_champion ||
                              (rotationStatus?.champions || []).some((c) => c.bot_id === bot.bot_id)) && (
                              <span
                                style={{
                                  fontSize: "10.5px",
                                  padding: "2px 6px",
                                  borderRadius: "5px",
                                  fontWeight: 800,
                                  background: "rgba(251, 191, 36, 0.18)",
                                  color: "#fde68a",
                                  border: "1px solid rgba(251, 191, 36, 0.45)",
                                }}
                              >
                                👑 {getBotStrategyMeta(bot).championLabel}
                              </span>
                            )}
                          </div>

                          <div
                            style={{
                              display: "inline-block",
                              fontSize: "11.5px",
                              fontWeight: 700,
                              padding: "4px 9px",
                              borderRadius: "6px",
                              background: gw.bg,
                              color: gw.color,
                              border: `1px solid ${gw.border}`,
                              marginBottom: "6px",
                            }}
                            title={gw.detailReason}
                          >
                            {gw.badgeText}
                          </div>

                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "11px", color: "#94a3b8" }}>
                            <span>투입중 {usedCap.toLocaleString("ko-KR")}원 · 가용 {Math.floor(Number(bot.virtual_krw || 0)).toLocaleString("ko-KR")}원</span>
                            <span>{bot.is_running ? "가동중" : "중지됨"}</span>
                          </div>
                          {(() => {
                            const funding = (rotationStatus?.elected_funding_status || []).find((f) => f.bot_id === bot.bot_id);
                            const targetCap = Math.floor(Number(funding?.target_capital_krw || bot.target_capital_krw || 0));
                            const curVirtual = Math.floor(Number(bot.virtual_krw || 0));
                            const linkedDrainAmt = Math.floor(Number(funding?.linked_drain_locked_krw || 0));
                            const linkedDrainIds = funding?.linked_drain_bot_ids || [];
                            const isWaitingRestore =
                              funding?.funding_status === "WAITING_CAPITAL_RESTORE" ||
                              (curVirtual < 5050 && openCount === 0 && Number(rotationStatus?.total_draining_locked_krw || 0) > 0);
                            if (!isWaitingRestore && !(linkedDrainAmt > 0 && targetCap > 0)) return null;
                            return (
                              <div style={{ marginTop: "6px", paddingTop: "6px", borderTop: "1px dashed rgba(148, 163, 184, 0.2)", fontSize: "11px" }}>
                                {isWaitingRestore && (
                                  <div
                                    style={{
                                      display: "inline-block",
                                      padding: "2px 7px",
                                      borderRadius: "5px",
                                      background: "rgba(245, 158, 11, 0.2)",
                                      border: "1px solid rgba(245, 158, 11, 0.45)",
                                      color: "#fde68a",
                                      fontWeight: 700,
                                      marginBottom: linkedDrainAmt > 0 ? "4px" : "0",
                                    }}
                                  >
                                    ⏳ 자금 복원 대기 중 (기존 봇 청산 시 자동 재개)
                                  </div>
                                )}
                                {targetCap > 0 && linkedDrainAmt > 0 && (
                                  <div style={{ color: "#cbd5e1", lineHeight: 1.4 }}>
                                    목표 한도 <strong style={{ color: "#f8fafc" }}>{targetCap.toLocaleString("ko-KR")}원</strong> | 현재 가용{" "}
                                    <strong style={{ color: "#38bdf8" }}>{curVirtual.toLocaleString("ko-KR")}원</strong>{" "}
                                    <span style={{ color: "#86efac" }}>
                                      (기존 {linkedDrainIds.join(", ") || "탈락 봇"} 매도 시 +{Math.min(linkedDrainAmt, Math.max(0, targetCap - usedCap - curVirtual)).toLocaleString("ko-KR")}원 자동 복원 예정)
                                    </span>
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })}
                  </div>

                  {/* [Antigravity-Doc] 실전 교체 후 잔여 포지션 보호(Graceful Drain) 감시 카드 및 수동 즉시 청산 버튼 */}
                  {(drainingBotsList.length > 0 || (rotationStatus?.draining_positions?.length || 0) > 0) && (() => {
                    const liveDrainPositions = rotationStatus?.draining_positions || [];
                    const totalDrainTransferred = Math.floor(Number(rotationStatus?.total_drain_transferred_krw || 0));
                    const drainBotIds = [
                      ...new Set([
                        ...drainingBotsList.map((b) => b.bot_id),
                        ...liveDrainPositions.map((p) => p.bot_id),
                      ]),
                    ];
                    return (
                    <div
                      style={{
                        marginBottom: "14px",
                        padding: "12px 16px",
                        borderRadius: "10px",
                        background: "linear-gradient(135deg, rgba(120, 53, 15, 0.25), rgba(15, 23, 42, 0.85))",
                        border: "1px solid rgba(245, 158, 11, 0.45)",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "8px" }}>
                        <strong style={{ fontSize: "13px", color: "#fde68a" }}>
                          🛡️ 교체 봇 미매도 포지션 안전 감시 중 (Graceful Drain) — 강제 시장가 청산 없이 안전 정산 ({drainBotIds.length}개 봇 · {liveDrainPositions.length || drainingBotsList.reduce((acc, b) => acc + (b.open_positions?.length || 0), 0)}건)
                        </strong>
                        <span style={{ fontSize: "11px", color: "#cbd5e1" }}>
                          탈락 봇의 신규 매수는 즉시 차단되며, 기존 보유 물량 청산 완료 시 회수 원화가 원금 90% 상한 내에서 후임 봇으로 자동 복원됩니다.
                          {totalDrainTransferred > 0 && (
                            <strong style={{ color: "#86efac", marginLeft: "8px" }}>
                              (누적 Drain 자동 복원: {totalDrainTransferred.toLocaleString("ko-KR")}원)
                            </strong>
                          )}
                        </span>
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
                        {drainBotIds.map((botId) => {
                          const dBot = drainingBotsList.find((b) => b.bot_id === botId)
                            || (rotationStatus?.draining_bots || []).find((b) => b.bot_id === botId)
                            || bots.find((b) => b.bot_id === botId)
                            || { bot_id: botId, nickname: botId };
                          const rotDrainBot = (rotationStatus?.draining_bots || []).find((b) => b.bot_id === botId);
                          const botDrainPositions = liveDrainPositions.filter((p) => p.bot_id === botId);
                          const posTickers = (botDrainPositions.length > 0 ? botDrainPositions : (dBot.open_positions || []))
                            .map((p) => p.market || p.ticker)
                            .filter(Boolean)
                            .join(", ");
                          const totalBotUsedKrw = Math.floor(Number(dBot.used_capital || 0))
                            || botDrainPositions.reduce((s, p) => s + Math.floor(Number(p.buy_amount || 0)), 0);
                          const successorId = rotDrainBot?.replaced_by_bot_id || dBot.replaced_by_bot_id || null;
                          const elapsedHours = Number(rotDrainBot?.elapsed_hours || 0);
                          const isStale = Boolean(rotDrainBot?.is_stale_drain || elapsedHours >= 72);
                          return (
                            <div
                              key={`drain-${botId}`}
                              style={{
                                display: "flex",
                                flexDirection: "column",
                                gap: "6px",
                                padding: "8px 12px",
                                borderRadius: "8px",
                                background: "rgba(15, 23, 42, 0.72)",
                                border: isStale ? "1.5px solid rgba(239, 68, 68, 0.75)" : "1px solid rgba(245, 158, 11, 0.35)",
                                fontSize: "12px",
                                minWidth: "300px",
                              }}
                            >
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                  <strong style={{ color: "#fcd34d" }}>{dBot.nickname || dBot.name || botId}</strong>
                                  {renderStrategyGroupBadge(dBot, { compact: true })}
                                  <span style={{ color: "#e2e8f0" }}>
                                    보유 {totalBotUsedKrw.toLocaleString("ko-KR")}원
                                    {posTickers ? ` (${posTickers})` : ""}
                                  </span>
                                  {successorId && (
                                    <span style={{ fontSize: "10.5px", padding: "1px 6px", borderRadius: "4px", background: "rgba(56, 189, 248, 0.16)", color: "#38bdf8", fontWeight: 700 }}>
                                      → 후임 {successorId}
                                    </span>
                                  )}
                                  {elapsedHours > 0 && (
                                    <span style={{ fontSize: "10.5px", color: isStale ? "#fca5a5" : "#94a3b8", fontWeight: isStale ? 800 : 500 }}>
                                      {isStale ? `⚠️ 장기 미매도 ${elapsedHours.toFixed(1)}h (72h+)` : `경과 ${elapsedHours.toFixed(1)}h`}
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  className="btn btn-outline"
                                  style={{ padding: "2px 8px", fontSize: "11px" }}
                                  onClick={() => {
                                    setSelectedBotId(botId);
                                    setTradePage(1);
                                    tradePageRef.current = 1;
                                    fetchTrades(botId, "live", 1);
                                  }}
                                >
                                  내역 보기
                                </button>
                              </div>
                              {botDrainPositions.length > 0 && (
                                <div style={{ display: "flex", flexDirection: "column", gap: "4px", paddingTop: "4px", borderTop: "1px solid rgba(148, 163, 184, 0.16)" }}>
                                  {botDrainPositions.map((pos, idx) => {
                                    const pnlPct = Number(pos.unrealized_pnl_pct || 0);
                                    const pnlKrw = Math.floor(Number(pos.unrealized_pnl_krw || 0));
                                    const pnlColor = pnlPct > 0 ? "#4ade80" : pnlPct < 0 ? "#f87171" : "#cbd5e1";
                                    const posClosing = forceDrainClosingId === (pos.position_id || pos.order_uuid);
                                    return (
                                      <div
                                        key={`drain-pos-${botId}-${pos.position_id || idx}`}
                                        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap", fontSize: "11px", color: "#cbd5e1" }}
                                      >
                                        <span>
                                          <strong style={{ color: "#f8fafc" }}>{pos.market}</strong>{" "}
                                          {Number(pos.volume || 0).toFixed(6)}개 · 매수 {formatCoinUnitPrice(pos.avg_buy_price)}원 → 현재 {formatCoinUnitPrice(pos.current_price)}원
                                        </span>
                                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                                          <strong style={{ color: pnlColor, whiteSpace: "nowrap" }}>
                                            {pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}% ({pnlKrw >= 0 ? "+" : ""}{pnlKrw.toLocaleString("ko-KR")}원)
                                          </strong>
                                          <button
                                            type="button"
                                            className="btn btn-outline"
                                            disabled={Boolean(forceDrainClosingId)}
                                            onClick={() => handleForceDrainClose(pos)}
                                            style={{
                                              padding: "2px 7px",
                                              fontSize: "10.5px",
                                              borderColor: pos.is_stale_drain ? "rgba(239, 68, 68, 0.7)" : "rgba(245, 158, 11, 0.5)",
                                              color: pos.is_stale_drain ? "#fca5a5" : "#fde68a",
                                            }}
                                            title="본인 포지션 수량만 수동 시장가 청산하고 회수 원화를 후임 봇에 자동 복원합니다"
                                          >
                                            {posClosing ? "청산 중..." : "수동 청산 후 자금 복원"}
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    );
                  })()}
                </>
              );
            })()}

            {/* 선택된 봇 상태 및 거래시작 / 중단 버튼 (요구사항 20) */}
            {currentBot && (() => {
              const currentGw = getBotGatewayBadgeInfo(effectiveRegimeFilter, currentBot.bot_id);
              const isCurrentDraining =
                Number(currentBot.is_selected_for_live) !== 1 &&
                ((Array.isArray(currentBot.open_positions) && currentBot.open_positions.length > 0) ||
                  Number(currentBot.used_capital || 0) > 0);
              return (
              <div className="card">
                <div className="bot-control-panel">
                  <div>
                    <div style={{ fontSize: "18px", fontWeight: 800, marginBottom: "6px", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <span>{currentBot.nickname || currentBot.name}</span>
                      <span style={{ fontSize: "13px", color: "#94a3b8", fontWeight: 500 }}>
                        ({currentBot.name})
                      </span>
                      {renderStrategyGroupBadge(currentBot, { showSubType: true })}
                      <span
                        style={{
                          fontSize: "11.5px",
                          padding: "3px 9px",
                          borderRadius: "6px",
                          background: currentGw.bg,
                          border: `1px solid ${currentGw.border}`,
                          color: currentGw.color,
                          fontWeight: 700,
                        }}
                        title={currentGw.detailReason}
                      >
                        {currentGw.badgeText}
                      </span>
                      {isCurrentDraining && (
                        <span
                          style={{
                            fontSize: "11px",
                            padding: "3px 8px",
                            borderRadius: "6px",
                            background: "rgba(245, 158, 11, 0.2)",
                            border: "1px solid rgba(245, 158, 11, 0.5)",
                            color: "#fcd34d",
                            fontWeight: 700,
                          }}
                        >
                          🛡️ Graceful Drain 청산 대기 중 (신규 매수 불가 · 보유물량 안전 감시중)
                        </span>
                      )}
                      {currentBot.circuit_breaker_active && (
                        <span
                          style={{
                            fontSize: "11px",
                            padding: "2px 8px",
                            borderRadius: "6px",
                            background: "rgba(239, 68, 68, 0.2)",
                            border: "1px solid rgba(239, 68, 68, 0.5)",
                            color: "#f87171",
                            fontWeight: 700,
                          }}
                        >
                          ⚡ 일일 서킷 브레이커 발동 (신규 매수 차단)
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: "13px", color: "#94a3b8", marginBottom: "14px" }}>
                      {currentBot.description}
                    </div>
                    <div className="bot-meta-grid">
                      <div className="meta-item">
                        <span className="meta-label">동작 상태</span>
                        <span
                          className="meta-value"
                          style={{ color: currentBot.is_running ? "#22c55e" : "#f87171" }}
                        >
                          {currentBot.is_running ? "● 거래 진행 중" : "■ 거래 중지됨"}
                        </span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">AI 매수 게이트웨이 판정</span>
                        <span
                          className="meta-value"
                          style={{ fontSize: "13px", color: currentGw.color, fontWeight: 700 }}
                          title={currentGw.detailReason}
                        >
                          {currentGw.badgeText}
                        </span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">할당 원금 (분배비율 {currentBot.allocation_ratio}%)</span>
                        <span className="meta-value">{formatKRW(currentBot.allocated_capital)}</span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">가용 가상잔고 (virtual_krw)</span>
                        <span className="meta-value" style={{ color: "#a5b4fc" }}>
                          {formatKRW(currentBot.virtual_krw)}
                        </span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">일일 손익 / 서킷 브레이커 한도 (-2.0%)</span>
                        <span
                          className="meta-value"
                          style={{
                            color: currentBot.circuit_breaker_active
                              ? "#ef4444"
                              : (Number(currentBot.daily_profit_krw || 0) >= 0 ? "#22c55e" : "#fca5a5"),
                            fontWeight: 700,
                          }}
                        >
                          {formatKRW(currentBot.daily_profit_krw || 0)}
                          <span style={{ fontSize: "11.5px", color: "#94a3b8", marginLeft: "6px", fontWeight: 500 }}>
                            (한도: -{formatKRW(currentBot.daily_loss_limit_krw || Math.floor((currentBot.allocated_capital || 0) * 0.02))})
                          </span>
                        </span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">최소 거래대금 필터</span>
                        <span className="meta-value">{formatKRW(currentBot.min_volume_krw)}</span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-label">현재 봇 상태 메시지</span>
                        <span className="meta-value" style={{ fontSize: "13.5px", color: "#cbd5e1" }}>
                          {currentBot.last_status_msg}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="btn-group">
                    <button
                      className="btn btn-start"
                      onClick={() => handleBotStartStop(currentBot.bot_id, true)}
                      disabled={
                        Boolean(currentBot.is_running) ||
                        Number(currentBot.is_selected_for_live) !== 1 ||
                        Number(currentBot.allocated_capital || 0) <= 0
                      }
                      title={
                        Number(currentBot.is_selected_for_live) !== 1
                          ? "실전 담당 해제(Graceful Drain) 상태의 봇은 신규 매수를 시작할 수 없습니다. 보유 포지션만 안전 청산 감시됩니다."
                          : Number(currentBot.allocated_capital || 0) <= 0
                          ? "할당 원금이 0원이므로 거래를 시작할 수 없습니다. 설정 메뉴에서 자금 분배 비율을 설정해주세요."
                          : ""
                      }
                    >
                      ▶ 거래시작
                    </button>
                    <button
                      className="btn btn-stop"
                      onClick={() => handleBotStartStop(currentBot.bot_id, false)}
                      disabled={!currentBot.is_running}
                    >
                      ■ 거래중단
                    </button>
                    <button
                      className="btn btn-outline"
                      onClick={() => handleManualTradeTest(currentBot.bot_id, "buy")}
                      title="실제 주문이나 거래 이력을 남기지 않고 해당 봇의 가용 잔고 기준 매수 가능 여부만 확인합니다"
                    >
                      + 매수 테스트 (단순 확인)
                    </button>
                  </div>
                </div>
              </div>
              );
            })()}

            {/* [Antigravity-Doc] 선택된 봇 전용 미매도 보유 코인/포지션 격리 현황 테이블 및 타점 차트 바로가기 */}
            {currentBot && (() => {
              const selectableHoldingBots = (() => {
                const matched = bots.filter(
                  (b) =>
                    Number(b.is_selected_for_live) === 1 ||
                    selectedLiveBotIds.includes(b.bot_id) ||
                    (Array.isArray(b.open_positions) && b.open_positions.length > 0) ||
                    Number(b.used_capital || 0) > 0
                );
                return matched.length > 0 ? matched : bots.slice(0, 3);
              })();
              const currentBotPositions = Array.isArray(currentBot.open_positions)
                ? currentBot.open_positions.filter((p) => !p.bot_id || p.bot_id === currentBot.bot_id)
                : [];
              const botTotalBuyKrw = Math.floor(
                currentBotPositions.reduce((acc, p) => acc + Number(p.buy_amount || 0), 0)
              );
              const botTotalEvalKrw = Math.floor(
                currentBotPositions.reduce(
                  (acc, p) => acc + Number(p.eval_amount ?? (Number(p.current_price || p.avg_buy_price || 0) * Number(p.volume || 0)) ?? p.buy_amount ?? 0),
                  0
                )
              );
              const botUnrealizedPnlKrw = Math.floor(botTotalEvalKrw - botTotalBuyKrw);
              const botUnrealizedPnlPct =
                botTotalBuyKrw > 0
                  ? Number((((botTotalEvalKrw - botTotalBuyKrw) / botTotalBuyKrw) * 100).toFixed(2))
                  : 0;
              const tpPct = Number(currentBot.take_profit_pct || 0);
              const slPct = Number(currentBot.stop_loss_pct || 0);

              return (
                <div className="card" style={{ marginBottom: "18px" }}>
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
                        📦 봇별 보유 현황 목록 ({currentBot.nickname || currentBot.name})
                      </h3>
                      <span
                        style={{
                          fontSize: "11.5px",
                          padding: "2px 9px",
                          borderRadius: "6px",
                          background:
                            currentBotPositions.length > 0
                              ? "rgba(34, 197, 94, 0.14)"
                              : "rgba(148, 163, 184, 0.12)",
                          border: `1px solid ${
                            currentBotPositions.length > 0
                              ? "rgba(34, 197, 94, 0.35)"
                              : "rgba(148, 163, 184, 0.25)"
                          }`,
                          color: currentBotPositions.length > 0 ? "#4ade80" : "#94a3b8",
                          fontWeight: 700,
                        }}
                      >
                        {currentBot.nickname || currentBot.name} 소유 포지션 {currentBotPositions.length}건
                      </span>
                    </div>
                    <span style={{ fontSize: "12px", color: "#94a3b8" }}>
                      * 각 봇을 클릭하면 해당 봇이 소유한 보유 코인(미매도 포지션)만 필터링되어 표시됩니다.
                    </span>
                  </div>

                  {/* 봇 선택 탭 바 (클릭 시 해당 봇이 소유한 보유 현황 및 거래내역으로 즉시 전환) */}
                  <div
                    style={{
                      display: "flex",
                      gap: "8px",
                      flexWrap: "wrap",
                      marginBottom: "14px",
                      padding: "10px 12px",
                      background: "rgba(15, 23, 42, 0.55)",
                      borderRadius: "10px",
                      border: "1px solid rgba(148, 163, 184, 0.14)",
                    }}
                  >
                    {selectableHoldingBots.map((bot) => {
                      const isActive = currentBot.bot_id === bot.bot_id;
                      const stratMeta = getBotStrategyMeta(bot);
                      const botPositions = Array.isArray(bot.open_positions) ? bot.open_positions : [];
                      const botBuySum = Math.floor(
                        botPositions.reduce((acc, p) => acc + Number(p.buy_amount || 0), 0)
                      );
                      const coinListText = botPositions
                        .map((p) => String(p.market || p.ticker || "").replace("KRW-", ""))
                        .filter(Boolean)
                        .join(", ");
                      const isDraining =
                        Number(bot.is_selected_for_live) !== 1 &&
                        (botPositions.length > 0 || Number(bot.used_capital || 0) > 0);
                      return (
                        <button
                          key={`holding-tab-${bot.bot_id}`}
                          type="button"
                          onClick={() => {
                            setSelectedBotId(bot.bot_id);
                            setTradePage(1);
                            tradePageRef.current = 1;
                            fetchTrades(bot.bot_id, "live", 1);
                          }}
                          style={{
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "7px",
                            padding: "7px 13px",
                            borderRadius: "8px",
                            fontSize: "12.5px",
                            fontWeight: isActive ? 800 : 600,
                            background: isActive
                              ? "linear-gradient(135deg, rgba(59, 130, 246, 0.28), rgba(37, 99, 235, 0.18))"
                              : "rgba(15, 23, 42, 0.85)",
                            border: isActive
                              ? "1.5px solid #3b82f6"
                              : "1px solid rgba(148, 163, 184, 0.25)",
                            color: isActive ? "#f8fafc" : "#cbd5e1",
                            transition: "all 0.15s ease",
                          }}
                        >
                          <span
                            className={`status-dot ${bot.is_running ? "green" : "red"}`}
                            style={{ width: "7px", height: "7px" }}
                          />
                          <span>
                            {stratMeta.icon} {bot.nickname || bot.name}
                          </span>
                          <span
                            style={{
                              fontSize: "11px",
                              padding: "1px 7px",
                              borderRadius: "999px",
                              background:
                                botPositions.length > 0
                                  ? "rgba(56, 189, 248, 0.2)"
                                  : "rgba(148, 163, 184, 0.14)",
                              color: botPositions.length > 0 ? "#38bdf8" : "#94a3b8",
                              fontWeight: 700,
                            }}
                          >
                            보유 {botPositions.length}건
                            {coinListText ? ` (${coinListText})` : ""}
                          </span>
                          {botBuySum > 0 && (
                            <span style={{ fontSize: "11px", color: "#93c5fd" }}>
                              {botBuySum.toLocaleString("ko-KR")}원
                            </span>
                          )}
                          {isDraining && (
                            <span
                              style={{
                                fontSize: "10px",
                                padding: "1px 5px",
                                borderRadius: "4px",
                                background: "rgba(245, 158, 11, 0.2)",
                                color: "#fcd34d",
                                fontWeight: 700,
                              }}
                            >
                              청산대기
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* 선택된 봇의 보유 자산 요약 바 */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                      gap: "10px",
                      padding: "10px 14px",
                      background: "rgba(15, 23, 42, 0.45)",
                      borderRadius: "8px",
                      marginBottom: "12px",
                      border: "1px solid rgba(255, 255, 255, 0.06)",
                      fontSize: "12.5px",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: "11px", color: "#94a3b8" }}>선택된 소유 봇</div>
                      <div style={{ fontWeight: 800, color: "#f8fafc", marginTop: "2px" }}>
                        {currentBot.nickname || currentBot.name}{" "}
                        <span style={{ fontSize: "11px", color: "#64748b", fontWeight: 500 }}>
                          ({currentBot.bot_id})
                        </span>
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: "11px", color: "#94a3b8" }}>보유 코인 수</div>
                      <div style={{ fontWeight: 800, color: "#38bdf8", marginTop: "2px" }}>
                        {currentBotPositions.length}종목 ({currentBotPositions.length}건)
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: "11px", color: "#94a3b8" }}>봇 총 매수금액</div>
                      <div style={{ fontWeight: 800, color: "#f8fafc", marginTop: "2px" }}>
                        {formatKRW(botTotalBuyKrw)}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: "11px", color: "#94a3b8" }}>봇 총 평가금액</div>
                      <div style={{ fontWeight: 800, color: "#f8fafc", marginTop: "2px" }}>
                        {formatKRW(botTotalEvalKrw)}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: "11px", color: "#94a3b8" }}>보유 미실현 평가손익</div>
                      <div
                        style={{
                          fontWeight: 800,
                          marginTop: "2px",
                          color:
                            botUnrealizedPnlKrw > 0
                              ? "#ef4444"
                              : botUnrealizedPnlKrw < 0
                              ? "#3b82f6"
                              : "#cbd5e1",
                        }}
                      >
                        {botUnrealizedPnlKrw > 0 ? "+" : ""}
                        {botUnrealizedPnlKrw.toLocaleString("ko-KR")}원 (
                        {botUnrealizedPnlPct > 0 ? `+${botUnrealizedPnlPct}` : botUnrealizedPnlPct}%)
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: "11px", color: "#94a3b8" }}>봇 남은 가용 잔고</div>
                      <div style={{ fontWeight: 800, color: "#a5b4fc", marginTop: "2px" }}>
                        {formatKRW(currentBot.virtual_krw || 0)}
                      </div>
                    </div>
                  </div>

                  {/* 선택된 봇 전용 보유 현황 테이블 */}
                  <div className="table-container">
                    <table className="board-table">
                      <thead>
                        <tr>
                          <th style={{ width: "55px", textAlign: "center" }}>번호</th>
                          <th>보유 코인(마켓)</th>
                          <th>소유 봇</th>
                          <th style={{ textAlign: "right" }}>보유 수량</th>
                          <th style={{ textAlign: "right" }}>매수 평균단가 / 현재가</th>
                          <th style={{ textAlign: "right" }}>매수금액 / 평가금액</th>
                          <th style={{ textAlign: "right" }}>미실현 평가손익</th>
                          <th style={{ textAlign: "right" }}>익절 / 손절 기준가</th>
                          <th>매수 일시</th>
                          <th style={{ textAlign: "center" }}>타점 차트</th>
                        </tr>
                      </thead>
                      <tbody>
                        {currentBotPositions.length === 0 ? (
                          <tr>
                            <td colSpan={10} style={{ textAlign: "center", padding: "32px", color: "#94a3b8" }}>
                              현재 <strong>[{currentBot.nickname || currentBot.name}]</strong> 봇이 소유(보유) 중인 코인이 없습니다.
                            </td>
                          </tr>
                        ) : (
                          currentBotPositions.map((pos, idx) => {
                            const mkt = pos.market || pos.ticker || "-";
                            const vol = Number(pos.volume || 0);
                            const avgBuy = Number(pos.avg_buy_price || 0);
                            const curPrice = Number(pos.current_price || avgBuy || 0);
                            const buyAmt = Math.floor(Number(pos.buy_amount || 0));
                            const evalAmt = Math.floor(
                              Number(pos.eval_amount ?? (curPrice > 0 && vol > 0 ? curPrice * vol : buyAmt))
                            );
                            const pnlKrw = Math.floor(
                              Number(pos.unrealized_pnl_krw ?? (evalAmt - buyAmt))
                            );
                            const pnlPct =
                              pos.unrealized_pnl_pct !== undefined && pos.unrealized_pnl_pct !== null
                                ? Number(pos.unrealized_pnl_pct)
                                : avgBuy > 0
                                ? Number((((curPrice - avgBuy) / avgBuy) * 100).toFixed(2))
                                : 0;
                            const tpPrice = tpPct > 0 && avgBuy > 0 ? avgBuy * (1 + tpPct / 100) : 0;
                            const slPrice = slPct > 0 && avgBuy > 0 ? avgBuy * (1 - slPct / 100) : 0;
                            const stepLevel = Number(pos.step_level || 1);

                            return (
                              <tr key={`bot-pos-${currentBot.bot_id}-${pos.id || idx}`}>
                                <td style={{ textAlign: "center", color: "#94a3b8" }}>{idx + 1}</td>
                                <td>
                                  <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                    <strong style={{ color: "#f8fafc", fontSize: "13.5px" }}>{mkt}</strong>
                                    {stepLevel > 1 && (
                                      <span
                                        style={{
                                          fontSize: "10.5px",
                                          padding: "1px 6px",
                                          borderRadius: "4px",
                                          background: "rgba(99, 102, 241, 0.2)",
                                          color: "#a5b4fc",
                                          fontWeight: 700,
                                        }}
                                      >
                                        {stepLevel}차 진입
                                      </span>
                                    )}
                                    {(String(pos.setup || "").toUpperCase() === "RECOVERY_NO_TOPUP" ||
                                      String(pos.buy_reason || "").includes("추가매수금지") ||
                                      String(pos.buy_reason || "").includes("미추적 복구")) && (
                                      <span
                                        style={{
                                          fontSize: "10.5px",
                                          padding: "1px 6px",
                                          borderRadius: "4px",
                                          background:
                                            evalAmt < 5000
                                              ? "rgba(251, 191, 36, 0.2)"
                                              : "rgba(34, 197, 94, 0.2)",
                                          color: evalAmt < 5000 ? "#fde68a" : "#86efac",
                                          fontWeight: 700,
                                        }}
                                        title={pos.buy_reason || "추가 매수 없이 5,000원 이상 도달 시 알고리즘 매도"}
                                      >
                                        {evalAmt < 5000
                                          ? "복구 · 5,000원 도달 대기 (추가매수 없음)"
                                          : "복구 · 알고리즘 매도 감시중"}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td>
                                  <span
                                    style={{
                                      fontSize: "11.5px",
                                      padding: "2px 8px",
                                      borderRadius: "6px",
                                      background: "rgba(59, 130, 246, 0.15)",
                                      border: "1px solid rgba(59, 130, 246, 0.35)",
                                      color: "#93c5fd",
                                      fontWeight: 700,
                                    }}
                                  >
                                    {currentBot.nickname || currentBot.name}
                                  </span>
                                </td>
                                <td style={{ textAlign: "right", fontFamily: "monospace", color: "#e2e8f0" }}>
                                  {vol.toLocaleString("ko-KR", { maximumFractionDigits: 8 })}
                                </td>
                                <td style={{ textAlign: "right" }}>
                                  <div style={{ fontSize: "12.5px", color: "#cbd5e1" }}>
                                    매수 {formatCoinUnitPrice(avgBuy)}원
                                  </div>
                                  <div style={{ fontSize: "12.5px", fontWeight: 700, color: "#f8fafc", marginTop: "2px" }}>
                                    현재 {formatCoinUnitPrice(curPrice)}원
                                  </div>
                                </td>
                                <td style={{ textAlign: "right" }}>
                                  <div style={{ fontSize: "12.5px", color: "#cbd5e1" }}>
                                    매수 {formatKRW(buyAmt)}
                                  </div>
                                  <div style={{ fontSize: "12.5px", fontWeight: 700, color: "#f8fafc", marginTop: "2px" }}>
                                    평가 {formatKRW(evalAmt)}
                                  </div>
                                </td>
                                <td style={{ textAlign: "right" }}>
                                  <div style={{ fontWeight: 700 }}>
                                    {renderColoredProfit(pnlKrw)}
                                  </div>
                                  <div
                                    style={{
                                      fontSize: "12px",
                                      fontWeight: 700,
                                      marginTop: "2px",
                                      color:
                                        pnlPct > 0
                                          ? "#ef4444"
                                          : pnlPct < 0
                                          ? "#3b82f6"
                                          : "#94a3b8",
                                    }}
                                  >
                                    ({pnlPct > 0 ? `+${pnlPct.toFixed(2)}` : pnlPct.toFixed(2)}%)
                                  </div>
                                </td>
                                <td style={{ textAlign: "right", fontSize: "11.5px" }}>
                                  <div style={{ color: "#4ade80" }}>
                                    익절({tpPct > 0 ? `+${tpPct}%` : "-"}):{" "}
                                    {tpPrice > 0 ? `${formatCoinUnitPrice(tpPrice)}원` : "-"}
                                  </div>
                                  <div style={{ color: "#f87171", marginTop: "2px" }}>
                                    손절({slPct > 0 ? `-${slPct}%` : "-"}):{" "}
                                    {slPrice > 0 ? `${formatCoinUnitPrice(slPrice)}원` : "-"}
                                  </div>
                                </td>
                                <td style={{ fontSize: "12px", color: "#94a3b8" }}>
                                  {String(pos.created_at || "-").slice(0, 19).replace("T", " ")}
                                </td>
                                <td style={{ textAlign: "center" }}>
                                  <button
                                    type="button"
                                    className="btn btn-outline"
                                    style={{ padding: "4px 8px", fontSize: "11px" }}
                                    onClick={() =>
                                      openTradeMarkerChart({
                                        market: mkt !== "-" ? mkt : "KRW-BTC",
                                        bot_id: currentBot.bot_id,
                                        mode: "live",
                                        unit: 15,
                                      })
                                    }
                                  >
                                    📈 타점
                                  </button>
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

            {/* [Antigravity-Doc] 실전 봇 거래 체결 내역 게시판 (매수·매도 한 줄 표기, 미매도 빈칸, 한 페이지 20건 페이징) */}
            <div className="card">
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
                    거래 내역 게시판 ({currentBot?.nickname})
                  </h3>
                  <span
                    style={{
                      fontSize: "11.5px",
                      padding: "2px 8px",
                      borderRadius: "6px",
                      background: "rgba(56, 189, 248, 0.12)",
                      border: "1px solid rgba(56, 189, 248, 0.3)",
                      color: "#38bdf8",
                      fontWeight: 600,
                    }}
                  >
                    총 {tradeTotal.toLocaleString()}건 · 20건/페이지
                  </span>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ padding: "4px 10px", fontSize: "11.5px" }}
                    onClick={() =>
                      openTradeMarkerChart({
                        market: trades[0]?.market || "KRW-BTC",
                        bot_id: currentBot?.bot_id || selectedBotId || "all",
                        mode: "live",
                        unit: 15,
                      })
                    }
                  >
                    📈 캔들 타점 차트 열기
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={tradeLoading}
                    style={{ padding: "4px 10px", fontSize: "11.5px" }}
                    onClick={() => fetchTrades(currentBot?.bot_id || selectedBotId, "live", tradePage)}
                  >
                    {tradeLoading ? "조회 중..." : "🔄 새로고침"}
                  </button>
                </div>
                <span style={{ fontSize: "12px", color: "#94a3b8" }}>
                  * 매도를 하지 않은 포지션은 매도/매도일/차익 칸이 빈칸으로 유지되며, 행의 [📈 타점] 버튼으로 매수/매도 체결 캔들 차트를 확인할 수 있습니다.
                </span>
              </div>

              {/* 건수 요약 표시 줄 (한 페이지당 20건 표시) */}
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
                  총 <strong style={{ color: "#f8fafc" }}>{tradeTotal.toLocaleString()}</strong>건 중{" "}
                  {tradeTotal > 0 ? (
                    <span style={{ color: "#38bdf8" }}>
                      {(tradePage - 1) * tradeLimit + 1} ~ {Math.min(tradePage * tradeLimit, tradeTotal)}건
                    </span>
                  ) : (
                    "0건"
                  )}{" "}
                  표시 (페이지 {tradePage} / {tradeTotalPages})
                </div>
                <div>
                  <span style={{ color: "#e2e8f0" }}>한 페이지당 {tradeLimit}건 표시</span>
                </div>
              </div>

              <div className="table-container">
                <table className="board-table">
                  <thead>
                    <tr>
                      <th>번호</th>
                      <th>코인(마켓)</th>
                      <th>매수 (금액 / 단가 / 수량 / 체결품질)</th>
                      <th>매도 (금액 / 단가 / 수량)</th>
                      <th>매수일</th>
                      <th>매도일</th>
                      <th>차익</th>
                      <th style={{ textAlign: "center" }}>타점 차트</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tradeLoading && trades.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: "center", padding: "32px", color: "#94a3b8" }}>
                          거래 내역을 불러오는 중입니다...
                        </td>
                      </tr>
                    ) : trades.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: "center", padding: "32px", color: "#94a3b8" }}>
                          해당 봇의 거래 내역이 없습니다.
                        </td>
                      </tr>
                    ) : (
                      trades.map((t, index) => {
                        const boardRowNum = Math.max(
                          1,
                          (tradeTotal || trades.length) - ((tradePage - 1) * tradeLimit + index)
                        );
                        const isSold = t.status === "COMPLETED" && t.sell_amount !== null;
                        const hasSlip =
                          t.slippage_bps !== null &&
                          t.slippage_bps !== undefined &&
                          Number.isFinite(Number(t.slippage_bps));
                        const slipVal = hasSlip ? Number(t.slippage_bps) : 0;
                        return (
                          <tr key={t.id}>
                            <td>{boardRowNum}</td>
                            <td style={{ fontWeight: 700 }}>{t.market}</td>
                            <td>
                              <div style={{ fontWeight: 700 }}>{formatKRW(t.buy_amount)}</div>
                              <div style={{ fontSize: "12px", color: "#94a3b8" }}>
                                단가 {formatCoinUnitPrice(t.buy_price)}원 | 수량 {t.buy_volume}
                              </div>
                              {hasSlip && (
                                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "3px" }}>
                                  <span
                                    className={`slippage-pill ${
                                      slipVal <= 0 ? "slip-good" : slipVal <= 15 ? "slip-neutral" : "slip-warn"
                                    }`}
                                  >
                                    슬리피지 {slipVal >= 0 ? `+${slipVal}` : slipVal} bps
                                  </span>
                                  {t.atr_sizing_mult && Number(t.atr_sizing_mult) !== 1 && (
                                    <span className="slippage-pill slip-neutral">
                                      ATR사이징 {Math.round(Number(t.atr_sizing_mult) * 100)}%
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                            {/* 매도하지 않았다면 빈칸(""), 매도했다면 업데이트된 값 표시 */}
                            <td>
                              {isSold ? (
                                <>
                                  <div style={{ fontWeight: 700 }}>{formatKRW(t.sell_amount)}</div>
                                  <div style={{ fontSize: "12px", color: "#94a3b8" }}>
                                    단가 {formatCoinUnitPrice(t.sell_price)}원 | 수량 {t.sell_volume}
                                  </div>
                                </>
                              ) : (
                                ""
                              )}
                            </td>
                            <td>{t.buy_date}</td>
                            <td>{isSold ? t.sell_date : ""}</td>
                            <td>
                              {isSold ? (
                                <div>
                                  {renderColoredProfit(t.profit_krw)}{" "}
                                  <span style={{ fontSize: "12px", color: "#94a3b8" }}>
                                    ({t.profit_pct > 0 ? `+${t.profit_pct}` : t.profit_pct}%)
                                  </span>
                                </div>
                              ) : (
                                ""
                              )}
                            </td>
                            <td style={{ textAlign: "center" }}>
                              <button
                                type="button"
                                className="btn btn-outline"
                                style={{ padding: "4px 8px", fontSize: "11px" }}
                                onClick={() =>
                                  openTradeMarkerChart({
                                    market: t.market || "KRW-BTC",
                                    bot_id: t.bot_id || currentBot?.bot_id || "all",
                                    mode: "live",
                                    unit: 15,
                                  })
                                }
                              >
                                📈 타점
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* 페이징 네비게이션 바 (한 페이지 20건) */}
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
                  disabled={tradePage <= 1 || tradeLoading}
                  onClick={() => fetchTrades(currentBot?.bot_id || selectedBotId, "live", 1)}
                  style={{ padding: "6px 10px", fontSize: "12px" }}
                >
                  « 처음
                </button>
                {/* 이전 페이지 */}
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={tradePage <= 1 || tradeLoading}
                  onClick={() => fetchTrades(currentBot?.bot_id || selectedBotId, "live", tradePage - 1)}
                  style={{ padding: "6px 12px", fontSize: "12px" }}
                >
                  ‹ 이전
                </button>

                {/* 페이지 번호 버튼들 (현재 페이지 중심 최대 7개) */}
                {(() => {
                  const pages = [];
                  const maxButtons = 7;
                  let start = Math.max(1, tradePage - Math.floor(maxButtons / 2));
                  let end = Math.min(tradeTotalPages, start + maxButtons - 1);
                  if (end - start + 1 < maxButtons) {
                    start = Math.max(1, end - maxButtons + 1);
                  }

                  for (let p = start; p <= end; p++) {
                    pages.push(
                      <button
                        key={p}
                        type="button"
                        className={p === tradePage ? "btn btn-primary" : "btn btn-outline"}
                        disabled={tradeLoading}
                        onClick={() => fetchTrades(currentBot?.bot_id || selectedBotId, "live", p)}
                        style={{
                          padding: "6px 12px",
                          fontSize: "12px",
                          minWidth: "34px",
                          fontWeight: p === tradePage ? 700 : 500,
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
                  disabled={tradePage >= tradeTotalPages || tradeLoading}
                  onClick={() => fetchTrades(currentBot?.bot_id || selectedBotId, "live", tradePage + 1)}
                  style={{ padding: "6px 12px", fontSize: "12px" }}
                >
                  다음 ›
                </button>
                {/* 맨 끝으로 */}
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={tradePage >= tradeTotalPages || tradeLoading}
                  onClick={() => fetchTrades(currentBot?.bot_id || selectedBotId, "live", tradeTotalPages)}
                  style={{ padding: "6px 10px", fontSize: "12px" }}
                >
                  마지막 »
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================
            [메뉴 2] 통계 (요구사항 10, 11, 12)
           ============================================================ */}
        {/* [Antigravity-Doc] 탭 2: 수익 통계 대시보드 (실거래/가상거래 모드 전환, 월간 자산 지표, 월별 자산 막대 차트, 일/주/월 차익 선 그래프, 코인/봇 순위, 50건 페이징 전체 원장) */}
        {(() => {
          if (activeMenu !== "stats" && activeMenu !== "arena" && activeMenu !== "algo-lab" && activeMenu !== "news" && activeMenu !== "settings") return null;
          const tabCtx = {
            API_BASE,
            bots,
            stats,
            statsPeriodTab,
            setStatsPeriodTab,
            upbitAccount,
            statsModeTab,
            setStatsModeTab,
            statsTrades,
            statsTradePage,
            statsTradeLimit,
            statsTradeTotal,
            statsTradeTotalPages,
            statsTradeFilterBot,
            setStatsTradeFilterBot,
            statsTradeLoading,
            openTradeMarkerChart,
            fetchStatistics,
            fetchStatsTrades,
            chartSeries,
            periodLabel,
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
            handleExecuteRotationNow,
            fetchAlgoLabTrades,
            handleResetAlgoLab,
            handleRunAlgoLabCycle,
            handleOpenBacktestModal,
            handleMenuChange,
            geminiQuota,
            geminiQuotaNotice,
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
            registerAndSubscribePush,
            showWebPushNotification,
            getShortTermAiEngineMeta,
            fetchNews,
            triggerNewsAiAnalysis,
            handleSearchNews,
            handleResetNewsFilter,
            handleQuickTagClick,
            handleRefreshNews,
            appVersion,
            setShowSetupWizard,
            setWizardStep,
            totalCapitalInput,
            botEditForms,
            setBotEditForms,
            entryCodeSetting,
            newEntryCodeInput,
            setNewEntryCodeInput,
            newEntryCodeConfirm,
            setNewEntryCodeConfirm,
            entryCodeMsg,
            entryCodeLoading,
            showEntryCode,
            setShowEntryCode,
            ollamaForm,
            setOllamaForm,
            ollamaSaving,
            ollamaSaveMsg,
            tradeMode,
            paperResetLoading,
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
            notifForm,
            setNotifForm,
            notifSaving,
            notifTesting,
            notifMsg,
            openHistoryModal,
            fileInputRef,
            handleToggleTradeMode,
            handleResetPaperTrades,
            handleSaveRotationConfig,
            handleToggleLiveBotSelection,
            handleLiveRatioChange,
            handleDistributeEvenly,
            handleSaveLiveBotsAllocation,
            fetchOllamaSettings,
            handleSaveOllamaSettings,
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
          };
          if (activeMenu === "stats") return <StatsTab ctx={tabCtx} />;
          if (activeMenu === "arena" || activeMenu === "algo-lab") return <ArenaTab ctx={tabCtx} />;
          if (activeMenu === "news") return <NewsTab ctx={tabCtx} />;
          if (activeMenu === "settings") return <SettingsTab ctx={tabCtx} />;
          return null;
        })()}
        {/* [Antigravity-Doc] 하단 법적 면책 조항(Legal Disclaimer) 푸터 */}
        <footer
          style={{
            marginTop: "40px",
            padding: "20px 16px",
            borderTop: "1px solid rgba(255, 255, 255, 0.08)",
            textAlign: "center",
            color: "#64748b",
            fontSize: "12px",
            lineHeight: "1.6",
          }}
        >
          <div style={{ maxWidth: "800px", margin: "0 auto" }}>
            <div style={{ marginBottom: "6px" }}>
              <span style={{ fontWeight: 700, color: "#94a3b8" }}>autoCoinTrade v{appVersion}</span>
              {" · "}
              <span
                style={{ color: "#38bdf8", cursor: "pointer", textDecoration: "underline" }}
                onClick={openHistoryModal}
              >
                📜 버전별 수정내역(history.md) 확인
              </span>
            </div>
            <span style={{ fontWeight: 600, color: "#94a3b8" }}>⚖️ 법적 면책 조항 (Disclaimer):</span><br />
            본 프로그램은 오픈소스 소프트웨어 및 알고리즘 연구 목적의 도구일 뿐, 수익을 보장하거나 특정 종목의 매수를 권유하지 않습니다. 모든 실전 투자의 책임은 사용자 본인에게 있습니다.
          </div>
        </footer>
      </main>

      {/* [Antigravity-Doc] 우측 하단 인앱 웹푸시 토스트 팝업 (5초 자동 닫힘) */}
      {pushToast.show && (
        <div
          style={{
            position: "fixed",
            top: "24px",
            right: "24px",
            zIndex: 99999,
            background: "linear-gradient(135deg, rgba(30, 41, 59, 0.95), rgba(15, 23, 42, 0.95))",
            border: "1px solid rgba(56, 189, 248, 0.5)",
            boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.6), 0 0 15px rgba(56, 189, 248, 0.3)",
            borderRadius: "12px",
            padding: "14px 18px",
            color: "#f8fafc",
            display: "flex",
            alignItems: "center",
            gap: "12px",
            backdropFilter: "blur(10px)",
            animation: "fadeInSlide 0.3s ease-out",
            cursor: "pointer",
          }}
          onClick={() => {
            setActiveMenu("news");
            setPushToast((p) => ({ ...p, show: false }));
          }}
        >
          <span style={{ fontSize: "24px" }}>🔔</span>
          <div>
            <div style={{ fontSize: "14px", fontWeight: 700, color: "#38bdf8" }}>
              {pushToast.title}
            </div>
            <div style={{ fontSize: "13px", color: "#e2e8f0", marginTop: "2px" }}>
              {pushToast.message}
            </div>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPushToast((p) => ({ ...p, show: false }));
            }}
            style={{
              background: "transparent",
              border: "none",
              color: "#94a3b8",
              fontSize: "16px",
              cursor: "pointer",
              marginLeft: "8px",
            }}
          >
            ✕
          </button>
        </div>
      )}

      {/* [Antigravity-Doc] 공용 시스템 알림 모달 (봇 시작/중지, 잔고 0원 경고, 가드레일 비상정지, 설정 저장 결과) */}
      {modalInfo.open && (
        <div className="modal-backdrop" onClick={closeModal}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div
              className="modal-title"
              style={{
                color:
                  modalInfo.type === "danger" || modalInfo.type === "error"
                    ? "#f87171"
                    : modalInfo.type === "warning"
                    ? "#facc15"
                    : modalInfo.type === "success"
                    ? "#4ade80"
                    : "#a5b4fc",
              }}
            >
              {modalInfo.title}
            </div>
            <div className="modal-body" style={{ whiteSpace: "pre-line" }}>
              {modalInfo.message}
            </div>
            <div className="modal-actions">
              <button className="btn btn-primary" onClick={closeModal}>
                확인
              </button>
            </div>
          </div>
        </div>
      )}

      {/* [Antigravity-Doc] 모달 1: 히스토리컬 캔들 백테스팅 & Walk-Forward(70%/30%) 검증 + SVG 자산곡선 모달 */}
      <BacktestModal
        open={backtestModalOpen}
        onClose={() => setBacktestModalOpen(false)}
        backtestForm={backtestForm}
        setBacktestForm={setBacktestForm}
        backtestLoading={backtestLoading}
        backtestResult={backtestResult}
        backtestHistory={backtestHistory}
        backtestApplying={backtestApplying}
        handleRunBacktest={handleRunBacktest}
        handleApplyBacktestParams={handleApplyBacktestParams}
      />

      <TradeChartModal
        open={chartModalOpen}
        onClose={() => setChartModalOpen(false)}
        chartQuery={chartQuery}
        setChartQuery={setChartQuery}
        chartData={chartData}
        hoveredCandleIdx={hoveredCandleIdx}
        setHoveredCandleIdx={setHoveredCandleIdx}
        fetchTradeMarkerChart={fetchTradeMarkerChart}
      />
      {/* [Antigravity-Doc] 모달 3: 프로젝트 버전별 변경 이력(history.md) 뷰어 모달 */}
      {renderHistoryModal()}
    </div>
  );
}

