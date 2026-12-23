import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { parseEnv } from "node:util";

// Only initialize new checkouts. Never print or replace an existing signing key.
const template = readFileSync(".env.example", "utf8");
const settings = template.replace(
  /^PAYMENT_WEBHOOK_SECRET=$/m,
  "PAYMENT_WEBHOOK_SECRET=" + randomBytes(32).toString("hex"),
);
try {
  writeFileSync(".env", settings, { flag: "wx", mode: 0o600 });
  console.log("Created .env with a random local payment key. Run npm start.");
} catch (err) {
  if (err.code !== "EEXIST") throw err;
  const existing = parseEnv(readFileSync(".env", "utf8"));
  console.log("Kept your existing .env unchanged.");
  if (!existing.PAYMENT_WEBHOOK_SECRET && !process.env.PAYMENT_WEBHOOK_SECRET) {
    console.warn("Set PAYMENT_WEBHOOK_SECRET in .env before testing payments.");
  }
}
