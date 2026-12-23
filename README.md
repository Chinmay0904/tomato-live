# 🍅 Tomato Live

Order dispatch, payment verification and customer tracking for a single-city delivery service. One Node.js process serves the API, a responsive operations dashboard and Swagger UI. A separate worker thread consumes a persistent SQLite queue.

![Tomato Live dispatch dashboard with live rider markers, delivery ETAs and the active order list](docs/dashboard.png)

## Feature status

| Area | Status | Verification |
| --- | --- | --- |
| M1–M2 · Roles and orders | Implemented | JWT ownership checks, payment gate, cancellation and retry tests |
| M3–M4 · Location and dispatch | Implemented | Nearest rider, offline cutoff, real offer timeout, concurrent acceptance and capacity tests |
| M5–M6 · Tracking and payments | Implemented | SSE location and ETA updates, signed events, forgery and replay checks |
| M7 · Support | Implemented for two intents | Authorized order lookup and delay classification via local tools |
| G1–G2 · Tests and simulator | Implemented | Two API processes sharing a temporary database, plus a 100-rider HTTP simulator |
| Extras | Implemented | Grouped pickups, surge radius and per-IP limits |
| Deployment | Configuration included | Verify the public URL separately using the steps below |

See [ARCHITECTURE.md](ARCHITECTURE.md) for the system diagram, data model and trade-offs.

## Run locally

Use Node.js **24.14+** with SQLite R*Tree support. No external database, map key or AI account is required.

```powershell
npm ci
Copy-Item .env.example .env
# Edit .env and set PAYMENT_WEBHOOK_SECRET before starting
npm start
```

On macOS or Linux use `cp .env.example .env`. Keep an existing configured `.env` if you already have one. See [.env.example](.env.example). Use the mock signing key from the brief for evaluation. For private local testing, any randomly generated signing key works if the client and server share it.

- [Dashboard](http://127.0.0.1:3000) · [Swagger UI](http://127.0.0.1:3000/docs) · [OpenAPI JSON](http://127.0.0.1:3000/openapi.json) · [Readiness](http://127.0.0.1:3000/health)
- Open **New order**, choose a kitchen and destination, then **Create order**. Mark it ready, watch a rider accept, and ask support about the order. Click the selected row for the next allowed action.
- Each page load creates a separate demo fleet. The browser simulates actors and payment, then uses the same order transitions, queue, offer acceptance, location and tracking APIs. Pausing stops movement and automatic status changes while pings and dispatch continue. Demo actors cannot serve evaluation orders.
- The map and streets are schematic. Dashboard counts, ETA and trend lines use session samples. Online status reflects successful rider pings within the last minute.
- To follow an order created independently through the API, click **Track order** and enter its UUID and customer JWT. The tracker reads the authorized order and subscribes to its SSE stream. The token stays in memory for that view and is never placed in the URL.

## Test logins

The dashboard opens without a login. API testers obtain short-lived logins through the evaluation endpoint described below. No fixed usernames or passwords are needed. In Swagger, run `POST /api/eval/actors`, then click **Authorize** and paste the appropriate token without the Bearer prefix. Switch tokens when changing roles.

| Role | Token source | Allowed actions |
| --- | --- | --- |
| Customer | `customers[0].token` | Create, read, track, cancel and ask about owned orders |
| Restaurant | `restaurants[0].token` | Accept paid orders and mark food ready |
| Rider | `riders[0].token` | Ping, read offers, accept, pick up and deliver |
| Admin | Run `npm run admin` in the server environment | View queue metrics and classified delays |

Never commit actor tokens, the generated local JWT key, or a filled-in environment file.

## Free evaluation deployment

1. Publish this repository publicly on GitHub, including the root `render.yaml` and `Dockerfile`.
2. Sign in to the [Render dashboard](https://dashboard.render.com/) and choose **New → Blueprint**. Connect GitHub, select your repository and choose its `main` branch.
3. Give the Blueprint a name. Use the root `render.yaml` and confirm the preview lists one **Free** Docker web service. Enter the assessment's mock signing key when prompted for `PAYMENT_WEBHOOK_SECRET`. Set the same value in your local ignored `.env`. Click **Deploy Blueprint**. Render generates a separate private JWT signing key.
4. After deployment, open the service URL followed by `/health` and `/docs`. Wait for a healthy worker. In your project terminal run the following commands with your actual service URL.

```powershell
npm run verify -- https://YOUR-SERVICE.onrender.com
# Optional real offer-expiry test, approximately 31 seconds
$env:BASE_URL = "https://YOUR-SERVICE.onrender.com"
npm run timeout
Remove-Item Env:BASE_URL
```

5. Submit the public repository URL, service root URL and Swagger URL. The verification script creates a fresh test order, checks payment and replay protection, accepts an offer, observes streamed ETA changes, asks support and completes delivery. No admin token is required for this flow.

**Free hosting limits.** [Render Free](https://render.com/docs/free) sleeps after 15 minutes of inactivity. Startup can take about a minute and the SQLite file is lost on sleep, restart or redeploy. Open `/health` before a scheduled evaluation and start with new actors. For tests that span restarts or require immediate unattended availability, use a persistent, always-running host. [Blueprint documentation](https://render.com/docs/infrastructure-as-code).

## Test and reproduce

```sh
npm test
# With a separate server running and the evaluation hook enabled
npm run simulate
npm run simulate -- 300
node scripts/browser.js
```

The integration test starts **two API processes and two workers** against one temporary database. It races 25 identical order requests and 20 accepts, advances the stored offer deadline to exercise failover, checks offline riders and capacity, and tests batching, signed payments, access control, SSE and support. GitHub Actions runs this test on push and pull request.

The default simulator creates 200 orders and 100 moving riders. Pass 300 to run a larger burst. It signs webhooks, updates order state, polls offers, pings riders and asserts unique assignment and capacity. Use a fresh evaluation database for repeatable results. Previously active riders within the radius can also receive offers. Set `BASE_URL` to change the target and `PAYMENT_WEBHOOK_SECRET` in the simulator environment if using a different secret.

A local Windows run with Node 24.14 completed **300 unique assignments in 3.126 seconds** including simulated delivery. The timer starts after actor creation and initial pings. The client accelerates pickups and deliveries to release slots. This measures a local burst, not sustained production throughput or road travel time.

The optional browser smoke test uses installed Edge by default. Override `CHANNEL` for another installed Playwright browser channel. It checks order creation, support, rider details and Swagger, and writes screenshots under ignored `data/`.

## API walkthrough

Use `Content-Type: application/json`. Protected routes require `Authorization: Bearer <token>`. Evaluation JWTs expire in 12 hours. Run `npm run admin` on the server host to generate an admin JWT with the same signing key. Errors have the shape `{"error":{"code":409,"message":"Payment closed"}}`.

### 1. Seed actors

`POST /api/eval/actors` is available when `ENABLE_EVAL_ENDPOINT=true`.

```json
{"riders":2,"restaurants":1,"customers":1,"near":{"lat":12.9716,"lng":77.5946},"rider_capacity":2}
```

The response has arrays named `riders`, `restaurants` and `customers`. Each entry has an ID and token. Riders also have capacity. Restaurants are at the requested point. Riders come online with their first ping.

### 2. Place and pay

As the customer, send `POST /api/orders` with `Idempotency-Key: lunch-001`.

```json
{"restaurant_id":"<restaurant-id>","items":[{"name":"Biryani","price":24900,"quantity":2}],"delivery_location":{"lat":12.985,"lng":77.605}}
```

Use positive integer minor units. You can supply `total` instead of items. A retry with the same customer, key and equivalent JSON returns the existing order. Different content under the same key returns 409.

Send `POST /api/payments/webhook` with `X-Signature: t=<seconds>,v1=<hex digest>`. Sign the exact raw bytes sent. See [the executable client](scripts/client.js).

```js
const body = JSON.stringify({
  id: crypto.randomUUID(), type: "payment.succeeded",
  data: {order_id: order.id, amount: order.total}
})
const t = Math.floor(Date.now()/1000)
const digest = createHmac("sha256", secret).update(t+"."+body).digest("hex")
```

The server uses a five-minute timestamp window, constant-time signature comparison, exact amount matching and unique event and order constraints. A replay returns 409 without changing the payment.

### 3. Dispatch and delivery

| Actor | Endpoint | Request or effect |
| --- | --- | --- |
| Rider | `POST /api/riders/:id/location` | `{"lat":12.9716,"lng":77.5946}` every five seconds |
| Restaurant | `POST /api/orders/:id/status` | `{"status":"ACCEPTED"}` after payment, then `{"status":"READY"}` |
| Rider | `GET /api/riders/:id/offers` | `offers` with `offer_id`, `order_id` and expiry in Unix milliseconds |
| Rider | `POST /api/riders/:id/offers/:offerId/accept` | Empty body. Accept within 30 seconds |
| Rider | `GET /api/riders/:id/route` | Combined pickup and drop-off stops |
| Assigned rider | `POST /api/orders/:id/status` | `PICKED_UP`, then `DELIVERED` |
| Order participant or admin | `GET /api/orders/:id` | Status, total, payment, assignment, coordinates, ETA and history |

Customer, owning restaurant or admin may cancel a PLACED, ACCEPTED or READY order with `{"status":"CANCELLED"}`. Cancellation closes outstanding offers and releases capacity. Delivery and cancellation are terminal. Refund processing is outside this mock payment flow.

### 4. Track and ask

```sh
curl -N -H "Authorization: Bearer $CUSTOMER_TOKEN" \
  "http://127.0.0.1:3000/api/orders/$ORDER_ID/track"
```

SSE sends a JSON snapshot immediately, then changed snapshots at 500 ms sampling intervals with 15-second heartbeat comments. Reconnect to get the latest state. The dashboard uses streaming fetch so JWTs stay out of query strings. ETA uses great-circle distance, a 1.3 road multiplier, 25 km/h and stage-specific allowances. An offline assigned rider or a closed order has a null ETA.

`POST /api/support/ask` accepts `{"order_id":"<id>","question":"Why is it late?"}`. A small local Naive Bayes classifier selects `locate_order` or `explain_delay`. The selected tool reads authorized order data. A template renders status and ETA. Delay rules use timestamps and rider freshness. The service reports when no reason is confirmed. This is a two-intent model, not a general chatbot.

Admin JWTs can access `GET /api/admin/metrics` and `GET /api/admin/delays`. See [dispatch and scaling notes](docs/CONCURRENCY.md) for race guarantees, batching, surge and limits.

## Deployment

Use a single persistent Node or Docker service. Build with `npm ci --omit=dev` and start with `npm start`, or run `docker compose up --build` after setting a random JWT secret in `.env`. Generate one with `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`.

| Variable | Evaluation setting |
| --- | --- |
| `NODE_ENV` | `production` |
| `HOST`, `PORT` | `0.0.0.0` and the host's assigned port |
| `JWT_SECRET` | Private random value, at least 32 bytes |
| `ENABLE_EVAL_ENDPOINT` | `true` |
| `PAYMENT_WEBHOOK_SECRET` | Mock signing value specified in the assessment brief |
| `DB_PATH` | `data/live.sqlite` on persistent local disk. Mount `/app/data` for Docker |
| `ENABLE_DEMO`, `ENABLE_RATE_LIMITING` | `true` |

Expose HTTPS, disable proxy buffering for SSE and use `/health` for readiness. Keep the worker running continuously. The evaluation actor hook and publicly specified mock payment secret are intended only for isolated test data. Disable evaluation and demo endpoints and rotate the webhook secret before handling any real data.

## AI usage log

| Stage | Assistance | Checks performed |
| --- | --- | --- |
| Backend | OpenAI Codex inspected an existing scaffold and wrote substantial parts of the Fastify API, SQLite schema, worker, tracking and support tools. | Local integration tests, concurrent requests and real offer expiry |
| Frontend | Codex generated the dashboard, illustrative map and browser interactions. | Headless Edge tests at desktop and mobile widths |
| Delivery | Codex created the simulator, verification scripts, deployment configuration, CI workflow and documentation. | Local installation, simulator and API checks. Public deployment needs separate verification. |

Runtime support uses a local Naive Bayes classifier and two database tools. It does not send customer or rider data to a hosted language model.
