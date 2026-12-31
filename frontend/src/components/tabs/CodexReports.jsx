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

const tools={codex:"Codex",antigravity:"Antigravity CLI"};

export default function CodexReports({day}) {
  const [provider,setProvider]=useState(()=>sessionStorage.getItem("reviewProvider")==="antigravity"?"antigravity":"codex");
  function choose(id) {
    sessionStorage.setItem("reviewProvider",id);
    setProvider(id);
  }
  return <ProviderReport key={provider} day={day} provider={provider} choose={choose}/>;
}

function ProviderReport({day,provider,choose}) {
  const name=tools[provider];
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
        const res=await fetch(endpoint+"?day="+encodeURIComponent(day)+"&provider="+provider,{signal:controller.signal,cache:"no-store"});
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
  },[day,provider,refresh]);

  async function submit(body) {
    setPending(true);
    setError("");
    try {
      const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json","X-Review-Action":"codex"},
        body:JSON.stringify({provider,...body,day})});
      const next=await res.json();
      if(!res.ok) { setError(next.error||"요청 실패");return; }
      if(next.id) {
        setSelected("");
        setQuestion("");
        const requested=body.provider||provider;
        setData(old=>({...old,busy:day,busyProvider:requested}));
        if(requested!==provider) choose(requested);
      }
    } catch { setError("서버 응답을 확인할 수 없습니다. 처리 내역을 확인하세요."); }
    finally {setPending(false);setRefresh(n=>n+1);}
  }
  const current=data?.items.find(item=>item.id===selected)||data?.items[0];
  const locked=pending||!data||!!data.busy||offline||!data.remaining;
  return <section className="card codex-panel">
    <div className="review-line">
      <h3>AI 수동 분석</h3>
      {data && <small>오늘 {data.remaining} / {data.limit}건 남음 · 두 도구 합산</small>}
    </div>
    <div className="review-actions">
      {Object.entries(tools).map(([id,title])=>
        <button key={id} type="button" className="review-copy" disabled={locked}
          onClick={()=>submit({action:"analyze",provider:id})}>{title} 분석 요청</button>)}
    </div>
    <p>{day} 점검 결과를 새로 분석합니다. 기존 리포트는 유지되며 자동 예약은 바뀌지 않습니다.</p>
    <small>선택일과 직전 점검 수치, 같은 도구의 이전 답변, fix.md와 심사 코드 일부를 요청한 도구에 보냅니다. Codex 분석이 실패하면 Antigravity CLI로 자동 대체 분석을 시도합니다. 읽기 전용이며 계정 사용량을 소모합니다.</small>
    {offline && <p role="alert">리포트를 불러오지 못했습니다. <button onClick={()=>setRefresh(n=>n+1)}>다시 시도</button></p>}
    {error && <p role="alert">{error}</p>}
    {data && <>
      <div className="review-line codex-settings">
        <label>매일 09시 자동 분석　<select aria-label="자동 분석 도구" value={data.enabled?data.scheduledProvider:"off"}
          disabled={pending||offline} onChange={e=>submit({action:"schedule",enabled:e.target.value!=="off",
            provider:e.target.value==="off"?data.scheduledProvider:e.target.value})}>
          <option value="off">사용 안 함</option>
          {Object.entries(tools).map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select></label>
        {data.enabled && <small>{data.firstDay}부터 하루 한 번 · 같은 도구로 당일 분석을 완료하면 생략</small>}
      </div>
      {data.busy && <p role="status">{data.busy} {tools[data.busyProvider]} 분석 진행 중 · 다른 메뉴로 이동해도 계속됩니다.</p>}
      <div className="review-line codex-settings">
        <h3>분석 리포트</h3>
        <div className="review-providers" role="group" aria-label="도구별 리포트 보기">
          {Object.entries(tools).map(([id,title])=><button key={id} type="button" aria-pressed={id===provider}
            disabled={pending} onClick={()=>choose(id)}>{title}</button>)}
        </div>
      </div>
      {!current && !data.busy && <p>이 날짜에 저장된 {name} 리포트가 없습니다.</p>}
      {data.items.length>0 && <div className="codex-result">
        <label>{name} 분석 이력　<select aria-label="분석 이력" value={current.id} onChange={e=>setSelected(e.target.value)}>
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
        <label>{name} 추가 질문
          <textarea value={question} onChange={e=>setQuestion(e.target.value)} maxLength={1000} rows={3}
            placeholder="선택한 답변을 참고합니다. 인증정보나 개인정보를 입력하지 마세요."/>
        </label>
        <button disabled={locked||!question.trim()}>추가 질문 보내기</button>
      </form>}
    </>}
  </section>;
}
