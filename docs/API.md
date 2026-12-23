# API walkthrough

Use `Content-Type: application/json`. Protected routes require `Authorization: Bearer <token>`. Evaluation JWTs expire in 12 hours. Run `npm run admin` on the server host to generate an admin JWT with the same signing key. Errors have the shape `{"error":{"code":409,"message":"Payment closed"}}`.

## 1. Seed actors

`POST /api/eval/actors` is available when `ENABLE_EVAL_ENDPOINT=true`.

```json
{"riders":2,"restaurants":1,"customers":1,"near":{"lat":12.9716,"lng":77.5946},"rider_capacity":2}
```

The response has arrays named `riders`, `restaurants` and `customers`. Each entry has an ID and token. Riders also have capacity. Restaurants are at the requested point. Riders come online with their first ping.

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

`POST /api/support/ask` accepts `{"order_id":"<id>","question":"Why is it late?"}`. A small local Naive Bayes classifier selects `locate_order` or `explain_delay`. The selected tool reads authorized order data. A template renders status and ETA. Delay rules use timestamps and rider freshness. The service reports when no reason is confirmed. This is a two-intent model, not a general chatbot.

Admin JWTs can access `GET /api/admin/metrics` and `GET /api/admin/delays`. See [dispatch and scaling notes](CONCURRENCY.md) for race guarantees, batching, surge and limits.
