import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { isMainThread } from "node:worker_threads";
mkdirSync("data", { recursive: true });
export const db = new DatabaseSync(process.env.DB_PATH || "data/live.sqlite");
db.exec(
  "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL",
);
if (isMainThread)
  db.exec(`
CREATE TABLE IF NOT EXISTS actors(
 id TEXT PRIMARY KEY, role TEXT, realm TEXT, capacity INTEGER, lat REAL,lng REAL,seen INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS online ON actors(realm,role,seen);
CREATE VIRTUAL TABLE IF NOT EXISTS geo USING rtree(k,x1,x2,y1,y2);
CREATE TRIGGER IF NOT EXISTS ping AFTER UPDATE OF seen ON actors BEGIN
 INSERT OR REPLACE INTO geo VALUES(new.rowid,new.lng,new.lng,new.lat,new.lat);
END;
CREATE TABLE IF NOT EXISTS orders(
 id TEXT PRIMARY KEY, realm TEXT,customer_id TEXT,restaurant_id TEXT,rider_id TEXT,
 status TEXT DEFAULT 'PLACED', total INTEGER, payment_status TEXT DEFAULT 'PENDING',
 lat REAL,lng REAL,created INTEGER,updated INTEGER, idem TEXT,hash TEXT,UNIQUE(customer_id,idem));
CREATE INDEX IF NOT EXISTS load ON orders(rider_id,status);
CREATE INDEX IF NOT EXISTS monitor ON orders(realm,status,created);
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,order_id TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS history(order_id TEXT,status TEXT,ts INTEGER);
CREATE INDEX IF NOT EXISTS timeline ON history(order_id);
CREATE TRIGGER IF NOT EXISTS placed AFTER INSERT ON orders BEGIN
 INSERT INTO history VALUES(new.id,new.status,new.created);
END;
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,due INTEGER,attempt INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS schedule ON jobs(due);
CREATE TABLE IF NOT EXISTS first_offers(
 order_id TEXT PRIMARY KEY, realm TEXT NOT NULL, offered INTEGER NOT NULL, wait_ms INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS recent_offers ON first_offers(realm,offered);
CREATE TABLE IF NOT EXISTS offers(offer_id TEXT PRIMARY KEY,order_id TEXT,rider_id TEXT,expires INTEGER,state TEXT DEFAULT 'PENDING');
CREATE UNIQUE INDEX IF NOT EXISTS exclusive ON offers(order_id) WHERE state IN ('PENDING','ACCEPTED');
CREATE INDEX IF NOT EXISTS reservations ON offers(rider_id,state,expires);
CREATE INDEX IF NOT EXISTS attempts ON offers(order_id,rider_id);
CREATE TRIGGER IF NOT EXISTS transition AFTER UPDATE OF status ON orders BEGIN
 INSERT INTO history VALUES(new.id,new.status,new.updated);
 INSERT INTO jobs(id,due) SELECT new.id,new.updated WHERE new.status='READY';
 DELETE FROM jobs WHERE id=new.id AND new.status='CANCELLED';
 UPDATE offers SET state='CANCELLED' WHERE order_id=new.id AND new.status='CANCELLED' AND state='PENDING';
END;`);
const queries = new Map();
function stmt(sql) {
  if (!queries.has(sql)) queries.set(sql, db.prepare(sql));
  return queries.get(sql);
}
export const one = (sql, ...p) => stmt(sql).get(...p);
export const all = (sql, ...p) => stmt(sql).all(...p);
export const run = (sql, ...p) => stmt(sql).run(...p);
export function transaction(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
export const distance = (a, b) => {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a.lat - b.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((a.lng - b.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
export const active = "('READY','PICKED_UP')";
export const offline = 60000;
export const riderLoad = `(SELECT count(*) FROM orders WHERE rider_id=a.id AND status IN ${active})`;
export const reservedSlots = `(SELECT count(*) FROM offers WHERE rider_id=a.id AND state='PENDING' AND expires>?)`;
export const surgeThreshold = 20;
export function snapshot(id) {
  const o = one("SELECT * FROM orders WHERE id=?", id);
  if (!o) return;
  const pickup = one("SELECT lat,lng FROM actors WHERE id=?", o.restaurant_id);
  const rider =
    o.rider_id && one("SELECT lat,lng,seen FROM actors WHERE id=?", o.rider_id);
  const now = Date.now(),
    done = ["DELIVERED", "CANCELLED"].includes(o.status);
  const online = rider && rider.seen > now - offline;
  const nextStop =
    done || !online ? null : o.status === "PICKED_UP" ? "DROP_OFF" : "PICKUP";
  const legKm = nextStop
    ? distance(rider, nextStop === "PICKUP" ? pickup : o)
    : null;
  const km =
    o.status === "PICKED_UP" ? legKm : distance(pickup, o) + (legKm ?? 0);
  const eta =
    done || (rider && !online)
      ? null
      : Math.ceil((km * 1.3 * 3600) / 25) +
        { PLACED: 900, ACCEPTED: 600, READY: rider ? 90 : 240, PICKED_UP: 0 }[
          o.status
        ];
  const age = now - o.updated;
  const delay_reason = done
    ? null
    : rider && !online
      ? "RIDER_OFFLINE"
      : o.status === "PLACED" && age > 120000
        ? o.payment_status === "PENDING"
          ? "PAYMENT_PENDING"
          : "AWAITING_RESTAURANT"
        : o.status === "ACCEPTED" && age > 900000
          ? "PREPARATION"
          : o.status === "READY" && age > 60000 && !rider
            ? "AWAITING_RIDER"
            : o.status === "READY" && age > 600000
              ? "PICKUP_DELAY"
              : o.status === "PICKED_UP" && age > 1800000
                ? "LONG_TRANSIT"
                : null;
  const { idem, hash, realm, created, updated, lat, lng, ...order } = o;
  return {
    ...order,
    created_at: new Date(created).toISOString(),
    updated_at: new Date(updated).toISOString(),
    delivery_location: { lat, lng },
    pickup,
    rider_location: done || !rider ? null : { ...rider, online },
    next_stop: nextStop,
    distance_to_stop_m: legKm === null ? null : Math.round(legKm * 1000),
    eta_seconds: eta,
    delay_reason,
  };
}
