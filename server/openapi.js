export const spec = {
  openapi: "3.0.3",
  info: {
    title: "Tomato Live",
    version: "1.0.0",
    description:
      "Use POST /api/eval/actors and paste one actor's JWT into Authorize. Tokens expire in 12 hours. After a database reset, create fresh actors. Send JSON objects up to 64 KiB. Amounts are integer minor units.",
  },
  components: {
    securitySchemes: {
      jwt: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
    },
  },
  paths: {},
};
const point = { lat: 12.9716, lng: 77.5946 };
const nullable = new Set([
  "next_stop",
  "distance_to_stop_m",
  "last_ping_at",
  "delay_reason",
  "rider_location",
  "rider_id",
  "eta_seconds",
  "p50_ms",
  "p95_ms",
  "oldest_ready_ms",
]);
function schema(example) {
  if (Array.isArray(example))
    return { type: "array", items: schema(example[0]) };
  if (typeof example === "object")
    return {
      type: "object",
      properties: Object.fromEntries(
        Object.entries(example).map(([k, v]) => [
          k,
          nullable.has(k) ? { ...schema(v), nullable: true } : schema(v),
        ]),
      ),
    };
  return { type: typeof example, example };
}
function failure(code, message) {
  return {
    description: message,
    content: {
      "application/json": { schema: schema({ error: { code, message } }) },
    },
  };
}
function route(path, summary, body, response, header, open = false) {
  const parameters = Array.from(path.matchAll(/{(\w+)}/g), (m) => ({
    in: "path",
    name: m[1],
    required: true,
    schema: { type: "string" },
  }));
  if (header)
    parameters.push({
      in: "header",
      name: header,
      required: true,
      schema: { type: "string" },
    });
  spec.paths["/api/" + path] = {
    [body ? "post" : "get"]: {
      summary,
      parameters,
      security: open ? [] : [{ jwt: [] }],
      ...(body && Object.keys(body).length
        ? {
            requestBody: {
              required: true,
              content: { "application/json": { schema: schema(body) } },
            },
          }
        : {}),
      responses: {
        ...(!open
          ? {
              401: failure(401, "Invalid or inactive session"),
              403: failure(403, "Forbidden"),
            }
          : {}),
        ...(body
          ? {
              400: failure(400, "Invalid request"),
              413: failure(413, "Request body is too large"),
              415: failure(415, "Unsupported media type"),
            }
          : {}),
        ...(path === "payments/webhook"
          ? { 401: failure(401, "Invalid or stale signature") }
          : {}),
        ...([
          "orders",
          "orders/{id}/status",
          "payments/webhook",
          "riders/{id}/offers/{offerId}/accept",
        ].includes(path)
          ? { 409: failure(409, "Conflict with existing state") }
          : {}),
        200: {
          description: "Success",
          content: {
            [path.endsWith("track") ? "text/event-stream" : "application/json"]:
              { schema: schema(response) },
          },
        },
        ...(path === "orders"
          ? {
              201: {
                description: "Created",
                content: { "application/json": { schema: schema(response) } },
              },
            }
          : {}),
        429: failure(429, "Rate limit exceeded"),
        default: {
          description:
            "Other request errors, including missing records and server failures",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["error"],
                properties: {
                  error: {
                    type: "object",
                    required: ["code", "message"],
                    properties: {
                      code: { type: "integer" },
                      message: { type: "string" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}
const actor = { id: "uuid", token: "JWT" },
  leg = { next_stop: "DROP_OFF", distance_to_stop_m: 1100 },
  order = {
    id: "uuid",
    total: 35000,
    status: "PICKED_UP",
    customer_id: "uuid",
    restaurant_id: "uuid",
    rider_id: "uuid",
    delivery_location: point,
    payment_status: "SUCCEEDED",
    eta_seconds: 900,
    ...leg,
  };
route(
  "eval/actors",
  "Issue test JWTs",
  { riders: 2, restaurants: 1, customers: 1, near: point, rider_capacity: 2 },
  {
    riders: [{ ...actor, capacity: 2 }],
    restaurants: [actor],
    customers: [actor],
  },
  null,
  true,
);
route(
  "orders",
  "Customer • Create order. Supply total or items with price and quantity.",
  { restaurant_id: "uuid", total: 35000, delivery_location: point },
  order,
  "Idempotency-Key",
);
route("orders/{id}", "Get order and history", null, order);
route(
  "orders/{id}/track",
  "Stream snapshots over SSE until delivery, cancellation or JWT expiry",
  null,
  {
    ...order,
    status: "PICKED_UP",
    payment_status: "SUCCEEDED",
    rider_location: { ...point, online: true, seen: 1800000000000 },
  },
);
route(
  "orders/{id}/status",
  "Restaurant • ACCEPTED, READY | Rider • PICKED_UP, DELIVERED | Cancel • CANCELLED",
  { status: "ACCEPTED" },
  order,
);
route(
  "payments/webhook",
  "Verify payment",
  {
    id: "event-id",
    type: "payment.succeeded",
    data: { order_id: "uuid", amount: 35000 },
  },
  { order_id: "uuid", payment_status: "SUCCEEDED" },
  "X-Signature",
  true,
);
route("riders/{id}/location", "Rider • Ping every 5 seconds", point, {
  ok: true,
});
route("riders/{id}/route", "Rider • Combined pickup and delivery stops", null, {
  stops: [{ type: "PICKUP", order_ids: ["uuid"], ...point }],
});
route("riders/{id}/offers", "Rider • Live offers", null, {
  offers: [{ offer_id: "uuid", order_id: "uuid" }],
});
route(
  "riders/{id}/offers/{offerId}/accept",
  "Rider • Accept within 30 seconds",
  {},
  order,
);
route(
  "support/ask",
  "Ask about progress or delays",
  { order_id: "uuid", question: "Where is my order?" },
  {
    answer: "The rider picked up your order.",
    status: "PICKED_UP",
    tool: "locate_order",
    source: "live_order_data",
    order_id: "uuid",
    eta_seconds: 210,
    ...leg,
    last_ping_at: "2026-12-26T09:00:00.000Z",
    delay_reason: "LONG_TRANSIT",
  },
);
route(
  "admin/metrics",
  "Admin • Queue, online fleet and first-offer latency (last 5 minutes, up to 1,000 samples)",
  null,
  {
    queue: 1,
    orders_by_status: [{ status: "READY", count: 1 }],
    dispatch: {
      due: 0,
      pending_offers: 1,
      waiting_for_offer: 0,
      oldest_ready_ms: 420,
      surge: false,
      worker_healthy: true,
    },
    fleet: { online: 2, capacity: 4, assigned: 0, reserved: 1, available: 3 },
    first_offer: { samples: 1, p50_ms: 104, p95_ms: 104 },
  },
);
route("admin/delays", "Admin • Delay classification", null, {
  delays: [order],
});
