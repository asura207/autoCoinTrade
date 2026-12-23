import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { ensureStrategyTables, kst } from "../backend/common/strategy_risk.mjs";
import { costHold, lossHold, sampleEquity } from "../backend/common/loss_guard.mjs";
import { validateLiveLedger, recordSellFills } from "../backend/common/sell_ledger.mjs";

const db = new Database(":memory:");
db.exec(`
  CREATE TABLE bots(bot_id TEXT, allocated_capital INT, paper_initial_capital INT);
  INSERT INTO bots VALUES('A',100000,100000),('B',100000,100000);
  CREATE TABLE market_regime_filter(id INT,market_regime TEXT);
  INSERT INTO market_regime_filter VALUES(1,'SIDEWAYS');
  CREATE TABLE trades(id INTEGER PRIMARY KEY,bot_id TEXT,market TEXT,status TEXT,
    sell_date TEXT,profit_krw INT,sell_order_uuid TEXT,buy_order_uuid TEXT);
  CREATE TABLE paper_trades AS SELECT * FROM trades;
  CREATE TABLE bot_positions(bot_id TEXT,market TEXT,status TEXT,volume REAL,buy_amount INT,buy_fee INT);
`);
await ensureStrategyTables(db);
const bot = {bot_id:"A"};
const now = Date.parse("2026-12-21T00:10:00+09:00");
const hold = (market="Z",time=now)=>lossHold(db,"live",bot,market,time);
const sell = (pnl,minutes=0,market="X",id="A",uuid=String(minutes))=>
  db.prepare("INSERT INTO trades(bot_id,market,status,sell_date,profit_krw,sell_order_uuid) VALUES(?,?,'COMPLETED',?,?,?)")
    .run(id,market,kst(now-minutes*60000),pnl,uuid);
sell(-1,30);
assert.match(await hold("X"),/60분/);
assert.equal(await hold("X",now+30*60000),null);
sell(-1,25);
sell(-1,25);
assert.equal(await hold(),null);
sell(-1,20);
assert.match(await hold(),/3연속/);
sell(100,9);
assert.match(await hold(),/3연속/);
assert.equal(await hold("Z",now+40*60000),null);
sell(-2100,8);
sell(1000,7);
assert.match(await hold(),/봇 일일/);
db.exec("DELETE FROM trades");
sell(-6000,6,"Y","B");
assert.match(await hold(),/전체/);
assert.equal(await lossHold(db,"paper",bot,"Z",now),null);
assert.equal(await hold("Z",now+86400000),null);
db.exec("DELETE FROM trades; INSERT INTO bot_positions VALUES('A','X','OPEN',100,10000,5)");
db.exec("INSERT INTO bots VALUES('bot_03',100000,100000)");
const swing = (market,mode="live",time=now) => lossHold(db,mode,{bot_id:"bot_03"},market,time);
sell(-1000,1439,"X","bot_03");
assert.match(await swing("X"),/24시간/);
assert.equal(await swing("X","live",now+60000),null);
assert.equal(await swing("Y"),null);
assert.equal(await swing("X","paper"),null);
sell(-1000,7*1440-2,"X","bot_03");
sell(5000,3000,"X","bot_03");
assert.match(await swing("X","live",now+60000),/7일/);
assert.equal(await swing("X","live",now+120000),null);
db.exec("DELETE FROM trades; DELETE FROM bots WHERE bot_id='bot_03'");
const sample = price=>sampleEquity(db,"live",new Map([["X",{trade_price:price}]]),now);
await sample(130);
await sample(0);
assert.equal(await hold(),null);
await sample(109);
await sample(140);
assert.match(await hold(),/고점/);
for (const regime of ["BEAR","CRASH","HIGH_VOLATILITY_SHOCK"]) {
  db.prepare("UPDATE market_regime_filter SET market_regime=?").run(regime);
  for (const mode of ["paper","live"]) {
    assert.match(await lossHold(db,mode,{bot_id:"B"},"Z",now),new RegExp(regime));
  }
}
// 역추세 봇(bot_05, bot_06, bot_10 Setup B)은 BEAR 허용, CRASH/SHOCK 차단, bot_10 Setup A는 BEAR 차단
db.exec("INSERT INTO bots VALUES('bot_05',100000,100000),('bot_06',100000,100000),('bot_10',100000,100000)");
db.prepare("UPDATE market_regime_filter SET market_regime='BEAR'").run();
for (const mode of ["paper","live"]) {
  assert.equal(await lossHold(db,mode,{bot_id:"bot_05"},"Z",now),null);
  assert.equal(await lossHold(db,mode,{bot_id:"bot_06"},"Z",now),null);
  assert.equal(await lossHold(db,mode,{bot_id:"bot_10"},"Z",now,"B"),null);
  assert.match(await lossHold(db,mode,{bot_id:"bot_10"},"Z",now,"A"),/BEAR/);
}
db.prepare("UPDATE market_regime_filter SET market_regime='CRASH'").run();
assert.match(await lossHold(db,"live",{bot_id:"bot_10"},"Z",now,"B"),/CRASH/);
assert.match(await lossHold(db,"paper",{bot_id:"bot_06"},"Z",now),/CRASH/);
db.exec("DELETE FROM bots WHERE bot_id IN ('bot_05','bot_06','bot_10')");
db.exec("UPDATE market_regime_filter SET market_regime='SIDEWAYS'");
assert.equal(await lossHold(db,"live",{bot_id:"B"},"Z",now),null);
assert.match(await hold(),/고점/);
assert.match(costHold({take_profit_pct:0.15},{orderbook_units:[{ask_price:100.1,bid_price:100}]}),/비용/);
assert.equal(costHold({take_profit_pct:1}),null);

const t={id:24,bot_id:"A",market:"X",buy_order_uuid:"u",status:"HOLDING"};
const p={trade_id:24,bot_id:"A",market:"X",order_uuid:"u",status:"OPEN"};
const partial={...t,id:22,status:"COMPLETED",sell_order_uuid:"s"};
validateLiveLedger([partial,t],[p]);
assert.throws(()=>validateLiveLedger([{...partial,sell_order_uuid:"paper-ask-1"},t],[p]),/모의/);
assert.throws(()=>validateLiveLedger([{...partial,bot_id:"B"},t],[p]),/소유자/);
assert.throws(()=>validateLiveLedger([t],[{...p,trade_id:22}]),/불일치/);
const buy = db.prepare("INSERT INTO trades(status,buy_order_uuid) VALUES(?,'same')");
buy.run("COMPLETED");
buy.run("HOLDING");
assert.throws(()=>buy.run("HOLDING"),/UNIQUE/);

// recordSellFills: intentId=null 부분 체결 시 live_sell_targets 오류 없이 정산 및 buy_fee 음수 방지
const sellDb = new Database(":memory:");
sellDb.exec(`
  CREATE TABLE bot_positions(id INTEGER PRIMARY KEY, bot_id TEXT, market TEXT, volume TEXT, buy_amount REAL, buy_fee REAL, trade_id INT, status TEXT, closed_at TEXT, closing_lock INT);
  CREATE TABLE trades(id INTEGER PRIMARY KEY, bot_id TEXT, market TEXT, buy_order_uuid TEXT, buy_price REAL, buy_date TEXT, buy_reason TEXT, buy_volume TEXT, buy_amount REAL, sell_order_uuid TEXT, sell_price REAL, sell_volume TEXT, sell_amount REAL, sell_date TEXT, profit_krw REAL, profit_pct REAL, status TEXT, sell_reason TEXT);
  INSERT INTO trades(id,bot_id,market,buy_order_uuid,buy_price,buy_date,buy_reason,buy_volume,buy_amount,status) VALUES(1,'bot_06','KRW-BTC','b1',1000,'2026-12-23 09:00:00','grid','10',10000,'HOLDING');
  INSERT INTO bot_positions(id,bot_id,market,volume,buy_amount,buy_fee,trade_id,status,closing_lock) VALUES(1,'bot_06','KRW-BTC','10',10000,1.4,1,'OPEN',1);
`);
const fillRes = await recordSellFills(sellDb, [sellDb.prepare("SELECT * FROM bot_positions WHERE id=1").get()], {
  intentId: null, uuid: "s1", price: 1100, volume: "5", funds: 5500, fee: 2.75, now: "2026-12-23 09:10:00", reason: "partial"
});
assert.equal(fillRes.sold, "5");
const remPos = sellDb.prepare("SELECT volume, buy_fee, closing_lock FROM bot_positions WHERE id=1").get();
assert.equal(remPos.volume, "5");
assert.ok(remPos.buy_fee >= 0);
assert.equal(remPos.closing_lock, 0);
sellDb.close();
db.close();
console.log("PASS loss limits, cooldowns, KST, equity, fees, ledger ownership and partial fills");
