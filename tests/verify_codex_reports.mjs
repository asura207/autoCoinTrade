import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {ensureReviews} from "../backend/common/strategy_review.mjs";
import {createCodexReports,ensureCodexReports} from "../backend/common/codex_reports.mjs";
import {dispatchMultiChannelNotification} from "../backend/common/notification_hub.mjs";

let now=Date.parse("2026-12-16T11:20:00+09:00");
const db=new Database(":memory:");
await ensureReviews(db);
await ensureCodexReports(db,now);
for(const day of ["2026-12-16","2026-12-17","2026-12-18"]) {
  db.prepare("INSERT INTO strategy_reviews VALUES(?,?,?,?)").run(day,day+" 09:00:00",
    JSON.stringify({healthy:true,rows:[],daily:{closed:3},private_key:"dont-send-me"}),"");
}
let inputs=[],notices=[],rejectRun=false,hold;
const reports=createCodexReports({
  clock:()=>now,
  run:async(input,signal)=>{
    inputs.push(input);
    if(rejectRun) throw Error("must not leak CLI stderr");
    if(hold) await hold;
    assert.equal(signal.aborted,false);
    return {report:"답변 "+inputs.length,prompt:"수정안"};
  },
  notify:async date=>{notices.push(date);return {channels:{telegram:{sent:true}}};}
});
const day="2026-12-16";
await reports.scheduled(db);
assert.equal(inputs.length,0);
await assert.rejects(reports.start(db,"2026-12-01"),/없습니다/);
await assert.rejects(reports.start(db,day,"질문"),/먼저/);
await assert.rejects(reports.start(db,day,"api_key=example"),/인증정보/);
let unblock;
hold=new Promise(resolve=>{unblock=resolve;});
const first=await reports.start(db,day);
assert.equal((await reports.list(db,day)).busy,day);
await assert.rejects(reports.start(db,day),/분석 중/);
unblock();
await first.task;
const item=(await reports.list(db,day)).items[0];
assert.equal(item.status,"done");
assert.equal(item.delivery,"telegram 발송");
assert.doesNotMatch(inputs[0],/dont-send-me/);
assert.match(inputs[0],/fix.md/);
await assert.rejects(reports.start(db,day),/15초/);
now+=20000;
await (await reports.start(db,day,"근거는?",false,item.id)).task;
assert.match(inputs[1],/selectedAnswer.*답변 1/);
assert.match(inputs[1],/근거는/);
assert.equal((await reports.list(db,day)).remaining,8);
await reports.settings(db,false);
now=Date.parse("2026-12-17T09:01:00+09:00");
await reports.scheduled(db);
assert.equal(inputs.length,2);
await reports.settings(db,true);
now=Date.parse("2026-12-18T08:59:59+09:00");
await reports.scheduled(db);
assert.equal(inputs.length,2);
now+=1000;
await reports.scheduled(db);
for(let i=0;i<100 && (await reports.list(db,day)).busy;i++) await new Promise(r=>setTimeout(r,5));
await reports.scheduled(db);
assert.equal(inputs.length,3);
assert.equal(notices.length,3);
assert.match(inputs[2],/2026-12-17/);
assert.equal((await reports.list(db,"2026-12-18")).items[0].kind,"auto");
rejectRun=true;
await (await reports.start(db,day)).task;
const failed=(await reports.list(db,day)).items[0];
assert.equal(failed.status,"failed");
assert.doesNotMatch(failed.error,/stderr/);
assert.equal(notices.length,3);
db.prepare("UPDATE codex_reports SET status='running',slot=1 WHERE id=?").run(failed.id);
await ensureCodexReports(db,now);
assert.equal((await reports.list(db,day)).items[0].status,"failed");
const muted=await dispatchMultiChannelNotification(db,{eventType:"CODEX_REPORT",text:"완료"},
  {settingsOverride:{notify_daily_report:false}});
assert.equal(muted.skipped,true);
db.close();
console.log("PASS Codex daily, followup, notifications, lock, privacy and recovery");
