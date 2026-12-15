// 시그널 관측 전용. 주문, 잔액, 포지션은 변경하지 않는다.
const horizons = [30, 60, 240];
export async function ensureBlockedSignals(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS blocked_signals (
      bot_id TEXT NOT NULL, market TEXT NOT NULL, version TEXT NOT NULL, setup TEXT NOT NULL,
      at_ms BIGINT NOT NULL, price DOUBLE PRECISION NOT NULL, reason TEXT NOT NULL,
      signal_reason TEXT NOT NULL, bucket BIGINT NOT NULL,
      pct30 DOUBLE PRECISION, pct60 DOUBLE PRECISION, pct240 DOUBLE PRECISION,
      PRIMARY KEY(bot_id,market,version,setup,bucket)
    );
    CREATE INDEX IF NOT EXISTS idx_blocked_time ON blocked_signals(at_ms);
  `);
}

export async function recordBlocked(db, {bot_id,market,version,setup,price,reason,signal_reason}, now=Date.now()) {
  if (!Number.isFinite(price) || price<=0 || !reason || !version) return;
  // 10초마다 반복되는 같은 신호는 15분 구간의 첫 관측만 사용한다.
  await db.prepare(`INSERT INTO blocked_signals
    (bot_id,market,version,setup,at_ms,price,reason,signal_reason,bucket)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`)
    .run(bot_id,market,version,setup||"-",now,price,reason,signal_reason||"",Math.floor(now/900000));
}

export async function sampleBlocked(db,tickers,now=Date.now()) {
  for (const n of horizons) {
    const end=now-n*60000;
    const rows=await db.prepare(`SELECT bot_id,market,version,setup,bucket,price FROM blocked_signals
      WHERE at_ms>? AND at_ms<=? AND pct${n} IS NULL`).all(end-120000,end);
    for (const row of rows) {
      const ticker=tickers.get(row.market);
      const price=Number(ticker?.trade_price);
      if (!(price>0) || !Number.isFinite(price) || Number(ticker.timestamp)<now-120000) continue;
      await db.prepare(`UPDATE blocked_signals SET pct${n}=?
        WHERE bot_id=? AND market=? AND version=? AND setup=? AND bucket=? AND pct${n} IS NULL`)
        .run(100*(price/row.price-1),row.bot_id,row.market,row.version,row.setup,row.bucket);
    }
  }
}

export async function blockedReport(db,now=Date.now()) {
  const since=now-28*86400000;
  const totals=await db.prepare(`SELECT bot_id,version,setup,COUNT(*) AS signals,
    COUNT(pct240) AS observed,AVG(pct30) AS pct30,AVG(pct60) AS pct60,AVG(pct240) AS pct240
    FROM blocked_signals WHERE at_ms>=? GROUP BY bot_id,version,setup ORDER BY bot_id,version,setup`).all(since);
  const recent=await db.prepare("SELECT * FROM blocked_signals WHERE at_ms>=? ORDER BY at_ms DESC LIMIT 100").all(since);
  return {totals,recent};
}
