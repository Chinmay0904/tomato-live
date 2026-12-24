import { test, after } from "node:test";
import assert from "node:assert/strict";

process.env.DB_PATH = ":memory:";
const { db, run } = await import("../server/store.js");
const { metrics } = await import("../server/metrics.js");
after(() => db.close());

test("metrics ignore demo and old observations, report nearest-rank percentiles and cap the sample", () => {
  const now = Date.now();
  const record = (id, realm, age, ms) =>
    run("INSERT INTO first_offers VALUES(?,?,?,?)", id, realm, now - age, ms);
  record("demo", "demo", 0, 99999);
  record("old", "eval", 301000, 10000);
  assert.deepEqual(metrics(now).first_offer, {
    samples: 0,
    p50_ms: null,
    p95_ms: null,
  });
  for (let i = 1; i <= 20; i++) record("sample" + i, "eval", i, 10 * i);
  assert.deepEqual(metrics(now).first_offer, {
    samples: 20,
    p50_ms: 100,
    p95_ms: 190,
  });
  for (let i = 21; i <= 1020; i++) record("sample" + i, "eval", i, 10 * i);
  assert.deepEqual(metrics(now).first_offer, {
    samples: 1000,
    p50_ms: 5000,
    p95_ms: 9500,
  });
});

test("surge only counts due jobs in the evaluation pool", () => {
  const now = Date.now();
  function queue(id, realm, due) {
    run(
      "INSERT INTO orders(id,realm,status,updated) VALUES(?,?,'READY',?)",
      id,
      realm,
      now,
    );
    run("INSERT INTO jobs(id,due) VALUES(?,?)", id, due);
  }
  for (let i = 0; i < 19; i++) queue("o" + i, "eval", now);
  queue("demo", "demo", now);
  queue("later", "eval", now + 60000);
  const before = metrics(now - 6000);
  assert.equal(before.queue, 20);
  assert.equal(before.dispatch.due, 19);
  assert.equal(before.dispatch.worker_healthy, false);
  assert.equal(before.dispatch.surge, false);
  queue("trigger", "eval", now);
  assert.equal(metrics(now).dispatch.surge, true);
});
