import React, {useEffect, useState} from "react";

const num = v => v==null ? "—" : Number(v).toLocaleString("ko-KR",{maximumFractionDigits:2});
const pf = s => s.pf==null && s.gain ? "∞" : num(s.pf);
function Rows({title,fields,rows}) {
  return <section style={{overflowX:"auto",marginTop:18}}>
    <strong>{title}</strong>
    {!rows.length ? <p>관측 기록이 없습니다.</p> :
      <table style={{width:"100%",marginTop:8,fontSize:13}}>
        <thead><tr>{fields.map(f=><th key={f}>{f}</th>)}</tr></thead>
        <tbody>{rows.map((row,i)=><tr key={i}>{row.map((v,j)=>
          <td key={j} style={{whiteSpace:"nowrap",padding:"7px 10px",borderBottom:"1px solid #334155"}}>{v}</td>)}</tr>)}</tbody>
      </table>}
  </section>;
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
  return <details style={{margin:"12px 0",padding:14,background:"#101b2c",border:"1px solid #334155",borderRadius:10}}>
    <summary style={{cursor:"pointer",color:count?"#99f6e4":"#fde68a"}}>
      {count?"실전 성과 기준 통과 "+count+"개":"실전 신규 매수 보류 · 적격 봇 없음"} · 종목 제한 {locked}개 · 28일 성과 보기
    </summary>
    <p>가상 거래 20건 이상 · 수익률과 점수 양수 · PF 1.1 이상 · 최대 낙폭 8% 이하. 보유분 청산과 가상 거래는 계속합니다.</p>
    <Rows title="실전 선출 심사" fields={["봇","청산","수익률 %","PF","MDD %","점수","판정"]}
      rows={data.bots.map(b=>[b.bot_id,b.sample.count,num(b.weekly_return_pct),pf(b.sample),num(b.period_mdd_pct),num(b.rotation_score),b.hold_reasons.join(" · ")||"성과 통과"])}/>
    <Rows title="bot_10 가상 전략별 진입 심사" fields={["Setup","청산","승률 %","손익 원","PF","판정"]}
      rows={Object.entries(data.bots.find(b=>b.bot_id==="bot_10")?.setups||{}).map(([key,s])=>[key,s.count,num(s.win_pct),num(s.pnl),pf(s),s.reasons.join(" · ")||"성과 통과"])}/>
    <Rows title="실전 종목별 손실 제한 · 동일 종목 합산 매수 한도 40%" fields={["종목","청산","손익 원","PF","연속 손실","제한 종료 KST"]}
      rows={data.markets.map(m=>[m.market,m.count,num(m.pnl),pf(m),m.streak,m.until||"—"])}/>
    <Rows title="버전별 청산 성과 · 기존 기록은 버전 미상" fields={["구분","봇","버전·설정","Setup","거래","승률 %","손익 원","PF","기대손익 원","MDD % (100만원 기준)","평균 보유 분","MAE %","MFE %"]}
      rows={data.versions.map(v=>[v.mode==="live"?"실전":"가상",v.bot_id,v.version,v.setup,v.count,num(v.win_pct),num(v.pnl),pf(v),num(v.expectancy),num(v.mdd),num(v.minutes),num(v.mae),num(v.mfe)])}/>
    <Rows title="청산 후 관측 가격 · 15분, 30분, 1시간, 4시간" fields={["구분","봇","종목","청산 시각","손익 원","경과 분","청산가","관측가","변화 %"]}
      rows={data.observations.map(t=>[t.mode==="live"?"실전":"가상",t.bot_id,t.market,t.sell_date,num(t.profit_krw),t.minutes,t.sell_price,t.price,num((t.price/t.sell_price-1)*100)])}/>
    <p>MAE와 MFE는 보유 중 관측한 최대 하락률과 상승률의 평균입니다. 시세가 없던 구간은 추정하지 않습니다.</p>
  </details>;
}
