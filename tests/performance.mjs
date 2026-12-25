import { startServer, launchBrowser, watchPage, openDebug, waitForTree, assertClean, check } from './helpers.mjs';

/*
 * Render budget probe: a high-density phone (DPR 2) and the same phone with
 * Chrome's CPU throttled 4× (a rough stand-in for an older mid-range handset).
 * The handmade scene should remain smooth enough to feel like a title sequence.
 */
const scenarios = [
  { name: '390×844 @2x (retina phone)', dpr: 2, cpu: 1, minFps: 32, scatterMinFps: 24 },
  // A headless software renderer with 4× CPU throttling is deliberately
  // harsher than a current phone. This is a single-digit floor against
  // accidental stalls; the unthrottled retina run above is the real budget.
  { name: '390×844 @1x + 4× CPU slowdown', dpr: 1, cpu: 4, minFps: 8, scatterMinFps: 6 },
];
const measureFrames = (page, windowMs = 3500) => page.evaluate((duration) => new Promise((resolve) => {
  const canvas = [document.querySelector('#skyCanvas'), document.querySelector('#fxCanvas')];
  const app = window.__NOEL__;
  const scene = app.scene;
  const start = performance.now();
  let previous = start;
  let frames = 0;
  let slowFrames = 0;
  let worst = 0;
  let minBloom = Infinity;
  function tick(now) {
    const delta = now - previous;
    previous = now;
    frames += 1;
    minBloom = Math.min(minBloom, app.snapshot.bloom);
    if (delta > 34) slowFrames += 1;
    worst = Math.max(worst, delta);
    if (now - start < duration) {
      requestAnimationFrame(tick);
      return;
    }
    const seconds = (now - start) / 1000;
    resolve({
      seconds,
      frames,
      fps: frames / seconds,
      slowFrames,
      worst,
      bloom: app.snapshot.bloom,
      minBloom,
      dpr: devicePixelRatio,
      canvasPixels: canvas.reduce((sum, item) => sum + item.width * item.height, 0),
      pointCount: scene.tree?.points?.length || 0,
      stardustCount: scene.tree?.stardust?.length || 0,
      renderer: (() => {
        const gl = document.createElement('canvas').getContext('webgl');
        if (!gl) return 'none';
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'masked';
      })(),
      resources: performance.getEntriesByType('resource').reduce((sum, entry) => sum + (entry.transferSize || 0), 0),
      heap: performance.memory ? performance.memory.usedJSHeapSize : null,
    });
  }
  requestAnimationFrame(tick);
}), windowMs);
const server = await startServer();
let browser;
try {
  browser = await launchBrowser();
  for (const scenario of scenarios) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: scenario.dpr,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    const net = watchPage(page, server.url);
    try {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: scenario.cpu });
      await openDebug(page, server.url);
      await page.click('#startBtn');
      await waitForTree(page, 30000);
      await page.waitForTimeout(1700);
      const stats = await measureFrames(page);
      console.log(`  ${scenario.name}: ${stats.fps.toFixed(1)} fps, worst frame ${stats.worst.toFixed(1)} ms, ${stats.slowFrames}/${stats.frames} frames >34ms, ${(stats.canvasPixels / 1e6).toFixed(2)} Mpx canvas, ${(stats.resources / 1024 / 1024).toFixed(1)} MB loaded`);
      check(stats.fps >= scenario.minFps, `Smooth tree animation: ${stats.fps.toFixed(1)} fps ≥ ${scenario.minFps} fps`);
      // Drive the real offline-hand gesture callback until its fist has pushed
      // the tree into the full-screen stardust scatter. Stop the demo clock at
      // that point so the 4× CPU-throttled measurement cannot race the demo's
      // next timed gesture while it measures the extra stardust motes.
      await page.evaluate(() => {
        const gesture = window.__NOEL__.gesture;
        gesture.startDemo();
        cancelAnimationFrame(gesture.raf);
        gesture.raf = 0;
        gesture._emitGesture('fist', { x: 0.5, y: 0.5 }, null);
      });
      await page.waitForFunction(() => window.__NOEL__.snapshot.bloom > 0.86 && window.__NOEL__.snapshot.gestureType === 'fist', null, { timeout: 8000 });
      const scatter = await measureFrames(page, 1500);
      console.log(`  ${scenario.name} — full-screen stardust: ${scatter.fps.toFixed(1)} fps, worst frame ${scatter.worst.toFixed(1)} ms, ${scatter.slowFrames}/${scatter.frames} frames >34ms, bloom ${scatter.minBloom.toFixed(2)}–${scatter.bloom.toFixed(2)}, ${scatter.stardustCount} stardust motes`);
      check(scatter.fps >= scenario.scatterMinFps, `Full-screen stardust keeps moving: ${scatter.fps.toFixed(1)} fps ≥ ${scenario.scatterMinFps} fps`);
      check(scatter.stardustCount >= 1000 && scatter.minBloom > 0.8, 'The scatter performance sample ran with the full stardust cloud active');
      assertClean(net);
    } finally {
      await context.close();
    }
  }
} finally {
  if (browser) await browser.close();
  await server.stop();
}
