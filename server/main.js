import Fastify from "fastify";
import { Worker } from "node:worker_threads";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import swagger from "swagger-ui-dist";
import { auth, actors, access, coords, check } from "./auth.js";
import { create, status, webhook, accept, pay } from "./orders.js";
import { all, one, run, snapshot, distance } from "./store.js";
import { ask } from "./support.js";
import { spec } from "./openapi.js";
const app = Fastify({ bodyLimit: 65536, requestTimeout: 15000 });
let heartbeat = 0;
const worker = new Worker(new URL("./worker.js", import.meta.url));
worker.on("message", () => (heartbeat = Date.now()));
worker.on("error", (e) => {
  console.error(e);
  process.exit(1);
});
app.setErrorHandler((e, req, res) => {
  const code = e.statusCode || 500;
  if (code === 401 && req.routeOptions.url !== "/api/payments/webhook") {
    res.header("WWW-Authenticate", 'Bearer realm="tomato-live"');
  }
  if (code >= 500) console.error(e);
  res.code(code).send({
    error: { code, message: code >= 500 ? "Service unavailable" : e.message },
  });
});
app.setNotFoundHandler(() => check(false, "Not found", 404));
app.removeContentTypeParser("application/json");
app.removeContentTypeParser("text/plain");
app.addContentTypeParser(
  "application/json",
  { parseAs: "buffer" },
  (req, buf, done) => {
    req.rawBody = buf;
    try {
      done(null, buf.length ? JSON.parse(buf.toString()) : {});
    } catch {
      done(Object.assign(Error("Malformed JSON"), { statusCode: 400 }));
    }
  },
);
const limits = new Map();
setInterval(() => limits.clear(), 60000).unref();
app.addHook("onRequest", async (req) => {
  if (process.env.ENABLE_RATE_LIMITING === "false") return;
  const key =
    req.ip +
    (["/api/eval/actors", "/api/demo"].includes(req.routeOptions.url)
      ? ":seed"
      : "");
  const n = (limits.get(key) || 0) + 1;
  limits.set(key, n);
  check(n <= (key.endsWith(":seed") ? 30 : 30000), "Rate limit exceeded", 429);
});
app.addHook("preHandler", async (req) => {
  if (req.method === "POST") {
    if (req.body === undefined) req.body = {};
    check(
      req.body !== null &&
        typeof req.body === "object" &&
        !Array.isArray(req.body),
      "JSON object required",
    );
  }
});
const secure = { onRequest: auth };
app.get("/health", async (_, res) => {
  const ok = Date.now() - heartbeat < 5000 && !!one("SELECT 1");
  return res
    .code(ok ? 200 : 503)
    .send({ status: ok ? "ok" : "starting", worker: ok });
});
app.post("/api/eval/actors", async (req) => {
  check(
    process.env.ENABLE_EVAL_ENDPOINT === "true",
    "Evaluation disabled",
    403,
  );
  return actors(req.body);
});
app.post("/api/demo", async ({ body }) => {
  check(process.env.ENABLE_DEMO !== "false", "Demo disabled", 403);
  check(Array.isArray(body.shops) && body.shops.length === 6);
  return actors(
    { shops: body.shops, riders: 10, restaurants: 6, customers: 1 },
    randomUUID(),
  );
});
app.post("/api/demo/:id/pay", secure, async ({ actor, params }) => {
  const o = access(actor, params.id);
  check(
    o.realm !== "eval" && actor.role === "CUSTOMER",
    "Demo orders only",
    403,
  );
  return pay(randomUUID(), o.id, o.total);
});
app.post("/api/orders", secure, create);
app.post("/api/payments/webhook", webhook);
app.post("/api/orders/:id/status", secure, status);
app.get("/api/orders/:id", secure, async ({ actor, params }) => {
  access(actor, params.id);
  return {
    ...snapshot(params.id),
    history: all("SELECT status,ts FROM history WHERE order_id=?", params.id),
  };
});
app.post("/api/riders/:id/location", secure, async ({ actor, body }) => {
  const { lat, lng } = coords(body);
  const seen = Date.now();
  check(
    run(
      "UPDATE actors SET lat=?,lng=?,seen=? WHERE id=?",
      lat,
      lng,
      seen,
      actor.id,
    ).changes,
    "Unknown rider",
    404,
  );
  return { ok: true, seen };
});
app.get("/api/riders/:id/offers", secure, async ({ actor }) => ({
  offers: all(
    "SELECT offer_id,order_id,expires AS expires_at FROM offers WHERE rider_id=? AND state='PENDING' AND expires>?",
    actor.id,
    Date.now(),
  ),
}));
app.post("/api/riders/:id/offers/:offerId/accept", secure, accept);
app.get("/api/riders/:id/route", secure, async ({ actor }) => {
  let pos = one("SELECT lat,lng FROM actors WHERE id=?", actor.id);
  const orders = all(
    "SELECT id FROM orders WHERE rider_id=? AND status IN ('READY','PICKED_UP') ORDER BY created",
    actor.id,
  ).map((o) => snapshot(o.id));
  const stops = [];
  // Coalesce same-kitchen pickups. Visit the nearest destination first.
  for (const o of orders.filter((o) => o.status === "READY")) {
    const pickup = stops.find((s) => s.restaurant_id === o.restaurant_id);
    if (pickup) pickup.order_ids.push(o.id);
    else
      stops.push({
        type: "PICKUP",
        restaurant_id: o.restaurant_id,
        order_ids: [o.id],
        ...o.pickup,
      });
  }
  if (stops.length) pos = stops.at(-1);
  while (orders.length) {
    orders.sort(
      (a, b) =>
        distance(pos, a.delivery_location) - distance(pos, b.delivery_location),
    );
    const o = orders.shift();
    pos = o.delivery_location;
    stops.push({ type: "DROP_OFF", order_ids: [o.id], ...pos });
  }
  return { stops };
});
app.post("/api/support/ask", secure, ask);
app.get("/api/admin/metrics", secure, async () => ({
  orders_by_status: all(
    "SELECT status,count(*) count FROM orders WHERE realm='eval' GROUP BY status",
  ),
  queue: one(
    "SELECT count(*) n FROM jobs JOIN orders USING(id) WHERE realm='eval'",
  ).n,
}));
app.get("/api/admin/delays", secure, async () => ({
  delays: all(
    "SELECT id FROM orders WHERE realm='eval' AND status NOT IN ('CANCELLED','DELIVERED')",
  )
    .map((o) => snapshot(o.id))
    .filter((o) => o.delay_reason),
}));
app.get("/api/orders/:id/track", secure, async ({ actor, params }, reply) => {
  access(actor, params.id);
  reply.hijack();
  const stream = reply.raw;
  stream.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
  });
  let prev = "",
    last = 0;
  function send() {
    // Authentication at connection time alone cannot bound a long-lived SSE session.
    if (Date.now() >= actor.expiresAt) {
      clearInterval(timer);
      stream.end();
      return;
    }
    if (stream.writableNeedDrain) return;
    const data = JSON.stringify(snapshot(params.id));
    if (prev !== data) {
      stream.write("data: " + data + "\n\n");
      prev = data;
      last = Date.now();
    } else if (Date.now() - last > 15000) {
      stream.write(": heartbeat\n\n");
      last = Date.now();
    }
  }
  const timer = setInterval(send, 500);
  stream.on("close", () => clearInterval(timer));
  send();
});
app.get("/openapi.json", async () => spec);
function asset(path, file, type) {
  const content = readFileSync(file);
  app.get(path, (_, reply) => reply.type(type).send(content));
}
asset("/", "public/index.html", "text/html; charset=utf-8");
asset(
  "/font.woff2",
  "node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2",
  "font/woff2",
);
const icons =
  "layout-dashboard package bike arrow-up-right map-pin pause plus maximize-2 minus locate-fixed list-filter arrow-right x store house timer circle-check-big play clock-3 shopping-bag message-circle chevron-right check truck radar search".split(
    " ",
  );
const symbols = icons.map((name) => {
  const svg = readFileSync(
    "node_modules/lucide-static/icons/" + name + ".svg",
    "utf8",
  );
  return (
    '<symbol id="' +
    name +
    '" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">' +
    svg.split(/<svg[^>]*>/)[1].split("</svg>")[0] +
    "</g></symbol>"
  );
});
app.get("/icons.svg", (_, reply) =>
  reply
    .type("image/svg+xml")
    .send(
      '<svg xmlns="http://www.w3.org/2000/svg">' + symbols.join("") + "</svg>",
    ),
);
for (const file of ["app.js", "map.js", "style.css"])
  asset(
    "/" + file,
    "public/" + file,
    file.endsWith("js") ? "text/javascript" : "text/css",
  );
for (const file of ["swagger-ui.css", "swagger-ui-bundle.js"])
  asset(
    "/" + file,
    swagger.getAbsoluteFSPath() + "/" + file,
    file.endsWith("js") ? "text/javascript" : "text/css",
  );
app.get("/docs", (_, reply) =>
  reply
    .type("text/html; charset=utf-8")
    .send(
      '<!doctype html><meta charset="utf-8"><title>Tomato Live API</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/swagger-ui.css"><div id="api"></div><script src="/swagger-ui-bundle.js"></script><script>SwaggerUIBundle({url:"/openapi.json",dom_id:"#api",deepLinking:true,validatorUrl:null})</script>',
    ),
);
app.get("/docs/", (_, reply) => reply.redirect("/docs"));
console.log(
  await app.listen({
    port: Number(process.env.PORT || 3000),
    host: process.env.HOST || "127.0.0.1",
  }),
);
