import {randomUUID} from "node:crypto";
import {analysisInput,runCodex} from "./codex_review_runner.mjs";
import {reviewDay,reviewHistory} from "./strategy_review.mjs";
import {kst} from "./strategy_risk.mjs";

const dayMs=86400000;
const limit=10;
const sensitive=/-----BEGIN .*PRIVATE KEY|(?:sk-|ghp_|github_pat_)[\w-]{12,}|(?:api[_ -]?key|secret|token|password|access[_ -]?key|입장\s*코드)\s*[:=]\s*\S+|bearer\s+\S{10,}|[A-Za-z0-9_-]{32,}/i;
function fail(status,message) {
  throw Object.assign(new Error(message),{publicStatus:status});
}

export async function ensureCodexReports(db,now=Date.now()) {
  await db.exec(`CREATE TABLE IF NOT EXISTS codex_reports (
    id TEXT PRIMARY KEY, review_day TEXT NOT NULL, kind TEXT NOT NULL, question TEXT NOT NULL,
    started_ms BIGINT NOT NULL, finished_ms BIGINT, status TEXT NOT NULL, report TEXT, prompt TEXT,
    error TEXT, delivery TEXT, slot INTEGER UNIQUE, auto_day TEXT UNIQUE
  );
  CREATE INDEX IF NOT EXISTS idx_codex_day ON codex_reports(review_day,started_ms);
  CREATE TABLE IF NOT EXISTS codex_schedule(id INTEGER PRIMARY KEY,enabled INTEGER NOT NULL,first_day TEXT NOT NULL);`);
  await db.prepare("INSERT INTO codex_schedule(id,enabled,first_day) VALUES(1,1,?) ON CONFLICT DO NOTHING")
    .run(reviewDay(now+dayMs));
  await db.prepare("UPDATE codex_reports SET status='failed',slot=NULL,error=?,finished_ms=? WHERE slot=1")
    .run("서버 재기동으로 분석이 중단되었습니다. 다시 요청해 주세요.",now);
}

export function createCodexReports({run=runCodex,notify,clock=Date.now}={}) {
  let active=null;
  const setting=db=>db.prepare("SELECT enabled,first_day FROM codex_schedule WHERE id=1").get();
  async function settings(db,enabled) {
    if(typeof enabled!=="boolean") fail(400,"예약 설정을 확인해 주세요.");
    await db.prepare("UPDATE codex_schedule SET enabled=?,first_day=? WHERE id=1")
      .run(enabled?1:0,reviewDay(clock()+dayMs));
  }
  async function list(db,date) {
    const config=await setting(db);
    const items=await db.prepare(`SELECT id,kind,question,started_ms,finished_ms,status,report,prompt,error,delivery
      FROM codex_reports WHERE review_day=? ORDER BY started_ms DESC LIMIT 30`).all(date);
    const busy=await db.prepare("SELECT review_day FROM codex_reports WHERE slot=1").get();
    const used=await db.prepare("SELECT COUNT(*) n FROM codex_reports WHERE kind!='auto' AND started_ms>=?")
      .get(Date.parse(kst(clock()).slice(0,10)+"T00:00:00+09:00"));
    return {items,busy:busy?.review_day,enabled:Number(config.enabled)===1,firstDay:config.first_day,
      remaining:Math.max(0,limit-Number(used.n)),limit};
  }
  async function execute(db,id,record,question,signal,parent) {
    try {
      const previous=await db.prepare(`SELECT review_day,question,report FROM codex_reports
        WHERE status='done' AND review_day<=? ORDER BY review_day DESC,started_ms DESC LIMIT 3`).all(record.review_day);
      const prev=await db.prepare("SELECT review_day,report FROM strategy_reviews WHERE review_day<? ORDER BY review_day DESC LIMIT 1").get(record.review_day);
      const context={selectedAnswer:parent && {question:parent.question,report:parent.report},reports:previous.map(r=>({...r,report:r.report.slice(0,3000)})),
        priorDay:prev && {date:prev.review_day,daily:JSON.parse(prev.report).daily,rows:JSON.parse(prev.report).rows}};
      const input=await analysisInput(record,context,question);
      const result=await run(input,signal);
      if(signal.aborted) throw Error("aborted");
      await db.prepare(`UPDATE codex_reports SET status='done',slot=NULL,report=?,prompt=?,finished_ms=?,delivery=?
        WHERE id=? AND slot=1`).run(result.report,result.prompt,clock(),"알림 처리 중",id);
    } catch(err) {
      const reason=err.code==="ENOENT" ? "Codex CLI 설치와 분석 자료 경로를 확인해 주세요." :
        err.message==="timeout" ? "5분 제한 시간을 초과했습니다." :
        signal.aborted ? "서버 종료로 중단됐습니다." : "분석 실패 · Codex 로그인과 사용 한도, 서버 연결을 확인해 주세요.";
      await db.prepare("UPDATE codex_reports SET status='failed',slot=NULL,error=?,finished_ms=? WHERE id=? AND slot=1")
        .run(reason,clock(),id);
      return;
    }
    let delivery="알림 미전송";
    try {
      const result=await notify(record.review_day);
      const channels=Object.entries(result.channels||{}).filter(([key,r])=>r.sent && (key!=="webpush" || r.count>0));
      if (channels.length) delivery=channels.map(([key])=>key).join(", ")+" 발송";
      else if(result.skipped) delivery="리포트 알림 꺼짐";
    } catch { /* 알림 실패와 분석 결과를 분리한다. */ }
    await db.prepare("UPDATE codex_reports SET delivery=? WHERE id=?").run(delivery,id);
  }
  async function start(db,date,question="",auto=false,parentId=null) {
    if(typeof date!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      typeof question!=="string" || question.length>1000 || sensitive.test(question))
      fail(400,"날짜와 질문을 확인하세요. 인증정보는 입력할 수 없습니다.");
    question=question.trim();
    if(active) fail(409,"이미 분석 중입니다.");
    const {record}=await reviewHistory(db,date);
    if(!record) fail(404,"해당 날짜의 점검 결과가 없습니다.");
    const state=await list(db,date);
    if(!auto && !state.remaining) fail(429,"오늘의 수동 요청 한도에 도달했습니다.");
    const parent=question ? state.items.find(r=>r.status==="done" && (!parentId || r.id===parentId)) : null;
    if(question && !parent) fail(400,"먼저 분석을 완료해 주세요.");
    const now=clock();
    if(!auto && state.items.some(r=>r.question===question && now-Number(r.started_ms)<15000))
      fail(429,"같은 요청은 15초 후 다시 시도해 주세요.");
    const id=randomUUID();
    const kind=auto?"auto":question?"question":"manual";
    const saved=await db.prepare(`INSERT INTO codex_reports(id,review_day,kind,question,started_ms,status,slot,auto_day)
      VALUES(?,?,?,?,?,'running',1,?) ON CONFLICT DO NOTHING`).run(id,date,kind,question,now,auto?date:null);
    if(!saved.changes) fail(409,"이미 진행 중이거나 처리된 요청입니다.");
    const control=new AbortController();
    active=control;
    const task=execute(db,id,record,question,control.signal,parent)
      .catch(async()=>{
        console.warn("[Codex] 리포트 저장 실패");
        await db.prepare("UPDATE codex_reports SET status='failed',slot=NULL,error=?,finished_ms=? WHERE id=? AND slot=1")
          .run("리포트 저장 실패",clock(),id).catch(()=>{});
      })
      .finally(()=>{if(active===control) active=null;});
    return {id,task};
  }
  async function scheduled(db) {
    const now=clock(),date=reviewDay(now);
    const config=await setting(db);
    if(!config.enabled || config.first_day>date || active || kst(now).slice(0,10)!==date) return;
    if(await db.prepare("SELECT id FROM codex_reports WHERE review_day=? AND (kind='auto' OR status IN ('running','done')) LIMIT 1").get(date)) return;
    const row=await db.prepare("SELECT checked_at,report FROM strategy_reviews WHERE review_day=?").get(date);
    if(!row || (!JSON.parse(row.report).healthy && now-Date.parse(row.checked_at.replace(" ","T")+"+09:00")<600000)) return;
    await start(db,date,"",true);
  }
  return {list,start,settings,scheduled,stop:()=>active?.abort()};
}
