import { SignJWT, jwtVerify } from "jose";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { transaction, run, one } from "./store.js";
let key = process.env.JWT_SECRET;
if (!key || key.startsWith("replace-with")) {
  if (process.env.NODE_ENV === "production") throw Error("Set JWT_SECRET");
  try {
    writeFileSync("data/jwt.key", randomBytes(48), { flag: "wx", mode: 0o600 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  key = readFileSync("data/jwt.key");
}
if (key.length < 32) throw Error("JWT_SECRET must be at least 32 bytes");
const secret = Buffer.from(key);
export function check(ok, message = "Invalid request", statusCode = 400) {
  if (!ok) throw Object.assign(Error(message), { statusCode });
}
export const token = (id, role) =>
  new SignJWT({ role })
    .setSubject(id)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(secret);
export async function auth(req) {
  try {
    const { payload } = await jwtVerify(
      req.headers.authorization.match(/^Bearer (.+)$/i)[1],
      secret,
      { algorithms: ["HS256"] },
    );
    req.actor = { id: payload.sub, role: payload.role };
  } catch {
    check(false, "Valid bearer token required", 401);
  }
  const { id, role } = req.actor;
  const route = req.routeOptions.url;
  if (route.startsWith("/api/riders/"))
    check(role === "RIDER" && req.params.id === id, "Wrong rider", 403);
  if (route.startsWith("/api/admin/"))
    check(role === "ADMIN", "Admin only", 403);
}
export function access(actor, id) {
  const o = one("SELECT * FROM orders WHERE id=?", id);
  check(o, "Order not found", 404);
  check(
    actor.role === "ADMIN" || o[actor.role.toLowerCase() + "_id"] === actor.id,
    "Forbidden",
    403,
  );
  return o;
}
export function coords(p) {
  check(
    Number.isFinite(p?.lat) &&
      Math.abs(p.lat) <= 90 &&
      Number.isFinite(p.lng) &&
      Math.abs(p.lng) <= 180,
    "Valid lat and lng required",
  );
  return p;
}
export async function actors(b, realm = "eval") {
  const { lat, lng } = coords(b.near ?? { lat: 12.9716, lng: 77.5946 });
  const capacity = b.rider_capacity ?? 2;
  check(
    Number.isInteger(capacity) && capacity >= 1 && capacity <= 100,
    "Invalid capacity",
  );
  const result = {};
  transaction(() => {
    for (const role of ["RIDER", "CUSTOMER", "RESTAURANT"]) {
      const k = role.toLowerCase() + "s",
        count = b[k] ?? 0;
      check(
        Number.isInteger(count) && count >= 0 && count <= 1000,
        "Invalid actor count",
      );
      result[k] = Array.from({ length: count }, (_, i) => {
        const id = randomUUID(),
          p =
            realm !== "eval" && role === "RESTAURANT"
              ? coords(b.shops[i])
              : { lat, lng };
        run(
          "INSERT INTO actors(id,role,realm,capacity,lat,lng) VALUES(?,?,?,?,?,?)",
          id,
          role,
          realm,
          capacity,
          p.lat,
          p.lng,
        );
        return { id, ...(role === "RIDER" ? { capacity } : {}), role };
      });
    }
  });
  await Promise.all(
    Object.values(result)
      .flat()
      .map(async (a) => {
        a.token = await token(a.id, a.role);
        delete a.role;
      }),
  );
  return result;
}
