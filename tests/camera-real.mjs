import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ROOT, SHOTS, startServer, launchBrowser, watchPage, openDebug, snap,
  waitForTree, approveCameraConsent, waitForCameraConsentSettled, assertClean, check,
} from './helpers.mjs';

/*
 * Real-camera integration test.
 * Chrome is given a fake webcam device, but everything else is the real app:
 * getUserMedia → <video> → local MediaPipe HandLandmarker → gesture → tree/camera.
 * Contract: open palm gathers the tree inward; a closed fist scatters it outward.
 * The two compact MJPEG clips live beside the stills in tests/fixtures.
 */

const clips = {
  open: resolve(ROOT, 'tests/fixtures/open.mjpeg'),
  fist: resolve(ROOT, 'tests/fixtures/fist.mjpeg'),
};
if (!existsSync(clips.open) || !existsSync(clips.fist)) {
  throw new Error('Fake-webcam fixtures are missing. See tests/README.md.');
}

const server = await startServer();
try {
  for (const scenario of [
    { clip: clips.open, gesture: 'open', target: -1, label: /张开|聚合/, shot: '16-camera-real-open.png', bloomOrder: 'lt' },
    { clip: clips.fist, gesture: 'fist', target: 1, label: /握紧|散开/, shot: '17-camera-real-fist.png', bloomOrder: 'gt' },
  ]) {
    console.log(`\n[real webcam → MediaPipe → tree] ${scenario.gesture}`);
    const browser = await launchBrowser([
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${scenario.clip.replaceAll('\\', '/')}`,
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
      await page.evaluate(() => {
        window.__cameraCalls = 0;
        const media = navigator.mediaDevices;
        const original = media.getUserMedia.bind(media);
        media.getUserMedia = (...args) => {
          window.__cameraCalls += 1;
          return original(...args);
        };
      });
      await page.click('#handBtn');
      await page.locator('#cameraConsent').waitFor({ state: 'visible', timeout: 4000 });
      await waitForCameraConsentSettled(page);
      const beforeConsent = await page.evaluate(() => ({
        snapshot: window.__NOEL__.snapshot,
        calls: window.__cameraCalls,
        title: document.querySelector('#cameraConsentTitle').textContent.trim(),
        text: document.querySelector('#cameraConsentText').textContent.trim(),
        allowText: document.querySelector('#cameraConsentAllow').textContent.trim(),
      }));
      check(
        beforeConsent.snapshot.cameraConsentOpen && !beforeConsent.snapshot.cameraOpen && beforeConsent.calls === 0,
        'The page asks for camera-use consent before opening any camera track',
      );
      check(
        beforeConsent.title === '申请使用你的摄像头'
          && /不录制、不保存、不上传/.test(beforeConsent.text)
          && beforeConsent.allowText === '允许并开启摄像头',
        'The consent dialog clearly explains local-only processing and labels the allow action',
      );
      await approveCameraConsent(page);
      await page.waitForFunction(() => window.__cameraCalls > 0, null, { timeout: 6000 });
      await page.waitForFunction(
        (wanted) => window.__NOEL__.snapshot.cameraOpen && window.__NOEL__.snapshot.gestureType === wanted,
        scenario.gesture,
        { timeout: 30000, polling: 40 },
      );
      await page.waitForFunction(
        (wanted) => window.__NOEL__.snapshot.bloomTarget === wanted,
        scenario.target,
        { timeout: 2500, polling: 24 },
      );
      const detected = await page.evaluate(() => {
        const app = window.__NOEL__;
        const video = document.querySelector('#camVideo');
        const overlay = document.querySelector('#camOverlay');
        const card = document.querySelector('#cameraCard').getBoundingClientRect();
        const greet = document.querySelector('#greetingWrap').getBoundingClientRect();
        const painted = overlay.getContext('2d').getImageData(0, 0, overlay.width, overlay.height).data;
        let lit = 0;
        for (let i = 3; i < painted.length; i += 16) if (painted[i] > 0) lit += 1;
        return {
          snapshot: app.snapshot,
          status: document.querySelector('#camStatus').textContent.trim(),
          errorHidden: document.querySelector('#camError').hidden,
          stageReady: document.querySelector('#camStage').classList.contains('ready'),
          video: { width: video.videoWidth, height: video.videoHeight, paused: video.paused, ready: video.readyState },
          sourceIsCamera: video.srcObject instanceof MediaStream && video.srcObject.getVideoTracks().length > 0,
          overlayLit: lit,
          fps: app.gesture.fps,
          lastDetectAt: app.gesture.lastDetectAt,
          footer: document.querySelector('.cam-foot').innerText.replace(/\s+/g, ' ').trim(),
          card: card.toJSON(),
          greet: greet.toJSON(),
          cardOverflow: document.querySelector('#cameraCard').scrollWidth > document.querySelector('#cameraCard').clientWidth + 1,
        };
      });
      console.log('  detected:', JSON.stringify({
        state: detected.snapshot.gestureType, target: detected.snapshot.bloomTarget,
        status: detected.status, errorHidden: detected.errorHidden, stageReady: detected.stageReady,
        video: detected.video, sourceIsCamera: detected.sourceIsCamera,
        overlayLit: detected.overlayLit, fps: Number(detected.fps).toFixed(1),
      }));
      check(detected.errorHidden && detected.stageReady, 'The real camera opens live, not in demo/error mode');
      check(detected.sourceIsCamera && detected.video.ready >= 2 && detected.video.width > 0 && !detected.video.paused, 'A live MediaStream is playing in the camera window');
      check(detected.overlayLit > 10 && detected.lastDetectAt > 0, 'MediaPipe finds hand landmarks and the glowing skeleton is painted on the overlay');
      check(detected.fps > 3, `The hand model is running at a usable frame rate (${Number(detected.fps).toFixed(1)} fps in software Chrome)`);
      check(detected.snapshot.bloomTarget === scenario.target, `The real hand pose maps to bloomTarget ${scenario.target}`);
      check(scenario.label.test(detected.status), `The camera window label matches the recognized gesture (${detected.status})`);
      check(/✊ 握拳.*散开.*✋ 张开.*聚合.*张开手掌上下左右划.*转视角/.test(detected.footer), 'The camera footer explains fist-scatter, open-gather and open-palm steering');
      check(detected.card.left >= detected.greet.right - 1 && !detected.cardOverflow, 'The live camera card and the greeting remain cleanly separated');

      if (scenario.bloomOrder === 'gt') {
        await page.waitForFunction(() => window.__NOEL__.snapshot.bloom > 0.84, null, { timeout: 6000, polling: 24 });
        check((await snap(page)).bloom > 0.84, 'A closed fist visibly scatters the Christmas tree outward');
      } else {
        await page.waitForFunction(() => window.__NOEL__.snapshot.bloom < -0.84, null, { timeout: 6000, polling: 24 });
        check((await snap(page)).bloom < -0.84, 'An open palm visibly gathers the Christmas tree inward');
      }
      await page.screenshot({ path: resolve(SHOTS, scenario.shot) });
      await page.click('#camClose');
      await page.waitForFunction(() => !window.__NOEL__.snapshot.cameraOpen);
      await page.waitForTimeout(120);
      const closed = await snap(page);
      check(closed.gestureType === 'none' && closed.bloomTarget === 0, 'Closing the camera stops the live hand model and returns the tree to rest');
      assertClean(net);
      check(net.outsideRequests.length === 0, 'The camera/model path is fully local: no external model, CDN or image upload');
      if (net.warnings.length) console.log(`  (browser warnings: ${net.warnings.slice(0, 2).join(' | ')})`);
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.stop();
}
