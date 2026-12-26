# Tomato Live

[Live dashboard](https://tomato-live-naip.onrender.com/) · [Live API docs](https://tomato-live-naip.onrender.com/docs) · [Worker health](https://tomato-live-naip.onrender.com/health)

Tomato Live answers a delivery question: **when a restaurant says the food is ready, which rider should get the order?** It offers the job to a nearby rider with space, gives them 30 seconds to respond, and lets the customer follow the delivery with a live ETA.

The backend runs on Node.js and Fastify. SQLite stores orders, rider locations and the dispatch queue. A worker thread handles dispatch while the API continues serving requests. The included dashboard simulates restaurants, riders and customers.

[Run locally](#run-locally) · [Follow one order](#follow-one-order) · [Code guide](#where-to-read-the-code) · [API examples](docs/API.md) · [Architecture](ARCHITECTURE.md) · [Deploy](docs/DEPLOYMENT.md)

## Run locally

Install **Node.js 24.14 or later** with npm and Git. You don't need Docker, a separate database or an AI account for local development.

**1. Open a terminal.** If you already have the project, open the folder containing `package.json` and skip the clone step.

```sh
git clone https://github.com/Chinmay0904/tomato-live.git
cd tomato-live
```

**2. Install dependencies, create local settings and start the server.**

```sh
npm ci
npm run setup
npm start
```

The setup command copies [.env.example](.env.example) into a new `.env` with a random local payment key. It preserves an existing `.env`. The server creates its database and local JWT signing key under `data/`. Keep these files private.

**3. Leave that terminal running.** Open the [dashboard](http://127.0.0.1:3000), [Swagger API explorer](http://127.0.0.1:3000/docs) or [health check](http://127.0.0.1:3000/health). The health check should return `{"status":"ok","worker":true}` once the worker starts.

**4. Open a second terminal in the same folder** and run a complete order through the API.

```sh
npm run verify
```

Look for **All checks passed**. This creates test users, places and pays for an order, accepts a rider offer, checks tracking and support, and marks the order delivered. Press **Ctrl+C** in the first terminal to stop the server. Next time, just run `npm start`.

## Follow one order

![Tomato Live dashboard showing riders and the selected delivery](docs/dashboard.png)

On the dashboard, choose **New order**, select a restaurant and delivery area, then choose **Create order**. The demo handles payment and restaurant acceptance. Choose **Mark ready** to start dispatch. Open **Order details** to advance the delivery or **Ask support** to see what the backend knows.

Select an **On the way** order to see the rider move. The card above the map shows straight-line distance to the current stop and an estimated delivery time. Ask **Where is my order?**, then **Why is it late?** in the same dialog. Each answer reads the latest data for that order. The conversation lasts for the current dialog only.

| Step | What happens |
| --- | --- |
| 1. PLACED | The customer submits an order with an `Idempotency-Key`. Retrying the same request with that key returns the existing order. |
| 2. ACCEPTED | The payment provider sends a signed event. Once the server verifies it and checks the amount, the restaurant can accept. |
| 3. READY | A database trigger records a dispatch job in the same transaction as the status change. The worker finds nearby riders with spare capacity. |
| 4. Rider assigned | The rider accepts a 30-second offer. The order stays READY until pickup. The customer can already see the assigned rider. |
| 5. PICKED_UP | The rider collects the food. Location updates change the ETA. Server-Sent Events (SSE) send new snapshots over one open HTTP connection. |
| 6. DELIVERED | The rider completes the delivery. The order stops counting against capacity and the ETA becomes empty. |

The customer, restaurant or admin can cancel before pickup. Delivery and cancellation are final.

**Demo and API orders are separate.** Each dashboard refresh starts a new simulated fleet on an illustrative Bengaluru map. To follow an order created through the API, choose **Track order** and paste its ID and customer token. Demo riders never receive evaluation offers.

## Where to read the code

Start with [scripts/verify.js](scripts/verify.js). It acts like a customer, restaurant, payment provider and rider taking turns. Follow each request into the matching server file.

| File or folder | What to look for |
| --- | --- |
| [server/main.js](server/main.js) | Fastify routes, worker startup, dashboard files and the SSE stream |
| [server/tracking.js](server/tracking.js) | Shares one polling timer across viewers of the same order, checks token expiry and closes finished streams |
| [server/auth.js](server/auth.js) | Test actors, JWTs, role checks and order ownership |
| [server/orders.js](server/orders.js) | `create`, `webhook`, `status` and `accept` enforce the order rules |
| [server/store.js](server/store.js) | Tables, indexes, triggers, transactions, ETA and delay calculations |
| [server/worker.js](server/worker.js) | `tick` reads due jobs. `dispatch` finds a rider and reserves a slot |
| [server/metrics.js](server/metrics.js) | Measures queue depth, available rider slots and time to first offer |
| [server/support.js](server/support.js) | Selects `locate_order` or `explain_delay` and formats the result |
| [public/](public/) | Dashboard layout, styles, browser simulation and map |
| [test/api.test.js](test/api.test.js) | Two API processes compete for the same orders and riders |
| [test/contracts.test.js](test/contracts.test.js) | Token expiry, request validation, ownership checks, retries and payment errors |
| [scripts/](scripts/) | Setup, API checks, simulator, browser tests and admin tokens |

## Test logins and API access

The dashboard opens without a password. For API calls, open [Swagger](http://127.0.0.1:3000/docs), expand `POST /api/eval/actors`, choose **Try it out** and execute the example request. The response contains IDs and 12-hour tokens. Choose **Authorize**, paste one token without the `Bearer` prefix and switch tokens when changing roles.

| Role | Where to get the token | Try this |
| --- | --- | --- |
| Customer | `customers[0].token` | Place an order, track it or ask about a delay |
| Restaurant | `restaurants[0].token` | Accept a paid order and mark it ready |
| Rider | `riders[0].token` | Send a location, check offers and accept one |
| Admin | Run `npm run admin` on the server host | Inspect queue metrics and delayed orders |

[API walkthrough](docs/API.md) includes example bodies, payment signing, role changes and SSE. [Understand a rejected request](docs/API.md#understand-a-rejected-request) explains which errors to fix or retry. For a hands-on payment example, see [scripts/client.js](scripts/client.js).

## Three design questions

**What keeps two riders from taking one order?** SQLite allows one writer at a time. Within that transaction the server checks that the order is READY and unassigned. A unique index also prevents two live offers for one order. Live reservations count against rider capacity.

**What if a rider responds at 31 seconds?** The API checks the deadline itself and returns HTTP 409 even if the worker hasn't cleaned up yet. The worker tries an eligible rider with fewer prior attempts, preferring the nearest among ties.

**How are frequent GPS updates handled?** Each ping replaces the rider's latest point in a spatial index called an R*Tree. The worker searches nearby points and checks exact distances. Riders without a ping for 60 seconds become ineligible. Only the latest point is kept, so historical routes cannot be reconstructed.

See [architecture diagrams and data model](ARCHITECTURE.md) and [concurrency trade-offs](docs/CONCURRENCY.md).

## Feature status and tests

| Implemented area | How to check |
| --- | --- |
| Roles, orders, signed payments, tracking and two support intents | `npm run verify` |
| Concurrent creation and acceptance, capacity, batching and offline riders | `npm test` starts isolated servers and a temporary database |
| Expired offers and reassignment | `npm run timeout` waits 31 seconds |
| 100 moving riders and 200 orders | `npm run simulate` or `npm run simulate -- 300` for a larger burst |
| Dashboard and Swagger | `node scripts/browser.js` uses installed Edge by default |
| Surge radius and request limits | See [worker rules](server/worker.js) and [request limits](server/main.js) |
| Dispatch with 50,000 historical orders | `npm run benchmark` starts its own worker and temporary database |

The integration suite and benchmark run independently. The other checks expect a running server. Wait at least 60 seconds between simulator runs so old riders go offline. The simulator speeds up delivery to release capacity. Its timing measures a local burst, not real-world delivery time or sustained production load.

To [inspect dispatch metrics](docs/API.md#inspect-dispatch-metrics), start the server and run `npm run verify` once. Use an admin token in Swagger to see how long the test order waited for an offer.

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| PowerShell blocks `npm.ps1` | Use `npm.cmd` instead of `npm`, for example `npm.cmd start`. |
| Missing `node:sqlite` or R*Tree | Check `node -v` and use the official Node.js 24.14+ build. |
| Port 3000 is busy | Stop the previous server with Ctrl+C or change `PORT` in `.env`. For port 3100, run `npm run verify -- http://127.0.0.1:3100`. |
| Payment check fails | Check that the client and server share `PAYMENT_WEBHOOK_SECRET`. Restart the server after editing `.env`. |
| No offers appear | Check that the order is READY, the rider has sent a recent location near the restaurant and the rider has a free slot. |

## Deployment

The [Render guide](docs/DEPLOYMENT.md) covers the included Blueprint, Docker settings and public checks. For evaluation, use the signing value from the brief on the host and in the verification client. Render Free loses local SQLite data on sleep, restart or redeploy. Use a persistent disk for durable orders.

## AI usage log

- **Development:** OpenAI Codex generated substantial backend and dashboard code from an existing scaffold, including dispatch, tracking and the simulated fleet.
- **Authentication and validation:** Codex added request and token checks, tracking expiry handling, regression tests and API error examples.
- **Dispatch and monitoring:** Codex profiled the queue query, optimized rider selection and added admin metrics, tests and a repeatable benchmark.
- **Tracking and support:** Codex implemented shared tracking updates, distance and freshness indicators, support follow-ups and tests for stale GPS and disconnected viewers.
- **Testing and documentation:** Codex wrote and ran local API, race and browser checks, helped debug failures, and prepared deployment files and guides.
- **In the app:** A local Naive Bayes classifier chooses one of two support tools. The tools read authorized order data. No external language model receives order details.
