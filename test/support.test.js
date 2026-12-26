import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
process.env.DB_PATH = ":memory:";
process.env.JWT_SECRET = randomUUID();
const { run, db, snapshot } = await import("../server/store.js");
const { ask } = await import("../server/support.js");
after(() => db.close());
const actor = { role: "CUSTOMER", id: "buyer" };
function question(q) {
  return ask({ actor, body: { order_id: "lunch", question: q } });
}
beforeEach(() => {
  run("DELETE FROM jobs");
  run("DELETE FROM orders");
  run("DELETE FROM actors");
  run(
    "INSERT INTO actors(id,role,lat,lng) VALUES('kitchen','RESTAURANT',0,0),('courier','RIDER',0,0.01)",
  );
  run(
    "INSERT INTO orders(id,customer_id,restaurant_id,total,lat,lng,created,updated) VALUES('lunch','buyer','kitchen',2000,0,0.03,?,?)",
    Date.now(),
    Date.now(),
  );
});
test("support only reports a delay when supported by observations", () => {
  const initial = question("Why is it late?");
  assert.equal(initial.tool, "explain_delay");
  assert.equal(initial.delay_reason, null);
  assert.match(initial.answer, /no confirmed delay/i);
  for (const [status, age, reason] of [
    ["PLACED", 121000, "PAYMENT_PENDING"],
    ["ACCEPTED", 901000, "PREPARATION"],
    ["READY", 61000, "AWAITING_RIDER"],
  ]) {
    run(
      "UPDATE orders SET status=?,updated=? WHERE id='lunch'",
      status,
      Date.now() - age,
    );
    const result = question("My order is stuck");
    assert.equal(result.tool, "explain_delay");
    assert.equal(result.delay_reason, reason);
    assert.equal(result.status, status);
    assert.equal(result.distance_to_stop_m, null);
  }
});
test("distance switches from pickup to drop-off, then disappears when GPS goes stale", () => {
  run(
    "UPDATE orders SET status='READY',rider_id='courier',updated=? WHERE id='lunch'",
    Date.now(),
  );
  run("UPDATE actors SET seen=? WHERE id='courier'", Date.now());
  const pickup = question("How far away is the rider?");
  assert.equal(pickup.tool, "locate_order");
  assert.equal(pickup.next_stop, "PICKUP");
  assert.equal(pickup.distance_to_stop_m, 1112);
  assert.match(pickup.answer, /restaurant/);
  run(
    "UPDATE orders SET status='PICKED_UP',updated=? WHERE id='lunch'",
    Date.now(),
  );
  const delivery = question("Where is my order?");
  assert.equal(delivery.next_stop, "DROP_OFF");
  assert.equal(delivery.distance_to_stop_m, 2224);
  assert.match(delivery.answer, /drop-off/);
  assert.equal(delivery.eta_seconds, snapshot("lunch").eta_seconds);
  run("UPDATE actors SET seen=? WHERE id='courier'", Date.now() - 61000);
  const stale = question("Why is it delayed?");
  assert.equal(stale.delay_reason, "RIDER_OFFLINE");
  assert.equal(stale.distance_to_stop_m, null);
  assert.equal(stale.next_stop, null);
  assert.equal(stale.eta_seconds, null);
  assert.doesNotMatch(stale.answer, /km|Estimated delivery/);
  run("UPDATE orders SET status='DELIVERED' WHERE id='lunch'");
  const done = question("Why is it late?");
  assert.equal(done.last_ping_at, null);
  assert.equal(done.delay_reason, null);
  assert.match(done.answer, /delivered/);
});
