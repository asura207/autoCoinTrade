"""Read-only live ledger audit by default. Repair only provable 5,500 KRW top-ups."""
import argparse
import datetime
import math
import os
from pathlib import Path
import sqlite3


def audit(db):
    db.row_factory = sqlite3.Row
    rows = db.execute("""
        SELECT t.*, p.id AS pid, p.status AS position_status, p.buy_amount AS cost,
               p.buy_fee AS fee, p.volume AS held, p.order_uuid AS position_uuid
        FROM trades t LEFT JOIN bot_positions p ON t.id=p.trade_id AND t.bot_id=p.bot_id
        AND p.market=t.market ORDER BY t.id
    """)
    for t in rows:
        closed = t["status"] == "COMPLETED"
        if not t["pid"]:
            if db.execute("SELECT 1 FROM bot_positions WHERE trade_id=? AND order_uuid=?",
                          (t["id"], t["buy_order_uuid"])).fetchone():
                yield t, "position owner or market mismatch", False
                continue
            # Partial closes may share a buy UUID with an active position.
            if closed and db.execute("SELECT 1 FROM trades WHERE id<>? AND buy_order_uuid=?",
                                     (t["id"], t["buy_order_uuid"])).fetchone():
                continue
            yield t, "missing position", False
            continue
        if not closed:
            continue
        if not all(t[k] is not None for k in ("sell_volume","sell_amount","profit_krw","fee","cost","held")):
            yield t, "incomplete ledger", False
            continue
        volume_matches = math.isclose(float(t["held"]), float(t["sell_volume"]), rel_tol=0, abs_tol=1e-10)
        fee = t["sell_amount"] - t["cost"] - t["fee"] - t["profit_krw"]
        if fee < 0 or abs(fee - t["sell_amount"] * 0.0005) > 1:
            yield t, "implied sell fee inconsistent", False
        elif not volume_matches:
            yield t, "sell quantity mismatch", False
        elif t["buy_amount"] != t["cost"] or float(t["buy_volume"]) != float(t["held"]):
            safe = (t["position_status"] == "CLOSED" and t["position_uuid"] == t["buy_order_uuid"]
                    and t["cost"]-t["buy_amount"] == 5500 and 0 < float(t["buy_volume"]) < float(t["held"])
                    and t["fee"] == math.ceil(t["buy_amount"] * 0.0005) + 3
                    and db.execute("SELECT COUNT(*) FROM trades WHERE buy_order_uuid=?",
                                   (t["buy_order_uuid"],)).fetchone()[0] == 1)
            yield t, "buy cost or quantity mismatch", safe


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", type=Path, default=Path(__file__).resolve().parents[1]/"data/auto_coin_trade.db")
    parser.add_argument("--repair-id", type=int)
    args = parser.parse_args()
    path = args.db.resolve()
    os.umask(0o077)
    with sqlite3.connect(path.as_uri()+"?mode=ro", uri=True) as source:
        for row, reason, safe in audit(source):
            print(row["id"], row["market"], reason, "repairable" if safe else "review")
        if args.repair_id is None:
            return
        backup = path.with_name("before-ledger-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")+".db")
        with sqlite3.connect(backup) as dest:
            source.backup(dest)
            if dest.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                raise RuntimeError("Backup validation failed")
        print("backup", backup)
    with sqlite3.connect(path) as db:
        db.execute("BEGIN IMMEDIATE")
        matches = [r for r, _, safe in audit(db) if safe and r["id"] == args.repair_id]
        if len(matches) != 1:
            raise RuntimeError("Not a unique verified top-up")
        t = matches[0]
        db.execute("UPDATE trades SET buy_amount=?,buy_volume=?,buy_price=? WHERE id=?",
                   (t["cost"],t["held"],t["cost"]/float(t["held"]),t["id"]))
        db.execute("UPDATE bot_positions SET avg_buy_price=? WHERE id=?", (t["cost"]/float(t["held"]),t["pid"]))
        if any(r["id"] == args.repair_id for r, _, _ in audit(db)):
            raise RuntimeError("Post-repair verification failed")
        print("repaired", t["id"], "preserved profit", t["profit_krw"])


if __name__ == "__main__":
    main()
