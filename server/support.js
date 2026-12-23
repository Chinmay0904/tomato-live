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
  ],
  explain_delay: [
    "why is my order late",
    "why is it delayed",
    "what is taking so long",
    "still waiting for food",
    "reason for delay",
    "why is the rider slow",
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
        "There is no confirmed delay reason in the live data.",
    };
  },
};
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
    tool,
    source: "live_order_data",
    answer:
      "Your order is " +
      o.status.toLowerCase().replace("_", " ") +
      "." +
      (o.rider_id && o.status === "READY" ? " A rider is assigned." : "") +
      eta +
      (o.reason ? " " + o.reason : ""),
  };
}
