// 분석 원문과 인증 정보는 저장하지 않는다. 시각은 UTC 밀리초로 저장한다.
const DAY = 86400000;
export const laneTTL = {flash:90*60000, pro:180*60000};
function epoch(value) {
  if (value instanceof Date) return value.getTime();
  const s=String(value || "").trim().replace(" ","T");
  return Date.parse(/(Z|[+-]\d{2}:\d{2})$/.test(s) ? s : s+"+09:00");
}
const label = value => String(value || "unknown").replace(/[^a-zA-Z0-9._:/-]/g,"").slice(0,96);
const snapshots = new WeakMap();
const liveScans = new WeakMap();
export function startLiveScan(db,bot,universe) {
  if (!liveScans.has(db)) liveScans.set(db,new Map());
  const row={at:Date.now(),universe,aiBlocked:0,signals:0,evaluated:0,orders:0,filled:0};
  liveScans.get(db).set(bot,row);
  return row;
}

export async function ensureMonitor(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS ai_requests (
      at_ms BIGINT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
      latency_ms INTEGER NOT NULL, status INTEGER NOT NULL, retry_ms BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ai_requests_time ON ai_requests(at_ms);
    CREATE TABLE IF NOT EXISTS ai_verdicts (
      at_ms BIGINT NOT NULL, lane TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
      fallback INTEGER NOT NULL, regime TEXT, action TEXT, multiplier DOUBLE PRECISION,
      blocks TEXT, final_action TEXT
    );
    CREATE INDEX IF NOT EXISTS ai_verdicts_time ON ai_verdicts(at_ms);
    CREATE TABLE IF NOT EXISTS paper_ai_weights (
      order_uuid TEXT PRIMARY KEY, weight DOUBLE PRECISION NOT NULL, reason TEXT NOT NULL,
      decision_at TEXT NOT NULL
    );
  `);
}

export function retryDeadline(response, wait, now=Date.now()) {
  const raw = response?.headers?.get?.("retry-after")?.trim();
  const until = raw && /^\d+$/.test(raw) ? now+Number(raw)*1000 : Date.parse(raw);
  return Math.max(now+wait, Number.isFinite(until) ? until : 0);
}

export async function recordRequest(db,provider,model,start,status,retry=0) {
  const now=Date.now();
  await db.prepare("INSERT INTO ai_requests VALUES (?,?,?,?,?,?)")
    .run(now,provider,label(model),Math.max(0,now-start),status,retry);
  await db.prepare("DELETE FROM ai_requests WHERE at_ms<?").run(now-30*DAY);
}

export async function recordVerdict(db,lane,provider,model,fallback,decision,final,now=Date.now()) {
  const blocks=Object.keys(decision.bot_overrides || {}).filter(k=>/^bot_\d+$/.test(k) && decision.bot_overrides[k]==="BLOCK");
  await db.prepare("INSERT INTO ai_verdicts VALUES (?,?,?,?,?,?,?,?,?,?)").run(
    now,lane,label(provider),label(model),Number(Boolean(fallback)),decision.market_regime,
    decision.recommended_action,decision.position_size_multiplier,blocks.join(", "),final.recommended_action);
  await db.prepare("DELETE FROM ai_verdicts WHERE at_ms<?").run(now-30*DAY);
}

// 마지막 합성 시 참여한 판단 중 하나라도 만료되면 다음 합성까지 신규 매수만 보류한다.
export async function readPolicy(db,now=Date.now()) {
  const row=await db.prepare("SELECT * FROM market_regime_filter WHERE id=1").get();
  const states=await db.prepare("SELECT key,updated_at,value FROM system_settings WHERE key IN ('dual_ai_flash_state_json','dual_ai_pro_state_json')").all();
  const updated=epoch(row?.updated_at);
  const lanes=states.map(s=>{
    const lane=s.key.includes("flash")?"flash":"pro";
    const at=epoch(s.updated_at);
    let state;
    try { state=JSON.parse(s.value); } catch {}
    const expires=at+laneTTL[lane];
    return {lane,at,expires,model:label(state?.model),provider:label(state?.provider),
      active:Boolean(state?.bot_overrides && at<=updated && expires>updated)};
  });
  const active=lanes.filter(l=>l.active);
  const expires=active.length ? Math.min(...active.map(l=>l.expires)) : null;
  const valid=Boolean(expires && updated<=now && now<expires && !lanes.some(l=>!Number.isFinite(l.at) || l.at>updated || (!l.active && l.expires>updated)));
  return {row,valid,expires,lanes};
}

export function paperWeight(policy,bot,market) {
  if (!policy?.valid) return {weight:null,reason:"유효 판단 없음"};
  const r=policy.row;
  let switches,blacklist;
  try {
    switches=JSON.parse(r.final_bot_overrides_json || r.bot_overrides_json || "{}");
    blacklist=JSON.parse(r.blacklist_tickers_json || "[]");
    if (!switches || !Array.isArray(blacklist)) throw Error();
  } catch { return {weight:null,reason:"판단 형식 오류"}; }
  const mult=Number(r.final_position_multiplier ?? r.position_size_multiplier);
  if (Number(r.final_risk_alert ?? r.risk_alert) || ["HALT_NEW_BUYS","EMERGENCY_CLOSE_ALL"].includes(r.recommended_action) || mult<=0)
    return {weight:0,reason:"전체 매수 제한"};
  if (switches[bot]==="BLOCK") return {weight:0,reason:"봇 제한"};
  if (blacklist.includes(market)) return {weight:0,reason:"종목 제한"};
  if (!Number.isFinite(mult)) return {weight:null,reason:"배수 확인 불가"};
  return {weight:Math.min(1,mult),reason:mult<1?"비중 축소":"허용"};
}

export function publishScan(db,rows) {
  snapshots.set(db,{at:Date.now(),rows});
}

export async function operationsReport(db,now=Date.now()) {
  const policy=await readPolicy(db,now);
  const requests=await db.prepare(`SELECT provider,model,COUNT(*) AS calls,
    SUM(CASE WHEN status BETWEEN 200 AND 299 THEN 1 ELSE 0 END) AS success,
    SUM(CASE WHEN status=429 THEN 1 ELSE 0 END) AS quota,
    SUM(CASE WHEN status=503 THEN 1 ELSE 0 END) AS unavailable,
    AVG(latency_ms) AS latency, MAX(retry_ms) AS retry
    FROM ai_requests WHERE at_ms>=? GROUP BY provider,model ORDER BY provider,model`).all(now-7*DAY);
  const history=await db.prepare("SELECT * FROM ai_verdicts ORDER BY at_ms DESC LIMIT 100").all();
  const next={};
  for (const v of history) {
    v.at_ms=Number(v.at_ms);
    v.duration=Math.max(0,Math.min(next[v.lane]??now,v.at_ms+laneTTL[v.lane])-v.at_ms);
    next[v.lane]=v.at_ms;
  }
  const comparison=await db.prepare(`SELECT t.bot_id,COUNT(*) AS trades,
    SUM(CASE WHEN w.weight=0 THEN 1 ELSE 0 END) AS blocked,
    SUM(t.profit_krw) AS original, SUM(t.profit_krw*w.weight) AS weighted
    FROM paper_ai_weights w JOIN paper_trades t ON t.buy_order_uuid=w.order_uuid
    WHERE t.status='COMPLETED' AND t.sell_date>=? GROUP BY t.bot_id ORDER BY t.bot_id`)
    .all(new Date(now-28*DAY+9*3600000).toISOString().slice(0,19).replace("T"," "));
  const bots=await db.prepare("SELECT bot_id,paper_is_running,is_running,is_selected_for_live,last_status_msg FROM bots ORDER BY bot_id").all();
  const scan=snapshots.get(db);
  return {valid:policy.valid,expires:policy.expires,lanes:policy.lanes,requests,history,comparison,
    at:scan?.at, bots:bots.map(b=>({...b,...scan?.rows[b.bot_id],live:liveScans.get(db)?.get(b.bot_id)}))};
}
