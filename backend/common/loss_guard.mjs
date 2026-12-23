// All ledger timestamps are KST. Paper and live capital must never be pooled.
const kst = ms => new Date(ms + 9*3600000).toISOString().slice(0,19).replace("T"," ");
const ledger = mode => mode === "paper"
  ? ["paper_trades","paper_bot_positions","paper_initial_capital"]
  : ["trades","bot_positions","allocated_capital"];

export function costHold(bot, book) {
  const top = book?.orderbook_units?.[0];
  const ask = Number(top?.ask_price), bid = Number(top?.bid_price);
  const spread = ask >= bid && bid > 0 ? 100*(ask-bid)/bid : Number(book?.spread_pct || 0);
  const impact = Math.max(0, Number(book?.estimated_impact_bps)||0)/100;
  const cost = Math.max(0.10 + spread + impact,
    bot.bot_id === "bot_06" ? Number(book?.grid_round_trip_pct ?? 0) : 0); // 0.05% each way
  const target = Number(bot.take_profit_pct);
  if (target > 0 && target <= cost) return "익절 목표가 예상 왕복 비용 이하 ("+cost.toFixed(3)+"%)";
  return null;
}

// Keep the intraday high across restarts. Ignore incomplete marks instead of
// interpreting a missing quote as a write-off. Cash transfers are not P&L.
export async function sampleEquity(db, mode, quotes, now=Date.now()) {
  const [table,positions,capital] = ledger(mode);
  const day = kst(now).slice(0,10);
  const rows = await db.prepare(`SELECT b.bot_id,b.${capital} AS capital,
    (SELECT COALESCE(SUM(profit_krw),0) FROM ${table} t WHERE t.bot_id=b.bot_id
      AND t.status='COMPLETED' AND t.sell_date>=? AND t.sell_date<=?) AS realized,
    p.market,p.volume,p.buy_amount,p.buy_fee FROM bots b LEFT JOIN ${positions} p
    ON p.bot_id=b.bot_id AND p.status='OPEN' WHERE b.${capital}>0`).all(day+" 00:00:00",kst(now));
  const marks = new Map();
  for (const r of rows) {
    if (!marks.has(r.bot_id)) marks.set(r.bot_id,{value:Number(r.realized),capital:Number(r.capital)});
    if (!r.market) continue;
    const mark = marks.get(r.bot_id);
    const price = Number(quotes.get(r.market)?.trade_price);
    mark.value += price>0 ? price*Number(r.volume)*0.9995-Number(r.buy_amount)-Number(r.buy_fee||0) : NaN;
  }
  for (const [id,{value,capital}] of marks) {
    if (!Number.isFinite(value)) continue;
    await db.prepare(`INSERT INTO daily_equity_guard(mode,bot_id,day,peak,blocked) VALUES(?,?,?,?,0)
      ON CONFLICT(mode,bot_id,day) DO UPDATE SET
      blocked=CASE WHEN daily_equity_guard.peak-excluded.peak>=? THEN 1 ELSE daily_equity_guard.blocked END,
      peak=CASE WHEN excluded.peak>daily_equity_guard.peak THEN excluded.peak ELSE daily_equity_guard.peak END
      WHERE daily_equity_guard.blocked=0 AND
        (excluded.peak>daily_equity_guard.peak OR daily_equity_guard.peak-excluded.peak>=?)`)
      .run(mode,id,day,value,capital*0.02,capital*0.02);
  }
}

export const momentumMaxRatio = 0.20;
export const momentumWindowMs = 7 * 86400000;

// Only losing exits consume the rolling budget. Profits cannot reset the lock.
export function momentumHold(losses, capital, now) {
  let used = 0;
  for (const {sell_date, profit_krw} of losses) {
    const age = now - Date.parse(sell_date.replace(" ", "T") + "+09:00");
    if (profit_krw >= 0 || age < 0 || age >= momentumWindowMs) continue;
    if (age < 86400000) return "모멘텀 동일 종목 손실 후 24시간 대기";
    used -= Number(profit_krw);
  }
  return used > 0 && used >= capital * 0.02 ? "모멘텀 종목별 7일 손실 누계 2% 도달" : null;
}

export async function lossHold(db,mode,bot,market,now=Date.now(),setup=null) {
  const [table,,capital] = ledger(mode);
  const day = kst(now).slice(0,10);
  const regime = await db.prepare("SELECT market_regime FROM market_regime_filter WHERE id=1").get();
  const isCounterTrend = bot.bot_id === "bot_05" || bot.bot_id === "bot_06" || (bot.bot_id === "bot_10" && setup === "B");
  if (["CRASH","HIGH_VOLATILITY_SHOCK"].includes(regime?.market_regime) ||
      (regime?.market_regime === "BEAR" && !isCounterTrend))
    return "시장 하락·급변 진입 보류 ("+regime.market_regime+")";
  const mark = await db.prepare("SELECT blocked FROM daily_equity_guard WHERE mode=? AND bot_id=? AND day=?")
    .get(mode,bot.bot_id,day);
  if (Number(mark?.blocked)) return "당일 평가 고점 대비 기준 자금 2% 하락";
  const base = await db.prepare(`SELECT SUM(${capital}) AS total,
    MAX(CASE WHEN bot_id=? THEN ${capital} ELSE 0 END) AS own FROM bots WHERE ${capital}>0`).get(bot.bot_id);
  if (bot.bot_id === "bot_03") {
    const losses = await db.prepare(`SELECT sell_date, profit_krw FROM ${table}
      WHERE bot_id=? AND market=? AND status='COMPLETED' AND profit_krw<0 AND sell_date>? AND sell_date<=?`)
      .all(bot.bot_id, market, kst(now - momentumWindowMs), kst(now));
    const hold = momentumHold(losses, base.own, now);
    if (hold) return hold;
  }
  // Reconstruct running realized losses so later exits cannot lift a daily halt.
  const rows = await db.prepare(`SELECT bot_id,MAX(sell_date) AS closed,MAX(id) AS last_id,SUM(profit_krw) AS profit_krw
    FROM ${table} WHERE status='COMPLETED' AND sell_date>=? AND sell_date<=?
    GROUP BY bot_id,market,COALESCE(NULLIF(sell_order_uuid,''),CAST(id AS TEXT)) ORDER BY closed,last_id`).all(day+" 00:00:00",kst(now));
  let total=0, own=0;
  for (const r of rows) {
    total+=Number(r.profit_krw);
    if (r.bot_id===bot.bot_id) own+=Number(r.profit_krw);
    if (base.total>0 && total<=-0.03*base.total) return "전체 일일 실현 손실 3% 도달";
    if (base.own>0 && own<=-0.02*base.own) return "봇 일일 실현 손실 2% 도달";
  }
  // A multi-leg grid close counts as one exit. Cooldowns cross midnight.
  const recent = await db.prepare(`WITH exits AS (
    SELECT market,MAX(sell_date) AS closed,SUM(profit_krw) AS pnl,MAX(id) AS last_id
    FROM ${table} WHERE bot_id=? AND status='COMPLETED' AND sell_date<=?
    GROUP BY market,COALESCE(NULLIF(sell_order_uuid,''),CAST(id AS TEXT))
  ), streaks AS (
    SELECT market,closed,pnl,SUM(CASE WHEN pnl<0 THEN 1 ELSE 0 END)
      OVER (ORDER BY closed,last_id ROWS BETWEEN 2 PRECEDING AND CURRENT ROW) AS losses
    FROM exits
  ) SELECT market,losses FROM streaks WHERE closed>? AND pnl<0`)
    .all(bot.bot_id,kst(now),kst(now-3600000));
  if (recent.some(r=>Number(r.losses)===3)) return "봇 3연속 손실 후 60분 대기";
  return recent.some(r=>r.market===market) ? "동일 종목 손실 후 60분 대기" : null;
}
