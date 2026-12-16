import React,{useEffect,useRef,useState} from "react";

const endpoint="/api/strategy/codex";
const kind={auto:"예약 분석",manual:"분석",question:"추가 질문"};
const states={running:"분석 중",done:"완료",failed:"실패"};
const time=ms=>new Date(Number(ms)).toLocaleString("ko-KR",{timeZone:"Asia/Seoul",hour12:false});

function CopyText({text,label}) {
  const [message,setMessage]=useState("");
  const field=useRef(null);
  async function copy() {
    try { await navigator.clipboard.writeText(text); }
    catch {
      if(!field.current) return;
      field.current.focus();
      field.current.select();
      try { if(!document.execCommand("copy")) throw Error(); }
      catch { setMessage("선택한 내용을 직접 복사하세요.");return; }
    }
    setMessage("복사 완료");
  }
  return <div className="codex-copy">
    <button type="button" onClick={copy}>{label} 복사</button>
    <small role="status">{message}</small>
    <textarea tabIndex={-1} aria-label={label+" 복사 영역"} ref={field} value={text} readOnly
      className={message.startsWith("선택")?"":"codex-hidden"}/>
  </div>;
}

export default function CodexReports({day}) {
  const [data,setData]=useState(null);
  const [selected,setSelected]=useState("");
  const [question,setQuestion]=useState("");
  const [error,setError]=useState("");
  const [pending,setPending]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [offline,setOffline]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    let timer;
    async function load() {
      let wait=30000;
      try {
        const res=await fetch(endpoint+"?day="+encodeURIComponent(day),{signal:controller.signal,cache:"no-store"});
        if(!res.ok) throw Error();
        const next=await res.json();
        if(controller.signal.aborted) return;
        setData(next);
        setOffline(false);
        if(next.busy || next.items[0]?.delivery==="알림 처리 중") wait=2500;
      } catch { if(!controller.signal.aborted) setOffline(true); }
      if(!controller.signal.aborted) timer=setTimeout(load,wait);
    }
    load();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[day,refresh]);

  async function submit(body) {
    setPending(true);
    setError("");
    try {
      const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json","X-Review-Action":"codex"},
        body:JSON.stringify({...body,day})});
      const next=await res.json();
      if(!res.ok) { setError(next.error||"요청 실패");return; }
      if(next.id) {
        setSelected("");
        setQuestion("");
        setData(old=>({...old,busy:day}));
      }
    } catch { setError("서버 응답을 확인할 수 없습니다. 처리 내역을 확인하세요."); }
    finally {setPending(false);setRefresh(n=>n+1);}
  }
  const current=data?.items.find(item=>item.id===selected)||data?.items[0];
  const locked=pending||!data||!!data.busy||offline||!data.remaining;
  return <section className="card codex-panel">
    <div className="review-line">
      <h3>Codex 분석 리포트</h3>
      <button className="review-copy" disabled={locked} onClick={()=>submit({action:"analyze"})}>
        {data?.busy===day?"분석 중…":current?"Codex 재분석":"Codex 분석 요청"}
      </button>
    </div>
    <p>선택일 점검 수치, 이전 점검과 답변, fix.md 및 심사 코드 일부를 Codex에 보냅니다. 분석은 읽기 전용이며 계정 사용량을 소모합니다.</p>
    {offline && <p role="alert">리포트를 불러오지 못했습니다. <button onClick={()=>setRefresh(n=>n+1)}>다시 시도</button></p>}
    {error && <p role="alert">{error}</p>}
    {data && <>
      <div className="review-line codex-settings">
        <label><input type="checkbox" checked={data.enabled} disabled={pending||offline}
          onChange={e=>submit({action:"schedule",enabled:e.target.checked})}/> 매일 09시 점검 후 자동 분석</label>
        <small>오늘 수동 요청 {data.remaining} / {data.limit}건 남음</small>
      </div>
      {data.enabled && <small>{data.firstDay}부터 하루 한 번 · 당일 분석이 완료되면 건너뜁니다.</small>}
      {data.busy && <p role="status">{data.busy} 분석 진행 중 · 다른 메뉴로 이동해도 계속됩니다.</p>}
      {data.items.length>0 && <div className="codex-result">
        <label>분석 이력　<select aria-label="분석 이력" value={current.id} onChange={e=>setSelected(e.target.value)}>
          {data.items.map(item=><option key={item.id} value={item.id}>{time(item.started_ms)} · {kind[item.kind]} · {states[item.status]}</option>)}
        </select></label>
        {current.question && <p>질문　{current.question}</p>}
        {current.status==="failed" && <p role="alert">{current.error}</p>}
        {current.status==="done" && <div key={current.id}>
          <p>완료 {time(current.finished_ms)} KST · {current.delivery}</p>
          <div className="codex-answer">{current.report}</div>
          <CopyText label="리포트" text={current.report}/>
          <details>
            <summary>분석 결과 기반 수정 프롬프트</summary>
            <div className="codex-answer">{current.prompt}</div>
            <CopyText label="수정 프롬프트" text={current.prompt}/>
          </details>
        </div>}
      </div>}
      {current?.status==="done" && <form onSubmit={e=>{
        e.preventDefault();
        if(question.trim()&&!locked) submit({action:"analyze",question:question.trim(),parentId:current?.id});
      }}>
        <label>추가 질문
          <textarea value={question} onChange={e=>setQuestion(e.target.value)} maxLength={1000} rows={3}
            placeholder="선택한 답변을 참고합니다. 인증정보나 개인정보를 입력하지 마세요."/>
        </label>
        <button disabled={locked||!question.trim()}>추가 질문 보내기</button>
      </form>}
    </>}
  </section>;
}
