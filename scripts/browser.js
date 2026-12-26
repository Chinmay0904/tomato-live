import { chromium } from "@playwright/test";
import { api, status } from "./client.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const browser = await chromium.launch({
  channel: process.env.CHANNEL || "msedge",
  headless: true,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1380, height: 925 },
  });
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text());
  });
  await page.goto(process.env.BASE_URL || "http://127.0.0.1:3000");
  await page.locator("#trip").waitFor();
  await page.locator("#trip small", { hasText: "drop-off" }).waitFor();
  const marker = await page.locator(".marker.selected").elementHandle();
  const original = await marker.evaluate((el) => el.style.left);
  await page.waitForFunction(
    ([el, x]) => el.isConnected && el.style.left !== x,
    [marker, original],
  );
  await page.screenshot({ path: "data/desktop.png" });
  const {
    customers: [c],
    restaurants: [s],
  } = await api("eval/actors", null, {
    customers: 1,
    restaurants: 1,
    riders: 0,
    near: { lat: 12, lng: 77 },
    rider_capacity: 2,
  });
  const o = await api(
    "orders",
    c,
    {
      restaurant_id: s.id,
      total: 5000,
      delivery_location: { lat: 12.01, lng: 77 },
    },
    { "idempotency-key": randomUUID() },
  );
  await page.click("#lookup");
  await page.fill("#oid", o.id);
  await page.fill("#jwt", c.token);
  await page.click("form button");
  await page.locator("#snapshot h2", { hasText: "Placed" }).waitFor();
  await status(o, c, "CANCELLED");
  await page.locator("#snapshot h2", { hasText: "Cancelled" }).waitFor();
  await page
    .locator("#connection", { hasText: "Final status received" })
    .waitFor();
  await page.click("#close");
  await page.locator("#pause").click();
  await page.locator("#new").click();
  await page.locator("form button").click();
  await page.locator("#advance").click();
  await page.locator("#ask").click();
  await page.locator(".option").first().click();
  await page.locator("#answer .response small").waitFor();
  await page.locator(".prompts button").last().click();
  await page.locator("#answer .response small").nth(1).waitFor();
  assert.equal(await page.locator("#answer .question").count(), 2);
  await page.screenshot({ path: "data/support.png" });
  console.log(await page.locator("#answer").textContent());
  await page.locator("#close").click();
  await page.locator("[data-tab=riders]").click();
  await page.fill("#find input", "ananya");
  assert.equal(await page.locator("#table .row").count(), 1);
  await page.locator('[data-rider="1"]').click();
  await page.locator("#close").click();
  await page.locator("[data-tab=dispatch]").click();
  await page.setViewportSize({ width: 390, height: 844 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({ path: "data/mobile.png", fullPage: true });
  await page.goto(new URL("/docs", page.url()).href);
  await page.locator(".opblock").first().waitFor();
  console.log("API operations", await page.locator(".opblock").count());
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
