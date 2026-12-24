import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
process.env.BASE_URL = "http://127.0.0.1:39145";
process.env.PAYMENT_WEBHOOK_SECRET = "test-only";
const { api, ping, accept, pay, offers, status, wait, base } =
  await import("../scripts/client.js");
test("payment, races, location, ownership, expiry, SSE and capacity", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "tomato-")),
    file = join(dir, "test.sqlite");
  const jwtSecret = randomUUID();
  const admin = {
    token: await new SignJWT({ role: "ADMIN" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("ops")
      .setExpirationTime("5m")
      .sign(Buffer.from(jwtSecret)),
  };
  const metrics = () => api("admin/metrics", admin);
  async function startServer(port) {
    const child = spawn(process.execPath, ["server/main.js"], {
      stdio: "inherit",
      env: {
        ...process.env,
        PORT: port,
        HOST: "127.0.0.1",
        DB_PATH: file,
        ENABLE_EVAL_ENDPOINT: "true",
        JWT_SECRET: jwtSecret,
      },
    });
    t.after(async () => {
      if (child.exitCode === null) {
        const exit = once(child, "exit");
        child.kill();
        await exit;
      }
    });
    for (let i = 0; i < 60; i++) {
      if (
        await fetch("http://127.0.0.1:" + port + "/health")
          .then((r) => r.ok)
          .catch(() => false)
      )
        return;
      await wait(100);
    }
    assert.fail("Server did not start");
  }
  await startServer(39145);
  await startServer(39146);
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout=5000");
  const near = { lat: 12, lng: 77 };
  const {
    riders: [a, b],
    customers: [c, d],
    restaurants: [s],
  } = await api("eval/actors", null, {
    riders: 2,
    restaurants: 1,
    customers: 2,
    near,
    rider_capacity: 2,
  });
  const create = (key, total = 1200, expected) =>
    api(
      "orders",
      c,
      {
        restaurant_id: s.id,
        total,
        delivery_location: { lat: 12.01, lng: 77 },
      },
      { "idempotency-key": key },
      expected,
    );
  const many = await Promise.all(
    Array.from({ length: 25 }, () => create("same")),
  );
  const [o] = many;
  assert.equal(new Set(many.map((x) => x.id)).size, 1);
  await create("same", 123, [409]);
  await api("orders/" + o.id, d, undefined, {}, [403]);
  await api("admin/metrics", null, undefined, {}, [401]);
  await status(o, s, "ACCEPTED", [409]);
  await pay(o, "x", undefined, [401], "bad");
  await pay(o, "x", 1234567890, [401]);
  await pay(o, "x");
  await pay(o, "x", undefined, [409]);
  await status(o, s, "ACCEPTED");
  await ping(a, near);
  await ping(b, { ...near, lng: 77.01 });
  await status(o, s, "READY");
  async function eventually(r, n = 1) {
    for (let i = 0; i < 50; i++) {
      const list = await offers(r);
      if (list.length === n) return list;
      await wait(80);
    }
    assert.fail("Expected " + n + " offers");
  }
  const [old] = await eventually(a);
  const pending = await metrics();
  assert.equal(pending.queue, 1);
  assert.equal(pending.dispatch.pending_offers, 1);
  assert.equal(pending.first_offer.samples, 1);
  assert(pending.first_offer.p95_ms >= 0);
  assert.deepEqual(pending.fleet, {
    online: 2,
    capacity: 4,
    assigned: 0,
    reserved: 1,
    available: 3,
  });
  db.exec("UPDATE offers SET expires=0; UPDATE jobs SET due=0");
  await accept(a, old, [409]);
  const [fresh] = await eventually(b);
  assert.deepEqual((await metrics()).first_offer, pending.first_offer);
  const races = await Promise.all(
    Array.from({ length: 20 }, async (_, i) => {
      const res = await fetch(
        "http://127.0.0.1:" +
          (39145 + (i % 2)) +
          "/api/riders/" +
          b.id +
          "/offers/" +
          fresh.offer_id +
          "/accept",
        {
          method: "POST",
          headers: { authorization: "Bearer " + b.token },
        },
      );
      assert([200, 409].includes(res.status));
      return res.json();
    }),
  );
  assert.equal(races.filter((x) => x.id).length, 1);
  const assigned = await metrics();
  assert.equal(assigned.queue, 0);
  assert.deepEqual(assigned.fleet, {
    online: 2,
    capacity: 4,
    assigned: 1,
    reserved: 0,
    available: 3,
  });
  await status(o, a, "PICKED_UP", [403]);
  await status(o, b, "PICKED_UP");
  await status(o, c, "CANCELLED", [409]);
  const stream = await fetch(base + "/api/orders/" + o.id + "/track", {
    headers: { authorization: "Bearer " + c.token },
    signal: AbortSignal.timeout(4000),
  });
  const reader = stream.body.getReader();
  const read = async () =>
    JSON.parse(
      Buffer.from((await reader.read()).value)
        .toString()
        .slice(6),
    );
  const first = await read();
  await ping(b, { lat: 12.009, lng: 77 });
  assert((await read()).eta_seconds < first.eta_seconds);
  await reader.cancel();
  assert.equal(
    (
      await api("support/ask", c, {
        question: "Where is my order?",
        order_id: o.id,
      })
    ).status,
    "PICKED_UP",
  );
  assert.equal(
    (
      await api("support/ask", c, {
        question: "Why is it late?",
        order_id: o.id,
      })
    ).tool,
    "explain_delay",
  );
  await status(o, b, "DELIVERED");
  db.prepare("UPDATE actors SET seen=? WHERE id=?").run(
    Date.now() - 61000,
    b.id,
  );
  const ready = await Promise.all(
    Array.from({ length: 8 }, async () => {
      const x = await create(randomUUID());
      await pay(x);
      await status(x, s, "ACCEPTED");
      return status(x, s, "READY");
    }),
  );
  const batch = await eventually(a, 2);
  const full = await metrics();
  assert.equal(full.dispatch.waiting_for_offer, 6);
  assert.deepEqual(full.fleet, {
    online: 1,
    capacity: 2,
    assigned: 0,
    reserved: 2,
    available: 0,
  });
  await Promise.all(batch.map((f) => accept(a, f)));
  const { stops } = await api("riders/" + a.id + "/route", a);
  assert.equal(stops.length, 3);
  assert.equal(stops[0].order_ids.length, 2);
  await wait(1100);
  assert.equal((await offers(a)).length + (await offers(b)).length, 0);
  assert.equal(
    db
      .prepare(
        "SELECT count(*) n FROM orders WHERE status='READY' AND rider_id IS NOT NULL",
      )
      .get().n,
    2,
  );
  await Promise.all(ready.map((x) => status(x, c, "CANCELLED")));
  const empty = await metrics();
  assert.equal(empty.queue, 0);
  assert.equal(empty.dispatch.oldest_ready_ms, null);
  assert.equal(empty.fleet.available, 2);
  await t.test(
    "closest rider can be across the international date line",
    async () => {
      const {
        riders: [far, close],
        customers: [buyer],
        restaurants: [shop],
      } = await api("eval/actors", null, {
        riders: 2,
        customers: 1,
        restaurants: 1,
        near: { lat: 0, lng: 179.999 },
        rider_capacity: 1,
      });
      await ping(far, { lat: 0, lng: 179.97 });
      await ping(close, { lat: 0, lng: -179.999 });
      const delivery = await api(
        "orders",
        buyer,
        {
          restaurant_id: shop.id,
          total: 2500,
          delivery_location: { lat: 0, lng: 179.99 },
        },
        { "idempotency-key": randomUUID() },
      );
      await pay(delivery);
      await status(delivery, shop, "ACCEPTED");
      await status(delivery, shop, "READY");
      const [offer] = await eventually(close);
      assert.equal(offer.order_id, delivery.id);
      assert.equal((await offers(far)).length, 0);
      await status(delivery, buyer, "CANCELLED");
      assert.equal((await offers(close)).length, 0);
      await accept(close, offer, [409]);
    },
  );
  db.close();
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
});
