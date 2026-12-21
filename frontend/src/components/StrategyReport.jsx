import React, {useEffect, useState} from "react";

const num = v => v==null ? "—" : Number(v).toLocaleString("ko-KR",{maximumFractionDigits:2});
const pf = s => s.pf==null && s.gain ? "∞" : num(s.pf);
function SetupReview({bot,limits,start,end}) {
  if (!bot?.setups) return null;
  return <section style={{marginTop:20}}>
    <strong>잭 켈로그 · 돌파와 반등 실전 심사</strong>
    <p style={{fontSize:13}}>한국 시간 {start} ~ {end} · 현행 전략과 설정이 일치하는 모의거래만 집계합니다.
      분할 매수분은 각각 청산 시 1건으로 셉니다. 실전 허용 여부를 바꿔도 표본은 유지됩니다.</p>
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,300px),1fr))",gap:12}}>
      {Object.entries(bot.setups).map(([key,s])=>{
        const pass=s.passed && bot.live_eligible;
        const color=pass?"#99f6e4":"#fde68a";
        return <article key={key} style={{border:"1px solid #334155",borderRadius:10,padding:14}}>
          <strong>Setup {key} · {key==="A"?"추세 돌파":"과매도 반등"}</strong>
          <span style={{marginLeft:12,color}}>{pass?"성과 통과":"보류"}</span>
          <p>청산 {s.count} / {limits.minTrades}건 · {s.remaining?s.remaining+"건 더 필요":"표본 충족"}</p>
          <div style={{fontSize:13,lineHeight:1.8}}>
            <div>수익률 {num(s.ret)}% · PF {pf(s)} · 최대 낙폭 {num(s.mdd)}%</div>
            <div>점수 {num(s.score)} · 승률 {num(s.win_pct)}% · 건당 {num(s.expectancy)}원</div>
            <div>실현 {num(s.pnl)}원 · 평가 {num(s.unrealized_krw)}원</div>
            <div style={{color}}>{s.reasons.join(" · ") || (pass?"전략 성과 기준 충족":bot.hold_reasons.join(" · "))}</div>
            <div>최근 청산 {s.last_exit||"없음"}<br/>{s.version}</div>
          </div>
        </article>;
      })}
    </div>
    <p style={{fontSize:13}}>수익률은 실현손익과 보유분 예상 청산손익을 합산합니다. PF와 건당 손익은 비용을 반영한 청산 내역 기준입니다.
      {bot.ranked_setup && " 선출 점수는 Setup "+bot.ranked_setup+" 기준입니다."}
      {" "}성과 통과 후에도 시장 상황과 주문 제한을 별도로 확인합니다.</p>
  </section>;
}

function Rows({title,fields,rows}) {
  return <section style={{overflowX:"auto",marginTop:18}}>
    <strong>{title}</strong>
    {!rows.length ? <p>관측 기록이 없습니다.</p> :
      <table style={{width:"100%",marginTop:8,fontSize:13}}>
        <thead><tr>{fields.map(f=><th key={f}>{f}</th>)}</tr></thead>
        <tbody>{rows.map((row,i)=><tr key={i}>{row.map((v,j)=>
          <td key={j} style={{whiteSpace:"nowrap",padding:"7px 10px",borderBottom:"1px solid #334155"}}>{v ?? "—"}</td>)}</tr>)}</tbody>
      </table>}
  </section>;
}
const stamp = ms => Number(ms)>0 ? new Date(Number(ms)).toLocaleString("ko-KR",{
  timeZone:"Asia/Seoul", month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false
}) : "—";

function Operations({ops,bots}){
  if (!ops) return null;
  const fresh=ops.valid && ops.expires>Date.now();
  const scanAge=ops.at ? Date.now()-ops.at : Infinity;
  const live=ops.bots.filter(b=>b.is_selected_for_live || b.live);
  const total = ops.comparison.reduce((a,b)=>a+Number(b.weighted)-Number(b.original),0);
  const card={margin:"12px 0",padding:14,background:"#101b2c",border:"1px solid #334155",borderRadius:10};
  return <details style={card}>
    <summary style={{cursor:"pointer",color:fresh?"#99f6e4":"#fde68a"}}>
      매매 진단 · AI {fresh?"유효 "+stamp(ops.expires)+" KST까지":"신규 매수 보류 · 판단 갱신 필요"}
      {" · "}가상 감시 {ops.bots.filter(b=>b.paper_is_running).length}개 봇
    </summary>
    <p>최근 가상 평가 {stamp(ops.at)} KST {scanAge>120000 && " · 최신 평가 대기 중"}</p>
    <Rows title="가상 거래 · 최근 평가 한 회" fields={["봇","감시","거래대금·시세 통과","평가","기술 보류","매수 신호","AI 차단 예상","주문 시도","체결","최근 신호","상태"]}
      rows={ops.bots.map(b=>[b.bot_id,b.universe,b.candidates,b.evaluated,b.technical,b.signals,
        fresh?b.aiBlocked:"—",b.orders,b.filled,b.latest,b.paper_is_running?b.status||"평가 대기":"중지"])}/>
    <p>보유 한도와 쿨다운을 확인한 뒤 신호를 평가합니다. 가상 주문에는 AI 차단을 적용하지 않습니다.</p>
    <Rows title="실전 거래 · 봇별 마지막 평가" fields={["봇","시각 KST","감시","AI 제한 종목","평가","기술 보류","매수 신호","차단","주문 시도","체결","상태"]}
      rows={live.map(b=>{
        const r=b.live;
        const eligible=bots.find(x=>x.bot_id===b.bot_id)?.live_eligible;
        return [b.bot_id,stamp(r?.at),r?.universe,r?.aiBlocked,r?.evaluated,r?r.evaluated-r.signals:null,r?.signals,r?.blocked,r?.orders,r?.filled,
          !b.is_selected_for_live?"선출 해제":!b.is_running?"중지":!eligible?"성과 기준 미달":!fresh?"판단 갱신 대기":b.last_status_msg];
      })}/>
    <Rows title="AI 판단 유효기간" fields={["구분","공급자","모델","갱신 KST","만료 KST","상태"]}
      rows={ops.lanes.map(l=>[l.lane,l.provider,l.model,stamp(l.at),stamp(l.expires),l.active && l.expires>Date.now()?"유효":"만료 또는 제외"])}/>
    <Rows title="최근 7일 공급자 응답" fields={["공급자","모델","호출","성공률 %","평균 초","429","503","재시도 가능 KST"]}
      rows={ops.requests.map(r=>[r.provider,r.model,r.calls,num(100*r.success/r.calls),num(r.latency/1000),r.quota,r.unavailable,r.retry>Date.now()?stamp(r.retry):"—"])}/>
    <p>Ollama는 판단 데이터 검증 완료, Gemini는 HTTP 응답 수신을 기준으로 측정합니다. 재시도도 호출 수에 포함됩니다.</p>
    <Rows title="최근 28일 가상 손익과 AI 적용 추정치" fields={["봇","청산","차단 예상","기존 원","적용 추정 원","차이 원"]}
      rows={ops.comparison.map(r=>[r.bot_id,r.trades,r.blocked,num(r.original),num(r.weighted),num(r.weighted-r.original)])}/>
    <p>{ops.comparison.length>0 && "합산 차이 "+num(total)+"원 · "}도입 후 유효한 판단이 있던 매수만 비교합니다. 차단 거래는 0원, 나머지는 당시 비중 배수를 실현손익에 곱합니다. 대체 거래와 잔고 변화는 반영하지 않습니다.</p>
    <details><summary style={{cursor:"pointer"}}>판단 및 폴백 이력 · 최근 100건</summary>
      <Rows title="공급자 판단과 최종 조치" fields={["시각 KST","구분","공급자","모델","경로","유지 분","장세","판단","비중","차단 봇","최종 조치"]}
        rows={ops.history.map(v=>[stamp(v.at_ms),v.lane,v.provider,v.model,v.fallback?"폴백":"기본",num(v.duration/60000),
          v.regime,v.action,num(v.multiplier),v.blocks||"—",v.final_action])}/>
    </details>
  </details>;
}

export default function StrategyReport(){
  const [data,setData]=useState(null);
  const [error,setError]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    async function refresh(){
      try {
        const resp=await fetch("/api/strategy/report",{signal:controller.signal});
        if (!resp.ok) throw new Error();
        setData(await resp.json());
        setError(false);
      } catch { if (!controller.signal.aborted) setError(true); }
    }
    refresh();
    const timer=setInterval(refresh,60000);
    return ()=>{controller.abort();clearInterval(timer);};
  },[]);
  if(error) return <p role="alert">실전 진입 기준 조회 실패 · 1분 후 재시도</p>;
  if(!data?.bots) return null;
  const count=data.bots.filter(b=>b.live_eligible).length;
  const locked=data.markets.filter(m=>m.until).length;
  return <>
    <Operations ops={data.operations} bots={data.bots}/>
    {data.blocked && <details style={{margin:"12px 0",padding:14,background:"#101b2c",border:"1px solid #334155",borderRadius:10}}>
      <summary style={{cursor:"pointer"}}>실전 매수 차단 기록 · 최근 28일 {data.blocked.totals.reduce((n,r)=>n+Number(r.signals),0)}건</summary>
      <p>봇·버전·종목·전략별 15분 구간의 첫 차단만 집계합니다. 수익률은 신호 가격 대비 시세 변화로 수수료·슬리피지·중간 청산은 제외합니다. 관측 대기 또는 누락은 — 로 표시합니다.</p>
      <Rows title="차단 후 평균 가상 수익률" fields={["봇","버전","전략","차단","4시간 관측","30분 %","1시간 %","4시간 %"]}
        rows={data.blocked.totals.map(r=>[r.bot_id,r.version,r.setup,r.signals,r.observed,num(r.pct30),num(r.pct60),num(r.pct240)])}/>
      <Rows title="최근 차단 100건" fields={["시각 KST","봇","종목","전략","신호가","30분 %","1시간 %","4시간 %","차단 사유","매수 신호","버전"]}
        rows={data.blocked.recent.map(r=>[stamp(r.at_ms),r.bot_id,r.market,r.setup,num(r.price),num(r.pct30),num(r.pct60),num(r.pct240),r.reason,r.signal_reason,r.version])}/>
    </details>}
    <details style={{margin:"12px 0",padding:14,background:"#101b2c",border:"1px solid #334155",borderRadius:10}}>
    <summary style={{cursor:"pointer",color:count?"#99f6e4":"#fde68a"}}>
      {count?"실전 성과 기준 통과 "+count+"개":"실전 신규 매수 보류 · 적격 봇 없음"} · 종목 제한 {locked}개 · 28일 성과 보기
    </summary>
    <p>현행 버전 가상 청산 20건 이상 · 수익률과 점수 양수 · PF 1.1 이상 · 최대 낙폭 8% 이하. bot_10은 A/B 중 통과한 전략만 허용하며 봇 전체 낙폭 한도도 적용합니다. 보유분 청산과 가상 거래는 계속합니다.</p>
    <Rows title="실전 선출 심사" fields={["봇","심사 버전","청산","수익률 %","PF","MDD %","점수","판정"]}
      rows={data.bots.map(b=>[b.bot_id,b.version||"A/B 별도",b.sample.count,num(b.weekly_return_pct),pf(b.sample),num(b.period_mdd_pct),num(b.rotation_score),b.hold_reasons.join(" · ")||"성과 통과"])}/>
    <SetupReview bot={data.bots.find(b=>b.bot_id==="bot_10")} limits={data.limits}
      start={data.cutoff_window} end={data.evaluated_at}/>
    <Rows title="실전 종목별 손실 제한 · 동일 종목 합산 매수 한도 40%" fields={["종목","청산","손익 원","PF","연속 손실","제한 종료 KST"]}
      rows={data.markets.map(m=>[m.market,m.count,num(m.pnl),pf(m),m.streak,m.until||"—"])}/>
    <Rows title="버전별 청산 성과 · 기존 기록은 버전 미상" fields={["구분","봇","버전·설정","Setup","거래","승률 %","손익 원","PF","기대손익 원","MDD % (100만원 기준)","평균 보유 분","MAE %","MFE %"]}
      rows={data.versions.map(v=>[v.mode==="live"?"실전":"가상",v.bot_id,v.version,v.setup,v.count,num(v.win_pct),num(v.pnl),pf(v),num(v.expectancy),num(v.mdd),num(v.minutes),num(v.mae),num(v.mfe)])}/>
    <Rows title="청산 후 관측 가격 · 15분, 30분, 1시간, 4시간" fields={["구분","봇","종목","청산 시각","손익 원","경과 분","청산가","관측가","변화 %"]}
      rows={data.observations.map(t=>[t.mode==="live"?"실전":"가상",t.bot_id,t.market,t.sell_date,num(t.profit_krw),t.minutes,t.sell_price,t.price,num((t.price/t.sell_price-1)*100)])}/>
    <p>MAE와 MFE는 보유 중 관측한 최대 하락률과 상승률의 평균입니다. 시세가 없던 구간은 추정하지 않습니다.</p>
  </details></>;
}
