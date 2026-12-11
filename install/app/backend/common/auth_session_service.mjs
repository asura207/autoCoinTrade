/**
 * [Antigravity-Doc] backend/common/auth_session_service.mjs
 * 대시보드 세션 인증(HMAC-SHA256 HttpOnly 쿠키 + 서버 세션 버전 무효화),
 * 브루트포스 방어(인증/셋업 Rate Limit), CORS 및 JSON 본문 파서(크기 제한) 공용 모듈.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export function createAuthSessionService({ dataDir, getDb, getSetting, todayDateString, nowKSTString }) {
  const DATA_DIR = dataDir;
  // [Antigravity-Doc] 대시보드 세션 인증 및 브루트포스 방어(IP Rate Limit) 설정 상수
  // - SESSION_COOKIE_NAME: HttpOnly 세션 쿠키 이름
  // - SESSION_SECRET_PATH: HMAC 서명 키 영속화 경로 (권한 0600, 환경변수 SESSION_SECRET 우선)
  // - SESSION_TTL_MS: 세션 유효기간 (24시간; 단 KST 날짜 변경 시에도 재인증 요구)
  // - AUTH_RATE_LIMIT_*: 10분 윈도우 내 5회 연속 실패 시 해당 IP를 15분간 잠금
  const SESSION_COOKIE_NAME = "autoCoinTrade_session";
  const SESSION_SECRET_PATH = path.join(DATA_DIR, ".session_secret");
  const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
  const AUTH_RATE_LIMIT_MAX_ATTEMPTS = 5;
  const AUTH_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
  const AUTH_RATE_LIMIT_LOCK_MS = 15 * 60 * 1000;
  const authFailedAttemptsByIp = new Map();
  let cachedSessionSecret = null;

  /**
   * [Antigravity-Doc] 세션 쿠키 HMAC-SHA256 서명용 비밀키를 로드하거나 최초 실행 시 32바이트 랜덤 키를 생성·저장한다.
   * @returns {string}
   */
  function getSessionSecret() {
    if (cachedSessionSecret) return cachedSessionSecret;
    const envSecret = String(process.env.SESSION_SECRET || "").trim();
    if (envSecret.length >= 16) {
      cachedSessionSecret = envSecret;
      return cachedSessionSecret;
    }
    if (process.env.AUTOCOIN_LIBRARY_MODE === "1") {
      cachedSessionSecret = crypto.randomBytes(32).toString("hex");
      return cachedSessionSecret;
    }
    try {
      if (fs.existsSync(SESSION_SECRET_PATH)) {
        const saved = fs.readFileSync(SESSION_SECRET_PATH, "utf-8").trim();
        if (saved.length >= 32) {
          cachedSessionSecret = saved;
          return cachedSessionSecret;
        }
      }
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const generated = crypto.randomBytes(32).toString("hex");
      fs.writeFileSync(SESSION_SECRET_PATH, generated + "\n", { encoding: "utf-8", mode: 0o600 });
      fs.chmodSync(SESSION_SECRET_PATH, 0o600);
      cachedSessionSecret = generated;
      return cachedSessionSecret;
    } catch {
      cachedSessionSecret = crypto.randomBytes(32).toString("hex");
      return cachedSessionSecret;
    }
  }

  /**
   * [Antigravity-Doc] 두 문자열을 SHA-256 해시 후 상수 시간(`crypto.timingSafeEqual`)으로 비교해 타이밍 공격을 방지한다.
   * @param {string} a
   * @param {string} b
   * @returns {boolean}
   */
  function timingSafeEqualText(a, b) {
    const da = crypto.createHash("sha256").update(String(a ?? ""), "utf8").digest();
    const db = crypto.createHash("sha256").update(String(b ?? ""), "utf8").digest();
    return crypto.timingSafeEqual(da, db);
  }

  /**
   * [Antigravity-Doc] 입장 코드 변경 시 기존 발급된 세션 쿠키를 즉시 무효화하기 위한 16자리 해시 버전 태그를 생성한다.
   * @param {string} entryCode
   * @returns {string}
   */
  function entryCodeVersionTag(entryCode) {
    return crypto.createHash("sha256").update(String(entryCode ?? ""), "utf8").digest("hex").slice(0, 16);
  }

  /**
   * [Antigravity-Doc] 현재 유효한 대시보드 입장 코드를 조회한다 (DB `entry_code`/`gate_code` -> 환경변수 -> 기본값 "stock").
   * @returns {Promise<string>}
   */
  async function getEffectiveEntryCode() {
    try {
      const eCode = await getSetting("entry_code", "");
      if (eCode && String(eCode).trim()) return String(eCode).trim();
      const gCode = await getSetting("gate_code", "");
      if (gCode && String(gCode).trim()) return String(gCode).trim();
    } catch {}
    const explicitEnv = String(process.env.GATE_CODE || process.env.ENTRY_CODE || "").trim();
    if (explicitEnv) return explicitEnv;
    // 프로덕션(Docker 등) 배포 시 하드코딩 기본값('stock') 허용 금지 — 반드시 설치 마법사나 환경변수로 설정해야 함
    if (String(process.env.NODE_ENV || "").trim().toLowerCase() === "production") {
      return "";
    }
    return "stock";
  }

  /**
   * [Antigravity-Doc] HTTP 요청 헤더의 `Cookie` 문자열을 key-value 맵으로 파싱한다.
   * @param {http.IncomingMessage} req
   * @returns {Record<string, string>}
   */
  function parseRequestCookies(req) {
    const raw = String(req.headers?.cookie || "");
    const out = {};
    if (!raw) return out;
    for (const part of raw.split(";")) {
      const eq = part.indexOf("=");
      if (eq <= 0) continue;
      const k = part.slice(0, eq).trim();
      const v = part.slice(eq + 1).trim();
      if (k) out[k] = v;
    }
    return out;
  }

  /**
   * [Antigravity-Doc] 입장 코드 버전 태그와 KST 날짜, 만료시각이 포함된 HMAC-SHA256 서명 세션 토큰을 발급한다.
   * @param {string} entryCode
   * @returns {string}
   */
  async function getSessionVersion() {
    try {
      const raw = await getSetting("auth_session_version", "1");
      const v = Math.floor(Number(raw || 1));
      return Number.isFinite(v) && v >= 1 ? v : 1;
    } catch {
      return 1;
    }
  }

  async function bumpSessionVersion() {
    const cur = await getSessionVersion();
    const next = cur + 1;
    try {
      await getDb()
        .prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('auth_session_version', ?, ?)")
        .run(String(next), nowKSTString());
    } catch {}
    return next;
  }

  function createSignedSessionToken(entryCode, sessionVersion = 1) {
    const nowMs = Date.now();
    const payload = {
      iat: nowMs,
      exp: nowMs + SESSION_TTL_MS,
      kst_date: todayDateString(),
      v: entryCodeVersionTag(entryCode),
      sv: Number(sessionVersion || 1),
      nonce: crypto.randomBytes(8).toString("hex"),
    };
    const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const sig = crypto.createHmac("sha256", getSessionSecret()).update(encoded).digest("base64url");
    return `${encoded}.${sig}`;
  }

  /**
   * [Antigravity-Doc] 세션 토큰의 HMAC 서명, 만료시각(`exp`), 당일 KST 날짜(`kst_date`), 입장 코드 버전, 서버 세션 버전(`sv`)을 모두 검증한다.
   * @param {string} token
   * @param {string} entryCode
   * @param {number} [sessionVersion=1]
   * @returns {boolean}
   */
  function verifySignedSessionToken(token, entryCode, sessionVersion = 1) {
    if (!token || typeof token !== "string") return false;
    const parts = token.split(".");
    if (parts.length !== 2) return false;
    const [encoded, sig] = parts;
    if (!encoded || !sig) return false;
    const expectedSig = crypto.createHmac("sha256", getSessionSecret()).update(encoded).digest("base64url");
    const sigBuf = Buffer.from(sig, "utf8");
    const expBuf = Buffer.from(expectedSig, "utf8");
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return false;
    }
    try {
      const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
      if (!payload || typeof payload !== "object") return false;
      if (Number(payload.exp || 0) <= Date.now()) return false;
      if (String(payload.kst_date || "") !== todayDateString()) return false;
      if (!timingSafeEqualText(payload.v || "", entryCodeVersionTag(entryCode))) return false;
      if (Number(payload.sv || 1) !== Number(sessionVersion || 1)) return false;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * [Antigravity-Doc] `Set-Cookie` 헤더 문자열을 생성한다 (TRUST_PROXY 활성 시 리버스프록시 HTTPS 또는 직접 TLS 감지 시 `Secure` 속성 부여).
   * @param {http.IncomingMessage} req
   * @param {string} token
   * @param {number} [maxAgeSec=86400]
   * @returns {string}
   */
  function buildSessionCookieHeader(req, token, maxAgeSec = 86400) {
    const trustProxy =
      String(process.env.TRUST_PROXY || "").trim().toLowerCase() === "true" ||
      String(process.env.TRUST_DOCKER_PROXY || "").trim().toLowerCase() === "true" ||
      fs.existsSync("/.dockerenv");
    const xfProto = trustProxy ? String(req.headers?.["x-forwarded-proto"] || "").toLowerCase() : "";
    const isHttps = xfProto.split(",")[0]?.trim() === "https" || Boolean(req.socket?.encrypted);
    return `${SESSION_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${isHttps ? "; Secure" : ""}`;
  }

  /**
   * [Antigravity-Doc] 요청 쿠키의 세션 토큰이 현재 유효한 입장 코드 및 서버 세션 버전으로 서명되었는지 비동기 검증한다.
   * @param {http.IncomingMessage} req
   * @returns {Promise<boolean>}
   */
  async function isRequestAuthenticated(req) {
    const cookies = parseRequestCookies(req);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) return false;
    const effectiveCode = await getEffectiveEntryCode();
    const sessionVersion = await getSessionVersion();
    return verifySignedSessionToken(token, effectiveCode, sessionVersion);
  }

  /**
   * [Antigravity-Doc] 인증 Rate Limit 키로 사용할 클라이언트 IP를 추출한다.
   * 루프백 리버스 프록시(Cloudflare/Nginx) 경유 시에만 `cf-connecting-ip` / `x-forwarded-for` 헤더를 신뢰한다.
   * @param {http.IncomingMessage} req
   * @returns {string}
   */
  function isPrivateDockerBridgeIp(ipStr) {
    const clean = String(ipStr || "").replace(/^::ffff:/, "").trim();
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(clean)) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(clean)) return true;
    const m172 = clean.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
    if (m172) {
      const second = Number(m172[1]);
      return second >= 16 && second <= 31;
    }
    return false;
  }

  /**
   * [Antigravity-Doc] 인증 Rate Limit 키로 사용할 클라이언트 IP를 추출한다.
   * 루프백 리버스 프록시 또는 내부망 전용으로 격리된 Docker 프론트엔드 프록시 경유 시에만 `cf-connecting-ip` / `x-forwarded-for` 헤더를 신뢰한다.
   * @param {http.IncomingMessage} req
   * @returns {string}
   */
  function getClientIpForAuth(req) {
    const rawRemote = String(req.socket?.remoteAddress || "127.0.0.1");
    const isLoopback = rawRemote === "127.0.0.1" || rawRemote === "::1" || rawRemote === "::ffff:127.0.0.1";
    const trustProxy = String(process.env.TRUST_PROXY || "").trim().toLowerCase() === "true";
    const trustDockerProxy =
      String(process.env.TRUST_DOCKER_PROXY || "").trim().toLowerCase() === "true" ||
      fs.existsSync("/.dockerenv");
    const isTrustedProxy = (trustProxy && isLoopback) || (trustDockerProxy && isPrivateDockerBridgeIp(rawRemote));
    if (isTrustedProxy) {
      const cfIp = String(req.headers?.["cf-connecting-ip"] || "").trim();
      if (cfIp) return cfIp;
      const xff = String(req.headers?.["x-forwarded-for"] || "").split(",")[0]?.trim();
      if (xff) return xff.replace(/^::ffff:/, "");
    }
    return rawRemote.replace(/^::ffff:/, "");
  }

  const setupRateLimitMap = new Map();
  function checkSetupRateLimit(clientIp, maxRequests = 20, windowMs = 10 * 60 * 1000) {
    const now = Date.now();
    const key = String(clientIp || "unknown");
    const rec = setupRateLimitMap.get(key);
    if (!rec || now >= rec.resetAt) {
      setupRateLimitMap.set(key, { count: 1, resetAt: now + windowMs });
      return { blocked: false, retryAfterSec: 0 };
    }
    rec.count += 1;
    if (rec.count > maxRequests) {
      return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((rec.resetAt - now) / 1000)) };
    }
    return { blocked: false, retryAfterSec: 0 };
  }

  /**
   * [Antigravity-Doc] 지정 IP의 인증 실패 잠금 여부를 확인하고, 메모리 Map이 1,000건을 초과하면 만료 항목을 정리한다.
   * @param {string} ip
   * @returns {{blocked:boolean, retryAfterSec:number}}
   */
  function checkAuthRateLimit(ip) {
    const now = Date.now();
    if (authFailedAttemptsByIp.size > 1000) {
      for (const [k, rec] of authFailedAttemptsByIp.entries()) {
        if (rec.lockedUntil <= now && now - rec.firstFailAt > AUTH_RATE_LIMIT_WINDOW_MS) {
          authFailedAttemptsByIp.delete(k);
        }
      }
    }
    const rec = authFailedAttemptsByIp.get(ip);
    if (!rec) return { blocked: false, retryAfterSec: 0 };
    if (rec.lockedUntil > now) {
      return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((rec.lockedUntil - now) / 1000)) };
    }
    if (now - rec.firstFailAt > AUTH_RATE_LIMIT_WINDOW_MS) {
      authFailedAttemptsByIp.delete(ip);
      return { blocked: false, retryAfterSec: 0 };
    }
    return { blocked: false, retryAfterSec: 0 };
  }

  /**
   * [Antigravity-Doc] 인증 실패 횟수를 누적하고 최대 허용 횟수(`AUTH_RATE_LIMIT_MAX_ATTEMPTS`) 도달 시 잠금 시각을 설정한다.
   * @param {string} ip
   * @returns {{count:number, firstFailAt:number, lockedUntil:number}}
   */
  function recordAuthFailure(ip) {
    const now = Date.now();
    let rec = authFailedAttemptsByIp.get(ip);
    if (!rec || now - rec.firstFailAt > AUTH_RATE_LIMIT_WINDOW_MS) {
      rec = { count: 1, firstFailAt: now, lockedUntil: 0 };
    } else {
      rec.count += 1;
    }
    if (rec.count >= AUTH_RATE_LIMIT_MAX_ATTEMPTS) {
      rec.lockedUntil = now + AUTH_RATE_LIMIT_LOCK_MS;
    }
    authFailedAttemptsByIp.set(ip, rec);
    return rec;
  }

  /**
   * [Antigravity-Doc] 동일 출처(Host / X-Forwarded-Host) 또는 `CORS_ALLOWED_ORIGINS` 화이트리스트에 일치하는 Origin에만
   * Credential 허용 CORS 헤더를 생성한다.
   * @param {http.IncomingMessage} req
   * @returns {Record<string, string>}
   */
  function getCorsHeaders(req) {
    const origin = String(req?.headers?.origin || "").trim();
    if (!origin) return {};
    const rawRemote = String(req?.socket?.remoteAddress || "");
    const isLoopback = rawRemote === "127.0.0.1" || rawRemote === "::1" || rawRemote === "::ffff:127.0.0.1";
    const host = String(req?.headers?.host || "").trim();
    const forwardedHost = isLoopback ? String(req?.headers?.["x-forwarded-host"] || "").split(",")[0]?.trim() : "";
    const allowedList = String(process.env.CORS_ALLOWED_ORIGINS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const matchesHost = (h) => Boolean(h && (origin === `http://${h}` || origin === `https://${h}`));
    if (matchesHost(host) || matchesHost(forwardedHost) || allowedList.includes(origin)) {
      return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS, PATCH",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        Vary: "Origin",
      };
    }
    return { Vary: "Origin" };
  }

  /**
   * [Antigravity-Doc] JSON 응답을 공통 보안 헤더(`X-Content-Type-Options: nosniff`) 및 CORS 헤더와 함께 전송한다.
   * @param {http.ServerResponse} res
   * @param {number} statusCode
   * @param {*} payload
   * @param {Record<string, string>} [extraHeaders={}]
   */
  function sendJson(res, statusCode, payload, extraHeaders = {}) {
    res.writeHead(statusCode, {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      ...(res.__corsHeaders || {}),
      ...extraHeaders,
    });
    res.end(JSON.stringify(payload));
  }

  /**
   * [Antigravity-Doc] HTTP 요청 스트림을 UTF-8 문자열로 모아 JSON 객체로 파싱한다(빈 본문은 `{}`).
   * @param {http.IncomingMessage} req
   * @returns {Promise<object>}
   */
  function readJsonBody(req, maxBytes = 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let totalBytes = 0;
      let settled = false;
      req.on("data", (chunk) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (maxBytes > 0 && totalBytes > maxBytes) {
          settled = true;
          const err = new Error(`Request body exceeds limit (${maxBytes} bytes)`);
          err.statusCode = 413;
          req.resume();
          return reject(err);
        }
        chunks.push(buf);
      });
      req.on("end", () => {
        if (settled) return;
        settled = true;
        if (totalBytes === 0) return resolve({});
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf-8")));
        } catch (e) {
          e.statusCode = 400;
          reject(e);
        }
      });
      req.on("error", (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      });
    });
  }

  return {
    SESSION_COOKIE_NAME,
    AUTH_RATE_LIMIT_MAX_ATTEMPTS,
    authFailedAttemptsByIp,
    getSessionSecret,
    timingSafeEqualText,
    entryCodeVersionTag,
    getEffectiveEntryCode,
    parseRequestCookies,
    getSessionVersion,
    bumpSessionVersion,
    createSignedSessionToken,
    verifySignedSessionToken,
    buildSessionCookieHeader,
    isRequestAuthenticated,
    isPrivateDockerBridgeIp,
    getClientIpForAuth,
    checkSetupRateLimit,
    checkAuthRateLimit,
    recordAuthFailure,
    getCorsHeaders,
    sendJson,
    readJsonBody,
  };
}
