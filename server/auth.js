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
const roles = ["RIDER", "CUSTOMER", "RESTAURANT"];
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
  const bearer = req.headers.authorization?.match(/^Bearer +([^\s]+)$/i);
  check(bearer, "Valid bearer token required", 401);
  let claims;
  try {
    const { payload } = await jwtVerify(bearer[1], secret, {
      algorithms: ["HS256"],
      requiredClaims: ["sub", "role", "exp"],
    });
    claims = payload;
  } catch {
    check(false, "Valid bearer token required", 401);
  }
  const { sub: id, role, exp } = claims;
  check(
    typeof id === "string" && id.trim() && Number.isSafeInteger(exp),
    "Invalid token claims",
    401,
  );
  // Admin tokens come from scripts/admin.js. Other identities must still
  // exist in the current database, even if the signing key survived a reset.
  const active =
    role === "ADMIN"
      ? id === "ops"
      : roles.includes(role) &&
        one("SELECT 1 FROM actors WHERE id=? AND role=?", id, role);
  check(active, "Invalid or inactive session", 401);
  req.actor = { id, role, expiresAt: exp * 1000 };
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
  const {
    near = { lat: 12.9716, lng: 77.5946 },
    rider_capacity: capacity = 2,
  } = b;
  const { lat, lng } = coords(near);
  check(
    Number.isInteger(capacity) && capacity >= 1 && capacity <= 100,
    "Invalid capacity",
  );
  // Validate every count before taking the shared database write lock.
  const groups = roles.map((role) => {
    const key = role.toLowerCase() + "s";
    const count = b[key] === undefined ? 0 : b[key];
    check(
      Number.isInteger(count) && count >= 0 && count <= 1000,
      key + " must be an integer between 0 and 1000",
    );
    return { role, key, count };
  });
  const result = {};
  transaction(() => {
    for (const { role, key: k, count } of groups) {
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
