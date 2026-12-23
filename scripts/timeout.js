import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { api, wait, ping, offers, accept, status, pay } from "./client.js";
const near = { lat: 37 + Math.random(), lng: -125 + Math.random() };
const {
  customers: [c],
  riders: [a, b],
  restaurants: [s],
} = await api("eval/actors", null, {
  riders: 2,
  restaurants: 1,
  customers: 1,
  near,
  rider_capacity: 1,
});
const o = await api(
  "orders",
  c,
  { restaurant_id: s.id, total: 900, delivery_location: near },
  { "idempotency-key": randomUUID() },
);
await pay(o);
await status(o, s, "ACCEPTED");
await ping(a, near);
await ping(b, { lat: near.lat + 0.005, lng: near.lng });
await status(o, s, "READY");
async function find(r) {
  for (let i = 0; i < 25; i++) {
    const f = (await offers(r)).find((x) => x.order_id === o.id);
    if (f) return f;
    await wait(200);
  }
  assert.fail("Expected offer missing");
}
const first = await find(a);
console.log("Nearest rider offered. Waiting 31 seconds for real expiry.");
await wait(31000);
await accept(a, first, [409]);
const second = await find(b);
assert.equal((await accept(b, second)).rider_id, b.id);
await status(o, b, "PICKED_UP");
await status(o, b, "DELIVERED");
console.log("Expired accept rejected and second rider delivered the order.");
