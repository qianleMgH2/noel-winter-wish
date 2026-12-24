import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ROOT, SHOTS, startServer, launchBrowser, watchPage, openDebug, snap,
  waitForTree, approveCameraConsent, waitForCameraConsentSettled, assertClean, check,
} from './helpers.mjs';

const OUT = resolve(SHOTS, 'responsive');
mkdirSync(OUT, { recursive: true });
const viewports = [
  { name: '320x568', width: 320, height: 568 },
  { name: '360x640', width: 360, height: 640 },
  { name: '390x844', width: 390, height: 844 },
  { name: '430x932', width: 430, height: 932 },
  { name: 'desktop-1440x960', width: 1440, height: 960 },
];

function inside(rect, bounds, margin = 1) {
  return rect.left >= bounds.left - margin && rect.right <= bounds.right + margin
    && rect.top >= bounds.top - margin && rect.bottom <= bounds.bottom + margin;
}

const server = await startServer();
let browser;
try {
  browser = await launchBrowser();
  const outcomes = await Promise.all(viewports.map(async (viewport) => {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: 1,
      hasTouch: viewport.width < 500,
      isMobile: viewport.width < 500,
    });
    const page = await context.newPage();
    const net = watchPage(page, server.url);
    const errors = [];
    try {
      await openDebug(page, server.url);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(150);

      const cover = await page.evaluate(() => {
        const stage = document.querySelector('#stage').getBoundingClientRect();
        const title = document.querySelector('#coverHeading').getBoundingClientRect();
        const button = document.querySelector('#startBtn').getBoundingClientRect();
        const card = document.querySelector('.cover-letter').getBoundingClientRect();
        const doc = document.documentElement;
        const buttonStyle = getComputedStyle(document.querySelector('#startBtn'));
        return {
          stage: stage.toJSON(), title: title.toJSON(), button: button.toJSON(), card: card.toJSON(),
          titleText: document.querySelector('#coverHeading').textContent.replace(/\s+/g, ' ').trim(),
          docWidth: doc.scrollWidth, viewportWidth: innerWidth,
          buttonPointer: buttonStyle.pointerEvents, buttonVisibility: buttonStyle.visibility,
        };
      });
      const stage = cover.stage;
      if (viewport.name === '320x568') {
        // The cover’s content may be vertically scrollable on a very short phone;
        // the call-to-action must still be reachable and the title must fit.
      }
      check(inside(cover.title, stage, 2) && cover.title.width > stage.width * 0.72, 'The festive cover headline fits completely');
      check(cover.card.left >= stage.left - 1 && cover.card.right <= stage.right + 1, 'The cover panel stays inside the portrait stage');
      check(cover.titleText.length > 10 && /Christmas/.test(cover.titleText), 'The complete cover headline is present');
      check(cover.button.width > 120 && cover.button.height >= 42 && cover.buttonPointer !== 'none' && cover.buttonVisibility === 'visible', 'The opening button keeps a comfortable touch target');
      if (cover.button.bottom > viewport.height + 1) {
        await page.locator('#startBtn').scrollIntoViewIfNeeded();
      }
      await page.screenshot({ path: resolve(OUT, `${viewport.name}-cover.png`) });
      await page.click('#startBtn');
      await waitForTree(page);
      await page.waitForFunction(() => {
        const words = [...document.querySelectorAll('#greetingText .gw')];
        return words.length === 2 && words.every((word) => word.classList.contains('shown'))
          && document.querySelector('#greetingSub').classList.contains('shown');
      });
      await page.waitForTimeout(1450);

      const tree = await page.evaluate(() => {
        const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect().toJSON() || null;
        const stage = rect('#stage');
        const topbar = rect('#topbar');
        const buttons = ['#photoBtn', '#soundBtn', '#handBtn', '#replayBtn'].map((selector) => ({
          selector, rect: rect(selector), visible: getComputedStyle(document.querySelector(selector)).visibility !== 'hidden' && document.querySelector(selector).offsetParent !== null,
        }));
        const greeting = rect('#greetingWrap');
        const title = rect('#greetingText');
        const words = [...document.querySelectorAll('#greetingText .gw')].map((word) => ({
          rect: word.getBoundingClientRect().toJSON(), text: word.textContent.trim(), color: getComputedStyle(word).color,
          opacity: Number(getComputedStyle(word).opacity),
          backgroundImage: getComputedStyle(word).backgroundImage,
        }));
        const footer = rect('#hint');
        const brand = rect('.brand');
        const visibleText = (selector) => {
          const element = document.querySelector(selector);
          if (!element) return false;
          const r = element.getBoundingClientRect();
          const s = getComputedStyle(element);
          return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && Number(s.opacity) > 0.01;
        };
        return {
          snapshot: window.__NOEL__.snapshot,
          stage, topbar, buttons, greeting, title, words, footer, brand,
          scrollWidth: document.documentElement.scrollWidth, innerWidth,
          topbarInside: topbar.left >= stage.left - 1 && topbar.right <= stage.right + 1,
          photoVisible: visibleText('#photoBtn'), handVisible: visibleText('#handBtn'),
          subtitleVisible: visibleText('#greetingSub'),
          titleScrollOverflow: document.querySelector('#greetingText').scrollWidth > document.querySelector('#greetingText').clientWidth + 1,
        };
      });
      check(tree.snapshot.treeReady && tree.snapshot.treePoints === 1680, 'The full 1680-point Christmas tree is ready');
      check(tree.topbarInside && tree.buttons.every((button) => button.visible && inside(button.rect, tree.stage, 1)), 'All four tree controls are visible and inside the portrait stage');
      const sortedButtons = [...tree.buttons].sort((a, b) => a.rect.left - b.rect.left);
      check(sortedButtons.every((button, index) => index === 0 || button.rect.left >= sortedButtons[index - 1].rect.right - 1), 'Tree controls do not overlap each other at this width');
      check(tree.greeting.left >= tree.stage.left - 1 && tree.greeting.right <= tree.stage.right + 1, 'The greeting block fits the available width');
      check(!tree.titleScrollOverflow && tree.words.length === 2 && tree.words.every((word) => word.opacity > 0.96), '“Merry Christmas” is fully revealed with no horizontal clipping');
      check(tree.words.every((word) => /gradient/.test(word.backgroundImage)), 'The greeting keeps its golden-gradient fill');
      check(tree.subtitleVisible, 'The warm subtitle under the greeting is visible');
      check(tree.greeting.top >= tree.topbar.bottom + 300, 'The greeting clears the top controls and tree crown');
      if (tree.footer) {
        const hintTextVisible = await page.locator('#hint').evaluate((element) => element.classList.contains('show'));
        if (hintTextVisible) {
          check(tree.footer.bottom <= tree.stage.bottom + 1 && tree.footer.left >= tree.stage.left - 1 && tree.footer.right <= tree.stage.right + 1, 'The hint pill remains inside the bottom of the stage');
        }
      }
      if (viewport.width <= 360) {
        const handle = await page.evaluate(() => {
          const buttons = [...document.querySelectorAll('.top-actions .glass-btn')].map((button) => button.getBoundingClientRect().toJSON());
          const brand = document.querySelector('.brand').getBoundingClientRect().toJSON();
          return { buttons, brand };
        });
        check(handle.buttons.every((rect) => rect.left >= handle.brand.right - 1), 'On narrow phones the buttons never cover the NOEL wordmark');
      }
      await page.screenshot({ path: resolve(OUT, `${viewport.name}-tree.png`) });

      // Open the hand panel and let it reach the real no-camera fallback.
      await page.locator('#handBtn').click();
      await page.locator('#cameraConsent').waitFor({ state: 'visible' });
      await waitForCameraConsentSettled(page);
      const consent = await page.evaluate(() => {
        const rect = (selector) => document.querySelector(selector).getBoundingClientRect().toJSON();
        const stage = rect('#stage');
        const card = rect('.consent-card');
        const allow = rect('#cameraConsentAllow');
        const cancel = rect('#cameraConsentCancel');
        const dialog = document.querySelector('#cameraConsent');
        return {
          stage, card, allow, cancel,
          inside: card.left >= stage.left - 1 && card.right <= stage.right + 1 && card.top >= stage.top - 1 && card.bottom <= stage.bottom + 1,
          overflow: dialog.scrollWidth > dialog.clientWidth + 1 || dialog.scrollHeight > dialog.clientHeight + 1
            || document.querySelector('.consent-card').scrollWidth > document.querySelector('.consent-card').clientWidth + 1,
          copy: `${document.querySelector('#cameraConsentTitle').textContent.trim()} ${document.querySelector('#cameraConsentText').textContent.trim()}`,
        };
      });
      check(consent.inside && !consent.overflow, 'The camera-use consent fits fully inside the stage on this screen');
      check(
        consent.allow.width >= 44 && consent.allow.height >= 32 && consent.cancel.width >= 44 && consent.cancel.height >= 32,
        'Both camera consent choices stay comfortable touch targets',
      );
      if (!consent.inside || consent.overflow || consent.allow.height < 32 || consent.cancel.height < 32) {
        console.error(`    consent geometry ${viewport.name}: ${JSON.stringify({ card: consent.card, allow: consent.allow, cancel: consent.cancel, overflow: consent.overflow })}`);
      }
      await page.screenshot({ path: resolve(OUT, `${viewport.name}-consent.png`) });
      await approveCameraConsent(page);
      await page.waitForFunction(() => {
        const app = window.__NOEL__.snapshot;
        return app.cameraOpen && !document.querySelector('#camError').hidden;
      }, null, { timeout: 12000 });
      await page.waitForTimeout(120);
      const cam = await page.evaluate(() => {
        const rect = (selector) => document.querySelector(selector).getBoundingClientRect().toJSON();
        const stage = rect('#stage');
        const card = rect('#cameraCard');
        const greeting = rect('#greetingWrap');
        const title = rect('#greetingText');
        const words = [...document.querySelectorAll('#greetingText .gw')].map((word) => word.getBoundingClientRect().toJSON());
        const close = rect('#camClose');
        const retry = rect('#camRetry');
        const demo = rect('#camOfflineDemo');
        return {
          stage, card, greeting, title, words, close, retry, demo,
          cardInside: card.left >= stage.left - 1 && card.right <= stage.right + 1 && card.top >= stage.top - 1 && card.bottom <= stage.bottom + 1,
          cardOverflow: document.querySelector('#cameraCard').scrollWidth > document.querySelector('#cameraCard').clientWidth + 1,
          greetingOverflow: document.querySelector('#greetingWrap').scrollWidth > document.querySelector('#greetingWrap').clientWidth + 1,
          columnsSeparate: card.left >= greeting.right - 1,
          titleInside: title.left >= stage.left - 1 && title.right <= stage.right + 1,
          titleNotClipped: words.every((word) => word.left >= stage.left - 1 && word.right <= stage.right + 1)
            && document.querySelector('#greetingText').scrollWidth <= document.querySelector('#greetingText').clientWidth + 1,
          closeTouch: close.width >= 24 && close.height >= 24,
          actionTouch: retry.width >= 50 && retry.height >= 24 && demo.width >= 50 && demo.height >= 24,
          errorTitle: document.querySelector('#camErrorTitle').textContent.trim(),
        };
      });
      check(cam.cardInside, 'The camera/fallback window fits fully inside the stage even on this screen');
      if (!cam.cardInside || cam.cardOverflow || !cam.columnsSeparate || !cam.closeTouch || !cam.actionTouch) {
        console.error(`    camera geometry ${viewport.name}: card=${JSON.stringify(cam.card)} greeting=${JSON.stringify(cam.greeting)} close=${JSON.stringify(cam.close)} retry=${JSON.stringify(cam.retry)} demo=${JSON.stringify(cam.demo)} overflow=${cam.cardOverflow}`);
      }
      check(!cam.cardOverflow && cam.columnsSeparate, 'The camera window and greeting columns never collide or overflow');
      check(cam.titleInside && cam.titleNotClipped && !cam.greetingOverflow, 'The greeting remains fully readable while the camera window is open');
      check(cam.closeTouch && cam.actionTouch, 'Camera window buttons stay usable touch targets');
      if (cam.demo.bottom > cam.card.bottom - 4 || cam.close.right > cam.card.right + 1) {
        errors.push('camera controls escape the card');
      }
      await page.screenshot({ path: resolve(OUT, `${viewport.name}-camera.png`) });
      await page.locator('#camClose').click();
      await page.waitForFunction(() => !window.__NOEL__.snapshot.cameraOpen);
      assertClean(net);
      if (net.warnings.length) errors.push(`console warnings: ${net.warnings.slice(0, 2).join(' | ')}`);
      if (errors.length) throw new Error(`${viewport.name}: ${errors.join('; ')}`);
      console.log(`  ✓ ${viewport.name}: cover, tree, camera window & fallback all fit cleanly`);
      return { name: viewport.name, error: null };
    } catch (error) {
      console.error(`  ✗ ${viewport.name}: ${error.message}`);
      await page.screenshot({ path: resolve(OUT, `${viewport.name}-FAILED.png`) }).catch(() => {});
      return { name: viewport.name, error };
    } finally {
      await context.close();
    }
  }));
  const failed = outcomes.filter((outcome) => outcome.error);
  if (failed.length) {
    throw new Error(`Responsive layout failures: ${failed.map((outcome) => `${outcome.name}: ${outcome.error.message}`).join(' | ')}`);
  }
} finally {
  if (browser) await browser.close();
  await server.stop();
}
