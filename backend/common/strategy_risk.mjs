import { costHold, lossHold, momentumMaxRatio } from "./loss_guard.mjs";
import { readPolicy, paperWeight } from "./operations_monitor.mjs";
// 주문 선점과 로테이션에서 같은 기준을 사용한다. 원화 손익은 수수료 포함 원장 기준.
import { createHash, randomUUID } from "node:crypto";
import { ensureBlockedSignals } from "./blocked_signals.mjs";

// 주문 로직을 변경할 때 해당 봇 또는 Setup의 기준 버전만 갱신한다.
// 0.0.44는 현행 로직의 기존 원장과 연결하기 위한 기준이며 앱 릴리스와 독립적이다.
const revisions = {
  bot_01:"0.0.44", bot_02:"0.0.58", bot_03:"0.0.62", bot_04:"0.0.60", bot_05:"0.0.58",
  bot_06:"0.0.62", bot_07:"0.0.62", bot_08:"0.0.62", bot_09:"0.0.60",
  bot_10:{ A:"0.0.60", B:"0.0.60" }
};
const snapshot = bot => JSON.stringify([bot.config_json ?? JSON.stringify(bot.config||{}),bot.stop_loss_pct,bot.take_profit_pct,bot.min_volume_krw]);
const digest = value => createHash("sha256").update(value).digest("hex").slice(0,10);

export function strategyVersion(bot,setup) {
  return versionFor(bot,setup,false);
}

function versionFor(bot,setup,includePermission) {
  const revision=revisions[bot.bot_id];
  if (!revision || (bot.bot_id==="bot_10" && !["A","B"].includes(setup))) return "unclassified";
  const config=snapshot(bot);
  const [raw,...common]=JSON.parse(config);
  const params=JSON.parse(raw);
  if (bot.bot_id!=="bot_10") {
    const values=Object.keys(params).sort().map(k=>[k,params[k]]);
    return revision+"-"+digest(JSON.stringify([values,...common]));
  }
  // 상대 전략 전용 파라미터 변경으로 검증 이력이 초기화되지 않도록 분리한다.
  const other=setup==="A" ? /^(setup_b_|rvol_dip$|vwap_gap)/ : /^(setup_a_|rvol_breakout|max_vwap_breakout_gap_pct$)/;
  // 실전 허용 여부는 가상 신호나 체결 조건을 바꾸지 않는다.
  const values=Object.keys(params).sort().filter(k=>!other.test(k) &&
    (includePermission || !/^setup_[ab]_enabled$/.test(k))).map(k=>[k,params[k]]);
  return revision[setup]+"-"+setup+"-"+digest(JSON.stringify([values,...common]));
}

export function currentEntry(bot,t) {
  const setup=setupOf(t);
  if (!t.version || (bot.bot_id==="bot_10" && !["A","B"].includes(setup))) return false;
  if (t.version===strategyVersion(bot,setup)) return true;
  // 분리·정규화 전의 0.0.44 기록은 당시 전체 설정 해시와 현행 정규화 설정을 모두 검증한다.
  const revision=bot.bot_id==="bot_10" ? revisions.bot_10[setup] : revisions[bot.bot_id];
  if (!revision || !t.config_snapshot) return false;
  try {
    const [config_json,stop_loss_pct,take_profit_pct,min_volume_krw]=JSON.parse(t.config_snapshot);
    const saved={bot_id:bot.bot_id,config_json,stop_loss_pct,take_profit_pct,min_volume_krw};
    const oldFull=t.version===revision+"-"+digest(t.config_snapshot);
    const oldSetup=bot.bot_id==="bot_10" && t.version===versionFor(saved,setup,true);
    return (oldFull || oldSetup) && strategyVersion(saved,setup)===strategyVersion(bot,setup);
  } catch { return false; }
}
export const gridLegRatio = 0.10;
export function gridBudget(capital,held) {
  const used = held.reduce((sum,p)=>sum+Number(p.buy_amount)+Number(p.buy_fee ?? 0),0);
  if (!(capital > 0 && Number.isFinite(used) && used >= 0)) return 0;
  return Math.max(0,Math.min(Math.floor(capital*gridLegRatio),Math.floor(capital*0.30)-used));
}
export const limits = Object.freeze({ days:28, minTrades:20, minPF:1.1, maxMdd:8, marketPct:40, gridLossPct:6, gridMultiLossPct:4 });
export const kst = (ms = Date.now()) => new Date(ms + 9*3600000).toISOString().slice(0,19).replace("T"," ");
const timestamp = s => Date.parse(String(s).replace(" ","T") + "+09:00");
const round = x => Math.round(x*10000)/10000;
export const setupOf = t => t.setup || /Setup ([AB])/.exec(t.buy_reason || "")?.[1] || null;

export async function ensureStrategyTables(db) {
  await ensureBlockedSignals(db);
  await db.exec(`
    CREATE TABLE IF NOT EXISTS daily_equity_guard (
      mode TEXT NOT NULL, bot_id TEXT NOT NULL, day TEXT NOT NULL, peak DOUBLE PRECISION NOT NULL,
      blocked INTEGER NOT NULL, PRIMARY KEY(mode,bot_id,day)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_active_buy ON trades(buy_order_uuid) WHERE status='HOLDING' AND buy_order_uuid<>'';
    CREATE TABLE IF NOT EXISTS strategy_entries (
      entry_key TEXT PRIMARY KEY, mode TEXT NOT NULL, order_uuid TEXT, bot_id TEXT NOT NULL,
      market TEXT NOT NULL, setup TEXT, version TEXT NOT NULL, config_snapshot TEXT NOT NULL,
      cycle_id TEXT, leg INTEGER, low_price DOUBLE PRECISION, high_price DOUBLE PRECISION
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_strategy_uuid ON strategy_entries(mode,order_uuid);
    CREATE INDEX IF NOT EXISTS idx_strategy_cycle ON strategy_entries(cycle_id);
    CREATE TABLE IF NOT EXISTS exit_observations (
      mode TEXT NOT NULL, trade_id BIGINT NOT NULL, sell_uuid TEXT NOT NULL,
      minutes INTEGER NOT NULL, sampled_at TEXT NOT NULL, price DOUBLE PRECISION NOT NULL,
      PRIMARY KEY(mode,trade_id,sell_uuid,minutes)
    );
  `);
}

export function metrics(rows, initial=1000000) {
  let gain=0, loss=0, wins=0, peak=initial, drawdown=0, equity=initial;
  for (const row of rows) {
    const pnl=Number(row.profit_krw);
    if (pnl>0) { gain+=pnl; wins++; } else loss-=pnl;
    equity+=pnl;
    peak=Math.max(peak,equity);
    drawdown=Math.max(drawdown,100*(peak-equity)/peak);
  }
  const count=rows.length;
  return { count, pnl:gain-loss, gain, loss, pf:loss ? gain/loss : null,
    win_pct:count ? round(wins*100/count) : 0, expectancy:count ? round((gain-loss)/count) : 0, mdd:drawdown };
}

export function admissionReasons(s, ret, mdd, score) {
  const reasons=[];
  if (!(s.count>=limits.minTrades)) reasons.push("청산 20건 미만");
  if (!(ret>0)) reasons.push("수익률 0% 이하");
  if (!(s.gain>0 && (!s.loss || s.gain/s.loss>=limits.minPF))) reasons.push("PF 1.1 미만");
  if (!(mdd<=limits.maxMdd)) reasons.push("MDD 8% 초과");
  if (!(score>0)) reasons.push("평가점수 0 이하");
  return reasons;
}

export function setupStats(rows, initial, cfg, open={}, bot=null, missingMarks=new Set()) {
  return Object.fromEntries(["A","B"].map(key=>{
    const trades=rows.filter(t=>setupOf(t)===key);
    const s=metrics(trades,initial);
    const floating=open[key]||0;
    const ret=100*(s.pnl+floating)/initial;
    if (floating<0) s.mdd=Math.max(s.mdd,metrics([...trades,{profit_krw:floating}],initial).mdd);
    const score=ret-s.mdd*0.5+s.win_pct*0.05+(s.count>=5?1:0);
    const reasons=admissionReasons(s,ret,s.mdd,score);
    if (missingMarks.has(key)) reasons.push("보유분 평가 대기");
    if (cfg["setup_"+key.toLowerCase()+"_enabled"]===false) reasons.push("설정에서 비활성");
    return [key,{ ...s,ret,score,reasons,unrealized_krw:missingMarks.has(key)?null:floating,
      remaining:Math.max(0,limits.minTrades-s.count),passed:reasons.length===0,
      last_exit:trades.at(-1)?.closeTs??null,version:bot ? strategyVersion(bot,key) : null }];
  }));
}

// 차단 시점의 심사 수치를 기록한다. 나중에 늘어난 표본으로 과거 사유를 해석하지 않는다.
export function setupSummary(key,item) {
  if (!item) return "Setup 판별 불가";
  const pf=item.pf==null ? (item.gain>0 ? "∞" : "—") : item.pf.toFixed(3);
  return `Setup ${key} 청산 ${item.count}/${limits.minTrades}건 · 수익률 ${item.ret.toFixed(3)}% · PF ${pf} · MDD ${item.mdd.toFixed(3)}% · 점수 ${item.score.toFixed(3)}`;
}

// 체결된 전환만 소진한다. 취소된 예약은 재시도할 수 있다.
export async function usedTransition(db, mode, market, setup) {
  if (!/^ST(60|240)@\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(setup)) return true;
  const hit = await db.prepare(`SELECT 1 FROM strategy_entries WHERE mode=? AND bot_id='bot_02'
    AND market=? AND setup=? AND order_uuid IS NOT NULL LIMIT 1`).get(mode,market,setup);
  if (hit) return true;
  // 구버전 체결에는 전환 시각이 없다. 해당 전환 이후 같은 주기로 매수한 기록이 있으면 보류한다.
  const table = mode === "live" ? "trades" : "paper_trades";
  const [frame, since] = setup.split("@");
  const hours = frame === "ST240" ? 4 : 1;
  return Boolean(await db.prepare(`SELECT 1 FROM ${table} WHERE bot_id='bot_02' AND market=? AND buy_date>=?
    AND (buy_reason LIKE ? OR buy_reason LIKE ?) AND buy_reason NOT LIKE '%ST%@%' LIMIT 1`)
    .get(market,since,`%${hours}시간봉 SuperTrend%`,`%SUPERTREND_${hours}H%`));
}

export const admission = {
  // 테스트에서는 기존 자산 분배·주문 경합 검증을 위해 이 경계만 모킹한다.
  reasons(bot, setup) {
    if (!bot.setups) return admissionReasons(bot.sample,bot.weekly_return_pct,bot.period_mdd_pct,bot.rotation_score);
    if (setup!==undefined) {
      const item=["A","B"].includes(setup) ? bot.setups[setup] : null;
      if (!item) return ["Setup 판별 불가"];
      if (!item.reasons.length) return [];
      return [setupSummary(setup,item)+" · "+item.reasons.join(", ")];
    }
    const reasons=[];
    if (bot.missing_marks?.length) reasons.push("봇 전체 낙폭 확인 대기 · Setup "+bot.missing_marks.join("/")+" 평가 누락");
    if (!(bot.period_mdd_pct<=limits.maxMdd)) reasons.push("봇 전체 MDD 8% 초과");
    if (Object.values(bot.setups).every(v=>v.reasons.length)) reasons.push("Setup A/B 모두 보류");
    return reasons;
  },
  async check(db,bot,market,amount,setup,evaluation,book=null) {
    const b=evaluation.by_bot_id[bot.bot_id];
    if (!b) return "성과 확인 불가";
    if (bot.bot_id==="bot_10") {
      if (!b.setups) return "Setup 성과 확인 불가";
      const reasons=[...admission.reasons(b),...admission.reasons(b,setup??null)];
      if (reasons.length) return reasons.join(" · ");
    }
    if (!b.live_eligible) return b.hold_reasons.join(", ") || "성과 확인 불가";
    const ai=await readPolicy(db);
    if (!ai.valid) return "AI 판단 만료 또는 미수신 · 재분석 대기";
    const policy=paperWeight(ai,bot.bot_id,market);
    if (!(policy.weight>0)) return "AI 매수 보류 · "+policy.reason;
    if (bot.bot_id==="bot_02" && await usedTransition(db,"live",market,setup))
      return "SuperTrend 전환 정보 누락 또는 동일 신호 체결 완료";
    if (bot.bot_id==="bot_10") {
      const regime=await db.prepare("SELECT market_regime FROM market_regime_filter WHERE id=1").get();
      if (["CRASH","HIGH_VOLATILITY_SHOCK"].includes(regime?.market_regime) ||
          (setup==="A" && regime?.market_regime==="BEAR")) return "시장 국면과 Setup 불일치";
    }
    if (bot.bot_id==="bot_06") {
      const held=await db.prepare("SELECT buy_amount,buy_fee FROM bot_positions WHERE bot_id='bot_06' AND market=? AND status='OPEN'").all(market);
      if (amount>gridBudget(bot.allocated_capital,held)) return "그리드 분할 10% 또는 종목 합산 30% 한도";
      const stopped=await db.prepare(`SELECT id FROM trades WHERE bot_id='bot_06' AND market=? AND status='COMPLETED'
        AND profit_krw<0 AND sell_date>? LIMIT 1`).get(market,kst(Date.now()-900000));
      if (stopped) return "그리드 손실 후 15분 재진입 보류";
    }
    if (bot.bot_id==="bot_03" && amount > Math.floor(bot.allocated_capital * momentumMaxRatio))
      return "모멘텀 주문 배정자산 20% 한도";
    const locked=(await marketStats(db)).find(r=>r.market===market && r.until);
    if (locked) return market+" "+locked.streak+"연속 손실 · "+locked.until+" KST까지";
    const exposure=await marketExposure(db,market);
    const hold=costHold(bot,book) || await lossHold(db,"live",bot,market,Date.now(),setup);
    if (hold) return hold;
    if (exposure.used+amount>exposure.limit) return market+" 실전 배정자산 40% 한도";
    return null;
  }
};

export async function marketExposure(db,market) {
  const row=await db.prepare(`SELECT
    (SELECT COALESCE(SUM(allocated_capital),0) FROM bots WHERE is_selected_for_live=1) AS capital,
    (SELECT COALESCE(SUM(buy_amount),0) FROM bot_positions WHERE status='OPEN' AND market=?) AS held,
    (SELECT COALESCE(SUM(requested_krw),0) FROM live_order_intents WHERE market=? AND side='BUY'
      AND status IN ('PENDING','SUBMITTED','UNKNOWN_TIMEOUT','STUCK_NEEDS_MANUAL_REVIEW')) AS pending`).get(market,market);
  return {used:Number(row.held)+Number(row.pending), limit:Math.floor(Number(row.capital)*limits.marketPct/100)};
}

// 합산 청산은 동일 매도 UUID당 한 번만 센다. 시간 제한은 만료되며 다음 손실까지 연속 횟수는 유지한다.
export async function marketStats(db, now=Date.now()) {
  const trades=await db.prepare(`SELECT market, sell_order_uuid, sell_date, profit_krw FROM trades
    WHERE status='COMPLETED' AND sell_date>=? ORDER BY sell_date,id`).all(kst(now-28*86400000));
  const groups=new Map();
  for (const t of trades) {
    if (!groups.has(t.market)) groups.set(t.market,new Map());
    const orders=groups.get(t.market);
    const key=t.sell_order_uuid || t;
    orders.set(key,{sell_date:t.sell_date,profit_krw:Number(t.profit_krw)+(orders.get(key)?.profit_krw||0)});
  }
  return [...groups].map(([market,orders])=>{
    const rows=[...orders.values()];
    let streak=0, until=0;
    for (const t of rows) {
      const at=timestamp(t.sell_date);
      if (t.profit_krw>=0) { streak=0; continue; }
      streak++;
      if (streak>=2) until=Math.max(until,at+(streak>=3?24:6)*3600000);
    }
    return {market,...metrics(rows),streak,until:until>now?kst(until):null};
  });
}

export async function gridState(db,mode,market,held) {
  if (!held.length) return {cycle:randomUUID(), count:0};
  const first=held[0];
  const saved=await db.prepare("SELECT cycle_id FROM strategy_entries WHERE mode=? AND order_uuid=?").get(mode,first.order_uuid);
  if (saved?.cycle_id) {
    const row=await db.prepare("SELECT MAX(leg) AS n FROM strategy_entries WHERE cycle_id=? AND order_uuid IS NOT NULL").get(saved.cycle_id);
    return {cycle:saved.cycle_id,count:Math.max(held.length,Number(row.n))};
  }
  // 구버전 보유분은 이미 매도된 차수의 정확한 복원이 어려워 추가 진입을 보류한다.
  return {cycle:"legacy-"+first.order_uuid,count:Infinity};
}

export async function registerEntry(db,{mode,bot,market,order=null,key=order,setup=null,grid=null}) {
  const config=snapshot(bot);
  const version=strategyVersion(bot,setup);
  await db.prepare(`INSERT INTO strategy_entries (entry_key,mode,order_uuid,bot_id,market,setup,version,config_snapshot,cycle_id,leg)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(key,mode,order,bot.bot_id,market,setup,version,config,grid?.cycle??null,grid?grid.count+1:null);
}

// 다른 종목의 틱이 계속 수신되더라도 해당 호가가 오래됐으면 사용하지 않는다.
export function exitQuote(book,now=Date.now()) {
  const timestamp = Number(book?.updated_at_ms || book?.timestamp);
  if (timestamp && Math.abs(now-timestamp)>5000) return {};
  const bid = Number(book?.orderbook_units?.[0]?.bid_price);
  return Number.isFinite(bid) && bid>0 ? {bid} : {};
}

// 원장 수익률과 같은 매수 원금 기준. 호가가 없으면 매도 슬리피지 5bp를 가정한다.
export function estimatedLossPct(group, price, {bid,feeRate=0.0005,slipRate=0.0005}={}) {
  const exit = bid>0 ? Math.min(price,bid) : price*(1-slipRate);
  let cost=0, fees=0, volume=0;
  for (const p of group) {
    const qty=Number(p.volume);
    const amount=Number(p.buy_amount);
    if (!(qty>0 && amount>0)) return NaN;
    cost+=amount;
    volume+=qty;
    fees+=Number(p.buy_fee ?? amount*feeRate);
  }
  return cost>0 && exit>0 ? 100*(cost+fees-volume*exit*(1-feeRate))/cost : NaN;
}

function gridLimit(cfg,legs) {
  const limit=Number(cfg?.grid_market_loss_pct);
  const base=limit>0 && Number.isFinite(limit) ? limit : limits.gridLossPct;
  if (legs<=1) return base;
  const multi=Number(cfg?.grid_multi_loss_pct);
  return Math.min(base,multi>0 && Number.isFinite(multi) ? multi : limits.gridMultiLossPct);
}

export function gridStop(group, price, cfg, execution) {
  const limit=gridLimit(cfg,group.length);
  const loss=estimatedLossPct(group,price,execution);
  if (loss>=limit) return "그리드 종목 합산 손절 (한도 "+limit+"%, 예상 손실 "+loss.toFixed(2)+"%)";
  return null;
}

export function gridAddSafe(group,price,cfg,execution) {
  // 추가 매수로 평단을 낮추기 전 기존 보유분 기준으로 판정한다.
  return estimatedLossPct(group,price,execution) < gridLimit(cfg,group.length+1)-0.5;
}

const windows=[15,30,60,240];
const tables=[["live","trades"],["paper","paper_trades"]];

// 관측 기한 2분을 넘긴 과거 시점은 현재 시세로 소급 생성하지 않는다.
export async function sampleTrades(db,tickers,now=Date.now()) {
  for (const [mode,table] of tables) {
    const rows=await db.prepare(`SELECT t.id,t.market,t.sell_order_uuid,t.sell_date,t.buy_order_uuid,
      e.low_price,e.high_price FROM ${table} t LEFT JOIN strategy_entries e
      ON e.order_uuid=t.buy_order_uuid AND e.mode=?
      WHERE (t.status='HOLDING' AND e.entry_key IS NOT NULL)
         OR (t.status='COMPLETED' AND t.sell_date>=?)`).all(mode,kst(now-242*60000));
    for (const t of rows) {
      const ticker=tickers.get(t.market);
      const price=Number(ticker?.trade_price);
      const ts=Number(ticker?.timestamp || ticker?.updated_at_ms || 0);
      if (!(price>0) || !Number.isFinite(price) || (ts>0 && ts<now-120000)) continue;
      if (!t.sell_date) {
        if (!t.low_price || price<t.low_price || price>t.high_price)
          await db.prepare(`UPDATE strategy_entries SET low_price=?,high_price=? WHERE mode=? AND order_uuid=?`)
            .run(Math.min(price,t.low_price||price),Math.max(price,t.high_price||price),mode,t.buy_order_uuid);
        continue;
      }
      const elapsed=(now-timestamp(t.sell_date))/60000;
      const minutes=windows.find(n=>elapsed>=n && elapsed<n+2);
      if (!minutes || !t.sell_order_uuid) continue;
      await db.prepare(`INSERT INTO exit_observations(mode,trade_id,sell_uuid,minutes,sampled_at,price)
        VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(mode,t.id,t.sell_order_uuid,minutes,kst(now),price);
    }
  }
}

export async function performanceReport(db) {
  const versions=[], observations=[];
  for (const [mode,table] of tables) {
    const rows=await db.prepare(`SELECT t.*,e.version,e.setup,e.low_price,e.high_price FROM ${table} t
      LEFT JOIN strategy_entries e ON e.order_uuid=t.buy_order_uuid AND e.mode=?
      WHERE t.status='COMPLETED' AND t.sell_date>=? ORDER BY t.sell_date,t.id`).all(mode,kst(Date.now()-28*86400000));
    const groups=new Map();
    for (const t of rows) {
      const key=[t.bot_id,t.version||"기존",(t.bot_id==="bot_02" ? t.setup?.split("@")[0] : setupOf(t))||"-"].join("|");
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(t);
    }
    for (const [key,trades] of groups) {
      const [bot_id,version,setup]=key.split("|");
      const average=items=>items.length?round(items.reduce((a,b)=>a+b,0)/items.length):null;
      const measured=trades.filter(t=>t.low_price && t.buy_price>0);
      const {count,pnl,win_pct,pf,expectancy,gain,mdd}=metrics(trades);
      versions.push({mode,bot_id,version,setup,count,pnl,win_pct,pf,expectancy,gain,mdd,
        minutes:average(trades.map(t=>(timestamp(t.sell_date)-timestamp(t.buy_date))/60000)),
        mae:average(measured.map(t=>100*Math.min(0,t.low_price/t.buy_price-1))),
        mfe:average(measured.map(t=>100*Math.max(0,t.high_price/t.buy_price-1)))});
    }
    const samples=await db.prepare(`SELECT t.bot_id,t.market,t.sell_date,t.profit_krw,t.sell_price,o.minutes,o.price
      FROM exit_observations o JOIN ${table} t ON t.id=o.trade_id AND t.sell_order_uuid=o.sell_uuid
      WHERE o.mode=? ORDER BY t.sell_date DESC LIMIT 100`).all(mode);
    observations.push(...samples.map(t=>({...t,mode})));
  }
  return {versions,observations};
}
