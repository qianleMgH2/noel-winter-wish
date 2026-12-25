import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { JINGLE_BELLS } from '../src/melody.js';
import {
  ROOT, SHOTS, startServer, launchBrowser, watchPage, openDebug, snap,
  waitForTree, approveCameraConsent, waitForCameraConsentSettled, assertClean, check,
} from './helpers.mjs';

const server = await startServer();
let browser;
try {
  browser = await launchBrowser();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const net = watchPage(page, server.url);
  await openDebug(page, server.url);
  await page.evaluate(() => document.fonts.ready);
  await page.click('#startBtn');
  await waitForTree(page);
  await page.waitForFunction(() => {
    const words = [...document.querySelectorAll('#greetingText .gw')];
    return words.length === 2 && words.every((word) => word.classList.contains('shown'))
      && document.querySelector('#greetingSub').classList.contains('shown');
  });
  await page.waitForTimeout(1450);

  console.log('\n[1] Tapping plays Jingle Bells in order, with note-shaped ring lengths');
  const melody = JINGLE_BELLS.map((note) => note.midi);
  assert.equal(melody.length, 51);
  await page.evaluate(() => {
    const audio = window.__NOEL__.audio;
    window.__bellLog = [];
    const original = audio._bell.bind(audio);
    audio._bell = function (midi, when, velocity, duration, destination) {
      window.__bellLog.push({ midi, velocity, duration, master: destination === undefined || destination === audio.master });
      return original(midi, when, velocity, duration, destination);
    };
  });

  for (let index = 0; index < melody.length; index += 1) {
    await page.mouse.click(195, 326, { delay: 12 });
    await page.waitForTimeout(26);
  }
  await page.waitForTimeout(240);
  const afterSong = await page.evaluate(() => ({
    snapshot: window.__NOEL__.snapshot,
    log: window.__bellLog,
    starNodes: document.querySelectorAll('#bellStarLayer .bell-star').length,
  }));
  const fundamentals = afterSong.log.filter((entry) => Math.abs(entry.velocity - 0.3) < 1e-7);
  check(fundamentals.length === 51, '51 real screen taps produce exactly 51 fundamental bell notes');
  check(fundamentals.every((entry, index) => entry.midi === melody[index]), 'Every tap lands on the next correct Jingle Bells pitch, from E-E-E through C');
  const durationsMatch = fundamentals.every((entry, index) => {
    const expected = Math.min(3.1, Math.max(1.65, JINGLE_BELLS[index].seconds * 4.2));
    return Math.abs(entry.duration - expected) < 1e-6;
  });
  check(durationsMatch, 'Ring duration follows each note’s rhythmic value (long notes linger longer)');
  check(fundamentals[5].duration > fundamentals[0].duration + 0.15, 'The first long “G” rings noticeably longer than the opening short E');
  check(afterSong.log.filter((entry) => Math.abs(entry.velocity - 0.055) < 1e-7).length === 51, 'Each ding also has its soft octave shimmer');
  check(afterSong.snapshot.bellCount === 51 && afterSong.snapshot.totalDings === 51 && afterSong.snapshot.clickIndex === 0, 'The complete 51-note loop finishes and returns to the first note');
  check(afterSong.starNodes > 0, 'Taps spawn flying star feedback in the interface');

  await page.mouse.click(195, 326);
  await page.waitForTimeout(90);
  const afterEncore = await page.evaluate(() => ({
    snapshot: window.__NOEL__.snapshot,
    last: window.__bellLog.filter((entry) => Math.abs(entry.velocity - 0.3) < 1e-7).at(-1),
  }));
  check(afterEncore.snapshot.bellCount === 52 && afterEncore.last.midi === melody[0], 'Tap 52 starts the carol over on the first E');
  await page.screenshot({ path: resolve(SHOTS, '13-bell-taps.png') });

  console.log('\n[2] Drag orbit: horizontal, vertical, inertia and limits');
  const beforeDrag = await snap(page);
  await page.mouse.move(120, 326);
  await page.mouse.down();
  await page.mouse.move(255, 220, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(360);
  const afterDrag = await snap(page);
  const bellsAfterDrag = afterDrag.bellCount;
  check(bellsAfterDrag === 52, 'Dragging to rotate does not fire a bell by mistake');
  check(afterDrag.userOrbited && Math.abs(afterDrag.targetYaw - beforeDrag.targetYaw) > 0.2, 'A horizontal drag rotates the tree left/right');
  check(afterDrag.targetPitch - beforeDrag.targetPitch > 0.1, 'An upward drag lifts the viewing angle');
  check(Math.abs(afterDrag.targetYaw - 1.15) <= 1 || afterDrag.targetYaw < 1.151, 'Yaw stays inside its allowed range');

  await page.mouse.move(195, 650);
  await page.mouse.down();
  await page.mouse.move(195, 250, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(180);
  const lookingUp = await snap(page);
  check(lookingUp.targetPitch <= 0.74001 && lookingUp.targetPitch > 0.6, 'Dragging far upward clamps at a graceful top angle');

  await page.mouse.move(195, 275);
  await page.mouse.down();
  await page.mouse.move(195, 760, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(180);
  const lookingDown = await snap(page);
  check(lookingDown.targetPitch >= -0.40001 && lookingDown.targetPitch < -0.3, 'Dragging far downward clamps above the snow line');
  // Bring the tree back to a facing view for the rest of the checks.
  await page.mouse.move(195, 560);
  await page.mouse.down();
  await page.mouse.move(195, 340, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.screenshot({ path: resolve(SHOTS, '14-rotated-view.png') });

  console.log('\n[3] Camera unavailable → clear fallback → offline hand-gesture demo');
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
  await page.locator('#cameraConsent').waitFor({ state: 'visible' });
  await waitForCameraConsentSettled(page);
  const consent = await page.evaluate(() => {
    const dialog = document.querySelector('#cameraConsent');
    const stage = document.querySelector('#stage').getBoundingClientRect();
    const rect = dialog.querySelector('.consent-card').getBoundingClientRect();
    return {
      snapshot: window.__NOEL__.snapshot,
      calls: window.__cameraCalls,
      focused: document.activeElement?.id,
      title: document.querySelector('#cameraConsentTitle').textContent.trim(),
      text: document.querySelector('#cameraConsentText').textContent.trim(),
      allowText: document.querySelector('#cameraConsentAllow').textContent.trim(),
      cancelText: document.querySelector('#cameraConsentCancel').textContent.trim(),
      rect: rect.toJSON(),
      stage: stage.toJSON(),
      role: dialog.getAttribute('role'),
      modal: dialog.getAttribute('aria-modal'),
    };
  });
  check(consent.snapshot.cameraConsentOpen && !consent.snapshot.cameraOpen && consent.calls === 0, 'Clicking 手势 asks first — no camera is opened or permission requested yet');
  check(consent.role === 'dialog' && consent.modal === 'true' && consent.focused === 'cameraConsentAllow', 'Camera consent is an accessible dialog and moves focus to the allow button');
  check(
    consent.title === '申请使用你的摄像头'
      && /本机实时处理/.test(consent.text)
      && /不录制、不保存、不上传/.test(consent.text)
      && consent.allowText === '允许并开启摄像头'
      && consent.cancelText === '先不用摄像头',
    'Camera consent states the purpose, local-only privacy promise and both choices plainly',
  );
  check(
    consent.rect.left >= consent.stage.left - 1 && consent.rect.right <= consent.stage.right + 1
      && consent.rect.top >= consent.stage.top - 1 && consent.rect.bottom <= consent.stage.bottom + 1,
    'The camera consent card fits inside the portrait stage',
  );
  await page.screenshot({ path: resolve(SHOTS, '15a-camera-consent.png') });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !window.__NOEL__.snapshot.cameraConsentOpen);
  const declined = await page.evaluate(() => ({
    snapshot: window.__NOEL__.snapshot,
    calls: window.__cameraCalls,
    focused: document.activeElement?.id,
  }));
  check(!declined.snapshot.cameraOpen && declined.calls === 0 && declined.focused === 'handBtn', 'Declining consent releases nothing, requests no camera, and returns focus to 手势');
  await page.click('#handBtn');
  await approveCameraConsent(page);
  await page.waitForFunction(() => {
    const snapshot = window.__NOEL__.snapshot;
    return snapshot.cameraOpen && (!document.querySelector('#camError').hidden || snapshot.gestureType !== 'none');
  }, null, { timeout: 15000 });
  check((await page.evaluate(() => window.__cameraCalls)) > 0, 'Only after explicit consent is getUserMedia actually called');
  const fallback = await page.evaluate(() => {
    const card = document.querySelector('#cameraCard').getBoundingClientRect();
    const greet = document.querySelector('#greetingWrap').getBoundingClientRect();
    const error = document.querySelector('#camError');
    return {
      snapshot: window.__NOEL__.snapshot,
      errorVisible: !error.hidden,
      errorTitle: document.querySelector('#camErrorTitle').textContent.trim(),
      errorText: document.querySelector('#camErrorText').textContent.trim(),
      demoVisible: !document.querySelector('#camOfflineDemo').hidden,
      card: card.toJSON(),
      greet: greet.toJSON(),
      overflow: document.querySelector('#cameraCard').scrollWidth > document.querySelector('#cameraCard').clientWidth + 1,
    };
  });
  if (fallback.errorVisible) {
    check(fallback.errorTitle.length > 2 && fallback.errorText.length > 8, 'A missing webcam shows a human, reassuring explanation');
    check(fallback.demoVisible, 'A no-camera “手势演示” fallback is offered');
  } else {
    check(fallback.snapshot.gestureType !== 'none', 'The machine camera was detected and started instead');
  }
  check(!fallback.overflow, 'The camera/fallback window has no horizontal overflow');
  check(fallback.card.left >= fallback.greet.right - 1 || fallback.card.top >= fallback.greet.bottom - 1 || fallback.greet.width <= 0.5 * fallback.card.left, 'Greeting and camera window occupy separate columns on mobile');
  await page.screenshot({ path: resolve(SHOTS, '15-camera-permission-fallback.png') });

  if (fallback.errorVisible) {
    await page.click('#camOfflineDemo');
  }
  await page.waitForFunction(() => {
    const snapshot = window.__NOEL__.snapshot;
    return snapshot.gestureType === 'open' && snapshot.bloomTarget === 1;
  }, null, { timeout: 10000, polling: 24 });
  const openDemo = await snap(page);
  check(openDemo.bloomTarget === 1, 'Open-palm state asks the star tree to bloom outward');
  await page.waitForFunction(() => window.__NOEL__.snapshot.bloom > 0.35, null, { timeout: 5000, polling: 24 });
  check((await snap(page)).bloom > 0.35, 'The tree visibly begins to spread open');
  await page.waitForFunction(() => {
    const snapshot = window.__NOEL__.snapshot;
    return snapshot.gestureType === 'fist' && snapshot.bloomTarget === -1;
  }, null, { timeout: 9000, polling: 24 });
  const fistDemo = await snap(page);
  check(fistDemo.bloomTarget === -1, 'Closed-fist state asks the star tree to gather tightly');
  check(/握紧|聚合/.test(await page.locator('#camStatus').textContent()), 'The camera window narrates the current hand state');
  await page.screenshot({ path: resolve(SHOTS, '16-gesture-demo-fist.png') });
  await page.waitForFunction(() => window.__NOEL__.snapshot.bloom < 0, null, { timeout: 5000, polling: 24 });
  check((await snap(page)).bloom < 0, 'The tree visibly contracts on a fist');

  await page.waitForFunction(() => {
    const snapshot = window.__NOEL__.snapshot;
    return snapshot.gestureType === 'move' && snapshot.bloomTarget === 0;
  }, null, { timeout: 7000, polling: 24 });
  const beforeMove = await snap(page);
  await page.waitForTimeout(750);
  const afterMove = await snap(page);
  check(afterMove.bloomTarget === 0, 'An open hand or neutral palm returns the tree toward its resting shape');
  check(Math.abs(afterMove.targetYaw - beforeMove.targetYaw) > 0.015 || Math.abs(afterMove.targetPitch - beforeMove.targetPitch) > 0.005, 'Moving the hand steers the camera around the tree');
  check(afterMove.userOrbited, 'Gesture steering counts as a user-directed viewing angle');

  await page.click('#camClose');
  await page.waitForFunction(() => !window.__NOEL__.snapshot.cameraOpen);
  await page.waitForTimeout(160);
  const closed = await snap(page);
  check(closed.gestureType === 'none' && closed.bloomTarget === 0, 'Closing the camera window stops gesture influence and the tree settles');

  // Feed the same real-control callback with deterministic hand shapes. This
  // checks the complete control policy without depending on webcam timing.
  await page.evaluate(() => {
    window.__mkHand = (kind, x, y) => {
      const extended = kind === 'open' ? [true, true, true, true]
        : kind === 'point' ? [true, false, false, false]
          : [false, false, false, false];
      const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
      lm[0] = { x: 0.5, y: 0.9, z: 0 };
      lm[1] = { x: 0.43, y: 0.82, z: 0 }; lm[2] = { x: 0.36, y: 0.77, z: 0 };
      lm[3] = { x: 0.31, y: 0.72, z: 0 }; lm[4] = { x: 0.27, y: 0.69, z: 0 };
      [[5, 6, 7, 8, 0.36, 0.63], [9, 10, 11, 12, 0.46, 0.6], [13, 14, 15, 16, 0.55, 0.61], [17, 18, 19, 20, 0.64, 0.65]]
        .forEach(([mcp, pip, dip, tip, bx, by], i) => {
          lm[mcp] = { x: bx, y: by, z: 0 };
          lm[pip] = { x: bx - 0.004, y: by - 0.085, z: 0 };
          lm[dip] = { x: bx - 0.003, y: by - (extended[i] ? 0.13 : 0.035), z: 0 };
          lm[tip] = { x: bx - 0.002, y: by - (extended[i] ? 0.19 : -0.055), z: 0 };
        });
      return lm.map((p) => ({ x: p.x + x - 0.5, y: p.y + y - 0.5, z: p.z }));
    };
    window.__feedHand = (kind, x, y) => {
      const gesture = window.__NOEL__.gesture;
      gesture.overlay.width = 0;
      return gesture.feed(window.__mkHand(kind, x, y), performance.now());
    };
  });
  const feedHand = (kind, x, y, frames = 1) => page.evaluate(({ kind, x, y, frames }) => {
    for (let i = 0; i < frames; i++) window.__feedHand(kind, x, y);
    return window.__NOEL__.snapshot;
  }, { kind, x, y, frames });

  console.log('\n[3b] Any hand shape steers continuously in both axes');
  await page.evaluate(() => window.__NOEL__.resetView());
  await feedHand('open', 0.5, 0.5, 4);
  const openAtRest = await feedHand('open', 0.5, 0.5, 1);
  const openRight = await feedHand('open', 0.28, 0.5, 4);
  // The bloom target follows the pose on the next animation frame.
  await page.waitForFunction(() => window.__NOEL__.snapshot.bloomTarget === 1, null, { timeout: 2000, polling: 20 });
  const openSettled = await snap(page);
  check(openRight.gestureType === 'open' && openSettled.bloomTarget === 1, 'An open palm stays open while its position changes');
  check(openRight.targetYaw > openAtRest.targetYaw + 0.2, 'Sliding an open palm sideways rotates the camera without needing a special pose');
  const openUp = await feedHand('open', 0.28, 0.30, 4);
  check(openUp.targetPitch > openRight.targetPitch + 0.15, 'Sliding the palm upward tilts the camera higher as well');
  check(openRight.userOrbited && openUp.gestureAnchor, 'Gesture steering marks the view as user-directed and remembers the anchor');

  await feedHand('point', 0.5, 0.5, 3);
  const pointingAtRest = await feedHand('point', 0.5, 0.5, 1);
  const pointingLeft = await feedHand('point', 0.72, 0.5, 4);
  // bloomTarget is updated by the app's animation loop, so let one frame run
  // instead of asserting against the previous pose's value synchronously.
  await page.waitForFunction(() => window.__NOEL__.snapshot.bloomTarget === 0, null, { timeout: 2000, polling: 20 });
  const pointingSettled = await snap(page);
  check(pointingLeft.gestureType === 'move' && pointingSettled.bloomTarget === 0, 'A pointing finger can steer and keeps the tree at its resting shape');
  check(pointingLeft.targetYaw < pointingAtRest.targetYaw - 0.2, 'A pointing finger steers the camera in the opposite direction when moved back');

  await feedHand('fist', 0.72, 0.5, 4);
  await page.waitForFunction(() => window.__NOEL__.snapshot.bloomTarget === -1, null, { timeout: 2000, polling: 20 });
  const fistAtRest = await feedHand('fist', 0.72, 0.5, 1);
  const fistRight = await feedHand('fist', 0.52, 0.5, 3);
  check(fistRight.gestureType === 'fist' && fistRight.bloomTarget === -1, 'A fist keeps gathering the tree while moving');
  check(fistRight.targetYaw > fistAtRest.targetYaw + 0.12, 'Moving a fist also rotates the camera at the same time');
  await page.waitForTimeout(350);
  await page.screenshot({ path: resolve(SHOTS, '16-gesture-demo-fist-steer.png') });
  await page.evaluate(() => window.__NOEL__.gesture.close());
  await page.waitForFunction(() => window.__NOEL__.snapshot.gestureType === 'none');

  console.log('\n[4] Private family-photo slot (local only)');
  await page.click('#photoBtn');
  await page.waitForFunction(() => !document.querySelector('#photoModal').hidden);
  const modalCopy = await page.locator('#photoModalText').textContent();
  check(/不会上传|浏览器/.test(modalCopy), 'The photo picker promises the image stays in the browser');
  // Any ordinary browser-decodable image works; reuse the checked-in cover capture
  // so the fixture folder only contains the two compact fake-webcam clips.
  const photoFixture = resolve(ROOT, 'docs', 'screenshots', '01-cover.png');
  await page.setInputFiles('#photoInput', photoFixture);
  await page.waitForFunction(() => window.__NOEL__.snapshot.photo && document.querySelector('#photoModal').hidden, null, { timeout: 6000 });
  const withPhoto = await page.evaluate(() => {
    const photo = document.querySelector('#familyPhoto').getBoundingClientRect();
    return {
      snapshot: window.__NOEL__.snapshot,
      className: document.querySelector('#stage').className,
      ariaHidden: document.querySelector('#familyPhoto').getAttribute('aria-hidden'),
      loaded: document.querySelector('#familyPhotoImg').complete && document.querySelector('#familyPhotoImg').naturalWidth > 0,
      rect: photo.toJSON(),
      objectUrl: document.querySelector('#familyPhotoImg').src.startsWith('blob:'),
    internalRequests: performance.getEntriesByType('resource').filter((entry) => entry.name.includes('01-cover.png')).length,
    };
  });
  check(withPhoto.snapshot.photo && withPhoto.loaded && withPhoto.objectUrl, 'A chosen image appears from a local blob URL');
  check(withPhoto.ariaHidden === 'false' && withPhoto.rect.width > 30 && withPhoto.rect.width < 140, 'The family photo sits as a tasteful small keepsake on the left');
  check(withPhoto.internalRequests === 0, 'The chosen photo is never sent over the network');

  await page.click('#photoBtn');
  await page.waitForFunction(() => !document.querySelector('#photoModal').hidden);
  await page.click('#photoRestoreBtn');
  await page.waitForFunction(() => !window.__NOEL__.snapshot.photo && document.querySelector('#photoModal').hidden);
  const restored = await page.evaluate(() => ({
    ariaHidden: document.querySelector('#familyPhoto').getAttribute('aria-hidden'),
    hasClass: document.querySelector('#stage').classList.contains('has-photo'),
    src: document.querySelector('#familyPhotoImg').getAttribute('src'),
  }));
  check(restored.ariaHidden === 'true' && !restored.hasClass && restored.src === null, '“恢复默认星光” cleanly removes the custom photo');

  console.log('\n[5] Replay returns to the very beginning');
  const replay = await page.evaluate(() => {
    document.querySelector('#replayBtn').click();
    // Read synchronously, inside the click's own task, before the next animation frame.
    return window.__NOEL__.snapshot;
  });
  await page.waitForTimeout(150);
  const replaySettled = await snap(page);
  check(replay.mode === 'intro' && replaySettled.mode === 'intro' && !replaySettled.treeReady && replaySettled.introT >= 0 && replaySettled.introT < 1.1, 'Replay starts the film again from the girl’s entrance');
  check(replay.bellCount === 0 && replay.totalDings === 0 && replay.clickIndex === 0, 'Replay resets the carol and tap counter');
  check(
    replay.cameraOpen === false && replay.cameraConsentOpen === false && replay.cameraConsentGranted === false
      && replay.targetYaw === 0 && replay.targetPitch === 0.075 && replay.userOrbited === false,
    'Replay resets camera consent, camera, orbit and gestures',
  );
  await page.screenshot({ path: resolve(SHOTS, '17-replay.png') });
  await waitForTree(page, 29000);
  const replayedTree = await snap(page);
  check(replayedTree.mode === 'tree' && replayedTree.treeReady && replayedTree.bellCount === 0, 'After replay the complete crystal-tree finale plays again');

  console.log('\n[6] Network & console hygiene');
  if (net.warnings.length) console.log(`  (warnings observed: ${net.warnings.length}) ${net.warnings.slice(0, 3).join(' | ')}`);
  assertClean(net);
  check(true, 'Whole interaction suite produced no page errors or external network requests');
} finally {
  if (browser) await browser.close();
  await server.stop();
}
