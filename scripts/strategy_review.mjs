// Usage: node scripts/strategy_review.mjs <candle-directory> BTC > BTC.jsonl
// Supply ascending Upbit responses in {BTC,ETH,XRP}{15,days}.json.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import {simulateBarByBarBacktest} from "../backend/common/backtest_service.mjs";

const [dir, symbol, mode = "baseline", onlyBot] = process.argv.slice(2);
const markets = ["BTC", "ETH", "XRP"];
assert.ok(markets.includes(symbol));
function read(name, step) {
  const rows = JSON.parse(fs.readFileSync(path.join(dir, name + ".json")));
  assert.ok(rows.length >= (step === 15 ? 9664 : 160));
  for (let i = 1; i < rows.length; i++) {
    const time = row => Date.parse(row.candle_date_time_utc + "Z");
    const delta = time(rows[i])-time(rows[i-1]);
    assert.ok(delta > 0 && delta % (step*60000) === 0);
    if (delta > step*60000) console.error(name, "gap", rows[i-1].candle_date_time_kst, rows[i].candle_date_time_kst);
  }
  return rows;
}
const history = read(symbol+"15", 15);
const daily = Object.fromEntries(markets.map(m => ["KRW-"+m,read(m+"days",1440)]));
const market = "KRW-"+symbol;
const dayCandles = daily[market];
delete daily[market];
const end = Date.parse(history.at(-1).candle_date_time_utc+"Z")+900000;
const warmupBars = 1024;
assert.ok(["baseline","compare"].includes(mode));
const compare = mode === "compare";
const alternatives = {
  6: {grid_market_loss_pct:4},
  7: {rsi_max:70},
  10: {min_lrc_tp_pct:0.8}
};
for (const i of compare ? [6,7,10] : [6,3,5,8,7,10,1,2,4,9]) {
  const botId = "bot_"+String(i).padStart(2,"0");
  if (onlyBot && onlyBot !== botId) continue;
  for (const days of compare ? [60,30] : [90,60,30]) {
    const until = compare && days === 60 ? end-30*86400000 : end;
    const start = until-days*86400000;
    const first = history.findIndex(row => Date.parse(row.candle_date_time_utc+"Z") === start);
    assert.ok(first >= warmupBars);
    const candles = history.slice(first-warmupBars).filter(row => Date.parse(row.candle_date_time_utc+"Z") < until);
    const variants = compare ? ["base","alternative"] : i===6 ? ["base","guard","free"] : ["base"];
    for (const variant of variants) {
      const holds = {};
      const free = variant==="free";
      const rate = free ? 0 : 0.0005;
      const cost = ((1+rate)/(1-rate))**2 - 1;
      const r = simulateBarByBarBacktest({
        botId, market, candles, dayCandles, universeDayCandlesMap:daily,
        initialCapital:1000000, warmupBars, useArenaWindows:true,
        params: variant==="alternative" ? alternatives[i] : {},
        entryFilter: variant==="guard" ? ind => ind.m15.bb.mid > ind.price*(1+2*cost) : null,
        feeRate:rate, slippageBps:free ? 0 : 5,
        onEntryEvaluation(sig) {
          if (sig.signal!=="HOLD") return;
          const reason = sig.reason.split(/[(:（]/)[0].replace(/[+-]?[\d.]+/g,"#").trim();
          holds[reason]=(holds[reason]||0)+1;
        }
      });
      assert.equal(r.entry_count,r.open_count+r.trade_count);
      assert.equal(Date.parse(candles[warmupBars].candle_date_time_utc+"Z"),start);
      console.log(JSON.stringify({symbol,i,days,variant,entries:r.entry_count,open:r.open_count,
        pnl:r.final_equity-1000000,mdd:r.mdd_pct,holds,trades:r.trades}));
    }
  }
}
