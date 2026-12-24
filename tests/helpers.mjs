import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SHOTS = resolve(ROOT, 'docs', 'screenshots');

export function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error('Chrome or Edge was not found. Set CHROME_PATH to a Chromium browser.');
  return found;
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const socket = net.createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const { port } = socket.address();
      socket.close(() => resolvePort(port));
    });
  });
}

export async function startServer() {
  const port = await getFreePort();
  const child = spawn(process.execPath, ['scripts/serve.mjs'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });

  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Preview server exited early:\n${output}`);
    try {
      const response = await fetch(`${url}/index.html`);
      if (response.ok) break;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 80));
  }
  if (Date.now() >= deadline) {
    child.kill();
    throw new Error(`Preview server did not start:\n${output}`);
  }
  return {
    url,
    output: () => output,
    stop: () => new Promise((resolveStop) => {
      if (child.exitCode !== null) return resolveStop();
      child.once('exit', resolveStop);
      child.kill();
      setTimeout(resolveStop, 1500).unref();
    }),
  };
}

export async function launchBrowser(extraArgs = []) {
  return chromium.launch({
    executablePath: findBrowser(),
    headless: true,
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--hide-scrollbars',
      ...extraArgs,
    ],
  });
}

export function watchPage(page, origin) {
  const errors = [];
  const warnings = [];
  const outsideRequests = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
    if (message.type() === 'warning') warnings.push(message.text());
  });
  page.on('request', (request) => {
    const requestUrl = request.url();
    if (requestUrl.startsWith('blob:') || requestUrl.startsWith('data:') || requestUrl.startsWith('about:')) return;
    if (!requestUrl.startsWith(origin)) outsideRequests.push(requestUrl);
  });
  return { errors, warnings, outsideRequests };
}

export async function openDebug(page, url) {
  await page.goto(`${url}/?debug=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__NOEL__));
}

export async function snap(page) {
  return page.evaluate(() => window.__NOEL__.snapshot);
}

export async function approveCameraConsent(page) {
  await page.locator('#cameraConsent').waitFor({ state: 'visible', timeout: 4000 });
  await waitForCameraConsentSettled(page);
  await page.locator('#cameraConsentAllow').click();
}

export async function waitForCameraConsentSettled(page) {
  await page.evaluate(async () => {
    const card = document.querySelector('.consent-card');
    const running = card.getAnimations().map((animation) => animation.finished.catch(() => {}));
    await Promise.all(running);
  });
}

export async function waitIntroTime(page, seconds, timeout = 24000) {
  await page.waitForFunction(
    (threshold) => window.__NOEL__?.snapshot.mode === 'intro' && window.__NOEL__.snapshot.introT >= threshold,
    seconds,
    { timeout, polling: 16 },
  );
}

export async function waitForTree(page, timeout = 28000) {
  await page.waitForFunction(
    () => {
      const snapshot = window.__NOEL__?.snapshot;
      return snapshot?.mode === 'tree' && snapshot.treeReady && snapshot.treeReveal > 0.99 && snapshot.starReveal > 0.99;
    },
    null,
    { timeout, polling: 32 },
  );
}

export function assertClean(net, label = 'page') {
  assert.deepEqual(net.errors, [], `${label} should have no browser errors`);
  assert.deepEqual(net.outsideRequests, [], `${label} must not request external resources`);
}

export function check(condition, message) {
  assert.ok(condition, message);
  process.stdout.write(`  ✓ ${message}\n`);
}
