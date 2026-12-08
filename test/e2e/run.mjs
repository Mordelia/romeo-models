/**
 * Headless end-to-end check of the ROMEO page inside a running OpenClaw Control UI.
 *
 *   npm run e2e            # read-only checks (page, logs, verify dialog, chat dock)
 *   E2E_FULL=1 npm run e2e # also launch/cancel a fiche and restart the gateway
 *
 * Environment: OPENCLAW_URL, OPENCLAW_CONFIG, CHROME, E2E_FICHE (default whisper-tiny-vllm).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const url = process.env.OPENCLAW_URL ?? "http://127.0.0.1:18789";
const configPath = process.env.OPENCLAW_CONFIG ?? join(homedir(), ".openclaw", "openclaw.json");
const fiche = process.env.E2E_FICHE ?? "whisper-tiny-vllm";
const full = process.env.E2E_FULL === "1";

function chromePath() {
  if (process.env.CHROME) return process.env.CHROME;
  const root = join(homedir(), ".cache", "ms-playwright");
  if (!existsSync(root)) throw new Error("no Playwright browser cache; set CHROME");
  const dir = readdirSync(root).find((name) => /^chromium-\d+$/.test(name));
  if (!dir) throw new Error("no chromium build in the Playwright cache; set CHROME");
  return join(root, dir, "chrome-linux64", "chrome");
}

const token = JSON.parse(readFileSync(configPath, "utf8")).gateway.auth.token;
const browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error" && !/401|404/.test(message.text())) errors.push(message.text());
});
page.on("dialog", (dialog) => dialog.accept());

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`ok   ${name}`);
  } catch (error) {
    console.log(`FAIL ${name}: ${String(error).split("\n")[0]}`);
    process.exitCode = 1;
  }
}

await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(2500);
if (await page.locator('input[type="password"]').count()) {
  await page.locator('input[type="password"]').first().fill(token);
  await page.getByRole("button", { name: /Se connecter/i }).click();
  await page.waitForTimeout(4500);
}
await page.goto(`${url}/plugin?plugin=romeo-models&id=romeo`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(7000);

const status = page.locator(".romeo-status");
const rows = page.locator(".romeo-table tbody tr");
const row = (text) => page.locator(".romeo-table tbody tr", { hasText: text }).first();

await check("page shows the gateway and the tunnel", async () => {
  const text = await status.innerText();
  assert.match(text, /gateway \d+/);
  assert.match(text, /tunnel \d+/);
});
await check("catalog is rendered", async () => assert.ok((await rows.count()) > 5));
await check("no ready fiche is undeclared", async () => {
  assert.equal(await page.locator(".romeo-badge.romeo-warn").count(), 0);
});
await check("logs dialog shows content", async () => {
  const ready = page.locator(".romeo-table tbody tr.romeo-ready").first();
  await ready.getByRole("button", { name: "Logs" }).click();
  await page.waitForTimeout(4000);
  assert.equal(await page.locator("dialog.romeo-dialog[open]").count(), 1);
  assert.ok((await page.locator(".romeo-logs").innerText()).length > 20);
  await page.getByRole("button", { name: "Fermer" }).click();
});
await check("verify asks for confirmation", async () => {
  await row("gemma4-e4b-sglang").getByRole("button", { name: "Vérifier" }).click();
  await page.waitForTimeout(1500);
  assert.equal(await page.locator("dialog.romeo-dialog[open]").count(), 1);
  await page.getByRole("button", { name: "Fermer" }).click();
});
await check("fiche editor opens with a YAML preview", async () => {
  await page.getByRole("button", { name: "Nouvelle fiche" }).click();
  await page.waitForTimeout(2000);
  const dialog = page.locator("dialog.romeo-editor[open]");
  assert.equal(await dialog.count(), 1);
  await dialog.locator(".romeo-field", { hasText: "Identifiant" }).first().locator("input").fill("e2e-preview");
  await dialog.locator(".romeo-field", { hasText: "Modèle" }).first().locator("input").fill("org/e2e-preview");
  await page.waitForTimeout(400);
  const yaml = await page.locator(".romeo-editor-yaml").inputValue();
  assert.match(yaml, /id: e2e-preview/);
  assert.match(yaml, /model: org\/e2e-preview/);
  await dialog.getByRole("button", { name: "Annuler" }).click();
});
await check("chat dock opens on a ready model", async () => {
  const ready = page.locator(".romeo-table tbody tr.romeo-ready").first();
  await ready.getByRole("button", { name: "Ouvrir le chat" }).click();
  await page.waitForTimeout(8000);
  assert.ok((await page.locator(".assistant-panel-tab").count()) > 0);
});

if (full) {
  await check(`launch then cancel ${fiche}`, async () => {
    await page.locator("details.romeo-advanced summary").click();
    await page.locator('input[aria-label="Durée du job"]').fill("00:10:00");
    await row(fiche).getByRole("button", { name: /Lancer|Relancer/ }).click();
    await page.waitForTimeout(8000);
    const state = (await row(fiche).locator(".romeo-state").innerText()).trim();
    assert.match(state, /en file|démarrage|prêt/);
    await row(fiche).getByRole("button", { name: "Annuler" }).click();
    await page.waitForTimeout(8000);
    assert.equal((await row(fiche).locator(".romeo-state").innerText()).trim(), "annulé");
  });
  await check("gateway stops and starts again", async () => {
    await page.getByRole("button", { name: "Arrêter la gateway" }).click();
    await page.waitForTimeout(6000);
    assert.match(await status.innerText(), /arrêtée/);
    await page.getByRole("button", { name: "Démarrer la gateway" }).click();
    await page.waitForTimeout(12000);
    assert.match(await status.innerText(), /gateway \d+/);
  });
}

await check("no page errors", async () => assert.deepEqual(errors, []));

console.log(`${passed} check(s) passed${full ? " (full mode)" : ""}`);
await browser.close();
