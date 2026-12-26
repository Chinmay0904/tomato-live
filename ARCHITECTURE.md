# Tomato Live architecture

The API and the dispatch worker share a single SQLite file on one host. The browser may close without stopping the worker. The dashboard simulates riders and restaurants in a separate pool from the evaluation actors.

## System diagram

```mermaid
flowchart LR
    C[Customer] -->|JWT orders and support| A[Fastify API]
    K[Restaurant] -->|Payment-gated status changes| A
    R[Rider] -->|Pings and offer acceptance| A
    P[Mock payment provider] -->|Signed raw webhook| A
    A -->|Transactional writes| D[(SQLite WAL)]
    D -->|Due jobs| W[Dispatch worker thread]
    W -->|Reserve offer and schedule retry| D
    D -->|Latest position and order| S[SSE gateway]
    S -->|Status, location and ETA| C
    A --> T[Support intent classifier]
    T -->|Authorized lookup| D
```

The HTTP handler records READY and the database trigger enqueues the order in one commit. The worker polls the due-time index every 150 ms when idle and reads up to 32 jobs per pass. No nearest-rider search runs in the order status request.

## Data model

| Table | Identity and relationships | Purpose |
| --- | --- | --- |
| `actors` | UUID, role and realm | Customer identity, restaurant coordinates, rider capacity and latest ping |
| `geo` | R*Tree key references the actor rowid | Spatial bounds for the latest rider point |
| `orders` | UUID, customer, restaurant and nullable rider | Status, total in minor units, payment, drop-off, timestamps and request hash |
| `events` | Unique provider event ID and unique order ID | Deduplicate successful payments |
| `history` | Order ID, status and timestamp | Append an entry at placement and each status change |
| `jobs` | One row per queued order ID | Due time and dispatch attempt count |
| `offers` | Offer UUID, order ID and rider ID | Reservation, expiry and acceptance state |
| `first_offers` | One row per offered order, indexed by realm and time | Elapsed milliseconds from READY to the first reservation. Later offers leave this record unchanged. |

The service enforces actor ownership and realm membership. SQLite unique indexes enforce one creation key per customer and at most one pending or accepted offer per order. See [schema and triggers](server/store.js).

## Order and payment flow

```mermaid
stateDiagram-v2
    [*] --> PLACED
    PLACED --> ACCEPTED: Payment verified and restaurant accepts
    ACCEPTED --> READY: Restaurant finishes preparation
    READY --> PICKED_UP: Assigned rider collects
    PICKED_UP --> DELIVERED: Assigned rider delivers
    PLACED --> CANCELLED
    ACCEPTED --> CANCELLED
    READY --> CANCELLED
    CANCELLED --> [*]
    DELIVERED --> [*]
```

A repeat creation request with the same customer, key and canonical JSON returns the existing order. Different content for the same key returns 409. The webhook checks the timestamp, HMAC over the original bytes, provider event ID and exact order total. It marks the order paid. The restaurant still needs to accept the order.

## Dispatch invariants

1. **One rider per order.** Each worker takes a SQLite write lock with `BEGIN IMMEDIATE` and rechecks the due job. A partial unique index prevents competing active offers. Acceptance conditionally updates an unassigned READY order. An affected-row count of zero rolls back the operation.
2. **Capacity.** Candidate selection counts active assignments and live reservations. Acceptance rechecks active load while holding the write lock. Delivery or cancellation removes the order from the active count.
3. **Expiry.** Accepting at or after the 30-second deadline returns 409, even before worker cleanup. The next pass prioritizes eligible riders with fewer attempts for that order, then distance. A rider silent for 60 seconds is ineligible.
4. **Recovery.** The reservation and next due time commit together. Restarting with the same file resumes due jobs. The worker heartbeat contributes to `/health`.

## Tracking and support

Each authorized SSE connection receives an initial snapshot. Within one API process, viewers of an order share a 500 ms timer and one snapshot read per tick. Each viewer has its own JWT expiry, last sent value and heartbeat deadline. A slow reader skips intermediate updates and receives the latest state when writable again. After delivery or cancellation, the server sends the final snapshot and ends the stream. The last disconnect releases the timer.

ETA combines great-circle distance, a road multiplier of 1.3, a speed of 25 km/h and preparation or pickup allowances. The displayed distance is measured directly from the rider to the restaurant before collection and to the customer after pickup. Both distance and ETA become null for closed orders and stale assigned riders.

`POST /api/support/ask` verifies access and chooses between `locate_order` and `explain_delay`. The first reads a live snapshot. The second interprets observed conditions such as stale pings or extended preparation. The response uses a template, and an unknown delay stays unconfirmed. Admin delay reports use the same classification.

## Trade-offs

- A single local database simplifies atomic dispatch and crash recovery. SQLite serializes writes. A multi-host system would need shared transactional storage and coordinated workers.
- Overwriting rider points keeps spatial storage proportional to fleet size. Historical routes cannot be reconstructed from the point index.
- Periodic reads grow with the number of distinct tracked orders per process. Rapid intermediate changes can be skipped. At larger scale, publish committed changes to a fan-out gateway.
- Grouped pickups and nearest-drop-off routing are heuristics. The ETA model does not include traffic or other stops on a batch.
- Render Free provides an evaluation environment with ephemeral disk. Sleep, restart or redeployment can discard orders and jobs. Durable service requires a persistent volume or external storage.

See [the concurrency walkthrough](docs/CONCURRENCY.md) and [integration test](test/api.test.js) for implementation details and race coverage.
