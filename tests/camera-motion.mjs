import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ROOT, SHOTS, startServer, launchBrowser, watchPage, openDebug, snap,
  waitForTree, approveCameraConsent, waitForCameraConsentSettled, assertClean, check,
} from './helpers.mjs';

/*
 * Real moving-hand integration test.
 * A local MJPEG clip pans an open palm right and up, then back to centre, and
 * loops. MediaPipe must track that actual moving open palm; the palm position
 * must steer the 3D view continuously on both axes while the tree keeps
 * gathering inward. A fist must not steer; that is covered deterministically
 * in interactions.mjs.
 * Run `python tests/tools/make-pan-fixture.py` only if the clip needs rebuilding.
 */

const clip = resolve(ROOT, 'tests/fixtures/pan.mjpeg');
if (!existsSync(clip)) {
  throw new Error('Moving-hand fixture is missing. Run tests/tools/make-pan-fixture.py.');
}

const server = await startServer();
const browser = await launchBrowser([
  '--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream',
  `--use-file-for-fake-video-capture=${clip.replaceAll('\\', '/')}`,
]);
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    permissions: ['camera'],
  });
  const page = await context.newPage();
  const net = watchPage(page, server.url);
  await openDebug(page, server.url);
  await page.click('#startBtn');
  await waitForTree(page);
  await page.click('#handBtn');
  await page.locator('#cameraConsent').waitFor({ state: 'visible', timeout: 4000 });
  await waitForCameraConsentSettled(page);
  await approveCameraConsent(page);

  console.log('\n[real moving open palm → MediaPipe → two-axis view steering + gathering]');
  const samples = [];
  const started = Date.now();
  while (Date.now() - started < 13500) {
    await page.waitForTimeout(130);
    const s = await snap(page);
    samples.push({
      time: (Date.now() - started) / 1000,
      gesture: s.gestureType,
      yaw: s.targetYaw,
      pitch: s.targetPitch,
      bloom: s.bloom,
      point: s.gesturePoint,
    });
  }
  const open = samples.filter((s) => s.gesture === 'open' && s.point);
  const yaw = open.map((s) => s.yaw);
  const pitch = open.map((s) => s.pitch);
  const x = open.map((s) => s.point.x);
  const y = open.map((s) => s.point.y);
  const range = (values) => Math.max(...values) - Math.min(...values);
  const tracked = {
    openSamples: open.length,
    totalSamples: samples.length,
    yawMin: Number(Math.min(...yaw).toFixed(3)),
    yawMax: Number(Math.max(...yaw).toFixed(3)),
    pitchMin: Number(Math.min(...pitch).toFixed(3)),
    pitchMax: Number(Math.max(...pitch).toFixed(3)),
    bloomMin: Number(Math.min(...open.map((s) => s.bloom)).toFixed(2)),
    handXRange: Number(range(x).toFixed(3)),
    handYRange: Number(range(y).toFixed(3)),
  };
  console.log('  tracked:', JSON.stringify(tracked));
  check(open.length >= 25, `MediaPipe keeps tracking the hand through its movement (${open.length}/${samples.length} samples open)`);
  check(samples.every((s) => s.gesture === 'open' || s.gesture === 'none'), 'The moving open palm is never misclassified as a fist or an ambiguous move');
  check(range(x) > 0.08 && range(y) > 0.07, 'The tracked hand point itself moves horizontally and vertically');
  check(range(yaw) > 0.4 && Math.max(...yaw) > 0.2 && Math.min(...yaw) < -0.2, 'Moving the palm left/right steers the view through both sides with no snap-back');
  // Palm steering is relative, so the starting orbit angle (and whether the
  // view crosses zero on a particular run) varies with the first tracked frame.
  // Assert sustained movement in BOTH directions instead of an absolute pitch.
  const pitchSteps = open.slice(1).map((sample, i) => sample.pitch - open[i].pitch);
  const pitchUps = pitchSteps.filter((delta) => delta > 0.02).length;
  const pitchDowns = pitchSteps.filter((delta) => delta < -0.02).length;
  check(range(pitch) > 0.25 && pitchUps >= 2 && pitchDowns >= 2, `Raising and lowering the same palm tilts the view continuously in both directions (${pitchUps} up, ${pitchDowns} down steps)`);
  check(Math.min(...open.map((s) => s.bloom)) < -0.84, 'The open palm keeps gathering the tree inward while it steers the camera');
  await page.screenshot({ path: resolve(SHOTS, '20-camera-hand-motion.png') });
  await page.click('#camClose');
  await page.waitForFunction(() => !window.__NOEL__.snapshot.cameraOpen);
  const closed = await snap(page);
  check(closed.gestureType === 'none' && closed.gesturePoint === null && closed.bloomTarget === 0, 'Closing the window releases tracking and lets the tree settle');
  assertClean(net);
  check(net.outsideRequests.length === 0, 'The moving-hand test stays fully local');
  if (net.warnings.length) console.log(`  (browser warnings: ${net.warnings.slice(0, 2).join(' | ')})`);
} finally {
  await browser.close();
  await server.stop();
}
