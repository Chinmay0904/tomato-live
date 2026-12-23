import { chromium } from "@playwright/test";
const browser = await chromium.launch({
  channel: process.env.CHANNEL || "msedge",
  headless: true,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1380, height: 925 },
  });
  page.setDefaultTimeout(9000);
  page.on("pageerror", console.error);
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text());
  });
  await page.goto(process.env.BASE_URL || "http://127.0.0.1:3000");
  await page.waitForTimeout(2500);
  await page.screenshot({ path: "data/desktop.png" });
  await page.locator("#pause").click();
  await page.locator("#new").click();
  await page.locator("form button").click();
  await page.locator("#advance").click();
  await page.locator("#ask").click();
  await page.locator(".option").first().click();
  await page.locator("#answer:not(:empty)").waitFor();
  console.log(await page.locator("#answer").textContent());
  await page.locator("#close").click();
  await page.locator("[data-tab=riders]").click();
  await page.locator('[data-rider="1"]').click();
  await page.locator("#close").click();
  await page.locator("[data-tab=dispatch]").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "data/mobile.png", fullPage: true });
  await page.goto(new URL("/docs", page.url()).href);
  await page.locator(".opblock").first().waitFor();
  console.log("API operations", await page.locator(".opblock").count());
} finally {
  await browser.close();
}
