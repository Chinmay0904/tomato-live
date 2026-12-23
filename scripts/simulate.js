import { api, ping, pay, offers, accept, status, wait } from "./client.js";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const near = { lat: 12.97, lng: 77.59 };
const n = Number(process.argv[2] || 200);
const {
  riders,
  customers,
  restaurants: [shop],
} = await api("eval/actors", null, {
  near,
  riders: 100,
  customers: 100,
  restaurants: 1,
  rider_capacity: 2,
});
let step = 0;
const move = () =>
  Promise.all(
    riders.map((r, i) =>
      ping(r, {
        lat: near.lat + Math.sin(i + step) * 0.004,
        lng: near.lng + Math.cos(i + step) * 0.005,
      }),
    ),
  );
await move();
const timer = setInterval(() => {
  step += 0.05;
  move().catch(console.error);
}, 5000);
const orders = new Set(),
  seen = new Set(),
  start = Date.now();
try {
  for (let i = 0; i < n; i += 25)
    await Promise.all(
      Array.from({ length: Math.min(25, n - i) }, async (_, j) => {
        const o = await api(
          "orders",
          customers[(i + j) % 100],
          { total: 24000, restaurant_id: shop.id, delivery_location: near },
          { "idempotency-key": randomUUID() },
        );
        orders.add(o.id);
        await pay(o);
        await status(o, shop, "ACCEPTED");
        await status(o, shop, "READY");
      }),
    );
  while (seen.size < n && Date.now() - start < 120000) {
    await Promise.all(
      riders.map(async (r) => {
        const batch = (await offers(r)).filter((f) => orders.has(f.order_id));
        assert(batch.length <= r.capacity);
        const assigned = await Promise.all(batch.map((f) => accept(r, f)));
        for (const o of assigned) {
          assert(!seen.has(o.id));
          assert.equal(o.rider_id, r.id);
          seen.add(o.id);
        }
        if (assigned.length) {
          const i = riders.indexOf(r);
          await ping(r, {
            lat: near.lat + Math.sin(i + step) * 0.003,
            lng: near.lng + Math.cos(i + step) * 0.004,
          });
        }
        await wait(300);
        for (const o of assigned) {
          await status(o, r, "PICKED_UP");
          await status(o, r, "DELIVERED");
        }
      }),
    );
    console.log(seen.size, "unique assignments in", Date.now() - start, "ms");
  }
  assert.equal(seen.size, n);
} finally {
  clearInterval(timer);
}
