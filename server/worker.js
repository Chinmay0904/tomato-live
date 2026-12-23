import { randomUUID } from "node:crypto";
import {
  all,
  one,
  run,
  transaction,
  distance,
  riderLoad,
  offline,
} from "./store.js";
import { parentPort } from "node:worker_threads";

// The queue and its reservations share one commit boundary.
function dispatch(id) {
  const now = Date.now();
  const o = one(
    `SELECT o.*,j.attempt,a.lat AS y,a.lng AS x FROM jobs j JOIN orders o ON j.id=o.id
 JOIN actors a ON o.restaurant_id=a.id WHERE j.id=? AND due<=? AND o.status='READY' AND rider_id IS NULL`,
    id,
    now,
  );
  if (!o) return;
  // Browsers can abandon a sandbox. Stop retrying when its fleet has gone away.
  if (
    o.realm !== "eval" &&
    now - o.updated > 300000 &&
    !one(
      "SELECT 1 FROM actors WHERE realm=? AND role='RIDER' AND seen>?",
      o.realm,
      now - 300000,
    )
  ) {
    run("UPDATE orders SET status='CANCELLED',updated=? WHERE id=?", now, id);
    return;
  }
  run(
    "UPDATE offers SET state='EXPIRED' WHERE order_id=? AND state='PENDING' AND expires<=?",
    id,
    now,
  );
  const surge =
    one(
      "SELECT count(*) n FROM (SELECT 1 FROM jobs JOIN orders USING(id) WHERE realm=? AND due<=? LIMIT 20)",
      o.realm,
      now,
    ).n >= 20;
  const radius = Math.min(15, (surge ? 8 : 5) + o.attempt * 2);
  const dy = radius / 110,
    dx =
      dy / Math.max(0.00001, Math.cos(((Math.abs(o.y) + dy) * Math.PI) / 180));
  const candidates = all(
    `SELECT a.id,a.lat,a.lng,
 (SELECT count(*) FROM offers WHERE order_id=? AND rider_id=a.id) AS tries
 FROM geo g CROSS JOIN actors a ON a.rowid=g.k
 WHERE g.y1<=? AND g.y2>=? AND (g.x1<=? AND g.x2>=? OR ?)
 AND realm=? AND seen>? AND capacity>${riderLoad}+
 (SELECT count(*) FROM offers WHERE rider_id=a.id AND state='PENDING' AND expires>?)`,
    id,
    o.y + dy,
    o.y - dy,
    o.x + dx,
    o.x - dx,
    Number(Math.abs(o.x) + dx >= 180),
    o.realm,
    now - offline,
    now,
  );
  for (const c of candidates) c.km = distance(c, { lat: o.y, lng: o.x });
  const best = candidates
    .filter((c) => c.km <= radius)
    .sort((a, b) => a.tries - b.tries || a.km - b.km)[0];
  const due = now + (best ? 30000 : 1000);
  if (best)
    run(
      "INSERT INTO offers(offer_id,order_id,rider_id,expires) VALUES(?,?,?,?)",
      randomUUID(),
      id,
      best.id,
      due,
    );
  run("UPDATE jobs SET due=?,attempt=attempt+1 WHERE id=?", due, id);
}
let cleanup = 0;
function tick() {
  try {
    if (Date.now() > cleanup) {
      cleanup = Date.now() + 60000;
      run(
        "DELETE FROM geo WHERE k IN (SELECT g.k FROM geo g CROSS JOIN actors a ON a.rowid=g.k WHERE a.seen<=?)",
        Date.now() - offline,
      );
    }
    const jobs = all(
      "SELECT id FROM jobs WHERE due<=? ORDER BY due LIMIT 32",
      Date.now(),
    );
    for (const { id } of jobs) transaction(() => dispatch(id));
    parentPort.postMessage("ok");
    setTimeout(tick, jobs.length === 32 ? 5 : 150);
  } catch (e) {
    console.error(e);
    setTimeout(tick, 500);
  }
}
tick();
