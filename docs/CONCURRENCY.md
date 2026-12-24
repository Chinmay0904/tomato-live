# Dispatch walkthrough

## What prevents double assignment?

1. The restaurant commits READY. A SQLite trigger writes the job and history entry in the same transaction. The HTTP handler never chooses a rider.
2. The worker reads up to 32 due IDs. For each, it starts `BEGIN IMMEDIATE`, reloads the order and due time under the write lock, expires stale offers and computes candidates. A competing worker sees the newly scheduled deadline once it acquires the lock.
3. A partial unique index permits one pending or accepted offer per order. The worker counts live reservations plus assigned READY and PICKED_UP orders against capacity. It schedules the next attempt in the same commit as the reservation.
4. Acceptance rechecks ownership, state, deadline, rider freshness and active load under the same writer lock. An order update guarded by `status='READY' AND rider_id IS NULL` must affect one row. Marking the offer accepted and deleting the job commit together.
5. Active load is derived from indexed orders. Cancelling or delivering releases the slot without a counter that can drift. The cancellation trigger removes the job and retracts pending offers.

SQLite WAL permits readers alongside a writer. Writers serialize across connections on the same machine. Transactions contain no network calls. A crash leaves either the whole reservation or the original due job. Restarting the process resumes work from the queue.

## What happens at 30 seconds?

The acceptance endpoint checks server time after taking the lock. Even if a worker has not processed the deadline, a late request returns 409. Stale reservations no longer consume slots. The worker prefers riders with the fewest previous offers for that order, breaking ties by distance. When no one qualifies, it retries in one second.

## How do location writes scale?

Each ping updates one actor row and replaces its R*Tree point via a database trigger. Storage grows with registered riders instead of ping count. The worker checks the spatial bounds, exact Haversine radius, indexed rider load and a last-seen cutoff of 60 seconds. No separate offline sweep is needed. A fleet of 100 riders pinging every five seconds averages 20 location updates per second.

## Extra features and tradeoffs

### How to measure dispatch time

Run `npm run benchmark` to seed an isolated database with 50,000 delivered orders and 100 riders, then release 100 READY orders at once. A test-only database trigger timestamps offer insertion. The benchmark includes worker startup and excludes payment, HTTP and rider response time. Compare runs on the same machine. The 95th percentile is the 95th fastest observation out of 100.

SQLite previously started the surge check from all orders in the pool. The query now uses an explicit join order to visit due jobs through the schedule index first, looking up orders by ID and stopping at 20 matches. The R*Tree applies both latitude and longitude bounds, with a wider search across the date line. A single pass over eligible candidates chooses the best rider without sorting the full list.

The worker records the first offer inside the reservation transaction. Its order ID is unique, so retries cannot replace the initial wait time. The admin endpoint uses a read transaction to keep queue and fleet counts consistent. It reads a bounded recent sample for percentiles, while historical observations remain on disk.

### Dispatch policy

- The search starts at 5 km, or 8 km with at least 20 due jobs in the same dispatch pool. It widens by 2 km per retry up to 15 km.
- Riders can carry multiple orders up to their declared capacity. The route endpoint groups pickups by restaurant and greedily chooses the closest remaining drop-off. Assignment prioritizes proximity to the restaurant. The route is a heuristic and does not model traffic or detour costs.
- A per-process fixed window allows 30 seed requests and 30,000 other requests per IP per minute. A proxy can aggregate traffic under one IP. Use an edge limiter for multiple servers.
- The service targets one host with local disk. A single writer limits sustained throughput, and tracking reads scale with connected subscribers. For multiple hosts, move transactional jobs and reservations to a shared SQL database with row locks, use a spatial index for locations, and fan out changes to SSE gateways through a broker. Keep the order uniqueness constraint and capacity check inside the assignment transaction.
