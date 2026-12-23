import { createHmac, randomUUID } from "node:crypto";
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const base = process.env.BASE_URL || "http://127.0.0.1:3000";
export async function api(path, a, body, headers = {}, expected = [200, 201]) {
  const res = await fetch(base + "/api/" + path, {
    headers: {
      "content-type": "application/json",
      ...(a ? { authorization: "Bearer " + a.token } : {}),
      ...headers,
    },
    method: body ? "POST" : "GET",
    body: JSON.stringify(body),
  });
  const result = await res.json();
  if (!expected.includes(res.status))
    throw Error(path + " " + res.status + " " + JSON.stringify(result));
  return result;
}
export function pay(
  o,
  id = randomUUID(),
  time = Math.floor(Date.now() / 1000),
  expected,
  secret = process.env.PAYMENT_WEBHOOK_SECRET,
) {
  if (!secret)
    throw Error(
      "Set PAYMENT_WEBHOOK_SECRET in .env or the shell before testing payments.",
    );
  const body = {
    id,
    type: "payment.succeeded",
    data: { order_id: o.id, amount: o.total },
  };
  const hash = createHmac("sha256", secret)
    .update(time + "." + JSON.stringify(body))
    .digest("hex");
  return api(
    "payments/webhook",
    null,
    body,
    { "x-signature": "t=" + time + ",v1=" + hash },
    expected,
  );
}
export const status = (o, a, status, expected) =>
  api("orders/" + o.id + "/status", a, { status }, {}, expected);
export const offers = async (r) =>
  (await api("riders/" + r.id + "/offers", r)).offers;
export const ping = (r, p) => api("riders/" + r.id + "/location", r, p);
export const accept = (r, f, expected) =>
  api(
    "riders/" + r.id + "/offers/" + f.offer_id + "/accept",
    r,
    {},
    {},
    expected,
  );
