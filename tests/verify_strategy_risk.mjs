import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {blockedReport,sampleBlocked,recordBlocked} from "../backend/common/blocked_signals.mjs";
import {createHash} from "node:crypto";
import {setupStats,currentEntry,strategyVersion,usedTransition,admission,admissionReasons,gridState,gridBudget,gridStop,gridAddSafe,exitQuote,estimatedLossPct,kst,marketStats,metrics,performanceReport,registerEntry,sampleTrades} from "../backend/common/strategy_risk.mjs";
import {evaluateWeeklyStrategyChampions,evaluateStrategy,buildIndicators,runPaperBot,strategyMarkets} from "../backend/common/algo_lab_service.mjs";

const dir=fs.mkdtempSync(path.join(os.tmpdir(),"coin-phase-"));
Object.assign(process.env,{AUTOCOIN_LIBRARY_MODE:"1",AUTOCOIN_FORCE_LIVE_MODE:"1",LIVE_EXECUTOR_OWNER:"node",
  AUTOCOIN_CONFIG_PATH:path.join(dir,"mock.json"),AUTOCOIN_ENV_PATH:path.join(dir,"empty"),
  AUTOCOIN_DB_PATH:path.join(dir,"qa.db"),DB_MODE:"sqlite",PG_SYNC_ENABLED:"false"});
fs.writeFileSync(process.env.AUTOCOIN_CONFIG_PATH, JSON.stringify({trade_mode:"live",access_key:"mock",secret_key:"mock"}));
globalThis.fetch=async()=>{throw Error("network disabled in strategy tests");};
const {runLiveTradingBotsCycle,initializeDatabase,getDb,executeWeeklyBotRotation,executeBotBuyOrder}=await import("../backend/node_server.mjs");
await initializeDatabase();
const db=getDb();
const now=Date.now();
const select=async id=>db.prepare("SELECT * FROM bots WHERE bot_id=?").get(id);
const closed=async (table,id,bot,market,pnl,when=now-3600000,reason="")=>{
  await db.prepare(`INSERT INTO ${table}(bot_id,market,buy_order_uuid,sell_order_uuid,buy_price,buy_volume,buy_amount,buy_date,
    sell_price,sell_volume,sell_amount,sell_date,profit_krw,profit_pct,status,buy_reason)
    VALUES(?,?,?,?,1000,'10',10000,?,1000,'10',10000,?,?,0,'COMPLETED',?)`)
    .run(bot,market,id,"sell-"+id,kst(when-60000),kst(when),pnl,reason);
  if (table==="paper_trades") await registerEntry(db,{mode:"paper",bot:await select(bot),market,order:id,setup:/Setup ([AB])/.exec(reason)?.[1]});
};
try {
  assert.deepEqual(admissionReasons({count:20,gain:11,loss:10},1,8,1),[]);
  assert.equal(admissionReasons({count:19,gain:10,loss:10},0,8.1,0).length,5);
  assert.match(strategyVersion(await select("bot_03")),/^0\.0\.62-/);
  assert.match(strategyVersion(await select("bot_06")),/^0\.0\.62-/);
  for (const id of ["bot_07","bot_08"]) assert.match(strategyVersion(await select(id)),/^0\.0\.62-/);
  assert.equal(gridBudget(100000,[]),10000);
  assert.equal(gridBudget(100000,[{buy_amount:21990,buy_fee:10}]),8000);
  assert.equal(gridBudget(100000,[{buy_amount:30000}]),0);
  assert.equal(gridBudget(100000,[{}]),0);
  for (const [id,previous] of [["bot_02","0.0.44"],["bot_05","0.0.55"]]) {
    const bot = await select(id);
    const version = strategyVersion(bot);
    assert.match(version,/^0\.0\.58-/);
    assert.equal(currentEntry(bot,{version}),true);
    assert.equal(currentEntry(bot,{version:version.replace("0.0.58",previous)}),false);
  }
  for (const id of ["bot_04","bot_09"]) {
    const bot = await select(id);
    const version = strategyVersion(bot);
    assert.match(version,/^0\.0\.60-/);
    assert.equal(currentEntry(bot,{version}),true);
    assert.equal(currentEntry(bot,{version:version.replace("0.0.60","0.0.55")}),false);
  }
  const cold=await executeWeeklyBotRotation({forcedCapital:500000,skipLiveAccountSync:true});
  assert.ok(cold.cash_hold);
  assert.deepEqual(cold.elected_bots,[]);
  await db.exec("UPDATE bots SET is_selected_for_live=1,is_running=1,allocated_capital=100000,virtual_krw=100000 WHERE bot_id='bot_01'");
  const buy=async()=>executeBotBuyOrder({bot_id:"bot_01"},"KRW-XRP",10000,1000,"test",{skipUpbitApi:true,skipDelay:true});
  assert.equal(await buy(),false);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM live_order_intents").get()).n,0);
  for(let i=0;i<20;i++) {
    await closed("paper_trades","a"+i,"bot_01","KRW-BTC",500);
    await closed("paper_trades","b"+i,"bot_10","KRW-BTC",300,now-86400000,"[Setup B 반등]");
  }
  await closed("paper_trades","badA","bot_10","KRW-BTC",-10000,now,"[Setup A 돌파]");
  await closed("paper_trades","old","bot_01","KRW-BTC",-150000);
  await db.exec("UPDATE strategy_entries SET version='obsolete' WHERE order_uuid='old'");
  await closed("paper_trades","legacy","bot_01","KRW-BTC",-150000);
  await db.exec("DELETE FROM strategy_entries WHERE order_uuid='legacy'");
  const ev=await evaluateWeeklyStrategyChampions(db);
  assert.equal(ev.by_bot_id.bot_01.sample.count,20);
  assert.ok(ev.by_bot_id.bot_10.sample.pnl<0);
  assert.deepEqual(admission.reasons({...ev.by_bot_id.bot_10,period_mdd_pct:9}),["봇 전체 MDD 8% 초과"]);
  const jack=await select("bot_10");
  const changed={...jack,config_json:JSON.stringify({...JSON.parse(jack.config_json),rvol_dip:9})};
  assert.equal(strategyVersion(changed,"A"),strategyVersion(jack,"A"));
  assert.notEqual(strategyVersion(changed,"B"),strategyVersion(jack,"B"));
  assert.equal(ev.evaluation_days,28);
  assert.equal(ev.by_bot_id.bot_01.live_eligible,true);
  assert.equal(ev.by_bot_id.bot_10.live_eligible,true);
  assert.ok(ev.by_bot_id.bot_10.setups.A.reasons.length);
  assert.equal(ev.by_bot_id.bot_10.setups.B.reasons.length,0);
  assert.ok(admission.reasons(ev.by_bot_id.bot_10,"A").length);
  assert.deepEqual(admission.reasons(ev.by_bot_id.bot_10,"B"),[]);
  assert.ok(admission.reasons(ev.by_bot_id.bot_10,null).length);
  assert.ok(ev.by_bot_id.bot_10.rotation_score>0);
  assert.equal(ev.by_bot_id.bot_10.ranked_setup,"B");
  assert.equal(ev.by_bot_id.bot_10.setups.A.remaining,19);
  assert.equal(ev.by_bot_id.bot_10.setups.B.remaining,0);
  assert.match(await admission.check(db,jack,"KRW-XRP",10000,"A",ev),/Setup A 청산 1\/20건/);
  assert.match(await admission.check(db,jack,"KRW-XRP",10000,null,ev),/판별 불가/);
  const flags={...JSON.parse(jack.config_json),setup_a_enabled:true,setup_b_enabled:false};
  const disabled={...jack,config_json:JSON.stringify(flags)};
  for (const key of ["A","B"]) assert.equal(strategyVersion(disabled,key),strategyVersion(jack,key));
  // 기존 체크박스 값을 포함한 버전은 저장된 설정이 그 버전과 일치할 때만 연결한다.
  const common=[jack.stop_loss_pct,jack.take_profit_pct,jack.min_volume_krw];
  const values=Object.keys(flags).sort().filter(k=>!/^(setup_a_|rvol_breakout|max_vwap_breakout_gap_pct$)/.test(k)).map(k=>[k,flags[k]]);
  const legacyB={setup:"B",config_snapshot:JSON.stringify([disabled.config_json,...common]),
    version:"0.0.44-B-"+createHash("sha256").update(JSON.stringify([values,...common])).digest("hex").slice(0,10)};
  assert.equal(currentEntry(jack,legacyB),false);
  for (const setup of ["A","B"]) {
    const version=strategyVersion(jack,setup);
    assert.ok(version.startsWith("0.0.60-"+setup+"-"));
    assert.equal(currentEntry(jack,{setup,version}),true);
    assert.equal(currentEntry(jack,{setup,version:version.replace("0.0.60","0.0.44")}),false);
  }
  const withFlags={...legacyB,version:legacyB.version.replace("0.0.44","0.0.60")};
  assert.equal(currentEntry(jack,withFlags),true);
  assert.equal(currentEntry(changed,withFlags),false);
  assert.equal(currentEntry(jack,{...withFlags,config_snapshot:"[]"}),false);
  await db.prepare("UPDATE bots SET config_json=? WHERE bot_id='bot_10'").run(disabled.config_json);
  const blocked=await evaluateWeeklyStrategyChampions(db);
  assert.equal(blocked.by_bot_id.bot_10.setups.B.count,20);
  assert.equal(blocked.by_bot_id.bot_10.live_eligible,false);
  assert.match(await admission.check(db,disabled,"KRW-XRP",10000,"B",blocked),/Setup B 청산 20\/20건.*비활성/);
  await db.prepare("UPDATE bots SET config_json=? WHERE bot_id='bot_10'").run(jack.config_json);
  const sample=Array.from({length:20},()=>({setup:"A",profit_krw:100}));
  const loss=setupStats(sample,100000,{}, {A:-3000}).A;
  assert.equal(loss.ret,-1);
  assert.equal(loss.expectancy,100);
  assert.equal(loss.passed,false);
  assert.equal(setupStats(sample,100000,{}, {},jack,new Set(["A"])).A.passed,false);
  for (const name of ["future","undated","nullPnl","tooOld"]) {
    await closed("paper_trades",name,"bot_10","KRW-BTC",500,
      name==="future"?now+86400000:name==="tooOld"?now-29*86400000:now,"[Setup A 돌파]");
  }
  await db.exec("UPDATE paper_trades SET sell_date=NULL WHERE buy_order_uuid='undated'; UPDATE paper_trades SET profit_krw=NULL WHERE buy_order_uuid='nullPnl'");
  const clean=(await evaluateWeeklyStrategyChampions(db)).by_bot_id.bot_10;
  assert.equal(clean.setups.A.count,1);
  assert.equal(clean.setups.B.passed,true);
  await db.exec("DELETE FROM paper_trades WHERE buy_order_uuid IN ('future','undated','nullPnl','tooOld')");
  // 평가 시세를 확인할 수 없는 보유분은 표본에 넣지 않고 봇 전체 MDD 판정을 보류한다.
  await db.prepare("UPDATE paper_trades SET status='HOLDING',sell_date=NULL,profit_krw=NULL WHERE buy_order_uuid='badA'").run();
  const pending=(await evaluateWeeklyStrategyChampions(db)).by_bot_id.bot_10;
  assert.equal(pending.setups.A.count,0);
  assert.equal(pending.setups.A.unrealized_krw,null);
  assert.equal(pending.setups.B.passed,true);
  assert.equal(pending.live_eligible,false);
  assert.match(pending.hold_reasons.join(" "),/낙폭 확인 대기/);
  await db.prepare("UPDATE paper_trades SET status='COMPLETED',sell_date=?,profit_krw=-10000 WHERE buy_order_uuid='badA'").run(kst(now));
  const b=await select("bot_01");
  assert.match(await admission.check(db,b,"KRW-XRP",10000,null,ev),/AI 판단/);
  await db.prepare("INSERT OR REPLACE INTO system_settings (key,value,updated_at) VALUES ('dual_ai_flash_state_json',?,?)")
    .run(JSON.stringify({bot_overrides:{}}),kst(now-60000));
  await db.prepare("UPDATE market_regime_filter SET updated_at=? WHERE id=1").run(kst(now));
  assert.match(await admission.check(db,b,"KRW-XRP",40001,null,ev),/40%/);
  assert.equal(await buy(),true);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM strategy_entries WHERE mode='live' AND order_uuid IS NOT NULL").get()).n,1);
  await closed("trades","x1","bot_01","KRW-SOL",-100,now-120000);
  await closed("trades","x2","bot_01","KRW-SOL",-200,now-60000);
  assert.match(await admission.check(db,b,"KRW-SOL",5000,null,ev),/2연속/);
  assert.equal((await marketStats(db,now+6*3600000))[0].until,null);
  await closed("trades","x3","bot_01","KRW-SOL",-100,now);
  assert.ok((await marketStats(db,now+23*3600000))[0].until);
  assert.equal((await marketStats(db,now+24*3600000))[0].until,null);
  const tickers=new Map([["KRW-SOL",{trade_price:1020}],["KRW-XRP",{trade_price:950}]]);
  for (const min of [15,30,60,240]) {
    await sampleTrades(db,tickers,now+min*60000);
    await sampleTrades(db,tickers,now+min*60000);
  }
  assert.equal((await performanceReport(db)).observations.filter(o=>o.sell_date===kst(now)).length,4);
  assert.equal((await db.prepare("SELECT low_price FROM strategy_entries WHERE mode='live'").get()).low_price,950);
  assert.equal(metrics([{profit_krw:300},{profit_krw:-200}]).expectancy,50);
  const gridBot=await select("bot_06");
  const held=[];
  for (let n=1;n<=3;n++) {
    const grid=await gridState(db,"paper","KRW-XRP",held);
    assert.equal(grid.count,n-1);
    await registerEntry(db,{mode:"paper",bot:gridBot,market:"KRW-XRP",grid,order:"grid"+n});
    held.push({order_uuid:"grid"+n,id:n,avg_buy_price:1000,buy_amount:10000,volume:10});
  }
  held.pop();
  const state=await gridState(db,"paper","KRW-XRP",held);
  assert.equal(state.count,3);
  assert.notEqual((await gridState(db,"paper","KRW-XRP",[])).cycle,state.cycle);
  assert.ok(gridStop(held,930,{}));
  assert.equal(gridStop(held.slice(0,1),950,{}),null);
  assert.ok(gridStop(held,950,{}));
  assert.ok(gridStop(held,965,{grid_market_loss_pct:3,grid_multi_loss_pct:5}));
  const book = {updated_at_ms:now,orderbook_units:[{bid_price:960}]};
  assert.deepEqual(exitQuote(book,now),{bid:960});
  assert.deepEqual(exitQuote(book,now+5001),{});
  assert.equal(gridStop(held,962,{grid_market_loss_pct:4}),null);
  assert.ok(gridStop(held,962,{grid_market_loss_pct:4},{bid:960}));
  assert.ok(gridStop(held,961,{grid_market_loss_pct:4}));
  assert.equal(gridAddSafe(held,965,{grid_market_loss_pct:4}),false);
  assert.equal(gridAddSafe(held,970,{grid_market_loss_pct:4}),true);
  assert.equal(gridAddSafe([{avg_buy_price:1000}],970,{}),false);
  const mixed=[{buy_amount:10000,buy_fee:5,volume:10},{buy_amount:9000,buy_fee:5,volume:10}];
  assert.equal(gridStop(mixed,930,{}),null);
  assert.ok(estimatedLossPct(mixed,930)>2 && estimatedLossPct(mixed,930)<3);
  const check=(cycleCount,dump,bullish=true)=>evaluateStrategy("bot_06",{price:969},
    {m60:{rsi:35,ema20:970},m15:{closedBullish:bullish,closed:{trade_price:968}}},held,
    {cycleCount,btcContext:{isWaterfallDump:dump}});
  assert.equal(check(2,false).signal,"BUY");
  assert.equal(check(2,false,false).signal,"HOLD");
  assert.equal(check(3,false).signal,"HOLD");
  assert.equal(check(2,true).signal,"HOLD");
  const rows=Array.from({length:100},(_,i)=>({trade_price:100+i,opening_price:99+i,high_price:101+i,low_price:99+i-i%4,candle_acc_trade_volume:1}));
  const md={price:199,candles:{day:rows,m60:rows,m15:rows}};
  const custom=buildIndicators(md,{params:{ma_period:5,lookback_days:4,atr_period:3,bb_period:8,bb_std:3,fast_period:4,slow_period:10,signal_period:4}});
  const defaults=buildIndicators(md);
  assert.equal(custom.day.ma20,197);
  assert.equal(custom.m15.bb.mid,195.5);
  assert.notEqual(custom.m60.atr14,defaults.m60.atr14);
  assert.notEqual(custom.day.momentum7dPct,defaults.day.momentum7dPct);
  assert.notDeepEqual(custom.m15.macdSeries,defaults.m15.macdSeries);
  const local=await strategyMarkets(new Map([["KRW-Z",md]]),"bot_05",{candle_unit:"minutes/5"},async(m,u)=>u==="minutes/5"?rows.slice(1):[]);
  assert.equal(local.get("KRW-Z").candles.m15.length,99);
  assert.equal(md.candles.m15.length,100);
  // 메모리 쿨다운이 비어 있어도 원장의 직전 매도 이력으로 재진입을 차단한다.
  // 이전 성과 평가용 대규모 손실을 전일로 옮겨 쿨다운만 격리한다.
  await db.prepare("UPDATE paper_trades SET sell_date=? WHERE profit_krw < -10000").run(kst(now-86400000));
  await closed("paper_trades","cool","bot_06","KRW-Z",-100,now);
  const mdMap=new Map([["KRW-BTC",{price:100,indicators:{m15:{cur:{opening_price:100,trade_price:100}}}}],
    ["KRW-Z",{price:99,indicators:{m15:{bb:{lower:100},rsi:20,closedBullish:true,closed:{low_price:98,opening_price:98,trade_price:99}},m60:{rsi:40,ema20:100,closedEma20:100,closedEma60:99}}}]]);
  const ctx={mdMap,universe:["KRW-Z"],tickerMap:new Map([["KRW-Z",{acc_trade_price_24h:1e14}]])};
  await runPaperBot(db,gridBot,ctx);
  const opens=()=>db.prepare("SELECT count(*) AS n FROM paper_bot_positions WHERE status='OPEN'").get();
  assert.equal((await opens()).n,0);
  await db.prepare("UPDATE paper_trades SET sell_date=? WHERE buy_order_uuid='cool'").run(kst(now-901000));
  await runPaperBot(db,gridBot,ctx);
  assert.equal((await opens()).n,0);
  await db.prepare("UPDATE paper_trades SET sell_date=? WHERE buy_order_uuid='cool'").run(kst(now-3601000));
  await runPaperBot(db,gridBot,ctx);
  assert.equal((await opens()).n,1);
  await db.exec("UPDATE market_regime_filter SET market_regime='BEAR'");
  mdMap.get("KRW-Z").price=85;
  await runPaperBot(db,gridBot,ctx);
  assert.equal((await opens()).n,0,"하락장 신규 진입 제한 중에도 그리드 손절 허용");
  await db.exec("UPDATE market_regime_filter SET market_regime='SIDEWAYS'");
  const flip = "ST240@2026-12-12 09:00:00";
  const stBot = await select("bot_02");
  await registerEntry(db,{mode:"live",bot:stBot,market:"KRW-BTC",key:"not-filled",setup:flip});
  assert.equal(await usedTransition(db,"live","KRW-BTC",flip), false);
  await registerEntry(db,{mode:"live",bot:stBot,market:"KRW-BTC",order:"confirmed-st",setup:flip});
  const {default: Database} = await import("better-sqlite3");
  const reopened = new Database(process.env.AUTOCOIN_DB_PATH,{readonly:true});
  assert.equal(await usedTransition(reopened,"live","KRW-BTC",flip), true);
  assert.equal(await usedTransition(reopened,"paper","KRW-BTC",flip), false);
  assert.equal(await usedTransition(reopened,"live","KRW-ETH",flip), false);
  assert.equal(await usedTransition(reopened,"live","KRW-BTC",flip.replace("240","60")), false);
  assert.equal(await usedTransition(reopened,"live","KRW-BTC",flip.replace("09:","13:")), false);
  await closed("paper_trades","old-st","bot_02","KRW-XRP",10,now,"1시간봉 SuperTrend 상승 전환");
  assert.equal(await usedTransition(reopened,"paper","KRW-XRP","ST60@"+kst(now-3600000)),true);
  assert.equal(await usedTransition(reopened,"paper","KRW-XRP","ST240@"+kst(now-3600000)),false);
  reopened.close();
  await db.exec("UPDATE bots SET is_running=0,is_selected_for_live=0; UPDATE bots SET is_running=1,is_selected_for_live=1,allocated_capital=100000,virtual_krw=100000 WHERE bot_id='bot_03'");
  const market="KRW-BTC";
  const opts={skipUpbitApi:true,skipDelay:true,rankMapOverride:{[market]:{rank:1,momPct:10}},
    mdMapOverride:new Map([[market,{price:100,indicators:{m240:{closes:[98,99,100],ma20:98,ma60:96}}}]]),
    tickerMapOverride:new Map([[market,{trade_price:100,acc_trade_price_24h:1e15}]])};
  await runLiveTradingBotsCycle(opts);
  const signal=(await blockedReport(db)).recent.find(t=>t.bot_id==="bot_03");
  assert.match(signal.reason,/청산 20건/);
  assert.equal((await select("bot_03")).virtual_krw,100000);
  assert.equal((await db.prepare("SELECT count(*) n FROM live_order_intents WHERE bot_id='bot_03'").get()).n,0);
  await recordBlocked(db,signal,signal.at_ms);
  const prices=new Map([[market,{trade_price:110}]]);
  await sampleBlocked(db,prices,signal.at_ms+33*60000);
  for (const min of [60,240]) await sampleBlocked(db,prices,signal.at_ms+min*60000);
  const saved=(await blockedReport(db)).recent.filter(t=>t.bot_id==="bot_03");
  assert.equal(saved.length,1);
  assert.equal(saved[0].pct30,null);
  assert.equal(Math.round(saved[0].pct60),10);
  assert.equal(Math.round(saved[0].pct240),10);
  console.log("PASS strategy admission, cash, markets, setups, grid, cooldown, version, indicators and exit observations");
} finally {
  await db.close();
  fs.rmSync(dir,{recursive:true,force:true});
}
