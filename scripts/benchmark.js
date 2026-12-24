import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { setTimeout as wait } from "node:timers/promises";

// This measures dispatch only. Use the HTTP simulator for the full lifecycle.
const dir = mkdtempSync(join(tmpdir(), "tomato-bench-"));
process.env.DB_PATH = join(dir, "dispatch.sqlite");
const { db, run, one, all, transaction } = await import("../server/store.js");
let worker;
try {
  db.exec(`
  CREATE TABLE samples(order_id TEXT PRIMARY KEY, offered INTEGER);
  CREATE TRIGGER sample_offer AFTER INSERT ON offers BEGIN
    INSERT INTO samples VALUES(new.order_id,round(unixepoch('subsec')*1000));
  END;
  WITH RECURSIVE numbers(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM numbers WHERE i<50000)
  INSERT INTO orders(id,realm,status,created) SELECT 'past-'||i,'eval','DELIVERED',i FROM numbers;
  INSERT INTO actors(id,role,realm,lat,lng) VALUES('kitchen','RESTAURANT','eval',12,77);
  `);
  transaction(() => {
    for (let i = 0; i < 100; i++) {
      run(
        "INSERT INTO actors(id,realm,role,capacity,lat,lng) VALUES(?,'eval','RIDER',2,12,?)",
        "r" + i,
        77 + i / 10000,
      );
      run(
        "INSERT INTO orders(id,realm,restaurant_id,status) VALUES(?,'eval','kitchen','ACCEPTED')",
        "o" + i,
      );
    }
    run("UPDATE actors SET seen=? WHERE role='RIDER'", Date.now());
  });
  const start = Date.now();
  run(
    "UPDATE orders SET status='READY',updated=? WHERE status='ACCEPTED'",
    start,
  );
  worker = new Worker(new URL("../server/worker.js", import.meta.url));
  while (
    one("SELECT count(*) n FROM samples").n < 100 &&
    Date.now() - start < 30000
  )
    await wait(10);
  const times = all("SELECT offered FROM samples ORDER BY offered").map(
    (row) => row.offered - start,
  );
  assert.equal(times.length, 100);
  assert.equal(
    one(
      "SELECT max(n) peak FROM (SELECT count(*) n FROM offers GROUP BY rider_id)",
    ).peak,
    2,
  );
  console.log(
    "50,000 delivered orders, 100 ready together, 100 riders. READY to first offer (ms):",
    { p50: times[49], p95: times[94], max: times[99] },
  );
} finally {
  if (worker) await worker.terminate();
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
