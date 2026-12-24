import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID, createHmac } from "node:crypto";
import { SignJWT } from "jose";

const jwtKey = randomUUID(),
  paymentKey = randomUUID();
const dir = mkdtempSync(join(tmpdir(), "tomato-contracts-"));
let server, base, customer, other, restaurant, rider;
const point = { lat: 12.97, lng: 77.59 };

async function request(path, actor, body, expected = 200, headers = {}) {
  const response = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      ...(actor ? { Authorization: "Bearer " + actor.token } : {}),
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, expected, path);
  if (expected === 401 && path !== "payments/webhook")
    assert.match(response.headers.get("www-authenticate"), /^Bearer /);
  const result = await response.json();
  if (expected >= 400) {
    assert.deepEqual(Object.keys(result), ["error"]);
    assert.equal(result.error.code, expected);
    assert.equal(typeof result.error.message, "string");
    assert(result.error.message.length > 0);
  }
  return result;
}
before(async () => {
  server = spawn(process.execPath, ["server/main.js"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "0",
      DB_PATH: join(dir, "test.sqlite"),
      JWT_SECRET: jwtKey,
      PAYMENT_WEBHOOK_SECRET: paymentKey,
      ENABLE_EVAL_ENDPOINT: "true",
      ENABLE_DEMO: "true",
    },
  });
  const [url] = await once(server.stdout, "data", {
    signal: AbortSignal.timeout(10000),
  });
  base = url.toString().trim() + "/api/";
  const group = await request("eval/actors", null, {
    customers: 2,
    riders: 1,
    restaurants: 1,
    near: point,
  });
  [customer, other] = group.customers;
  [rider] = group.riders;
  [restaurant] = group.restaurants;
});
after(async () => {
  if (server?.exitCode === null) {
    const done = once(server, "exit");
    server.kill();
    await done;
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});
const orderBody = () => ({
  restaurant_id: restaurant.id,
  total: 900,
  delivery_location: point,
});
const create = (
  actor = customer,
  key = randomUUID(),
  body = orderBody(),
  expected = 201,
) => request("orders", actor, body, expected, { "Idempotency-Key": key });
async function signed(claims, secret = jwtKey) {
  return {
    token: await new SignJWT(claims)
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .sign(Buffer.from(secret)),
  };
}
const now = () => Math.floor(Date.now() / 1000);

test("JWT requires a valid signature, subject, expiry and known role", async () => {
  const claims = { sub: "ops", role: "ADMIN", exp: now() + 60 };
  await request("admin/metrics", await signed(claims), undefined);
  await request("admin/metrics", customer, undefined, 403);
  await request(
    "admin/metrics",
    await signed(claims, randomUUID()),
    undefined,
    401,
  );
  for (const invalid of [
    { exp: now() - 1 },
    { sub: undefined },
    { exp: undefined },
    { role: "GUEST" },
  ]) {
    await request(
      "admin/metrics",
      await signed({ ...claims, ...invalid }),
      undefined,
      401,
    );
  }
});
test("tokens from a previous database or with mismatched roles require fresh sign-in", async () => {
  for (const sub of [randomUUID(), customer.id]) {
    const stale = await signed({ sub, role: "RIDER", exp: now() + 60 });
    await request("riders/" + sub + "/offers", stale, undefined, 401);
  }
});
test("SSE stops at expiry even if the client never disconnects", async () => {
  const o = await create();
  const short = await signed({
    sub: customer.id,
    role: "CUSTOMER",
    exp: now() + 2,
  });
  const res = await fetch(base + "orders/" + o.id + "/track", {
    headers: { Authorization: "Bearer " + short.token },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  assert.equal((await reader.read()).done, false);
  assert.equal((await reader.read()).done, true);
});
test("customers cannot read, stream, mutate or ask about another customer’s order", async () => {
  const o = await create();
  const path = "orders/" + o.id;
  await request(path, other, undefined, 403);
  await request(path + "/track", other, undefined, 403);
  await request(path + "/status", other, { status: "CANCELLED" }, 403);
  await request(
    "support/ask",
    other,
    { order_id: o.id, question: "Where is my order?" },
    403,
  );
  await request("demo/" + o.id + "/pay", customer, {}, 403);
  await request(path + "/status", customer, { status: "ACCEPTED" }, 403);
  await request(path + "/status", restaurant, { status: "READY" }, 409);
  assert.equal((await request(path, customer)).status, "PLACED");
});
test("malformed JSON, invalid body shapes and oversized payloads share an error envelope", async () => {
  for (const body of ["{", "null", [], 42])
    await request("orders", customer, body, 400);
  await request("orders", customer, { note: "a".repeat(66000) }, 413);
  await request("orders", customer, "{}", 415, {
    "Content-Type": "text/plain",
  });
});
test("invalid actor counts, capacity and coordinates are rejected", async () => {
  for (const body of [
    { riders: -1 },
    { customers: 1.5 },
    { restaurants: null },
    { near: null },
    { rider_capacity: 0 },
    { rider_capacity: null },
  ])
    await request("eval/actors", null, body, 400);
  for (const body of [
    { lat: "10", lng: 0 },
    { lat: -91, lng: 0 },
    { lat: 0, lng: 181 },
    {},
  ])
    await request("riders/" + rider.id + "/location", rider, body, 400);
  await request("riders/" + rider.id + "/location", customer, point, 403);
});
test("invalid orders do not consume the creation key", async () => {
  const key = randomUUID();
  await request("orders", customer, orderBody(), 400);
  for (const bad of [
    { total: 0 },
    { metadata: Array.from({ length: 35 }).reduce((v) => [v], 0) },
    { restaurant_id: " " },
    { items: [] },
    { items: [{ price: 900, quantity: 0 }] },
    { items: [{ price: 200, quantity: 2 }] },
    { delivery_location: { lat: 1 } },
  ]) {
    await create(customer, key, { ...orderBody(), ...bad }, 400);
  }
  const o = await create(customer, key);
  assert.equal(o.total, 900);
});
test("idempotency ignores object key order and is scoped to a customer", async () => {
  const key = randomUUID();
  const first = await create(customer, key);
  const reordered = {
    delivery_location: { lng: point.lng, lat: point.lat },
    restaurant_id: restaurant.id,
    total: 900,
  };
  assert.equal((await create(customer, key, reordered, 200)).id, first.id);
  assert.notEqual((await create(other, key)).id, first.id);
  await create(customer, key, { ...orderBody(), total: 901 }, 409);
});
test("signed payments use exact bytes and rejected amounts do not consume event IDs", async () => {
  const o = await create(),
    id = randomUUID();
  const send = (amount, expected, change = false, eventId = id) => {
    const raw = JSON.stringify(
      {
        id: eventId,
        type: "payment.succeeded",
        data: { order_id: o.id, amount },
      },
      null,
      2,
    );
    const t = now();
    const digest = createHmac("sha256", paymentKey)
      .update(t + "." + raw)
      .digest("hex");
    return request(
      "payments/webhook",
      null,
      raw + (change ? " " : ""),
      expected,
      { "X-Signature": "t=" + t + ",v1=" + digest },
    );
  };
  await send(900, 401, true);
  await send(900, 400, false, "  ");
  await send(899, 400);
  assert.equal(
    (await request("orders/" + o.id, customer)).payment_status,
    "PENDING",
  );
  await send(900, 200);
  await send(900, 409);
  assert.equal(
    (await request("orders/" + o.id, customer)).payment_status,
    "SUCCEEDED",
  );
});
