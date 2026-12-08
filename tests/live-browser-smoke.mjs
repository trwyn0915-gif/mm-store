import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "playwright";

const url = process.env.MM_WORLD_URL || "https://mmworld.runs-at.dev/online-test/";
const artifacts = "artifacts";
fs.mkdirSync(artifacts, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: [
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader"
  ]
});

const page = await browser.newPage({
  viewport: { width: 915, height: 412 },
  deviceScaleFactor: 1,
  isMobile: true,
  hasTouch: true
});
const pageErrors = [];
const failedCriticalRequests = [];

page.on("pageerror", error => pageErrors.push(error.message));
page.on("requestfailed", request => {
  if (["document", "script"].includes(request.resourceType())) {
    failedCriticalRequests.push({
      type: request.resourceType(),
      url: request.url(),
      error: request.failure()?.errorText || "request failed"
    });
  }
});

try {
  const response = await page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: 90000
  });
  assert.ok(response && response.ok(), `Game page did not return HTTP 2xx (status: ${response?.status()})`);

  await page.waitForFunction(
    () => typeof window.__mmStartGame === "function",
    undefined,
    { timeout: 60000 }
  );
  await page.waitForFunction(() => {
    const canvas = document.querySelector("#threeRoot canvas");
    return canvas && canvas.width > 0 && canvas.height > 0;
  }, undefined, { timeout: 60000 });

  const renderer = await page.locator("#threeRoot canvas").evaluate(canvas => ({
    width: canvas.width,
    height: canvas.height,
    attached: canvas.isConnected,
    cssWidth: Math.round(canvas.getBoundingClientRect().width),
    cssHeight: Math.round(canvas.getBoundingClientRect().height),
    hasWebGLContext: !!(canvas.getContext("webgl2") || canvas.getContext("webgl"))
  }));
  assert.ok(renderer.attached, "Three.js renderer canvas is not attached to the game");
  assert.ok(renderer.width > 0 && renderer.height > 0, "Three.js renderer canvas has no drawing buffer");
  assert.ok(renderer.hasWebGLContext, "Three.js renderer has no WebGL context");
  // The game viewport is intentionally covered/hidden behind the sign-in gate,
  // so CSS visibility is diagnostic only until a player enters the world.

  await page.screenshot({ path: `${artifacts}/mm-world-before-login.png`, fullPage: false });
  await page.locator("#orientationGateStart").click();
  await page.waitForFunction(
    () => document.querySelector("#authChoice")?.classList.contains("open"),
    undefined,
    { timeout: 15000 }
  );
  await assert.doesNotReject(() => page.locator("#chooseGuest").waitFor({ state: "visible", timeout: 5000 }));

  assert.deepEqual(failedCriticalRequests, [], "A critical document or JavaScript module failed to load");
  assert.deepEqual(pageErrors, [], "The browser reported uncaught JavaScript errors");

  await page.screenshot({ path: `${artifacts}/mm-world-login-choice.png`, fullPage: false });
  console.log(JSON.stringify({
    result: "PASS",
    url,
    renderer,
    startButton: "clickable",
    guestChoice: "visible",
    pageErrors,
    failedCriticalRequests
  }, null, 2));
} catch (error) {
  await page.screenshot({ path: `${artifacts}/mm-world-browser-failure.png`, fullPage: true }).catch(() => {});
  console.error(JSON.stringify({
    result: "FAIL",
    url,
    error: error.stack || error.message,
    pageErrors,
    failedCriticalRequests
  }, null, 2));
  process.exitCode = 1;
} finally {
  await browser.close();
}
