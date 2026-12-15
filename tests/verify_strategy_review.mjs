import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {reviewDay,reviewHistory,runReview} from "../backend/common/strategy_review.mjs";
import {currentEntry,kst,registerEntry,strategyVersion} from "../backend/common/strategy_risk.mjs";
import {recordBlocked} from "../backend/common/blocked_signals.mjs";
import {publishScan,startLiveScan} from "../backend/common/operations_monitor.mjs";
import {dispatchMultiChannelNotification} from "../backend/common/notification_hub.mjs";

const dir=fs.mkdtempSync(path.join(os.tmpdir(),"coin-review-"));
Object.assign(process.env,{AUTOCOIN_LIBRARY_MODE:"1",AUTOCOIN_CONFIG_PATH:path.join(dir,"mock.json"),
  AUTOCOIN_ENV_PATH:path.join(dir,"empty"),AUTOCOIN_DB_PATH:path.join(dir,"review.db"),
  DB_MODE:"sqlite",PG_SYNC_ENABLED:"false"});
globalThis.fetch=async()=>{throw Error("No external calls in review tests");};
const {initializeDatabase,getDb}=await import("../backend/node_server.mjs");
await initializeDatabase();
const db=getDb();
const day=86400000;
const start=Date.parse("2026-12-15T09:00:00+09:00");
const realNow=Date.now;
let now=start;
Date.now=()=>now;
try {
  assert.equal(reviewDay(start-1),"2026-12-14");
  assert.equal(reviewDay(start),"2026-12-15");
  await db.exec("UPDATE bots SET is_selected_for_live=0,is_running=0; UPDATE bots SET is_selected_for_live=1,is_running=1 WHERE bot_id='bot_01'");
  const bot=await db.prepare("SELECT * FROM bots WHERE bot_id='bot_01'").get();
  const version=strategyVersion(bot);
  const market="KRW-BTC";
  const messages=[];
  const notify=async msg=>{messages.push(msg);return {channels:{telegram:{sent:true}}};};
  const event={bot_id:bot.bot_id,market,price:100,version,reason:"test"};
  await recordBlocked(db,event,start-1);
  await recordBlocked(db,event,start);
  await db.exec("UPDATE blocked_signals SET pct240=3");
  for(let i=0;i<=14;i++) {
    now=start+i*day;
    publishScan(db,{});
    startLiveScan(db,bot.bot_id,1);
    if(i===6 || i===13) {
      for(let n=0;n<20;n++) {
        const order=i+"-"+n;
        await registerEntry(db,{mode:"paper",bot,market,order});
        await db.prepare(`INSERT INTO paper_trades(bot_id,market,buy_order_uuid,buy_price,buy_volume,buy_amount,
          buy_date,sell_date,profit_krw,status) VALUES(?,?,?,100,'10',1000,?,?,100,'COMPLETED')`)
          .run(bot.bot_id,market,order,kst(now-60000),kst(now-1000));
      }
    }
    if(i===8) await db.prepare("INSERT INTO system_settings(key,value,updated_at) VALUES(?,?,?)")
      .run("phase4_deployed_at_ms",String(start+7*day),kst(now));
    await runReview(db,notify);
    await runReview(db,notify);
    const {record,dates}=await reviewHistory(db);
    assert.equal(dates.length,i+1);
    assert.equal(record.daily.blocked,i<2?1:0);
    assert.equal(record.daily.closed,i===6||i===13?20:0);
    if(i===3) assert.deepEqual(record.checks,["신호 수집 점검"]);
    if(i===7) assert.equal(record.rows[0].stage,4);
    if(i===14) assert.equal(record.rows[0].stage,5);
    assert.equal(messages.length,i<7?0:i<14?1:2);
  }
  assert.equal((await reviewHistory(db,"2026-12-15")).record.total,0);
  assert.equal((await reviewHistory(db,"2026-12-22")).record.delivery,"telegram 발송");
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM live_order_intents").get()).n,0);
  const muted=await dispatchMultiChannelNotification(db,{eventType:"STRATEGY_REVIEW",message:"test"},
    {settingsOverride:{notify_daily_report:false}});
  assert.equal(muted.skipped,true);
  const pushed=[];
  const delivered=await dispatchMultiChannelNotification(db,{eventType:"STRATEGY_REVIEW",message:"review-body"},
    {settingsOverride:{notify_daily_report:true,telegram_enabled:false,discord_enabled:false,webpush_enabled:true},
     webPushBroadcastFn:async p=>{pushed.push(p);return {success:true,count:1};}});
  assert.equal(delivered.webpush.sent,true);
  assert.equal(pushed[0].body,"review-body");
  // Non-bot_10 key-order invariance
  const reordered={...bot,config_json:JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(bot.config_json)).reverse()))};
  assert.equal(strategyVersion(reordered),version);
  assert.equal(currentEntry(reordered,{version,config_snapshot:JSON.stringify([bot.config_json,bot.stop_loss_pct,bot.take_profit_pct,bot.min_volume_krw])}),true);
  now=start+28*day;
  await runReview(db,notify);
  const final=(await reviewHistory(db)).record;
  assert.deepEqual(final.checks,["28일 종합 평가"]);
  assert.equal(final.healthy,false);
  assert.equal(messages.length,2);
  now+=30000;
  publishScan(db,{});
  startLiveScan(db,bot.bot_id,1);
  await runReview(db,notify);
  const retry=await reviewHistory(db);
  assert.equal(retry.record.healthy,true);
  assert.deepEqual(retry.record.checks,final.checks);
  assert.equal(retry.dates.length,16);
  assert.equal(messages.length,2);
  console.log("PASS daily KST cutoff, milestone reviews, version samples, delivery, history and no orders");
} finally {
  Date.now=realNow;
  await db.close();
  fs.rmSync(dir,{recursive:true,force:true});
}
