// 수량은 10^-8 단위로 분배한다. 원화 나눗셈의 나머지는 마지막 체결분에 남긴다.
export function units(value) {
  const str = String(value);
  const decimal = /e/i.test(str) ? Number(value).toFixed(12) : str;
  if (!/^\d+(\.\d+)?$/.test(decimal)) throw new Error("Invalid order volume");
  const [whole, frac = ""] = decimal.split(".");
  return BigInt(whole + frac.padEnd(8, "0").slice(0, 8));
}

export function quantity(n) {
  const digits = String(n).padStart(9, "0");
  return (digits.slice(0, -8) + "." + digits.slice(-8)).replace(/\.?0+$/, "");
}

const share = (amount, part, total) => Number(BigInt(Math.round(Number(amount) || 0)) * part / total);

export async function recordSellFills(db, positions, { intentId, uuid, price, volume, funds, fee, now, reason }) {
  const available = positions.reduce((acc, p) => acc + units(p.volume), 0n);
  let left = volume == null ? available : units(volume);
  if (left <= 0n || left > available) throw new Error("매도 체결량과 보유 수량 불일치");
  const sold = quantity(left);
  const partial = left < available;
  if (intentId) {
    // 인텐트 확정, 잔여 수량, 원장, 잠금 해제를 한 트랜잭션에서 처리한다.
    const result = await db.prepare(`UPDATE live_order_intents SET status='CONFIRMED', upbit_order_uuid=?,
      updated_at=?, intent_bucket=intent_bucket || ? WHERE intent_id=? AND side='SELL'
      AND status IN ('PENDING','SUBMITTED','UNKNOWN_TIMEOUT')`)
      .run(uuid, new Date().toISOString(), partial ? ":partial:" + intentId : "", intentId);
    if (!Number(result.changes)) return null;
  }
  let profit = 0, cost = 0;
  for (const p of positions) {
    if (left === 0n) {
      await db.prepare("UPDATE bot_positions SET closing_lock=0 WHERE id=? AND bot_id=?").run(p.id, p.bot_id);
      continue;
    }
    const held = units(p.volume);
    const fill = left < held ? left : held;
    const amount = share(funds, fill, left);
    const sellFee = share(fee, fill, left);
    const basis = share(p.buy_amount, fill, held);
    const buyFee = share(p.buy_fee || 0, fill, held);
    const pnl = amount - sellFee - basis - buyFee;
    const pct = basis ? Number((100 * pnl / basis).toFixed(2)) : 0;
    const remaining = held - fill;
    const remainingCost = Number(p.buy_amount) - basis;
    const remainingBuyFee = Math.max(0, Number(p.buy_fee || 0) - buyFee);
    const update = remaining
      ? await db.prepare(`UPDATE bot_positions SET volume=?, buy_amount=?, buy_fee=?, closing_lock=0
          WHERE id=? AND bot_id=? AND status='OPEN' AND volume=?`)
          .run(quantity(remaining), remainingCost, remainingBuyFee, p.id, p.bot_id, p.volume)
      : await db.prepare(`UPDATE bot_positions SET status='CLOSED', closed_at=?, closing_lock=0
          WHERE id=? AND bot_id=? AND status='OPEN' AND volume=?`).run(now, p.id, p.bot_id, p.volume);
    if (!Number(update.changes)) throw new Error("매도 정산 중 포지션 변경");
    if (remaining && intentId) {
      await db.prepare("UPDATE live_sell_targets SET adjusted=1 WHERE intent_id=? AND position_id=?").run(intentId, p.id);
    }
    if (p.trade_id) {
      if (remaining) {
        // 실현분은 별도 거래로 남기고 기존 HOLDING 거래에는 잔량만 유지한다.
        await db.prepare(`INSERT INTO trades (bot_id,market,buy_order_uuid,buy_price,buy_date,buy_reason,
            buy_volume,buy_amount,sell_order_uuid,sell_price,sell_volume,sell_amount,sell_date,profit_krw,profit_pct,status,sell_reason)
          SELECT bot_id,market,buy_order_uuid,buy_price,buy_date,buy_reason,?,?,?,?,?,?,?,?,?,'COMPLETED',?
          FROM trades WHERE id=? AND bot_id=?`)
          .run(quantity(fill), basis, uuid, price, quantity(fill), amount, now, pnl, pct, reason, p.trade_id, p.bot_id);
        await db.prepare("UPDATE trades SET buy_volume=?, buy_amount=? WHERE id=? AND bot_id=?")
          .run(quantity(remaining), remainingCost, p.trade_id, p.bot_id);
      } else {
        await db.prepare(`UPDATE trades SET sell_order_uuid=?, sell_price=?, sell_volume=?, sell_amount=?, sell_date=?,
          profit_krw=?, profit_pct=?, status='COMPLETED', sell_reason=? WHERE id=? AND bot_id=?`)
          .run(uuid, price, p.volume, amount, now, pnl, pct, reason, p.trade_id, p.bot_id);
      }
    }
    left -= fill;
    funds = Math.max(0, funds - amount);
    fee = Math.max(0, fee - sellFee);
    profit += pnl;
    cost += basis;
  }
  return { profit, cost, sold };
}

// Validate before deleting any local rows. Partial fills share a buy UUID,
// but only one remaining position may own it.
export function validateLiveLedger(trades, positions=[]) {
  const byId = new Map(), owners = new Map(), active = new Set(), seen = new Set();
  for (const t of trades) {
    const uuid = String(t.buy_order_uuid || "").trim();
    if (!uuid || [uuid,t.sell_order_uuid].some(v=>String(v).startsWith("paper-")))
      throw new Error("실거래 주문 UUID 누락 또는 모의 주문 혼입");
    const owner = t.bot_id+"|"+t.market;
    if (owners.has(uuid) && owners.get(uuid)!==owner) throw new Error("매수 주문 소유자 불일치");
    if (t.status==="HOLDING") {
      if (active.has(uuid)) throw new Error("중복 보유 주문");
      active.add(uuid);
    }
    byId.set(String(t.id),t);
    owners.set(uuid,owner);
  }
  for (const p of positions) {
    const uuid = String(p.order_uuid || "").trim();
    if (!uuid || seen.has(uuid)) throw new Error("포지션 주문 누락 또는 중복");
    seen.add(uuid);
    const t = byId.get(String(p.trade_id));
    if (!t || t.buy_order_uuid!==uuid || t.bot_id!==p.bot_id || t.market!==p.market ||
        (p.status==="OPEN")!==(t.status==="HOLDING")) throw new Error("포지션과 거래 원장 불일치");
    if (p.status==="OPEN") active.delete(uuid);
  }
  if (active.size) throw new Error("보유 주문 포지션 누락");
}
