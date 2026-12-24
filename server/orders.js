import {
  randomUUID,
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import { check, access, coords } from "./auth.js";
import {
  one,
  run,
  snapshot,
  transaction,
  offline,
  riderLoad,
} from "./store.js";
function canonical(v, depth = 0) {
  check(depth <= 32, "Order body exceeds 32 levels of nesting");
  if (Array.isArray(v)) return v.map((item) => canonical(item, depth + 1));
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, canonical(v[k], depth + 1)]),
    );
  return v;
}
export function create({ actor, body: b, headers }, reply) {
  check(actor.role === "CUSTOMER", "Customer only", 403);
  const key = headers["idempotency-key"];
  check(key?.trim() && key.length <= 200, "Idempotency-Key required (max 200)");
  check(
    typeof b.restaurant_id === "string" && b.restaurant_id.trim(),
    "restaurant_id is required",
  );
  const { lat, lng } = coords(
    b.delivery_location ??
      b.dropoff ??
      b.delivery_address ??
      b.delivery ?? { lat: b.delivery_lat, lng: b.delivery_lng },
  );
  let total = b.total;
  if (b.items !== undefined) {
    check(Array.isArray(b.items) && b.items.length > 0, "Items required");
    total = b.items.reduce((s, i) => {
      const price = i?.price ?? i?.unit_price,
        q = i?.quantity ?? i?.qty;
      check(
        Number.isSafeInteger(price) &&
          price > 0 &&
          Number.isSafeInteger(q) &&
          q > 0,
        "Each item needs a positive integer price and quantity",
      );
      return s + price * q;
    }, 0);
    check(b.total === undefined || b.total === total, "Total mismatch");
  }
  check(
    Number.isSafeInteger(total) && total > 0,
    "total must be a positive integer in minor units",
  );
  const hash = createHash("sha256")
    .update(JSON.stringify(canonical(b)))
    .digest("hex");
  return transaction(() => {
    const old = one(
      "SELECT id,hash FROM orders WHERE customer_id=? AND idem=?",
      actor.id,
      key,
    );
    if (old) {
      check(old.hash === hash, "Key reused with different body", 409);
      return snapshot(old.id);
    }
    const a = one(
      "SELECT realm FROM actors WHERE id=? AND role='CUSTOMER'",
      actor.id,
    );
    check(
      a &&
        one(
          "SELECT 1 FROM actors WHERE role='RESTAURANT' AND id=? AND realm=?",
          b.restaurant_id,
          a.realm,
        ),
      "Restaurant not found",
      404,
    );
    const id = randomUUID(),
      now = Date.now();
    run(
      "INSERT INTO orders(id,realm,customer_id,restaurant_id,total,lat,lng,created,updated,idem,hash) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      id,
      a.realm,
      actor.id,
      b.restaurant_id,
      total,
      lat,
      lng,
      now,
      now,
      key,
      hash,
    );
    reply.code(201);
    return snapshot(id);
  });
}
export function status({ actor, params, body }) {
  return transaction(() => {
    const o = access(actor, params.id),
      next = body.status;
    const rules = {
      ACCEPTED: ["PLACED", "RESTAURANT"],
      READY: ["ACCEPTED", "RESTAURANT"],
      PICKED_UP: ["READY", "RIDER"],
      DELIVERED: ["PICKED_UP", "RIDER"],
    };
    if (next === "CANCELLED") {
      check(actor.role !== "RIDER", "Rider cannot cancel", 403);
      check(
        ["PLACED", "ACCEPTED", "READY"].includes(o.status),
        "Too late to cancel",
        409,
      );
    } else {
      check(
        typeof next === "string" && Object.hasOwn(rules, next),
        "Unknown status",
      );
      const [from, role] = rules[next];
      check(actor.role === role, "Wrong role", 403);
      check(
        o.status === from && o.payment_status === "SUCCEEDED",
        "Illegal transition or payment pending",
        409,
      );
    }
    run(
      "UPDATE orders SET status=?,updated=? WHERE id=?",
      next,
      Date.now(),
      o.id,
    );
    return snapshot(o.id);
  });
}
export function accept({ actor, params }) {
  return transaction(() => {
    const f = one(
      "SELECT * FROM offers WHERE offer_id=? AND rider_id=?",
      params.offerId,
      actor.id,
    );
    check(f, "Offer not found", 404);
    const now = Date.now();
    check(
      f.state === "PENDING" && f.expires > now,
      "Offer expired or closed",
      409,
    );
    check(
      one(
        `SELECT 1 FROM actors a WHERE id=? AND seen>? AND capacity>${riderLoad}`,
        actor.id,
        now - offline,
      ),
      "Rider offline or full",
      409,
    );
    check(
      run(
        "UPDATE orders SET rider_id=?,updated=? WHERE id=? AND status='READY' AND rider_id IS NULL",
        actor.id,
        now,
        f.order_id,
      ).changes,
      "Order unavailable",
      409,
    );
    run("UPDATE offers SET state='ACCEPTED' WHERE offer_id=?", f.offer_id);
    run("DELETE FROM jobs WHERE id=?", f.order_id);
    return snapshot(f.order_id);
  });
}
export function pay(id, order, amount) {
  check(
    typeof id === "string" &&
      id.trim() &&
      id.length <= 200 &&
      typeof order === "string" &&
      order.trim() &&
      Number.isSafeInteger(amount) &&
      amount > 0,
    "Invalid payment",
  );
  return transaction(() => {
    check(!one("SELECT 1 FROM events WHERE id=?", id), "Event replay", 409);
    const o = one(
      "SELECT total,status,payment_status FROM orders WHERE id=?",
      order,
    );
    check(o, "Order not found", 404);
    check(o.total === amount, "Amount mismatch");
    check(
      o.status === "PLACED" && o.payment_status === "PENDING",
      "Payment closed",
      409,
    );
    run("INSERT INTO events VALUES(?,?)", id, order);
    run(
      "UPDATE orders SET payment_status='SUCCEEDED',updated=? WHERE id=?",
      Date.now(),
      order,
    );
    return { order_id: order, payment_status: "SUCCEEDED" };
  });
}
export function webhook({ rawBody, body, headers }) {
  const match = /^t=(\d{10}),\s*v1=([a-f0-9]{64})$/i.exec(
    headers["x-signature"],
  );
  check(
    match && Math.abs(Math.floor(Date.now() / 1000) - Number(match[1])) <= 300,
    "Invalid or stale signature",
    401,
  );
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  check(secret, "Webhook unavailable", 503);
  const sig = createHmac("sha256", secret)
    .update(match[1] + ".")
    .update(rawBody)
    .digest();
  check(
    timingSafeEqual(sig, Buffer.from(match[2], "hex")),
    "Invalid signature",
    401,
  );
  check(body.type === "payment.succeeded", "Unsupported event");
  return pay(body.id, body.data?.order_id, body.data?.amount);
}
