import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {ensureReviews} from "../backend/common/strategy_review.mjs";
import {createCodexReports,ensureCodexReports} from "../backend/common/codex_reports.mjs";
import {dispatchMultiChannelNotification} from "../backend/common/notification_hub.mjs";

let now=Date.parse("2026-12-16T11:20:00+09:00");
const db=new Database(":memory:");
await ensureReviews(db);
// 기존 배포본과 같은 스키마에서 시작해 저장된 예약과 리포트를 보존하는지 확인한다.
db.exec(`CREATE TABLE codex_reports(id TEXT PRIMARY KEY, review_day TEXT NOT NULL,kind TEXT NOT NULL,
  question TEXT NOT NULL,started_ms BIGINT NOT NULL,finished_ms BIGINT,status TEXT NOT NULL,
  report TEXT,prompt TEXT,error TEXT,delivery TEXT,slot INTEGER UNIQUE,auto_day TEXT UNIQUE);
  INSERT INTO codex_reports(id,review_day,kind,question,started_ms,status,report)
    VALUES('old','2026-12-15','manual','',1,'done','legacy-codex-only');
  CREATE TABLE codex_schedule(id INTEGER PRIMARY KEY,enabled INTEGER NOT NULL,first_day TEXT NOT NULL);
  INSERT INTO codex_schedule VALUES(1,1,'2026-12-17');`);
await ensureCodexReports(db,now);
for(const day of ["2026-12-16","2026-12-17","2026-12-18"]) {
  db.prepare("INSERT INTO strategy_reviews VALUES(?,?,?,?)").run(day,day+" 09:00:00",
    JSON.stringify({healthy:true,rows:[],daily:{closed:3},private_key:"dont-send-me"}),"");
}
let inputs=[],notices=[],rejectRun=false,rejectAgy=true,hold;
const reports=createCodexReports({
  clock:()=>now,
  run:async(input,signal)=>{
    inputs.push(input);
    if(rejectRun) throw Error("must not leak CLI stderr");
    if(hold) await hold;
    assert.equal(signal.aborted,false);
    return {report:"답변 "+inputs.length,prompt:"수정안"};
  },
  agy:async(input,signal)=>{
    if(rejectAgy) throw Error("must not leak agy stderr");
    assert.equal(signal.aborted,false);
    return {report:"agy 대체 답변",prompt:"agy 수정안"};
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
const cliCalls=[],deliveries=[];
const split=createCodexReports({
  clock:()=>now,
  run:async input=>{cliCalls.push(input);return {report:"codex-only",prompt:"C"};},
  agy:async input=>{cliCalls.push(input);return {report:"agy-only",prompt:"A"};},
  notify:async(date,name)=>{deliveries.push(name);return {channels:{}};}
});
assert.equal((await split.list(db,"2026-12-15")).items[0].provider,"codex");
assert.equal((await split.list(db,"2026-12-15","antigravity")).items.length,0);
assert.equal((await split.list(db,day)).scheduledProvider,"codex");
await assert.rejects(split.start(db,day,"",false,null,"unknown"),/분석 도구/);
await assert.rejects(split.settings(db,true,"unknown"),/분석 도구/);
now+=20000;
await (await split.start(db,day,"",false,null,"antigravity")).task;
assert.doesNotMatch(cliCalls[0],/legacy-codex-only|답변 1/);
const a=(await split.list(db,day,"antigravity")).items[0];
assert.equal(a.report,"agy-only");
await assert.rejects(split.start(db,day,"test",false,item.id,"antigravity"),/먼저/);
await (await split.start(db,day,"이유",false,a.id,"antigravity")).task;
assert.match(cliCalls[1],/agy-only/);
await (await split.start(db,day)).task;
assert.doesNotMatch(cliCalls[2],/agy-only/);
for(const input of [inputs[1], ...cliCalls]) {
  const guide=input.slice(0,input.lastIndexOf("\n"));
  assert.match(guide,/친절한 해요체/);
  assert.match(guide,/전문 용어와 약어.*쉬운 말/);
  assert.match(guide,/매수 0건만으로 원인을 단정하지 않는다/);
  assert.match(guide,/prompt에는.*별도 승인/);
}
assert.deepEqual(deliveries,["Antigravity","Antigravity","Codex"]);
await split.settings(db,true,"antigravity");
now+=86400000;
const nextDay="2026-12-19";
db.prepare("INSERT INTO strategy_reviews VALUES(?,?,?,?)").run(nextDay,nextDay+" 09:00:00",JSON.stringify({healthy:true,rows:[],daily:{}}),"");
await (await split.start(db,nextDay)).task;
await split.scheduled(db);
for(let i=0;i<100 && (await split.list(db,nextDay)).busy;i++) await new Promise(r=>setTimeout(r,5));
await split.scheduled(db);
assert.equal((await split.list(db,nextDay,"antigravity")).items.length,1);
assert.equal((await split.list(db,nextDay,"antigravity")).items[0].kind,"auto");
assert.equal(deliveries.at(-1),"Antigravity");

// Codex 실패 시 Antigravity(agy) 자동 대체 분석 및 비대칭 폴백 검증
let fbCodexCalls=0,fbAgyCalls=0,fbFailAgy=false;
const fbNotices=[];
const fallbackReports=createCodexReports({
  clock:()=>now,
  run:async()=>{
    fbCodexCalls++;
    throw Error("codex down");
  },
  agy:async(input,signal)=>{
    fbAgyCalls++;
    if(fbFailAgy) throw Error("agy down stderr");
    assert.equal(signal.aborted,false);
    return {report:"agy 폴백 리포트",prompt:"agy 폴백 프롬프트"};
  },
  notify:async(date,name)=>{fbNotices.push({date,name});return {channels:{telegram:{sent:true}}};}
});
now+=20000;
await (await fallbackReports.start(db,nextDay,"",false,null,"codex")).task;
assert.equal(fbCodexCalls,1);
assert.equal(fbAgyCalls,1);
const fbItem=(await fallbackReports.list(db,nextDay,"codex")).items[0];
assert.equal(fbItem.status,"done");
assert.equal(fbItem.provider,"codex");
assert.equal(fbItem.report,"agy 폴백 리포트");
assert.equal(fbItem.delivery,"Antigravity 대체 · telegram 발송");
assert.deepEqual(fbNotices.at(-1),{date:nextDay,name:"Antigravity (Codex 대체)"});

// Antigravity 실패 시에는 Codex로 폴백하지 않는다
fbFailAgy=true;
now+=20000;
await (await fallbackReports.start(db,nextDay,"",false,null,"antigravity")).task;
assert.equal(fbCodexCalls,1);
assert.equal(fbAgyCalls,2);
const agyFailed=(await fallbackReports.list(db,nextDay,"antigravity")).items[0];
assert.equal(agyFailed.status,"failed");
assert.doesNotMatch(agyFailed.error,/stderr/);

// Codex 실패 + Antigravity 대체도 실패 시 명확한 오류 기록
now+=20000;
await (await fallbackReports.start(db,nextDay,"",false,null,"codex")).task;
assert.equal(fbCodexCalls,2);
assert.equal(fbAgyCalls,3);
const bothFailed=(await fallbackReports.list(db,nextDay,"codex")).items[0];
assert.equal(bothFailed.status,"failed");
assert.match(bothFailed.error,/Codex 실패 후 Antigravity 대체 분석도 실패/);
assert.doesNotMatch(bothFailed.error,/stderr/);

// 서버 종료(abort)로 중단된 경우에는 agy로 폴백하지 않는다
let abortAgyCalled=false,onAbortRunStart;
const abortRunStarted=new Promise(resolve=>{onAbortRunStart=resolve;});
const abortReports=createCodexReports({
  clock:()=>now,
  run:async(_input,signal)=>{
    onAbortRunStart();
    if(signal.aborted) throw Error("aborted");
    await new Promise((_,reject)=>{
      signal.addEventListener("abort",()=>reject(Error("aborted")),{once:true});
    });
  },
  agy:async()=>{abortAgyCalled=true;return {report:"should-not-run",prompt:"x"};},
  notify:async()=>({channels:{}})
});
now+=20000;
const runningAbort=await abortReports.start(db,nextDay,"",false,null,"codex");
await abortRunStarted;
abortReports.stop();
await runningAbort.task;
assert.equal(abortAgyCalled,false);
assert.equal((await abortReports.list(db,nextDay,"codex")).items[0].status,"failed");

db.close();
console.log("PASS Codex daily, followup, notifications, lock, privacy and recovery");
