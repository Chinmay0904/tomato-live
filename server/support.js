import { access, check } from "./auth.js";
import { snapshot } from "./store.js";

// Small multinomial naive Bayes classifier. Only the tool choice is predicted.
const examples = {
  locate_order: [
    "where is my order",
    "track my food",
    "when will my delivery arrive",
    "what is the current status",
    "how far away is the rider",
    "eta please",
    "has a rider been assigned yet",
    "did the courier pick up my order",
    "how many minutes until it arrives",
    "where is my delivery partner now",
  ],
  explain_delay: [
    "why is my order late",
    "why is it delayed",
    "what is taking so long",
    "still waiting for food",
    "reason for delay",
    "why is the rider slow",
    "my order is stuck",
    "what caused this holdup",
    "delivery is overdue",
    "driver has stopped moving",
  ],
};
const words = (s) => s.toLowerCase().match(/[a-z]+/g) || [];
const vocab = new Set(words(Object.values(examples).flat().join(" ")));
const models = Object.entries(examples).map(([name, phrases]) => {
  const sample = words(phrases.join(" "));
  return {
    name,
    score: (q) =>
      words(q)
        .filter((w) => vocab.has(w))
        .reduce(
          (s, w) =>
            s +
            Math.log(
              (1 + sample.filter((x) => x === w).length) /
                (sample.length + vocab.size),
            ),
          0,
        ),
  };
});
const reasons = {
  RIDER_OFFLINE: "No rider ping in the last minute.",
  PAYMENT_PENDING: "Payment is still pending.",
  AWAITING_RESTAURANT: "The restaurant has not accepted yet.",
  PREPARATION: "Preparation has exceeded 15 minutes.",
  AWAITING_RIDER: "A rider has not accepted yet.",
  PICKUP_DELAY: "Pickup has taken over 10 minutes.",
  LONG_TRANSIT: "The trip has exceeded 30 minutes.",
};
const tools = {
  locate_order: (id) => snapshot(id),
  explain_delay: (id) => {
    const o = snapshot(id);
    return {
      ...o,
      reason:
        reasons[o.delay_reason] ||
        (["DELIVERED", "CANCELLED"].includes(o.status)
          ? "No active delivery to diagnose."
          : "There is no confirmed delay reason in the live data."),
    };
  },
};
function describe(o) {
  const phase = {
    PLACED:
      o.payment_status === "PENDING"
        ? "Your order is placed and awaiting payment."
        : "Your payment went through. The restaurant hasn’t accepted the order yet.",
    ACCEPTED: "The restaurant accepted your order and is preparing it.",
    READY: o.rider_id
      ? "Your order is ready and a rider is assigned."
      : "Your order is ready and waiting for a rider to accept.",
    PICKED_UP: "The rider picked up your order.",
    DELIVERED: "Your order has been delivered.",
    CANCELLED: "Your order was cancelled.",
  }[o.status];
  if (o.rider_location?.online === false)
    return (
      phase + " The rider’s location is out of date, so there’s no current ETA."
    );
  if (o.distance_to_stop_m === null) return phase;
  const target = o.next_stop === "PICKUP" ? "the restaurant" : "your drop-off";
  const meters = o.distance_to_stop_m;
  const range =
    meters < 100
      ? "within 100 m of"
      : meters < 1000
        ? "about " + meters + " m from"
        : "about " + (meters / 1000).toFixed(1) + " km from";
  return (
    phase +
    " The latest GPS ping puts the rider " +
    range +
    " " +
    target +
    " in a straight line."
  );
}
export function ask({ actor, body }) {
  const q = body.question ?? body.message ?? body.query;
  check(
    typeof q === "string" &&
      q.trim() &&
      q.length <= 500 &&
      typeof body.order_id === "string",
    "Order ID and question required",
  );
  access(actor, body.order_id);
  const tool = models.reduce((a, b) => (a.score(q) >= b.score(q) ? a : b)).name;
  const o = tools[tool](body.order_id);
  const eta =
    o.eta_seconds === null
      ? ""
      : " Estimated delivery in " +
        Math.max(1, Math.ceil(o.eta_seconds / 60)) +
        " min.";
  return {
    order_id: o.id,
    status: o.status,
    delay_reason: o.delay_reason,
    eta_seconds: o.eta_seconds,
    next_stop: o.next_stop,
    distance_to_stop_m: o.distance_to_stop_m,
    last_ping_at: o.rider_location
      ? new Date(o.rider_location.seen).toISOString()
      : null,
    tool,
    source: "live_order_data",
    answer: describe(o) + eta + (o.reason ? " " + o.reason : ""),
  };
}
