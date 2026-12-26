# API walkthrough

Use `Content-Type: application/json`. Protected routes require `Authorization: Bearer <token>`. Evaluation JWTs expire in 12 hours. Run `npm run admin` on the server host to generate an admin JWT with the same signing key. Errors have the shape `{"error":{"code":409,"message":"Payment closed"}}`.

## Understand a rejected request

| HTTP status | Example | What the client can do |
| --- | --- | --- |
| 400 Bad Request | A negative item quantity or missing idempotency key | Fix the body or header. A rejected creation does not reserve the key. |
| 401 Unauthorized | An expired JWT, a user lost in a database reset, or an invalid webhook signature | Obtain fresh credentials or check the provider signature and timestamp. |
| 403 Forbidden | A customer asks about another customer's order | Use the account that owns the order. |
| 404 Not Found | An unknown restaurant or order ID | Check the ID against the current deployment. |
| 409 Conflict | An unpaid order, expired offer or changed payload under an existing key | Read the latest state. Retry the original creation unchanged or use a new key for a different order. |
| 413 Content Too Large | A body larger than 64 KiB | Send a smaller request. |
| 415 Unsupported Media Type | JSON sent as `text/plain` | Set `Content-Type: application/json`. |
| 429 Too Many Requests | The per-IP request budget is exhausted | Back off before retrying. |

**Example.** A customer places an order but the network drops before the response arrives. Retrying with the same key and equivalent JSON returns the same order ID, even if object fields appear in another order. The key belongs to that customer. Another customer can use the same string without gaining access to the first order.

**Authentication and access.** The server verifies the JWT signature, subject (`sub`), role and expiry (`exp`). For a customer, restaurant or rider it also looks up the ID and role in the current database. This costs one indexed read per protected request and prevents stale sessions after a database reset. The order handler then checks ownership. An open SSE stream checks expiry before each snapshot and closes when the token expires. Reconnect using fresh credentials.

Run `node --test test/contracts.test.js` to try these cases locally. The tests create their own temporary database, server and test keys.

## 1. Seed actors

`POST /api/eval/actors` is available when `ENABLE_EVAL_ENDPOINT=true`.

```json
{"riders":2,"restaurants":1,"customers":1,"near":{"lat":12.9716,"lng":77.5946},"rider_capacity":2}
```

The response has arrays named `riders`, `restaurants` and `customers`. Each entry has an ID and token. Riders also have capacity. Restaurants are at the requested point. Riders come online with their first ping.

Counts must be integers from 0 through 1,000. Rider capacity must be an integer from 1 through 100. Omitted counts default to zero and omitted capacity defaults to two. Explicit `null` values are invalid. Latitude must be a number between −90 and 90 and longitude between −180 and 180.

## 2. Place and pay

As the customer, send `POST /api/orders` with `Idempotency-Key: lunch-001`.

```json
{"restaurant_id":"<restaurant-id>","items":[{"name":"Biryani","price":24900,"quantity":2}],"delivery_location":{"lat":12.985,"lng":77.605}}
```

Use positive integer minor units. You can supply `total` instead of items. A retry with the same customer, key and equivalent JSON returns the existing order. Different content under the same key returns 409.

Send `POST /api/payments/webhook` with `X-Signature: t=<seconds>,v1=<hex digest>`. Sign the exact raw bytes sent. See [the executable client](../scripts/client.js).

```js
import { createHmac } from "node:crypto"
// order is the creation response. Use the same signing key as the server.
const secret = process.env.PAYMENT_WEBHOOK_SECRET
const body = JSON.stringify({
  id: crypto.randomUUID(), type: "payment.succeeded",
  data: {order_id: order.id, amount: order.total}
})
const t = Math.floor(Date.now()/1000)
const digest = createHmac("sha256", secret).update(t+"."+body).digest("hex")
```

The server uses a five-minute timestamp window, constant-time signature comparison, exact amount matching and unique event and order constraints. A replay returns 409 without changing the payment.

## 3. Dispatch and delivery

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

## 4. Track and ask

```sh
curl -N -H "Authorization: Bearer $CUSTOMER_TOKEN" \
  "http://127.0.0.1:3000/api/orders/$ORDER_ID/track"
```

SSE sends a JSON snapshot immediately, then changed snapshots at 500 ms sampling intervals with 15-second heartbeat comments. Reconnect to get the latest state. The dashboard uses streaming fetch so JWTs stay out of query strings. ETA uses great-circle distance, a 1.3 road multiplier, 25 km/h and stage-specific allowances. An offline assigned rider or a closed order has a null ETA.

Tracking ends after the final DELIVERED or CANCELLED snapshot. Reconnect for active orders with a fresh token after expiry. Viewers of the same order share one polling timer per API process.

| Field | Meaning |
| --- | --- |
| `next_stop` | PICKUP before collection, DROP_OFF after pickup. Applies to this order only, without accounting for other batched stops. |
| `distance_to_stop_m` | Straight-line distance in meters from the last fresh ping. Road distance may be longer. |
| `rider_location.seen` | Server receipt time of the last ping in Unix milliseconds. The support response exposes this as `last_ping_at` in ISO format. |

When a rider goes silent for 60 seconds, the last position is marked offline and the stop, distance and ETA become null. A fresh ping restores them. Completed orders no longer expose rider coordinates.

`POST /api/support/ask` accepts `{"order_id":"<id>","question":"Why is it late?"}`. A small local Naive Bayes classifier selects `locate_order` or `explain_delay`. The selected tool reads authorized order data. A template renders status and ETA. Delay rules use timestamps and rider freshness. The service reports when no reason is confirmed. This is a two-intent model, not a general chatbot.

Admin JWTs can access `GET /api/admin/metrics` and `GET /api/admin/delays`. See [dispatch and scaling notes](CONCURRENCY.md) for race guarantees, batching, surge and limits.

## Inspect dispatch metrics

With the local server running, use a second PowerShell window in the project folder. This reads the current evaluation pool without exposing the token in the URL.

```powershell
$token = node --env-file-if-exists=.env scripts/admin.js
Invoke-RestMethod -Uri http://127.0.0.1:3000/api/admin/metrics -Headers @{Authorization="Bearer $token"} | ConvertTo-Json -Depth 4
```

The token must come from the same environment as the service. A local token cannot administer a Render deployment with a different signing key. Dashboard demo orders are excluded.

| Field | What it tells you |
| --- | --- |
| `orders_by_status` | Number of orders in each state, including completed orders |
| `queue` | Unassigned READY orders, including orders with a pending offer |
| `dispatch.due` | Jobs whose next attempt is due now. At 20 or more, surge mode expands the initial radius |
| `dispatch.pending_offers` | Unexpired reservations awaiting a rider response |
| `dispatch.waiting_for_offer` | Queued orders without a live reservation |
| `dispatch.oldest_ready_ms` | Time since the oldest queued order became READY, or null for an empty queue |
| `dispatch.worker_healthy` | This process received a worker heartbeat within five seconds |
| `fleet` | Online rider count and their total, assigned, reserved and available slots. Offline riders are excluded |
| `first_offer` | Samples, median and 95th percentile of READY-to-first-offer time in milliseconds. Uses the latest 1,000 observations from the past five minutes. Empty percentiles are null |

For example, a queue of 10 with eight live offers means two orders are still waiting for a reservation. Check available slots and rider proximity before diagnosing a slow worker. Orders without any offer yet cannot contribute to the latency percentiles, so also check the oldest queued age.
