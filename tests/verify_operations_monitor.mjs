import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {createDualAiService} from "../backend/common/dual_ai_service.mjs";
import {ensureMonitor, readPolicy, paperWeight, recordVerdict, operationsReport,
  publishScan, startLiveScan, retryDeadline} from "../backend/common/operations_monitor.mjs";
import {kst} from "../backend/common/strategy_risk.mjs";

const db=new Database(":memory:");
await ensureMonitor(db);
db.exec(`CREATE TABLE system_settings(key TEXT PRIMARY KEY, updated_at TEXT, value TEXT);
  CREATE TABLE market_regime_filter(id INTEGER,updated_at TEXT,final_position_multiplier REAL,
    final_bot_overrides_json TEXT,blacklist_tickers_json TEXT);
  CREATE TABLE bots(bot_id TEXT,paper_is_running INTEGER,is_running INTEGER,is_selected_for_live INTEGER,last_status_msg TEXT);
  CREATE TABLE paper_trades(bot_id TEXT,buy_order_uuid TEXT,profit_krw INTEGER,status TEXT,sell_date TEXT);
  INSERT INTO bots VALUES ('bot_01',1,1,1,'active');`);
const now=Math.floor(Date.now()/1000)*1000;
const stamp=kst(now);
const add=db.prepare("INSERT INTO system_settings VALUES(?,?,?)");
add.run("dual_ai_flash_state_json",stamp,'{"bot_overrides":{},"provider":"ollama"}');
add.run("dual_ai_pro_state_json",stamp,'{"bot_overrides":{},"provider":"gemini"}');
db.prepare("INSERT INTO market_regime_filter VALUES (1,?,0.5,?,?)").run(stamp,'{"bot_02":"BLOCK"}','["KRW-XRP"]');
const policy=await readPolicy(db,now);
assert.equal(policy.valid,true);
assert.equal((await readPolicy(db,now+90*60000)).valid,false);
assert.equal(paperWeight(policy,"bot_01","KRW-XRP").weight,0);
assert.equal(paperWeight(policy,"bot_02","KRW-ETH").weight,0);
assert.equal(paperWeight(policy,"bot_01","KRW-ETH").weight,0.5);
assert.equal(paperWeight(null,"bot_01","KRW-ETH").weight,null);
const service=()=>createDualAiService({getDb:()=>db,normalizeLlmRegimeDecision:x=>x,DEFAULT_OLLAMA_TIMEOUT_MS:5000});
const opts={apiKey:"test",candidateModels:["busy","quota"],prompt:"test",backoffDelaysMs:[]};
let calls=0;
globalThis.fetch=async url=>{
  calls++;
  return new Response("mock",{status:url.includes("busy")?503:429,headers:{"Retry-After":"3600"}});
};
const result=await service().callGeminiGenerateWithBackoff(opts);
assert.equal(result.allQuota429,false);
assert.equal(result.quota429Count,1);
assert.equal(calls,2);
assert.equal((await service().callGeminiStreamWithBackoff(opts)).allQuota429,false);
assert.equal((await service().callGeminiStreamWithBackoff({...opts,candidateModels:["quota"]})).allQuota429,true);
assert.equal(calls,2);
assert.ok(db.prepare("SELECT MIN(retry_ms) AS t FROM ai_requests").get().t>=now+3600000);
assert.equal(retryDeadline(new Response("",{headers:{"Retry-After":new Date(now+60000).toUTCString()}}),1000,now),now+60000);
globalThis.fetch=async()=>Response.json({message:{content:"bad"}});
await assert.rejects(service().callLocalOllamaCoinNewsAnalyzer());
globalThis.fetch=async()=>Response.json({message:{content:'{"market_regime":"BULL"}'}});
await service().callLocalOllamaCoinNewsAnalyzer();
const decision={market_regime:"BEAR",recommended_action:"REDUCE_SIZE",position_size_multiplier:0.5,bot_overrides:{bot_02:"BLOCK"}};
await recordVerdict(db,"flash","fallback","mechanical",true,decision,decision,now-300000);
await recordVerdict(db,"pro","gemini","pro",false,decision,decision,now-250000);
await recordVerdict(db,"flash","ollama","local",false,decision,decision,now-120000);
for (const [id,pnl,weight] of [["a",-120,0],["b",300,0.5]]) {
  db.prepare("INSERT INTO paper_trades VALUES ('bot_01',?,?,'COMPLETED',?)").run(id,pnl,stamp);
  db.prepare("INSERT INTO paper_ai_weights VALUES (?,?,?,?)").run(id,weight,"test",stamp);
}
publishScan(db,{bot_01:{signals:2,aiBlocked:1,technical:4}});
startLiveScan(db,"bot_01",14).aiBlocked=14;
const report=await operationsReport(db,now);
assert.equal(report.requests.find(r=>r.provider==="ollama").success,1);
assert.equal(report.history.at(-1).duration,180000);
assert.equal(report.history.at(-1).blocks,"bot_02");
assert.equal(report.comparison[0].original,180);
assert.equal(report.comparison[0].weighted,150);
assert.equal(report.bots[0].live.aiBlocked,14);
assert.equal(report.bots[0].signals,2);
// Replay a timeout followed by an overloaded model, then restart the service.
const attempts = [];
globalThis.fetch = async url => {
  const model = url.match(/models\/([^:]+)/)[1];
  attempts.push(model);
  if (model === "slow") throw new DOMException("timeout", "AbortError");
  if (model === "overloaded") return new Response("busy", {status: 503});
  return Response.json({ candidates: [{content: {parts: [{text: "recovered"}]}}] });
};
const recovery = {...opts, candidateModels: ["slow", "overloaded", "backup"]};
for (let i = 0; i < 2; i++) {
  const response = await service().callGeminiGenerateWithBackoff(recovery);
  assert.equal(response.chosenModel, "backup");
  assert.equal(response.analysisText, "recovered");
  assert.equal(response.allQuota429, false);
}
assert.deepEqual(attempts, ["slow", "overloaded", "backup", "backup"]);
// Simulate 31 days of alternating outages and recovery at 30-minute intervals.
const step = 30 * 60000;
for (let i = 1; i <= 31 * 48; i++) {
  const outage = i % 4 < 2;
  await recordVerdict(db, "flash", outage ? "fallback" : "ollama",
    outage ? "mechanical" : "local", outage, decision, decision, now + i * step);
}
const retained = db.prepare("SELECT COUNT(*) n, MIN(at_ms) oldest, SUM(fallback) outages FROM ai_verdicts").get();
assert.deepEqual(retained, {n: 1441, oldest: now + 48 * step, outages: 721});
assert.equal((await readPolicy(db, now + 31 * 48 * step)).valid, false);
db.close();
console.log("PASS AI cooldown restoration, TTL, fallback duration, scan counts and matched P&L");
