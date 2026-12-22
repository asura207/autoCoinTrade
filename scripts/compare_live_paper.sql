-- SQLite, read only. Bind :start_kst and :end_kst as YYYY-MM-DD HH:MM:SS.
-- Select mutual nearest entries so neither ledger row is counted twice.
WITH candidates AS (
  SELECT l.bot_id, l.id AS live_id, p.id AS paper_id,
         l.buy_amount AS live_basis, p.buy_amount AS paper_basis,
         l.profit_krw AS live_gain, p.profit_krw AS paper_gain,
         ABS(unixepoch(l.buy_date)-unixepoch(p.buy_date)) AS gap,
         ABS(unixepoch(l.sell_date)-unixepoch(p.sell_date)) AS exit_gap,
         10000.0*(l.buy_price*1.0/p.buy_price-1) AS entry_bps,
         10000.0*(l.sell_price*1.0/p.sell_price-1) AS exit_bps
  FROM trades l JOIN paper_trades p ON p.bot_id=l.bot_id AND p.market=l.market
    AND p.buy_date BETWEEN datetime(l.buy_date,'-15 minutes') AND datetime(l.buy_date,'+15 minutes')
  WHERE l.status='COMPLETED' AND p.status='COMPLETED'
    AND l.buy_date>=:start_kst AND p.buy_date>=:start_kst
    AND l.sell_date<=:end_kst AND p.sell_date<=:end_kst
    AND l.buy_amount>0 AND p.buy_amount>0
    AND EXISTS (SELECT 1 FROM live_order_intents i
      WHERE i.side='BUY' AND i.status='CONFIRMED' AND i.upbit_order_uuid=l.buy_order_uuid)
), ranked AS (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY live_id ORDER BY gap,paper_id) AS live_rank,
         ROW_NUMBER() OVER (PARTITION BY paper_id ORDER BY gap,live_id) AS paper_rank
  FROM candidates
)
SELECT bot_id, COUNT(*) AS pairs, SUM(live_gain) AS live_krw, SUM(paper_gain) AS paper_krw,
       ROUND(100.0*SUM(live_gain)/SUM(live_basis),5) AS live_pct,
       ROUND(100.0*SUM(paper_gain)/SUM(paper_basis),5) AS paper_pct,
       ROUND(AVG(100.0*live_gain/live_basis - 100.0*paper_gain/paper_basis),5) AS mean_gap_pp,
       ROUND(AVG(gap),1) AS mean_entry_seconds, SUM(exit_gap>900) AS divergent_exits,
       ROUND(AVG(entry_bps),2) AS mean_entry_bps, ROUND(AVG(exit_bps),2) AS mean_exit_bps
FROM ranked WHERE live_rank=1 AND paper_rank=1 GROUP BY bot_id;
