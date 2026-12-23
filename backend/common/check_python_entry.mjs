// Python 독립 실행기에서 SQLite 매수 선점 트랜잭션 중 동일한 실전 심사 규칙을 읽는다.
import Database from "better-sqlite3";
import { evaluateWeeklyStrategyChampions } from "./algo_lab_service.mjs";
import { admission, gridState, gridAddSafe } from "./strategy_risk.mjs";
const [file,id,market,cost,setup,price,bookJson]=process.argv.slice(2);
const book = bookJson ? (() => { try { return JSON.parse(bookJson); } catch { return null; } })() : null;
const db=file ? new Database(file,{readonly:true,fileMustExist:true}) : (await import("./pg_db.mjs")).pgDb;
try {
  const bot=await db.prepare("SELECT * FROM bots WHERE bot_id=?").get(id);
  const evaluation=await evaluateWeeklyStrategyChampions(db);
  let reason=await admission.check(db,bot,market,Number(cost),setup,evaluation,book);
  let grid=null;
  if (!reason && id==="bot_06") {
    const held=await db.prepare("SELECT * FROM bot_positions WHERE bot_id=? AND market=? AND status='OPEN'").all(id,market);
    grid=await gridState(db,"live",market,held);
    if (held.length && !gridAddSafe(held,Number(price),JSON.parse(bot.config_json||"{}")))
      reason="그리드 추가 매수 손절 여유 부족";
    if (grid.count>=3) reason="누적 분할 횟수 초과";
  }
  console.log(JSON.stringify({reason,grid}));
} finally { await db.close(); }
