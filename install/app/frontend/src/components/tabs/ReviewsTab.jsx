import CodexReports from "./CodexReports.jsx";
import React, {useEffect, useRef, useState} from "react";
import "./ReviewsTab.css";

const num=value=>value==null?"—":Number(value).toLocaleString("ko-KR",{maximumFractionDigits:2});
const label=r=>r.bot+(r.setup==="-"?"":" / "+r.setup);
const verdict=r=>r.stage?r.stage+"단계 검토":r.reasons.join(" · ")||"추가 관측";

function buildPrompt(record) {
  const {review_day,checked_at,daily,rows,advice,phase5,healthy}=record;
  const scope=rows.filter(r=>r.stage);
  const task= !healthy
    ? "실전 및 모의 신호 탐색, 예약 작업, 차단 기록 저장 경로를 점검하고 재현되는 오류를 수정해 주세요."
    : scope.length
      ? scope.map(r=>r.stage===4
        ? label(r)+"의 4단계(검증·제한·정상·중단) 전환 조건을 설계하고 모의 환경에서 검증할 수 있게 구현해 주세요."
        : label(r)+"의 5단계 자동 복귀 및 재평가 로직을 모의 환경에서 구현하고 반복 차단·복귀 방지 조건을 검증해 주세요.").join("\n")
      : "표본 부족과 실제 진입 차단을 구분하고 매수 신호 누락, 버전 혼합, 중복 집계, 관측 누락을 점검해 주세요. 확인된 오류만 수정하고 다음 검토 조건을 보고해 주세요.";
  return [
    "autoCoinTrade "+review_day+" 일별 점검 결과를 기준으로 다음 작업을 수행해 주세요.",
    "점검 시각 "+checked_at+" KST · "+advice+" · 5단계 "+phase5,
    "전일 09시~당일 09시 실전 매수 "+daily.buys+"건, 가상 청산 "+daily.closed+"건, 차단 "+daily.blocked+"건",
    ...(review_day<="2026-12-16"?["차단 기록은 12월 15일 오전 배포 이후부터 수집되어 하루 전체를 반영하지 않습니다."]:[]),
    "현행 전략별 기록 (손익은 7일/14일/28일 순, 단위 원)",
    ...rows.map(r=>label(r)+" ["+r.version+"] 청산 "+r.count+"건, 손익 "+[r.pnl7,r.pnl14,r.pnl].map(num).join("/")+
      ", PF "+(r.pf==null && r.gain?"∞":num(r.pf))+", MDD "+num(r.mdd)+"%, 차단 "+r.signals+"건, 4시간 관측 "+r.observed+"건, 평균 변화 "+(r.avg==null?"미관측":num(r.avg)+"%")+" · "+verdict(r)),
    "먼저 최신 원장과 코드를 대조해 점검일 이후 변경 사항을 확인해 주세요.",
    task,
    "실전 단계 전환, 주문, 자금 배분, 위험 한도 변경은 별도 승인 전까지 하지 마세요. 관련 테스트 결과와 남은 위험을 보고해 주세요."
  ].join("\n");
}

function Prompt({record}) {
  const field=useRef(null);
  const [status,setStatus]=useState("");
  const text=buildPrompt(record);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // 사설망 HTTP에서는 Clipboard API가 제공되지 않을 수 있다.
      if (!field.current) return;
      field.current.focus();
      field.current.select();
      let copied=false;
      try { copied=document.execCommand("copy"); } catch {}
      if (!copied) return setStatus("선택된 내용을 직접 복사하세요.");
    }
    setStatus("복사 완료 · 명령창에 붙여넣으세요.");
  }
  return <section className="card">
    <div className="review-line">
      <h3>수정 프롬프트</h3>
      <button className="review-copy" onClick={copy}>프롬프트 복사</button>
    </div>
    <p role="status">{status||"선택한 날짜의 결과가 포함됩니다. 복사만으로 변경이 실행되지는 않습니다."}</p>
    <textarea aria-label="수정 프롬프트" ref={field} readOnly rows={7} value={text}/>
  </section>;
}

function Detail({record}) {
  const {daily,rows}=record;
  return <>
    <section className="card">
      <div className="review-line"><strong>{record.checks.join(" · ")||"일일 분석"}</strong>
        <small>{record.checked_at} KST</small></div>
      <h3 className="review-advice">{record.advice}</h3>
      <p>5단계 {record.phase5} · 알림 {record.delivery}</p>
      <div className="review-metrics">
        {[["실전 매수",daily.buys],["모의 청산",daily.closed],["매수 차단",daily.blocked]].map(([name,n])=>
          <div key={name}>{name}<strong>{num(n)}건</strong></div>)}
      </div>
      <small>전일 09시부터 당일 09시까지 · 차단은 15분 구간별 첫 신호를 집계합니다.</small>
      {record.review_day<="2026-12-16" && <p>차단 기록은 12월 15일 오전 기능 배포 이후부터 수집했습니다. 그 이전 구간은 집계에 포함되지 않습니다.</p>}
    </section>
    <CodexReports key={"codex-"+record.review_day} day={record.review_day}/>
    <Prompt key={record.review_day} record={record}/>
    <section className="card">
      <h3>전략별 성과</h3>
      <p>점검 시점의 현행 버전 기준 · 실현손익은 원 단위이며 별도 표시가 없는 지표는 최근 28일 기준입니다.</p>
      <div className="review-table">
        <table>
          <thead><tr>{["전략","이전 정상 점검일","청산","7일 손익","14일 손익","28일 손익","PF","MDD %","차단","4시간 관측","평균 변화 %","판정","버전"].map(k=><th key={k}>{k}</th>)}</tr></thead>
          <tbody>{rows.map(r=><tr key={label(r)}>
            <th>{label(r)}</th><td>{r.days}일</td><td>{r.count}</td>
            {[r.pnl7,r.pnl14,r.pnl].map((v,i)=><td key={i} style={{color:v>0?"var(--profit-red)":v<0?"var(--loss-blue)":undefined}}>{num(v)}</td>)}
            <td>{r.pf==null && r.gain?"∞":num(r.pf)}</td><td>{num(r.mdd)}</td>
            <td>{r.signals}</td><td>{r.observed}</td><td>{num(r.avg)}</td><td>{verdict(r)}</td><td>{r.version}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>평균 변화는 차단 이후 4시간 시세 변화율입니다. 수수료와 슬리피지는 제외하며 관측값이 없으면 — 로 표시합니다.</p>
    </section>
  </>;
}

export default function ReviewsTab() {
  const [day,setDay]=useState("");
  const [data,setData]=useState(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);
    async function load() {
      try {
        const resp=await fetch("/api/strategy/reviews?day="+encodeURIComponent(day),{signal:controller.signal});
        if (!resp.ok) throw Error();
        const next=await resp.json();
        if (!controller.signal.aborted) { setData(next); setError(false); setLoading(false); }
      } catch { if (!controller.signal.aborted) { setError(true); setLoading(false); } }
    }
    load();
    const timer=setInterval(load,60000);
    return ()=>{clearInterval(timer);controller.abort();};
  },[day,retry]);
  return <div className="reviews">
    <div className="review-line">
      <h2>일별 점검</h2>
      <select aria-label="점검일" value={day} onChange={e=>setDay(e.target.value)}>
        <option value="">최근 점검</option>
        {data?.dates.map(d=><option key={d}>{d}</option>)}
      </select>
    </div>
    <p>매일 오전 9시 KST · 신규 조건 충족 시 알림 · 단계 변경은 별도 승인</p>
    {error ? <p role="alert">점검 내역을 불러오지 못했습니다. <button onClick={()=>setRetry(n=>n+1)}>다시 시도</button></p>
      : loading ? <p>불러오는 중…</p> : data?.record ? <Detail record={data.record}/> : <p>아직 저장된 점검 결과가 없습니다.</p>}
    {data && <section className="card"><h3>점검 일정과 검토 기준</h3>
      {data.milestones.map(([date,name])=><p key={date}>{date}　{name}</p>)}
      <p>4단계는 이전 정상 점검 7일 이상, 전략별 28일 모의 청산 20건 이상, 성과 심사 통과와 차단 후 4시간 관측 기록을 확인합니다. 5단계는 이전 정상 점검 14일 이상, 승인된 4단계 적용 후 최소 7일 경과와 7일·14일·28일 손익을 추가로 확인합니다.</p>
    </section>}
  </div>;
}
