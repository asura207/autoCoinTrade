import { evaluateWeeklyStrategyChampions } from "./algo_lab_service.mjs";
import { blockedReport } from "./blocked_signals.mjs";
import { operationsReport } from "./operations_monitor.mjs";
import { kst, limits } from "./strategy_risk.mjs";

const day = 86400000;
export const milestones = [
  ["2026-12-18", "신호 수집 점검"],
  ["2026-12-22", "4단계 검토"],
  ["2026-12-29", "5단계 검토"],
  ["2027-01-12", "28일 종합 평가"],
];

export async function ensureReviews(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS strategy_reviews (
    review_day TEXT PRIMARY KEY, checked_at TEXT NOT NULL,
    report TEXT NOT NULL, delivery TEXT NOT NULL
  )`);
}

export async function reviewHistory(db,selected) {
  const dates = (await db.prepare("SELECT review_day FROM strategy_reviews ORDER BY review_day DESC").all()).map(r=>r.review_day);
  const row = dates.length && await db.prepare("SELECT * FROM strategy_reviews WHERE review_day=?").get(selected || dates[0]);
  const record = row ? {...JSON.parse(row.report),review_day:row.review_day,checked_at:row.checked_at,delivery:row.delivery} : null;
  return {milestones,dates,record};
}

// 점검 회차의 일별 건수는 지연 실행과 무관하게 전일 09시부터 당일 09시 직전까지 집계한다.
async function dailyCounts(db,date) {
  const end=Date.parse(date+"T00:00:00Z");
  const start=end-day;
  const {n}=await db.prepare("SELECT COUNT(*) AS n FROM blocked_signals WHERE at_ms>=? AND at_ms<?").get(start,end);
  const fills=await db.prepare(`SELECT
    (SELECT COUNT(*) FROM trades WHERE buy_date>=? AND buy_date<?) AS buys,
    (SELECT COUNT(*) FROM paper_trades WHERE sell_date>=? AND sell_date<? AND status='COMPLETED') AS closed`)
    .get(kst(start),kst(end),kst(start),kst(end));
  return {buys:Number(fills.buys),closed:Number(fills.closed),blocked:Number(n)};
}

// 09시 이전 재기동 시 직전 점검일을 보완한다. 누락된 과거 수익률을 소급 생성하지 않는다.
export function reviewDay(now) {
  return new Date(now).toISOString().slice(0,10); // 00:00 UTC = 09:00 KST
}

function strategies(bots) {
  return bots.flatMap(b => Object.entries(b.setups || {"-":b.sample}).map(([setup,s])=>({
    bot:b.bot_id, setup, version:s.version || b.version, count:s.count,
    pnl:s.pnl, pf:s.pf, gain:s.gain, mdd:s.version ? s.mdd : b.period_mdd_pct,
    eligible:b.live_eligible && !s.reasons?.length,
    reasons:[...b.hold_reasons,...(s.reasons||[])],
  })));
}

export function assess({date,now,periods,blocked,ops,previous,phase4At,history}) {
  const checks = milestones.filter(([d])=>d<=date && (!previous || previous.review_day<d)).map(([,name])=>name);
  const active = ops.bots.filter(b=>Number(b.is_selected_for_live)===1 && Number(b.is_running)===1);
  const fresh = at=>Number(at)>0 && now>=Number(at) && now-Number(at)<120000;
  const healthy = fresh(ops.at) && active.length>0 && active.every(b=>fresh(b.live?.at));
  const rows = periods[28].map(s=>{
    const match = r=>r.bot===s.bot && r.setup===s.setup && r.version===s.version;
    const short = periods[7].find(match);
    const medium = periods[14].find(match);
    const samples = blocked.totals.filter(r=>r.bot_id===s.bot && r.version===s.version &&
      (s.setup==="-" || r.setup===s.setup));
    const signals = samples.reduce((n,r)=>n+Number(r.signals),0);
    const observed = samples.reduce((n,r)=>n+Number(r.observed),0);
    const avg = observed ? samples.reduce((n,r)=>n+Number(r.pct240)*Number(r.observed),0)/observed : null;
    const days=history.filter(h=>h.healthy && h.rows.some(match)).length;
    const ready = days>=7 && date>=milestones[1][0] && healthy && s.eligible && s.count>=limits.minTrades && observed>0;
    // 4단계 배포 이력은 실제 승인·적용 시에만 기록한다. 검토 통과는 배포가 아니다.
    const stable = ready && days>=14 && date>=milestones[2][0] && phase4At>0 && now-phase4At>=7*day &&
      short?.pnl>0 && medium?.pnl>0 && s.pnl>0;
    return {...s,days,signals,observed,avg,pnl7:short?.pnl,pnl14:medium?.pnl,
      stage:stable ? 5 : ready && !phase4At ? 4 : null};
  });
  const candidates = rows.filter(r=>r.stage).map(r=>r.bot+(r.setup==="-"?"":"/"+r.setup)+" "+r.stage+"단계");
  const retry = previous?.delivery==="전송 실패" || previous?.delivery==="전송 중" || previous?.delivery?.startsWith("미전송");
  const newCandidates = rows.filter(r=>r.stage && (retry || !previous?.rows.some(p=>p.bot===r.bot &&
    p.setup===r.setup && p.version===r.version && p.stage===r.stage)));
  const total = rows.reduce((n,r)=>n+r.count,0);
  const observed = rows.reduce((n,r)=>n+r.observed,0);
  const advice = !healthy ? "실전 또는 가상 감시 상태 확인 필요" :
    candidates.length ? candidates.join(", ")+" 검토 가능 · 승인 필요" :
    date<milestones[1][0] ? "신호와 가상 청산 표본 수집 중" :
    !rows.some(r=>r.eligible) ? "성과 기준 통과 전략 없음 · 다음 점검에서 재평가" :
    !rows.some(r=>r.eligible && r.observed) ? "통과 전략의 차단 후 4시간 관측 대기" :
    !phase4At ? "현행 버전의 정상 점검 이력 수집 중" : "4단계 운영 이력과 기간별 수익성 추가 검증 필요";
  const phase5 = date<milestones[2][0] ? "12월 29일부터 검토" :
    !phase4At ? "4단계 승인 및 적용 대기" : rows.some(r=>r.stage===5) ? "검토 가능" : "안정성 확인 대기";
  return {checks,rows,total,observed,healthy,advice,phase5,alert:newCandidates.length>0};
}

export async function runReview(db,notify,now=Date.now()) {
  const date = reviewDay(now);
  if (date<"2026-12-15") return;
  const [latest,prior] = await db.prepare("SELECT * FROM strategy_reviews ORDER BY review_day DESC LIMIT 2").all();
  if (latest?.review_day>date) return;
  // 기동 시 첫 시세 수집이 늦어지면 10분간 정상 스캔을 기다린다. 완료된 정상 점검은 덮어쓰지 않는다.
  const retry = latest?.review_day===date;
  if (retry && (JSON.parse(latest.report).healthy ||
      now-Date.parse(latest.checked_at.replace(" ","T")+"+09:00")>600000)) return;
  const last=retry ? prior : latest;
  const periods = {};
  for (const evaluationDays of [7,14,28]) {
    periods[evaluationDays]=strategies((await evaluateWeeklyStrategyChampions(db,{evaluationDays})).bots);
  }
  const phase4 = await db.prepare("SELECT value FROM system_settings WHERE key='phase4_deployed_at_ms'").get();
  const history=(await db.prepare("SELECT report FROM strategy_reviews WHERE review_day>=? AND review_day<? ORDER BY review_day DESC")
    .all(reviewDay(now-28*day),date)).map(r=>JSON.parse(r.report));
  const report = assess({date,now,periods,history,blocked:await blockedReport(db,now),ops:await operationsReport(db,now),
    previous:last && {...JSON.parse(last.report),review_day:last.review_day,delivery:last.delivery},phase4At:Number(phase4?.value)||0});
  if (retry && !report.healthy) return;
  report.daily=await dailyCounts(db,date);
  const params=[kst(now),JSON.stringify(report),report.alert?"전송 중":"신규 충족 없음",date];
  const saved=retry
    ? await db.prepare("UPDATE strategy_reviews SET checked_at=?,report=?,delivery=? WHERE review_day=? AND report=?")
        .run(...params,latest.report)
    : await db.prepare(`INSERT INTO strategy_reviews(checked_at,report,delivery,review_day)
        VALUES(?,?,?,?) ON CONFLICT DO NOTHING`).run(...params);
  if (!saved.changes || !report.alert) return;
  let delivery="전송 실패";
  try {
    const result=await notify(date+" · "+report.advice+"\n실전 설정은 변경되지 않았습니다.");
    const sent=Object.entries(result.channels||{}).filter(([k,r])=>r.sent && (k!=="webpush" || r.count>0));
    delivery=sent.length ? sent.map(([k])=>k).join(", ")+" 발송" : result.skipped ? "리포트 수신 해제" : "미전송 · 채널 확인 필요";
  } catch { console.warn("[StrategyReview] Notification failed"); }
  await db.prepare("UPDATE strategy_reviews SET delivery=? WHERE review_day=?").run(delivery,date);
}
