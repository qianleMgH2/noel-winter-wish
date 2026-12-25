#!/usr/bin/env node
/**
 * Smoke the actual deployed GitHub Pages URL — not the local server.
 * Verifies that the real link loads only its own assets, plays the story,
 * rings Jingle Bells and can run the hand model through the HTTPS camera.
 *
 * Run: npm run test:live
 * Override the URL: LIVE_URL=https://example.com/noel npm run test:live
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ROOT, SHOTS, launchBrowser, watchPage, waitIntroTime, waitForTree, snap, assertClean, check,
  approveCameraConsent, waitForCameraConsentSettled,
} from './helpers.mjs';

const LIVE = (process.env.LIVE_URL || 'https://qianlemgh2.github.io/noel-winter-wish').replace(/\/$/, '');
const origin = new URL(LIVE).origin;
const clips = resolve(ROOT, 'tests', 'fixtures');
mkdirSync(SHOTS, { recursive: true });

const browser = await launchBrowser([
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  `--use-file-for-fake-video-capture=${resolve(clips, 'open.mjpeg')}`,
]);
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 1,
});
const page = await context.newPage();
const net = watchPage(page, origin);

try {
  console.log(`\n[LIVE GitHub Pages] ${LIVE}/`);
  const response = await page.goto(`${LIVE}/?live=1&debug=1&ts=${Date.now()}`, {
    waitUntil: 'networkidle',
    timeout: 70000,
  });
  assert.equal(response.status(), 200, 'Live GitHub Pages URL should answer with HTTP 200');
  await page.waitForFunction(() => Boolean(window.__NOEL__), null, { timeout: 20000 });
  check((await page.title()).includes('A Christmas Wish'), 'The deployed page loads with its title');

  const cover = await page.evaluate(() => {
    const title = document.querySelector('#coverHeading');
    const stage = document.querySelector('#stage').getBoundingClientRect();
    const rect = title.getBoundingClientRect();
    return {
      title: title.textContent.replace(/\s+/g, ' ').trim(),
      fits: rect.left >= stage.left - 1 && rect.right <= stage.right + 1,
      fonts: [...document.fonts].filter((face) => face.status === 'loaded').map((face) => face.family),
      eyebrow: document.querySelector('#coverEyebrow').textContent.trim(),
      name: document.querySelector('#coverName').textContent.trim(),
      bodyCopy: document.body.textContent,
      metaDescription: document.querySelector('meta[property="og:description"]').content,
    };
  });
  check(cover.title.includes('A Christmas Wish') && cover.fits, 'The cover headline fits and the self-hosted display font is loaded');
  check(cover.fonts.some((family) => /Great Vibes/i.test(family)), 'Great Vibes is served from the deployed GitHub Pages site');
  check(cover.eyebrow === 'FOR YOU' && cover.name === '亲爱的你', 'The deployed cover is addressed to “you”, not to Mom & Dad');
  check(
    cover.metaDescription.startsWith('亲爱的你') && !/爸爸妈妈|你们/.test(cover.bodyCopy),
    'The deployed metadata and page copy contain no leftover “爸爸妈妈” wording',
  );
  check(
    !cover.bodyCopy.includes('永远爱你的我') && !cover.bodyCopy.includes('落款'),
    'The deployed page copy contains no sign-off or mention of a signature',
  );

  const liveRig = await page.evaluate(() => {
    const girl = window.__NOEL__.girl;
    return {
      canvas: Boolean(document.querySelector('#girlCanvas')),
      legacySvg: Boolean(document.querySelector('#girlSvg')),
      images: Object.entries(girl.images).map(([name, image]) => ({
        name,
        local: image.src.includes('/assets/character/'),
        width: image.naturalWidth,
        height: image.naturalHeight,
      })),
      expression: (() => {
        const pose = girl._poseAt(9.55, 9.55);
        return { smile: pose.face.smile, blush: pose.face.blush, mouthOpen: pose.face.mouthOpen };
      })(),
      blinkFrames: (() => {
        let count = 0;
        for (let t = 0; t <= 16.2; t += 0.05) if ('blink' in girl._poseAt(t, t).face) count += 1;
        return count;
      })(),
    };
  });
  check(
    liveRig.canvas
      && !liveRig.legacySvg
      && liveRig.images.length === 11
      && liveRig.images.every((image) => image.local && image.width === 800 && image.height === 1040),
    'The live opening serves the supplied blue-haired character as eleven local articulated layers',
  );
  check(
    liveRig.expression.smile > 0.7 && liveRig.expression.blush > 0.35,
    'The deployed IK performance also brightens her expression during the star arc',
  );
  check(liveRig.blinkFrames === 0, 'The deployed character keeps her original open eyes and never blinks');

  await page.click('#startBtn');
  await waitIntroTime(page, 12.7);
  const liveGrounding = await page.evaluate(() => ({
    groundScroll: window.__NOEL__.girl.groundScroll,
    opacity: Number(window.__NOEL__.girl.layer.style.opacity),
    introT: window.__NOEL__.snapshot.introT,
  }));
  check(
    liveGrounding.introT >= 12.7 && liveGrounding.groundScroll > 40 && liveGrounding.opacity > 0.15,
    'The deployed character rides the winter snow downward as the camera rises — no floating upward',
  );
  await waitForTree(page, 32000);
  check((await snap(page)).treeReady, 'The complete snowy opening reaches the finished 1680-point tree on the live site');
  await page.waitForFunction(() => {
    const words = [...document.querySelectorAll('#greetingText .gw')];
    return words.length === 2 && words.every((word) => word.classList.contains('shown'))
      && document.querySelector('#greetingSub').classList.contains('shown');
  }, null, { timeout: 12000 });
  const wishCopy = await page.evaluate(() => ({
    subtitle: document.querySelector('#greetingSub').textContent.trim(),
    signatureNodes: document.querySelectorAll('#greetingSignature, .greeting-signature').length,
    greetingCopy: document.querySelector('#greetingWrap').textContent.replace(/\s+/g, ' ').trim(),
  }));
  check(
    wishCopy.subtitle === '愿你平安喜乐，岁岁有雪，年年安康'
      && wishCopy.signatureNodes === 0
      && !wishCopy.greetingCopy.includes('永远爱你的我'),
    'The live greeting ends with 年年安康 and has no sign-off beneath it',
  );

  await page.evaluate(() => {
    const audio = window.__NOEL__.audio;
    window.__liveBellLog = [];
    const original = audio._bell.bind(audio);
    audio._bell = function (midi, when, velocity, duration, destination) {
      window.__liveBellLog.push({ midi, velocity });
      return original(midi, when, velocity, duration, destination);
    };
  });
  for (const [x, y] of [[194, 320], [184, 510], [202, 420]]) {
    await page.mouse.click(x, y, { delay: 12 });
    await page.waitForTimeout(90);
  }
  await page.waitForTimeout(180);
  const bells = await page.evaluate(() => ({
    snapshot: window.__NOEL__.snapshot,
    fundamentals: window.__liveBellLog.filter((entry) => Math.abs(entry.velocity - 0.3) < 1e-7),
    stars: document.querySelectorAll('#bellStarLayer .bell-star').length,
  }));
  check(
    bells.fundamentals.length === 3 && bells.fundamentals.every((entry) => entry.midi === 64),
    'Three live taps ring the first three Jingle Bells notes, all E4 (MIDI 64)',
  );
  check(bells.snapshot.bellCount === 3 && bells.snapshot.totalDings === 3 && bells.stars > 0, 'The live bell counter and flying-star feedback work');
  await page.screenshot({ path: resolve(SHOTS, '18-live-pages-tree.png') });

  await page.evaluate(() => {
    window.__liveCameraCalls = 0;
    const media = navigator.mediaDevices;
    const original = media.getUserMedia.bind(media);
    media.getUserMedia = (...args) => {
      window.__liveCameraCalls += 1;
      return original(...args);
    };
  });
  await page.click('#handBtn');
  await page.locator('#cameraConsent').waitFor({ state: 'visible', timeout: 5000 });
  await waitForCameraConsentSettled(page);
  const consent = await page.evaluate(() => ({
    snapshot: window.__NOEL__.snapshot,
    calls: window.__liveCameraCalls,
    title: document.querySelector('#cameraConsentTitle').textContent.trim(),
    text: document.querySelector('#cameraConsentText').textContent.trim(),
    allow: document.querySelector('#cameraConsentAllow').textContent.trim(),
    cancel: document.querySelector('#cameraConsentCancel').textContent.trim(),
    signatureNodes: document.querySelectorAll('#greetingSignature, .greeting-signature').length,
  }));
  check(
    consent.snapshot.cameraConsentOpen && !consent.snapshot.cameraOpen && consent.calls === 0,
    'On the live site, 手势 shows the camera-use request before any getUserMedia call',
  );
  check(
    consent.title === '申请使用你的摄像头'
      && /本机实时处理/.test(consent.text)
      && /不录制、不保存、不上传/.test(consent.text)
      && /握拳让树散开/.test(consent.text)
      && /张开手掌让树聚合并随划动转视角/.test(consent.text)
      && consent.allow === '允许并开启摄像头'
      && consent.cancel === '先不用摄像头'
      && consent.signatureNodes === 0,
    'The live camera consent is explicit, complete, and shown without any sign-off',
  );
  await page.screenshot({ path: resolve(SHOTS, '18-live-pages-consent.png') });
  await approveCameraConsent(page);
  await page.waitForFunction(() => window.__liveCameraCalls > 0, null, { timeout: 8000 });
  await page.waitForFunction(
    () => window.__NOEL__.snapshot.cameraOpen && window.__NOEL__.snapshot.gestureType === 'open',
    null,
    { timeout: 45000, polling: 40 },
  );
  await page.waitForFunction(
    () => window.__NOEL__.snapshot.bloomTarget === -1 && window.__NOEL__.snapshot.bloom < -0.36,
    null,
    { timeout: 7000, polling: 24 },
  );
  const camera = await page.evaluate(() => {
    const app = window.__NOEL__;
    const overlay = document.querySelector('#camOverlay');
    const pixels = overlay.getContext('2d').getImageData(0, 0, overlay.width, overlay.height).data;
    let lit = 0;
    for (let i = 3; i < pixels.length; i += 16) if (pixels[i] > 0) lit += 1;
    const video = document.querySelector('#camVideo');
    return {
      overlayLit: lit,
      fps: app.gesture.fps,
      gesture: app.snapshot.gestureType,
      bloom: app.snapshot.bloom,
      status: document.querySelector('#camStatus').textContent.trim(),
      footer: document.querySelector('.cam-foot').innerText.replace(/\s+/g, ' ').trim(),
      anchorField: Object.hasOwn(app.snapshot, 'gestureAnchor'),
      videoLive: video.srcObject instanceof MediaStream && video.srcObject.getVideoTracks().length > 0 && !video.paused,
      errorHidden: document.querySelector('#camError').hidden,
    };
  });
  console.log('  camera:', JSON.stringify({ ...camera, fps: Number(camera.fps).toFixed(1) }));
  check(camera.errorHidden && camera.videoLive, 'HTTPS on GitHub Pages opens the fake webcam and plays a live stream');
  check(camera.overlayLit > 10 && camera.gesture === 'open' && /张开.*聚合/.test(camera.status), 'The deployed MediaPipe model recognises an open palm and paints the skeleton');
  check(camera.anchorField && /✊ 握拳.*散开.*✋ 张开.*聚合.*张开手掌上下左右划.*转视角/.test(camera.footer), 'The deployed build maps fist to scatter, open palm to gather and open-palm swipes to camera steering');
  check(camera.bloom < -0.36, 'The recognised open palm visibly gathers the tree inward on the live site');
  await page.screenshot({ path: resolve(SHOTS, '19-live-pages-camera.png') });

  await page.click('#camClose');
  await page.waitForFunction(() => !window.__NOEL__.snapshot.cameraOpen);
  await page.waitForTimeout(160);
  const closed = await snap(page);
  check(closed.gestureType === 'none' && closed.bloomTarget === 0, 'Closing the window releases the live camera and lets the tree settle');
  assertClean(net, 'live GitHub Pages');
  check(net.outsideRequests.length === 0, 'The live page loads no CDN, font, analytics or other external origin');
  console.log('  (MediaPipe software warnings are harmless if shown above.)');
  console.log(`\nLive GitHub Pages verification passed — ${LIVE}/`);
} finally {
  await context.close();
  await browser.close();
}
