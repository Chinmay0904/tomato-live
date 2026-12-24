import {
  all,
  one,
  db,
  offline,
  riderLoad,
  reservedSlots,
  surgeThreshold,
} from "./store.js";

// A deferred read transaction gives all counters the same database snapshot.
// It does not request the write lock used for dispatch and acceptance.
export function metrics(heartbeat) {
  db.exec("BEGIN");
  try {
    const now = Date.now();
    const orders_by_status = all(
      "SELECT status,count(*) count FROM orders WHERE realm='eval' GROUP BY status",
    );
    const jobs = one(
      `SELECT count(*) total, count(*) FILTER (WHERE j.due<=?) due,
       count(*) FILTER (WHERE f.expires>?) pending, min(o.updated) oldest
       FROM jobs j CROSS JOIN orders o ON o.id=j.id
       LEFT JOIN offers f ON f.order_id=j.id AND f.state='PENDING'
       WHERE o.realm='eval'`,
      now,
      now,
    );
    const fleet = one(
      `SELECT count(*) online,coalesce(sum(a.capacity),0) capacity,
       coalesce(sum(${riderLoad}),0) assigned,coalesce(sum(${reservedSlots}),0) reserved
       FROM actors a WHERE realm='eval' AND role='RIDER' AND seen>?`,
      now,
      now - offline,
    );
    // Bound the cost of percentiles even during a burst.
    const waits = all(
      `SELECT wait_ms FROM (
       SELECT wait_ms FROM first_offers WHERE realm='eval' AND offered>=?
       ORDER BY offered DESC LIMIT 1000) ORDER BY wait_ms`,
      now - 300000,
    );
    const percentile = (p) =>
      waits[Math.ceil(waits.length * p) - 1]?.wait_ms ?? null;
    return {
      orders_by_status,
      queue: jobs.total,
      dispatch: {
        due: jobs.due,
        pending_offers: jobs.pending,
        waiting_for_offer: jobs.total - jobs.pending,
        oldest_ready_ms:
          jobs.oldest === null ? null : Math.max(0, now - jobs.oldest),
        surge: jobs.due >= surgeThreshold,
        worker_healthy: now - heartbeat < 5000,
      },
      fleet: {
        ...fleet,
        available: fleet.capacity - fleet.assigned - fleet.reserved,
      },
      first_offer: {
        samples: waits.length,
        p50_ms: percentile(0.5),
        p95_ms: percentile(0.95),
      },
    };
  } finally {
    db.exec("ROLLBACK");
  }
}
