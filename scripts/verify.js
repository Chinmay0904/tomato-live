import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
if (process.argv[2]) process.env.BASE_URL = process.argv[2].replace(/\/+$/, "");
const { api, base, ping, wait, pay, status, offers, accept } =
  await import("./client.js");
console.log("Testing", base);
const until = Date.now() + 120000;
while (true) {
  const res = await fetch(base + "/health", {
    signal: AbortSignal.timeout(90000),
  }).catch(() => null);
  if (res?.ok && (await res.json().catch(() => null))?.worker) break;
  if (Date.now() > until)
    throw Error("Worker unavailable. Check the deployment logs.");
  await wait(3000);
}
assert((await fetch(base + "/docs")).ok);
const paths = (await (await fetch(base + "/openapi.json")).json()).paths;
assert(paths["/api/orders/{id}/track"]);
console.log("✓ Health, Swagger and OpenAPI");
const near = { lat: -20 - Math.random() * 15, lng: 100 + Math.random() * 30 };
const {
  customers: [c],
  restaurants: [shop],
  riders: [r],
} = await api("eval/actors", null, {
  near,
  riders: 1,
  restaurants: 1,
  customers: 1,
  rider_capacity: 2,
});
const create = () =>
  api(
    "orders",
    c,
    {
      restaurant_id: shop.id,
      total: 29500,
      delivery_location: { lat: near.lat + 0.01, lng: near.lng },
    },
    { "Idempotency-Key": key },
  );
const key = randomUUID(),
  o = await create();
assert.equal((await create()).id, o.id);
assert.equal(o.status, "PLACED");
await status(o, shop, "ACCEPTED", [409]);
const event = randomUUID();
await pay(o, event, undefined, [401], "incorrect");
await pay(o, event);
await pay(o, event, undefined, [409]);
await status(o, shop, "ACCEPTED");
await ping(r, near);
await status(o, shop, "READY");
console.log(
  "✓ Evaluation JWTs, idempotency, payment gating, signature and replay protection",
);
let offer;
for (let i = 0; i < 20 && !offer; i++) {
  offer = (await offers(r)).find((f) => f.order_id === o.id);
  if (!offer) await wait(300);
}
assert(offer, "No rider offer received");
assert.equal((await accept(r, offer)).rider_id, r.id);
await status(o, r, "PICKED_UP");
console.log("✓ Asynchronous dispatch, rider offer, acceptance and pickup");
const stream = await fetch(base + "/api/orders/" + o.id + "/track", {
  headers: { Authorization: "Bearer " + c.token },
  signal: AbortSignal.timeout(20000),
});
assert.match(stream.headers.get("content-type"), /text\/event-stream/);
const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
let buffer = "";
async function next() {
  while (true) {
    const boundary = buffer.indexOf("\n\n");
    if (boundary >= 0) {
      const event = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      if (event.startsWith("data: ")) return JSON.parse(event.slice(6));
    } else {
      const { value, done } = await reader.read();
      assert(!done, "Tracking closed early");
      buffer += value;
    }
  }
}
try {
  const first = await next();
  await ping(r, { lat: near.lat + 0.009, lng: near.lng });
  assert((await next()).eta_seconds < first.eta_seconds);
  for (const question of ["Where is my order?", "Why is it late?"]) {
    const reply = await api("support/ask", c, { order_id: o.id, question });
    assert.equal(reply.status, "PICKED_UP");
    assert.equal(
      reply.tool,
      question.startsWith("Why") ? "explain_delay" : "locate_order",
    );
  }
  await status(o, r, "DELIVERED");
  assert.equal((await next()).status, "DELIVERED");
  assert.equal((await api("orders/" + o.id, c)).status, "DELIVERED");
  console.log(
    "✓ Live SSE location, ETA, support tools and delivery. All checks passed.",
  );
} finally {
  await reader.cancel();
}
