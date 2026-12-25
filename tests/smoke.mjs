import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import {
  ROOT, SHOTS, startServer, launchBrowser, watchPage, openDebug, snap,
  waitIntroTime, waitForTree, assertClean, check,
} from './helpers.mjs';
import { TL, WINTER_SCROLL } from '../src/timeline.js';
import { smoothstep } from '../src/utils.js';

const server = await startServer();
let browser;
const pageStart = Date.now();
try {
  browser = await launchBrowser();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  const net = watchPage(page, server.url);
  await openDebug(page, server.url);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);

  console.log('\n[1] Cover / responsive first paint');
  const cover = await page.evaluate(() => {
    const title = document.querySelector('.cover-title').getBoundingClientRect();
    const start = document.querySelector('#startBtn').getBoundingClientRect();
    return {
      snapshot: window.__NOEL__.snapshot,
      title: title.toJSON(),
      start: start.toJSON(),
      innerWidth,
      innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      coverBackground: getComputedStyle(document.querySelector('#cover')).backgroundImage,
      eyebrow: document.querySelector('#coverEyebrow').textContent.trim(),
      name: document.querySelector('#coverName').textContent.trim(),
    };
  });
  assert.equal(cover.snapshot.mode, 'cover');
  check(cover.title.left > 6 && cover.title.right < cover.innerWidth - 6, 'Cover title fits inside a 390 px phone');
  check(Math.abs(cover.start.left + cover.start.width / 2 - cover.innerWidth / 2) < 3, 'Start button is centered');
  check(cover.scrollWidth <= cover.innerWidth, 'Cover has no horizontal overflow');
  check(/radial-gradient/.test(cover.coverBackground), 'Cover uses the midnight-sky backdrop');
  check(cover.eyebrow === 'FOR YOU' && cover.name === '亲爱的你', 'The cover addresses the viewer directly as “you”');
  await page.screenshot({ path: resolve(SHOTS, '01-cover.png') });

  console.log('\n[2] Start the one-take winter story');
  await page.tap('#startBtn');
  await page.waitForFunction(() => window.__NOEL__.snapshot.mode === 'intro');
  await waitIntroTime(page, 1.65);
  const walk = await page.evaluate(() => {
    const g = window.__NOEL__.girl;
    const rect = g.layer.getBoundingClientRect();
    const pose = g._framePose || {};
    return {
      left: rect.left, right: rect.right, width: rect.width, height: rect.height,
      opacity: Number(g.layer.style.opacity), visibility: g.layer.style.visibility,
      handBall: g.el.handBall?.style.opacity, wand: g.el.wand?.style.opacity,
      legacyRig: Boolean(document.querySelector('#girlSvg')),
      phase: pose.phase,
      stride: pose.legLeft && pose.legRight
        ? Math.abs(pose.legLeft.x - 173.38) + Math.abs(pose.legRight.x - 219.895)
        : 0,
      rigidLegs: pose.rigidLegs === true,
      legRotation: Math.abs(pose.legLeft?.rot || 0) + Math.abs(pose.legRight?.rot || 0),
      legCount: Object.keys(g.images).filter((name) => /^leg[LR]/.test(name)).length,
      armCount: Object.keys(g.images).filter((name) => /^arm(Pick|Magic)/.test(name)).length,
      assets: Object.fromEntries(Object.entries(g.images).map(([name, image]) => [
        name, { src: image.src, width: image.naturalWidth, height: image.naturalHeight },
      ])),
    };
  });
  check(walk.opacity > 0.7 && walk.visibility === 'visible', 'The girl is visible during her quiet entrance');
  check(walk.left + walk.width / 2 < 178, 'She starts left of center and walks toward the middle');
  check(walk.height / walk.width > 1.25 && walk.height / walk.width < 2.6, 'Character proportions are an elegant stylized figure, not a bobblehead');
  check(!walk.legacyRig, 'The opening now uses the supplied blue-haired character instead of the retired SVG girl');
  check(
    Object.keys(walk.assets).length === 11 && walk.legCount === 6 && walk.armCount === 4
      && Object.values(walk.assets).every((asset) => asset.src.includes('/assets/character/') && asset.width === 800 && asset.height === 1040),
    'All eleven original-pixel character layers load from the local character asset folder',
  );
  check(
    walk.phase === 'walk' && walk.rigidLegs && walk.stride > 2 && walk.legRotation > 0.1,
    'Her unbroken legs swing naturally as whole pieces, with a velocity-matched stride and no exposed knee seams',
  );
  await page.screenshot({ path: resolve(SHOTS, '02-girl-walks-in.png') });

  await waitIntroTime(page, 4.84);
  const bend = await page.evaluate(() => {
    const g = window.__NOEL__.girl;
    const rect = g.layer.getBoundingClientRect();
    const pose = g._framePose || {};
    return {
      center: rect.left + rect.width / 2,
      bend: Number(pose.bend) || 0,
      hasBodyMatrix: Boolean(pose.bodyMatrix),
      closedBody: (() => {
        const matrices = g._matrices(pose);
        return ['legLThigh', 'legLShin', 'legLFoot', 'legRThigh', 'legRShin', 'legRFoot']
          .every((key) => ['a', 'b', 'c', 'd', 'e', 'f']
            .every((part) => Math.abs(matrices[key][part] - matrices.upperBase[part]) < 1e-7));
      })(),
      upper: Number(pose.upper) || 0,
      phase: pose.phase,
      mouthOpen: Number(pose.face?.mouthOpen) || 0,
      handBall: g.el.handBall?.style.opacity,
    };
  });
  check(Math.abs(bend.center - 195) < 12, 'She reaches the center of the portrait stage');
  check(
    bend.bend > 0.92 && bend.hasBodyMatrix && bend.closedBody && bend.phase === 'bend',
    'She bows low toward the snow as one continuous, seam-free body — nothing pulls away from her shorts or knees',
  );
  check(bend.mouthOpen > 0.12, 'Her concentrated expression changes while she reaches for the snowball');
  await page.screenshot({ path: resolve(SHOTS, '03-bends-for-snow.png') });

  await waitIntroTime(page, 5.31);
  const snowball = await page.evaluate(() => ({
    snapshot: window.__NOEL__.snapshot,
    handBall: window.__NOEL__.girl.el.handBall?.style.opacity,
  }));
  check(snowball.handBall === '1', 'A snowball is scooped up into her hand');
  check(snowball.snapshot.introT < 5.78, 'The snowball is held before the throw releases');
  await page.screenshot({ path: resolve(SHOTS, '04-snowball-picked-up.png') });

  await waitIntroTime(page, 5.86);
  const throwFrame = await page.evaluate(() => ({
    snapshot: window.__NOEL__.snapshot,
    thrown: window.__NOEL__.girl.el.thrownBall?.style.opacity,
  }));
  check(throwFrame.thrown === '1', 'The girl throws the snowball at the screen');
  await page.screenshot({ path: resolve(SHOTS, '05-snowball-thrown.png') });

  await page.waitForFunction(() => window.__NOEL__.snapshot.impactAge >= 0.085, null, { timeout: 5000, polling: 16 });
  const impact = await snap(page);
  check(impact.impactParticles > 30, 'Snow bursts across the screen on impact');
  await page.screenshot({ path: resolve(SHOTS, '06-snow-hits-screen.png') });
  await page.waitForFunction(() => window.__NOEL__.snapshot.impactAge >= 0.72, null, { timeout: 5000, polling: 16 });
  const fallingSnow = await snap(page);
  check(fallingSnow.impactParticles > 10, 'Snow keeps sliding down the screen after the hit');
  await page.screenshot({ path: resolve(SHOTS, '07-snow-slides-down.png') });

  console.log('\n[3] Left-hand arc, held stardust, one-second dissolve');
  await waitIntroTime(page, 8.72);
  const arc = await page.evaluate(() => ({
    snapshot: window.__NOEL__.snapshot,
    wand: window.__NOEL__.girl.el.wand?.style.opacity,
  }));
  check(Number(arc.wand) > 0.5, 'Her left hand lifts a glowing wand');
  check(arc.snapshot.trailAlpha > 0.95, 'Finger-tip trail stars are at full sparkle');
  check(arc.snapshot.arcPoints > 8 && arc.snapshot.trailParticles > 10, 'A curved trail of stars follows the arc');
  await page.screenshot({ path: resolve(SHOTS, '08-stardust-arc.png') });

  await waitIntroTime(page, 9.55);
  const joy = await page.evaluate(() => {
    const face = window.__NOEL__.girl._framePose?.face || {};
    return { smile: face.smile || 0, blush: face.blush || 0 };
  });
  check(joy.smile > 0.62 && joy.blush > 0.3, 'Her face brightens into a blush and smile as the star arc blooms');

  await waitIntroTime(page, 10.82);
  const held = await snap(page);
  check(held.trailAlpha > 0.98, 'The finished star arc is held for about one second');
  check(held.trailParticles > 18, 'Lots of stars linger along the finished arc');
  const groundedBefore = await page.evaluate(() => {
    const stage = document.querySelector('#stage').getBoundingClientRect();
    const layer = window.__NOEL__.girl.layer.getBoundingClientRect();
    return { top: layer.top - stage.top, groundScroll: window.__NOEL__.girl.groundScroll };
  });
  await page.screenshot({ path: resolve(SHOTS, '09-stardust-lingers.png') });

  await waitIntroTime(page, 12.08);
  const dissolved = await snap(page);
  check(dissolved.trailAlpha === 0, 'The stardust dissolves completely after the hold');
  check(dissolved.ascendT >= 0, 'The camera starts rising as the stars fade');

  await waitIntroTime(page, 12.70);
  const groundedDuring = await page.evaluate(() => {
    const stage = document.querySelector('#stage').getBoundingClientRect();
    const layer = window.__NOEL__.girl.layer.getBoundingClientRect();
    return {
      introT: window.__NOEL__.snapshot.introT,
      top: layer.top - stage.top,
      height: stage.height,
      groundScroll: window.__NOEL__.girl.groundScroll,
      opacity: Number(window.__NOEL__.girl.layer.style.opacity),
    };
  });
  const expectedLift = smoothstep(TL.ASCEND_START - 0.2, TL.ASCEND_START + 3, groundedDuring.introT);
  const expectedScroll = expectedLift * groundedDuring.height * WINTER_SCROLL;
  const movedDown = groundedDuring.top - groundedBefore.top;
  check(
    groundedBefore.groundScroll === 0
      && movedDown > 35
      && Math.abs(movedDown - expectedScroll) < 4
      && Math.abs(groundedDuring.groundScroll - expectedScroll) < 4,
    'As the camera rises, her feet descend with the scrolling snow — she stays grounded instead of floating upward',
  );
  await page.screenshot({ path: resolve(SHOTS, '10-camera-rises.png') });

  await page.waitForFunction(() => window.__NOEL__.snapshot.ascendP >= 0.43, null, { timeout: 7000, polling: 16 });
  await page.screenshot({ path: resolve(SHOTS, '11-cyan-orbs-spiral.png') });

  console.log('\n[4] Crystal tree finale');
  await waitForTree(page, 30000);
  await page.waitForFunction(() => {
    const words = [...document.querySelectorAll('#greetingText .gw')];
    return words.length === 2 && words.every((word) => word.classList.contains('shown'))
      && document.querySelector('#greetingSub').classList.contains('shown')
      && document.querySelector('#greetingWrap').getAttribute('aria-hidden') === 'false';
  }, null, { timeout: 5000 });
  await page.waitForTimeout(1350);
  const final = await page.evaluate(() => {
    const stage = document.querySelector('#stage').getBoundingClientRect();
    const title = document.querySelector('#greetingText').getBoundingClientRect();
    const text = getComputedStyle(document.querySelector('#greetingText .gw'));
    const wrap = document.querySelector('#greetingWrap').getBoundingClientRect();
    return {
      snapshot: window.__NOEL__.snapshot,
      title: title.toJSON(), wrap: wrap.toJSON(), stage: stage.toJSON(),
      ariaLabel: document.querySelector('#greetingText').getAttribute('aria-label'),
      gradient: text.backgroundImage,
      subtitle: document.querySelector('#greetingSub').textContent.trim(),
      signatureNodes: document.querySelectorAll('#greetingSignature, .greeting-signature').length,
      greetingCopy: document.querySelector('#greetingWrap').textContent.replace(/\s+/g, ' ').trim(),
      viewport: [innerWidth, innerHeight],
    };
  });
  const { snapshot: ready } = final;
  assert.equal(ready.mode, 'tree');
  check(ready.treeReady && ready.ascendP === 1, 'The camera finishes its upward spiral and the tree is ready');
  check(ready.treePoints >= 1500, `Cyan point-cloud tree has ${ready.treePoints} individually lit points`);
  check(final.ariaLabel === 'Merry Christmas' && final.gradient.includes('linear-gradient'), 'A large golden-gradient “Merry Christmas” greets them at the base');
  check(final.title.left >= final.stage.left && final.title.right <= final.stage.right - 3, 'The greeting fits cleanly on the portrait stage');
  check(final.subtitle === '愿你平安喜乐，岁岁有雪，年年安康', 'The warm wish to “you” ends with 年年安康 below the greeting');
  check(
    final.signatureNodes === 0 && !final.greetingCopy.includes('永远爱你的我'),
    'The greeting carries no sign-off — only the wish beneath Merry Christmas remains',
  );
  check(final.title.height < 100, 'The greeting sits as a single golden display line before camera opens');
  await page.screenshot({ path: resolve(SHOTS, '12-crystal-tree.png') });

  console.log('\n[5] Accessibility, memory, network');
  const ax = await page.locator('#stage').ariaSnapshot();
  check(ax.includes('Merry Christmas'), 'The finished scene exposes a meaningful accessibility label');
  check(ax.includes('手势控制'), 'Gesture controls are reachable by accessible name');
  check(net.warnings.length === 0, `No console warnings${net.warnings.length ? ` (${net.warnings.join(' | ')})` : ''}`);
  assertClean(net);
  check(true, 'No page errors, console errors, or external network requests');
  check(await page.evaluate(() => window.__NOEL__.audio.ctx?.state === 'running'), 'Web Audio is running after the first tap');
  console.log(`\nSmoke test passed in ${((Date.now() - pageStart) / 1000).toFixed(1)}s`);
} finally {
  if (browser) await browser.close();
  await server.stop();
}
