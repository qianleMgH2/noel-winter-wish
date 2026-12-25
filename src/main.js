import { clamp, lerp, smoothstep } from './utils.js';
import { TL } from './timeline.js';
import { SceneRenderer } from './scene.js';
import { GirlController } from './girl.js';
import NoelAudio, { JINGLE_BELLS_MIDI } from './audio.js';
import GestureController from './gestures.js';
import { wishConfig } from './config.js';

/* ──────────────────────────────────────────────────────────────────────────
   A Christmas Wish — one continuous, hand-made winter scene.
   Everything is local: fonts, hand tracking model, lights and snow.
   ────────────────────────────────────────────────────────────────────────── */

const $ = (id) => document.getElementById(id);

const stage = $('stage');
const skyCanvas = $('skyCanvas');
const fxCanvas = $('fxCanvas');
const girlLayer = $('girlLayer');
const bellStarLayer = $('bellStarLayer');
const greetingWrap = $('greetingWrap');
const greetingText = $('greetingText');
const greetingSub = $('greetingSub');
const introLine = $('introLine');
const introLineText = $('introLineText');
const hint = $('hint');
const toast = $('toast');
const srLive = $('srLive');

const cover = $('cover');
const startBtn = $('startBtn');
const soundGate = $('soundGate');
const soundBtn = $('soundBtn');

const handBtn = $('handBtn');
const replayBtn = $('replayBtn');
const photoBtn = $('photoBtn');
const cameraCard = $('cameraCard');
const camClose = $('camClose');
const camStatus = $('camStatus');
const camStage = $('camStage');
const camVideo = $('camVideo');
const camOverlay = $('camOverlay');
const camPlaceholder = $('camPlaceholder');
const camPlaceholderLabel = camPlaceholder.querySelector('span');
const camBadge = $('camBadge');
const camBadgeIcon = $('camBadgeIcon');
const camBadgeText = $('camBadgeText');
const camDebug = $('camDebug');
const camDebugBtn = $('camDebugBtn');
const camError = $('camError');
const camErrorTitle = $('camErrorTitle');
const camErrorText = $('camErrorText');
const camRetry = $('camRetry');
const camOfflineDemo = $('camOfflineDemo');
const cameraConsent = $('cameraConsent');
const cameraConsentAllow = $('cameraConsentAllow');
const cameraConsentCancel = $('cameraConsentCancel');

const photoInput = $('photoInput');
const photoModal = $('photoModal');
const photoModalClose = $('photoModalClose');
const photoChooseBtn = $('photoChooseBtn');
const photoRestoreBtn = $('photoRestoreBtn');
const familyPhoto = $('familyPhoto');
const familyPhotoImg = $('familyPhotoImg');

const DEFAULT_HINT = '<span class="hint-key">轻点</span> 敲铃 · <span class="hint-key">拖动</span> 旋转 · 右下角手势控制';

/* ─────────────────────────────  static copy  ───────────────────────────── */

$('coverEyebrow').textContent = wishConfig.eyebrow;
$('coverHeading').textContent = wishConfig.coverTitle;
$('coverChinese').textContent = wishConfig.coverChinese;
$('coverName').textContent = wishConfig.coverName;
$('coverMessage').textContent = wishConfig.coverMessage;
$('startLabel').textContent = wishConfig.startLabel;
$('coverFootnote').textContent = wishConfig.coverFootnote;

const greetingWords = wishConfig.greeting.trim().split(/\s+/);
greetingText.setAttribute('aria-label', wishConfig.greeting);
for (const word of greetingWords) {
  const span = document.createElement('span');
  span.className = 'gw';
  span.textContent = word;
  greetingText.appendChild(span);
}
greetingSub.textContent = wishConfig.greetingSub;

/* ─────────────────────────────  shared state  ──────────────────────────── */

const audio = new NoelAudio();
let scene;
let girl;

const state = {
  mode: 'intro',
  lift: 0,
  skyMix: 0,
  ascendP: 0,
  ascendT: -1,
  starReveal: 0,
  treeReveal: 1,
  bloom: 0,
  viewYaw: 0,
  viewPitch: 0.075,
  bellPulse: 0,
  trailAlpha: 0,
};

let mode = 'cover';
let treeReady = false;
let lastW = 0;
let lastH = 0;
let resizeQueued = false;
let introStart = 0;
let introToken = 0;
let introFlags = new Set();
let captionIndex = 0;
let captionCleared = false;
let lastTrailAt = 0;
let hiddenAt = 0;

const introTimers = new Set();
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

scene = new SceneRenderer(skyCanvas, fxCanvas);
scene.setReducedMotion(reducedMotion);

girl = new GirlController(girlLayer, {
  onFootstep(x, y, side, time) {
    if (mode !== 'intro') return;
    scene.addFootprint(x, y, time, side);
    audio.footstep(0.52);
  },
});

/* ───────────────────────────────  timeline  ────────────────────────────── */

const CAPTIONS = [
  { at: 0.25, text: '嘘……她正悄悄向你走来' },
  { at: 3.82, text: '她弯下腰，捧起一小团今夜的雪' },
  { at: 7.28, text: '看，她轻轻抬起了手——' },
  { at: 8.06, text: '星星正沿着指尖的弧线醒来' },
  { at: 11.5, text: '星屑散作漫天微光' },
  { at: 12.22, text: '现在，把目光交给夜空' },
  { at: 13.65, text: '一束光，正从雪地上缓缓升起' },
];

function after(ms, fn) {
  const token = introToken;
  const id = window.setTimeout(() => {
    introTimers.delete(id);
    if (token === introToken) fn();
  }, ms);
  introTimers.add(id);
}

function clearIntroTimers() {
  for (const id of introTimers) clearTimeout(id);
  introTimers.clear();
}

function once(key) {
  if (introFlags.has(key)) return false;
  introFlags.add(key);
  return true;
}

function setCaption(text, visible = true) {
  introLineText.textContent = text;
  introLine.classList.toggle('show', visible);
}

function resetStoryState() {
  stage.classList.remove('is-scattered');
  scatterUiActive = false;
  Object.assign(state, {
    mode: 'intro',
    lift: 0,
    skyMix: 0,
    ascendP: 0,
    ascendT: -1,
    starReveal: 0,
    treeReveal: 0,
    bloom: 0,
    viewYaw: 0,
    viewPitch: 0.075,
    bellPulse: 0,
    trailAlpha: 0,
  });
}

function initIntro() {
  clearIntroTimers();
  closeCamera({ restoreHint: false });
  hideCameraConsent({ restoreFocus: false });
  cameraConsentGranted = false;
  hint.classList.remove('show');
  clearHintTimer();
  clearTimeout(toastTimer);
  toast.classList.remove('show');
  bellStarLayer.replaceChildren();

  introToken += 1;
  introStart = performance.now() / 1000;
  introFlags = new Set();
  captionIndex = 0;
  captionCleared = false;
  lastTrailAt = 0;

  mode = 'intro';
  treeReady = false;
  stage.dataset.mode = 'intro';
  stage.dataset.gesture = 'none';
  stage.classList.remove('tree-ready', 'camera-open');
  stage.classList.add('cover-leaving');
  cover.setAttribute('aria-hidden', 'true');

  greetingWrap.setAttribute('aria-hidden', 'true');
  greetingText.querySelectorAll('.gw').forEach((word) => word.classList.remove('shown'));
  greetingSub.classList.remove('shown');

  resetOrbit(true);
  bloom = 0;
  bloomTarget = 0;
  gestureType = 'none';
  handModel = { detected: false, point: null, type: 'none' };
  resetStoryState();

  scene.resetStoryFx();
  scene.clearStoryFx();
  girl.reset();
  audio.reset();
  visualNote = 0;
  bellCount = 0;

  setCaption(CAPTIONS[0].text, true);
  audio.playIntroScore();
}

function enterTree(now) {
  if (treeReady || mode !== 'intro') return;
  treeReady = true;
  mode = 'tree';
  stage.dataset.mode = 'tree';

  state.mode = 'tree';
  state.lift = 1;
  state.skyMix = 1;
  state.ascendT = -1;
  state.ascendP = 1;
  state.treeReveal = 1;
  state.starReveal = 1;
  state.trailAlpha = 0;
  state.bloom = 0;

  introLine.classList.remove('show');
  stage.classList.add('tree-ready');
  greetingWrap.setAttribute('aria-hidden', 'false');

  scene.triggerFinale(now / 1000);
  audio.sparkle(28, 1.9, 0.25);
  srLive.textContent = '星光圣诞树已经亮起。轻点屏幕，敲响 Jingle Bells；拖动屏幕，围绕着树转一转。';

  greetingText.querySelectorAll('.gw').forEach((word, index) => {
    after(420 + index * 175, () => word.classList.add('shown'));
  });
  after(980, () => greetingSub.classList.add('shown'));
  after(2450, () => {
    if (treeReady && !cameraOpen) showDefaultHint();
  });
}

/* ───────────────────────────────  intro tick  ──────────────────────────── */

function updateIntro(now) {
  const time = now / 1000;
  const t = time - introStart;

  state.lift = smoothstep(TL.ASCEND_START - 0.2, TL.ASCEND_START + 3.0, t);
  state.skyMix = smoothstep(TL.ASCEND_START + 0.42, TL.TREE_READY - 0.12, t);
  state.ascendP = clamp((t - TL.ASCEND_START) / TL.ASCEND_DURATION, 0, 1);
  state.ascendT = t >= TL.ASCEND_START && t < TL.TREE_READY ? t - TL.ASCEND_START : -1;
  state.treeReveal = smoothstep(TL.ASCEND_START + 1.8, TL.TREE_READY, t);
  state.starReveal = t < TL.ASCEND_START ? 0 : smoothstep(3.05, 4.05, t - TL.ASCEND_START);
  state.trailAlpha =
    t < TL.ARC_DRAW_START || t > TL.TRAIL_FADE_END + 0.02
      ? 0
      : t <= TL.TRAIL_HOLD_END
        ? 1
        : 1 - smoothstep(TL.TRAIL_HOLD_END, TL.TRAIL_FADE_END, t);

  if (!captionCleared) {
    while (captionIndex < CAPTIONS.length && t >= CAPTIONS[captionIndex].at) {
      setCaption(CAPTIONS[captionIndex].text, true);
      captionIndex += 1;
    }
    if (t >= TL.TREE_READY - 0.22) {
      introLine.classList.remove('show');
      captionCleared = true;
    }
  }

  // The little snowball is gathering speed.
  if (t >= TL.RELEASE && once('release')) {
    audio.whoosh(0.48, 0.15);
  }

  if (t >= TL.IMPACT && once('impact')) {
    const target = { x: lastW * 0.5, y: lastH * 0.42 };
    scene.triggerImpact(target.x, target.y, time);
    audio.snowImpact();
  }

  // Every frame her fingertips breathe a little stardust onto the arc.
  if (t >= TL.ARC_DRAW_START && t <= TL.ARC_DRAW_END) {
    const rect = stage.getBoundingClientRect();
    const tip = girl.getWandTip(rect);
    if (tip) {
      scene.addArcPoint(tip.x, tip.y, time);
      const amount = reducedMotion ? 1 : 2;
      for (let i = 0; i < amount && time - lastTrailAt > 0.012; i += 1) {
        const jx = (Math.random() - 0.5) * 15;
        const jy = (Math.random() - 0.5) * 15;
        scene.addTrailParticle(tip.x + jx, tip.y + jy, time);
        lastTrailAt = time;
      }
    }
    if (once('arc-start')) audio.sparkle(12, 1.75, 0.2);
  }

  if (t >= TL.ARC_DRAW_END && once('arc-end')) audio.sparkle(8, 1.25, 0.16);

  if (t >= TL.ASCEND_START && once('ascend')) {
    audio.whoosh(2.7, 0.2);
    audio.sparkle(18, 2.8, 0.21);
  }

  girl.update(t, time, { lift: state.lift });

  if (t >= TL.TREE_READY) enterTree(now);
}

/* ────────────────────────────────  resizing  ───────────────────────────── */

function applyResize() {
  const rect = stage.getBoundingClientRect();
  const w = Math.max(240, Math.round(rect.width));
  const h = Math.max(320, Math.round(rect.height));
  if (w === lastW && h === lastH) return;
  lastW = w;
  lastH = h;

  stage.style.setProperty('--stage-w', `${w}px`);
  const lowPower = (navigator.hardwareConcurrency || 8) <= 4;
  const dpr = Math.min(window.devicePixelRatio || 1, lowPower ? 1.65 : 2.25);
  scene.resize(w, h, dpr);
  girl.resize(w, h);
  greetingWrap.style.top = `${(h * 0.755).toFixed(1)}px`;
}

new ResizeObserver(() => {
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => {
    resizeQueued = false;
    applyResize();
  });
}).observe(stage);
applyResize();
window.addEventListener('resize', applyResize, { passive: true });

/* ────────────────────────────────  orbit view  ─────────────────────────── */

const HOME_PITCH = 0.075;
const orbit = {
  pointing: false,
  pointerId: null,
  lastX: 0,
  lastY: 0,
  lastAt: 0,
  downX: 0,
  downY: 0,
  downAt: 0,
  moved: 0,
  userOrbited: false,
  baseYaw: 0,
  basePitch: HOME_PITCH,
  targetYaw: 0,
  targetPitch: HOME_PITCH,
  yaw: 0,
  pitch: HOME_PITCH,
  velYaw: 0,
  velPitch: 0,
  handActive: false,
  handX: 0.5,
  handY: 0.5,
};

function resetOrbit(immediate = false) {
  Object.assign(orbit, {
    pointing: false,
    pointerId: null,
    moved: 0,
    userOrbited: false,
    baseYaw: 0,
    basePitch: HOME_PITCH,
    targetYaw: 0,
    targetPitch: HOME_PITCH,
    velYaw: 0,
    velPitch: 0,
    handActive: false,
  });
  if (immediate) {
    orbit.yaw = 0;
    orbit.pitch = HOME_PITCH;
  }
  state.viewYaw = immediate ? 0 : orbit.yaw;
  state.viewPitch = immediate ? HOME_PITCH : orbit.pitch;
}

function clampOrbit(yaw, pitch) {
  return [clamp(yaw, -1.24, 1.24), clamp(pitch, -0.4, 0.74)];
}

/**
 * Convert open-palm travel into camera travel. Only a clearly open palm
 * steers: it gathers the tree while moving and pauses camera travel when the
 * pose changes. Using frame-to-frame movement (rather than absolute hand
 * position) means the view stays where you left it, follows smoothly while
 * you swipe, and never snaps back when you relax or lower your hand.
 */
function steerOrbitFromGesture(point) {
  if (!point || gestureType !== 'open' || mode !== 'tree' || orbit.pointing) {
    orbit.handActive = false;
    return;
  }
  if (!orbit.handActive) {
    orbit.handActive = true;
    orbit.handX = point.x;
    orbit.handY = point.y;
    return;
  }
  const dx = point.x - orbit.handX;
  const dy = point.y - orbit.handY;
  orbit.handX = point.x;
  orbit.handY = point.y;
  const travel = Math.abs(dx) + Math.abs(dy);
  if (travel < 0.0012) return;

  // A comfortable horizontal sweep across a quarter of the camera frame
  // turns roughly 60 degrees; vertical travel uses a slightly gentler gain
  // because the pitch range is shorter.
  const [nextYaw, nextPitch] = clampOrbit(
    orbit.targetYaw + dx * 4.8,
    orbit.targetPitch - dy * 3.4,
  );
  orbit.targetYaw = nextYaw;
  orbit.targetPitch = nextPitch;
  orbit.baseYaw = nextYaw;
  orbit.basePitch = nextPitch;
  orbit.velYaw = 0;
  orbit.velPitch = 0;
  if (travel > 0.006) orbit.userOrbited = true;
}

function updateOrbit(dt, time) {
  if (!orbit.pointing) {
    const speed = Math.hypot(orbit.velYaw, orbit.velPitch);
    if (speed > 0.004) {
      const [by, bp] = clampOrbit(orbit.baseYaw + orbit.velYaw * dt, orbit.basePitch + orbit.velPitch * dt);
      orbit.baseYaw = by;
      orbit.basePitch = bp;
      orbit.targetYaw = by;
      orbit.targetPitch = bp;
      const decay = Math.exp(-dt * 3.9);
      orbit.velYaw *= decay;
      orbit.velPitch *= decay;
    } else {
      orbit.velYaw = 0;
      orbit.velPitch = 0;
      if (!orbit.userOrbited) {
        orbit.targetYaw = orbit.baseYaw + Math.sin(time * 0.17) * 0.13;
        orbit.targetPitch = orbit.basePitch + Math.sin(time * 0.115) * 0.018;
      } else {
        orbit.targetYaw = orbit.baseYaw;
        orbit.targetPitch = orbit.basePitch;
      }
    }
  }

  const [ty, tp] = clampOrbit(orbit.targetYaw, orbit.targetPitch);
  orbit.targetYaw = ty;
  orbit.targetPitch = tp;
  const follow = 1 - Math.exp(-dt * 8.5);
  orbit.yaw += (orbit.targetYaw - orbit.yaw) * follow;
  orbit.pitch += (orbit.targetPitch - orbit.pitch) * follow;
  state.viewYaw = orbit.yaw;
  state.viewPitch = orbit.pitch;
}

let bloom = 0;
let bloomTarget = 0;
let scatterUiActive = false;

function updateBloom(dt) {
  if (mode !== 'tree') bloomTarget = 0;
  else if (gestureType === 'fist') bloomTarget = 1;
  else if (gestureType === 'open') bloomTarget = -1;
  else bloomTarget = 0;

  bloom += (bloomTarget - bloom) * (1 - Math.exp(-dt * 5.2));
  if (Math.abs(bloom - bloomTarget) < 0.0008) bloom = bloomTarget;
  state.bloom = bloom;

  // Hysteresis keeps the title/hint fade calm while the tree blooms into
  // full-screen stardust. Gathering returns them as soon as the cloud closes.
  const showStardust = scatterUiActive ? bloom > 0.22 : bloom > 0.34;
  if (showStardust !== scatterUiActive) {
    scatterUiActive = showStardust;
    stage.classList.toggle('is-scattered', scatterUiActive);
  }
}

/* ──────────────────────────────  hints & toast  ────────────────────────── */

let hintTimer = 0;
let toastTimer = 0;

function clearHintTimer() {
  clearTimeout(hintTimer);
  hintTimer = 0;
}

function showDefaultHint() {
  clearHintTimer();
  hint.innerHTML = DEFAULT_HINT;
  hint.classList.add('show');
}

function showTimedHint(text, ms = 1550) {
  if (!treeReady || cameraOpen) return;
  clearHintTimer();
  hint.textContent = text;
  hint.classList.add('show');
  hintTimer = window.setTimeout(() => {
    if (treeReady && !cameraOpen) showDefaultHint();
  }, ms);
}

function showToast(text, ms = 2800) {
  clearTimeout(toastTimer);
  toast.textContent = text;
  toast.classList.add('show');
  toastTimer = window.setTimeout(() => toast.classList.remove('show'), ms);
}

/* ───────────────────────────────  bell notes  ──────────────────────────── */

let visualNote = 0;
let bellCount = 0;

function bellStars(x, y, noteNumber) {
  const count = 5 + (noteNumber % 3 === 0 ? 2 : 0);
  for (let i = 0; i < count; i += 1) {
    const el = document.createElement('span');
    el.className = 'bell-star';
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.color = i % 3 === 0 ? '#fff1c2' : i % 3 === 1 ? '#ffe2a0' : '#bfeeff';
    el.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.9l3.02 6.16 6.79.98-4.91 4.79 1.16 6.76L12 17.32 5.94 20.59l1.16-6.76L2.19 9.04l6.79-.98Z"/></svg>';
    bellStarLayer.appendChild(el);

    const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.9;
    const distance = 26 + Math.random() * 38;
    const dx = Math.cos(angle) * distance;
    const dy = Math.sin(angle) * distance - 14;
    const grow = 0.72 + Math.random() * 0.55;
    const spin = (i % 2 ? 1 : -1) * (30 + Math.random() * 70);
    const animation = el.animate(
      [
        { transform: 'translate(0px, 0px) scale(0.25) rotate(0deg)', opacity: 0 },
        { transform: `translate(${dx * 0.42}px, ${dy * 0.48 - 8}px) scale(${grow}) rotate(${spin * 0.4}deg)`, opacity: 1, offset: 0.32 },
        { transform: `translate(${dx}px, ${dy - 18}px) scale(0.38) rotate(${spin}deg)`, opacity: 0 },
      ],
      { duration: 640 + Math.random() * 250, delay: i * 22, easing: 'cubic-bezier(.16,.76,.32,1)', fill: 'both' },
    );
    animation.finished.then(() => el.remove(), () => el.remove());
  }

  const ring = document.createElement('span');
  ring.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:42px;height:42px;margin:-21px 0 0 -21px;border:1px solid rgba(255,227,166,.88);border-radius:50%;pointer-events:none;`;
  bellStarLayer.appendChild(ring);
  const ringAnim = ring.animate(
    [
      { transform: 'scale(.2)', opacity: 0.86, borderWidth: '2px' },
      { transform: 'scale(2.6)', opacity: 0, borderWidth: '0.5px' },
    ],
    { duration: 760, easing: 'cubic-bezier(.12,.66,.3,1)', fill: 'both' },
  );
  ringAnim.finished.then(() => ring.remove(), () => ring.remove());
}

async function ringAt(clientX, clientY) {
  if (!treeReady || mode !== 'tree') return;
  const rect = stage.getBoundingClientRect();
  const x = clamp(clientX - rect.left, 0, lastW);
  const y = clamp(clientY - rect.top, 10, lastH - 8);

  let result = audio.ding();
  if (!result && !audio.muted) {
    const unlocked = await audio.unlock();
    if (unlocked) {
      if (!treeReady || mode !== 'tree') return;
      visualNote = Math.max(visualNote, 0);
      result = audio.ding();
    }
  }

  let noteNumber;
  if (result) {
    noteNumber = result.noteNumber;
    visualNote = result.noteNumber;
  } else {
    visualNote = (visualNote % JINGLE_BELLS_MIDI.length) + 1;
    noteNumber = visualNote;
  }

  bellCount += 1;
  const time = performance.now() / 1000;
  scene.addBellSpark(x, y, time, 11);
  bellStars(x, y, noteNumber);
  state.bellPulse = 1;

  if (!result && !audio.muted) {
    showToast('铃音没有响起——请检查浏览器的声音或静音设置');
  }

  const total = JINGLE_BELLS_MIDI.length;
  const suffix = audio.muted ? '已静音' : result ? 'Jingle Bells' : '没有声音';
  showTimedHint(`叮 · 第 ${noteNumber} / ${total} 个铃音 · ${suffix}`);
  srLive.textContent = `叮，第 ${noteNumber} 个铃音，共 ${total} 个。`;

  if (bellCount === 1 && !audio.muted) {
    window.setTimeout(() => {
      if (treeReady && !cameraOpen && hint.textContent.includes('第 1 /')) {
        showTimedHint(`继续轻点 · 每个铃音都是一句 Jingle Bells`, 2400);
      }
    }, 1750);
  }
}

/* ─────────────────────────────  pointer input  ─────────────────────────── */

stage.addEventListener('pointerdown', (event) => {
  if (mode !== 'tree') return;
  if (event.target.closest('button, input, .camera-card, .photo-modal, .sound-gate')) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (orbit.pointing) return;

  orbit.pointing = true;
  orbit.pointerId = event.pointerId;
  orbit.lastX = event.clientX;
  orbit.lastY = event.clientY;
  orbit.downX = event.clientX;
  orbit.downY = event.clientY;
  orbit.lastAt = performance.now();
  orbit.downAt = orbit.lastAt;
  orbit.moved = 0;
  orbit.baseYaw = orbit.targetYaw;
  orbit.basePitch = orbit.targetPitch;
  orbit.velYaw = 0;
  orbit.velPitch = 0;
  orbit.handActive = false;
  try {
    stage.setPointerCapture(event.pointerId);
  } catch {
    /* pointer capture is a convenience, not a requirement */
  }
});

stage.addEventListener('pointermove', (event) => {
  if (!orbit.pointing || event.pointerId !== orbit.pointerId) return;
  const now = performance.now();
  const dt = Math.max(0.008, (now - orbit.lastAt) / 1000);
  const dx = event.clientX - orbit.lastX;
  const dy = event.clientY - orbit.lastY;
  orbit.lastX = event.clientX;
  orbit.lastY = event.clientY;
  orbit.lastAt = now;
  orbit.moved += Math.hypot(dx, dy);
  if (orbit.moved > 2) orbit.userOrbited = true;

  const [by, bp] = clampOrbit(orbit.baseYaw + dx * 0.007, orbit.basePitch - dy * 0.0048);
  orbit.baseYaw = by;
  orbit.basePitch = bp;
  orbit.targetYaw = by;
  orbit.targetPitch = bp;
  orbit.velYaw = lerp(orbit.velYaw, (dx * 0.007) / dt, 0.42);
  orbit.velPitch = lerp(orbit.velPitch, (-dy * 0.0048) / dt, 0.42);
});

function releasePointer(event) {
  if (!orbit.pointing || event.pointerId !== orbit.pointerId) return;
  const wasTap =
    event.type === 'pointerup' &&
    orbit.moved < 9 &&
    performance.now() - orbit.downAt < 650;
  orbit.pointing = false;
  orbit.pointerId = null;
  if (wasTap) {
    ringAt(event.clientX, event.clientY);
  }
}

stage.addEventListener('pointerup', releasePointer);
stage.addEventListener('pointercancel', releasePointer);
stage.addEventListener('lostpointercapture', (event) => {
  if (orbit.pointing && orbit.pointerId === event.pointerId) {
    orbit.pointing = false;
    orbit.pointerId = null;
  }
});

/* ─────────────────────────  first tap & sound  ─────────────────────────── */

function markMuted(flag) {
  audio.setMuted(flag);
  document.body.classList.toggle('sound-muted', flag);
  soundBtn.setAttribute('aria-label', flag ? '开启声音' : '关闭声音');
}

let gateShowing = false;

startBtn.addEventListener('click', async () => {
  if (mode !== 'cover' || gateShowing) return;
  startBtn.disabled = true;
  let unlocked = false;
  try {
    unlocked = await audio.unlock();
  } catch {
    unlocked = false;
  }
  startBtn.disabled = false;
  if (mode !== 'cover') return;

  if (!unlocked && audio.supported) {
    gateShowing = true;
    soundGate.hidden = false;
    $('soundGateYes').focus();
    return;
  }
  initIntro();
});

$('soundGateYes').addEventListener('click', async () => {
  gateShowing = false;
  markMuted(false);
  let unlocked = false;
  try {
    unlocked = await audio.unlock();
  } catch {
    unlocked = false;
  }
  soundGate.hidden = true;
  if (!unlocked) {
    markMuted(true);
    showToast('浏览器仍然没有允许声音，已为你安静播放');
  }
  if (mode === 'cover') initIntro();
});

$('soundGateNo').addEventListener('click', () => {
  gateShowing = false;
  markMuted(true);
  soundGate.hidden = true;
  if (mode === 'cover') initIntro();
});

soundBtn.addEventListener('click', async () => {
  if (!audio.supported) {
    showToast('这个浏览器不支持 Web Audio，换用 Chrome、Edge 或 Safari 试试');
    return;
  }
  if (audio.muted) {
    const ok = await audio.unlock();
    if (!ok) {
      showToast('声音还没能打开，请检查手机或浏览器的静音设置');
      return;
    }
    markMuted(false);
    visualNote = audio.clickIndex;
    showToast('声音已开启');
  } else {
    markMuted(true);
    showToast('已静音 · 雪夜仍在继续');
  }
});

/* ───────────────────────────  camera + gestures  ───────────────────────── */

let cameraOpen = false;
let cameraConsentGranted = false;
let cameraConsentReturnFocus = null;
let camStateMessage = '';
let gestureType = 'none';
let handModel = { detected: false, point: null, type: 'none' };

const gesture = new GestureController({
  video: camVideo,
  overlay: camOverlay,
  stage: camStage,
  card: cameraCard,
  placeholder: $('camPlaceholder'),
  placeholderLabel: camPlaceholderLabel,
  onState({ status, message }) {
    camStateMessage = message;
    camStatus.textContent = message;
    cameraCard.dataset.status = status;
    cameraCard.classList.toggle('live', status === 'ready' || status === 'demo' || status === 'loading');
    camStatus.style.color =
      status === 'error' ? '#ffb4ad' : status === 'ready' || status === 'demo' ? '#bff4ff' : '';
  },
  onGesture({ type, icon, label, point, info }) {
    gestureType = type || 'none';
    // Fist = scatter outward; open palm = gather inward while horizontal and
    // vertical palm travel steers the camera. Other poses stay neutral.
    if (point && gestureType === 'open') steerOrbitFromGesture(point);
    else orbit.handActive = false;
    handModel = {
      detected: Boolean(point),
      point: point ? { x: point.x, y: point.y } : null,
      type: gestureType,
      info: info || null,
    };
    stage.dataset.gesture = gestureType;
    camBadge.classList.remove('open', 'fist', 'move');
    if (gestureType === 'open' || gestureType === 'fist' || gestureType === 'move') {
      camBadge.classList.add(gestureType);
    }
    camBadgeIcon.textContent = icon || '✦';
    camBadgeText.textContent = point ? label : '等待你的手势';
    camStatus.textContent = gestureType === 'none' ? camStateMessage : label;
  },
  onError(info) {
    if (!info) {
      camError.hidden = true;
      return;
    }
    camErrorTitle.textContent = info.title || '摄像头暂时没有打开';
    camErrorText.textContent = info.message || '你仍然可以拖动旋转，或体验手势演示。';
    camError.hidden = false;
    camStage.classList.remove('ready', 'demo');
    camRetry.disabled = false;
    gestureType = 'none';
    orbit.handActive = false;
    handModel = { detected: false, point: null, type: 'none' };
    stage.dataset.gesture = 'none';
  },
  onDebug(text) {
    camDebug.textContent = text || '等待手势数据…';
  },
});

function showCameraConsent(trigger = handBtn) {
  if (!treeReady || mode !== 'tree' || cameraOpen || !cameraConsent.hidden) return;
  cameraConsentReturnFocus = trigger || handBtn;
  cameraConsent.hidden = false;
  handBtn.setAttribute('aria-expanded', 'false');
  const card = cameraConsent.querySelector('.consent-card');
  if (card) {
    card.style.animation = 'none';
    void card.offsetWidth;
    card.style.animation = '';
  }
  requestAnimationFrame(() => {
    if (!cameraConsent.hidden) cameraConsentAllow.focus({ preventScroll: true });
  });
}

function hideCameraConsent({ restoreFocus = true } = {}) {
  if (cameraConsent.hidden) return;
  cameraConsent.hidden = true;
  const target = cameraConsentReturnFocus;
  cameraConsentReturnFocus = null;
  if (restoreFocus && target && target.offsetParent !== null) {
    target.focus({ preventScroll: true });
  }
}

function grantCameraConsent() {
  if (cameraConsent.hidden) return;
  cameraConsentGranted = true;
  hideCameraConsent({ restoreFocus: false });
  openCamera();
  if (cameraOpen) camClose.focus({ preventScroll: true });
}

function openCamera() {
  if (!treeReady || mode !== 'tree') return;
  if (!cameraConsentGranted) {
    showCameraConsent();
    return;
  }
  cameraOpen = true;
  stage.classList.add('camera-open');
  cameraCard.setAttribute('aria-hidden', 'false');
  handBtn.setAttribute('aria-expanded', 'true');
  hint.classList.remove('show');
  clearHintTimer();
  camError.hidden = true;
  camDebug.hidden = true;
  camDebugBtn.setAttribute('aria-pressed', 'false');
  camBadgeIcon.textContent = '✦';
  camBadgeText.textContent = '等待你的手势';
  camStatus.style.color = '';
  camOfflineDemo.disabled = false;
  gesture.open();
}

function closeCamera({ restoreHint = true } = {}) {
  if (!cameraOpen) return;
  cameraOpen = false;
  gesture.close();
  stage.classList.remove('camera-open');
  cameraCard.setAttribute('aria-hidden', 'true');
  handBtn.setAttribute('aria-expanded', 'false');
  camError.hidden = true;
  camDebug.hidden = true;
  camDebugBtn.setAttribute('aria-pressed', 'false');
  camRetry.disabled = false;
  gestureType = 'none';
  handModel = { detected: false, point: null, type: 'none' };
  stage.dataset.gesture = 'none';
  if (restoreHint && treeReady && mode === 'tree') showDefaultHint();
}

handBtn.addEventListener('click', () => {
  if (cameraOpen) closeCamera();
  else if (!cameraConsent.hidden) return;
  else if (cameraConsentGranted) openCamera();
  else showCameraConsent(handBtn);
});

cameraConsentAllow.addEventListener('click', grantCameraConsent);

cameraConsentCancel.addEventListener('click', () => hideCameraConsent());

cameraConsent.addEventListener('pointerdown', (event) => {
  if (event.target === cameraConsent) hideCameraConsent();
});

camClose.addEventListener('click', () => {
  closeCamera();
  if (handBtn.offsetParent !== null) handBtn.focus({ preventScroll: true });
});

camRetry.addEventListener('click', async () => {
  if (!cameraOpen || camRetry.disabled) return;
  camRetry.disabled = true;
  camError.hidden = true;
  const result = await gesture.open();
  camRetry.disabled = false;
  if (!cameraOpen) return;
  if (result && result.ok) camError.hidden = true;
});

camOfflineDemo.addEventListener('click', () => {
  if (!cameraOpen) return;
  camError.hidden = true;
  camRetry.disabled = false;
  gesture.startDemo();
  // The camera card's own placeholder and footer already explain the three
  // actions, so no floating toast is needed here (it would cover the greeting).
});

camDebugBtn.addEventListener('click', () => {
  const open = camDebug.hidden;
  camDebug.hidden = !open;
  camDebugBtn.setAttribute('aria-pressed', String(open));
  camDebugBtn.textContent = open ? '收起 DEBUG' : 'DEBUG';
  camBadgeText.classList.toggle('debug-on', open);
});

cameraCard.addEventListener('contextmenu', (event) => event.preventDefault());

/* ──────────────────────────────  optional photo  ───────────────────────── */

let photoURL = null;

function openPhotoModal() {
  if (!treeReady || mode !== 'tree') return;
  photoModal.hidden = false;
  photoChooseBtn.focus({ preventScroll: true });
}

function closePhotoModal(restoreFocus = true) {
  if (photoModal.hidden) return;
  photoModal.hidden = true;
  if (restoreFocus) photoBtn.focus({ preventScroll: true });
}

photoBtn.addEventListener('click', openPhotoModal);
photoModalClose.addEventListener('click', () => {
  closePhotoModal();
  photoBtn.focus({ preventScroll: true });
});
photoModal.addEventListener('click', (event) => {
  if (event.target === photoModal) closePhotoModal();
});
photoChooseBtn.addEventListener('click', () => photoInput.click());

photoInput.addEventListener('change', () => {
  const file = photoInput.files && photoInput.files[0];
  photoInput.value = '';
  if (!file) return;
  const looksLikeImage = (file.type && file.type.startsWith('image/')) || /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name);
  if (!looksLikeImage) {
    showToast('请选择一张合照图片（JPG / PNG / WebP）');
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    showToast('这张照片有点大，请选一张 15MB 以内的合照');
    return;
  }

  const objectURL = URL.createObjectURL(file);
  const preview = new Image();
  preview.onload = () => {
    if (photoURL) URL.revokeObjectURL(photoURL);
    photoURL = objectURL;
    familyPhotoImg.src = objectURL;
    stage.classList.add('has-photo');
    familyPhoto.setAttribute('aria-hidden', 'false');
    closePhotoModal(false);
    showToast('合照已经放进这片星光里了');
    photoBtn.focus({ preventScroll: true });
  };
  preview.onerror = () => {
    URL.revokeObjectURL(objectURL);
    showToast('这张图片没能打开，换一张 JPG 或 PNG 试试');
  };
  preview.src = objectURL;
});

photoRestoreBtn.addEventListener('click', () => {
  if (photoURL) URL.revokeObjectURL(photoURL);
  photoURL = null;
  familyPhotoImg.removeAttribute('src');
  stage.classList.remove('has-photo');
  familyPhoto.setAttribute('aria-hidden', 'true');
  showToast('已恢复默认的星光');
  closePhotoModal(false);
  photoBtn.focus({ preventScroll: true });
});

/* ─────────────────────────────────  replay  ───────────────────────────── */

replayBtn.addEventListener('click', () => {
  if (mode === 'cover') return;
  initIntro();
});

/* ────────────────────────────────  keyboard  ───────────────────────────── */

document.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' && !cameraConsent.hidden) {
    const focusable = [...cameraConsent.querySelectorAll('button:not([disabled])')];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!cameraConsent.contains(document.activeElement)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
    return;
  }
  if (event.key !== 'Escape') return;
  if (!photoModal.hidden) {
    closePhotoModal();
    photoBtn.focus({ preventScroll: true });
    return;
  }
  if (!soundGate.hidden) {
    gateShowing = false;
    soundGate.hidden = true;
    startBtn.disabled = false;
    startBtn.focus({ preventScroll: true });
    return;
  }
  if (!cameraConsent.hidden) {
    hideCameraConsent();
    return;
  }
  if (cameraOpen) {
    closeCamera();
    handBtn.focus({ preventScroll: true });
  }
});

/* ────────────────────────  pause the intro in a hidden tab  ────────────── */

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    hiddenAt = performance.now();
  } else if (hiddenAt) {
    if (mode === 'intro') introStart += (performance.now() - hiddenAt) / 1000;
    hiddenAt = 0;
  }
});

/* ───────────────────────────────  main loop  ───────────────────────────── */

let lastFrame = performance.now();

function frame(now) {
  window.requestAnimationFrame(frame);
  const dt = clamp((now - lastFrame) / 1000, 0, 0.05);
  lastFrame = now;
  const time = now / 1000;

  if (mode === 'cover') return;

  if (mode === 'intro') updateIntro(now);

  if (mode === 'intro' || mode === 'tree') {
    updateOrbit(dt, time);
    updateBloom(dt);
    state.bellPulse *= Math.exp(-dt * 5.8);
    scene.render(time, dt, state);
  }
}

window.requestAnimationFrame(frame);

/* A tiny diagnostics surface, only when opened with ?debug=1.
   It keeps production uncluttered and makes browser-based checks honest. */
if (new URLSearchParams(window.location.search).has('debug')) {
  window.__NOEL__ = {
    get snapshot() {
      return {
        mode,
        treeReady,
        cameraOpen,
        cameraConsentOpen: !cameraConsent.hidden,
        cameraConsentGranted,
        gestureType,
        bloom,
        bloomTarget,
        yaw: orbit.yaw,
        pitch: orbit.pitch,
        targetYaw: orbit.targetYaw,
        targetPitch: orbit.targetPitch,
        gestureAnchor: orbit.handActive,
        gesturePoint: handModel.point ? { x: Number(handModel.point.x.toFixed(3)), y: Number(handModel.point.y.toFixed(3)) } : null,
        userOrbited: orbit.userOrbited,
        clickIndex: audio.clickIndex,
        totalDings: audio.totalDings,
        muted: audio.muted,
        bellCount,
        visualNote,
        introT: mode === 'intro' ? performance.now() / 1000 - introStart : -1,
        aspect: lastW / lastH,
        photo: Boolean(photoURL),
        ascendT: state.ascendT,
        ascendP: state.ascendP,
        treeReveal: state.treeReveal,
        starReveal: state.starReveal,
        trailAlpha: state.trailAlpha,
        trailParticles: scene.trail.length,
        arcPoints: scene.arcPoints.length,
        impactParticles: scene.impact.length,
        impactAge: scene.impactFlash
          ? performance.now() / 1000 - scene.impactFlash.start
          : -1,
        treePoints: scene.tree?.points?.length ?? 0,
      };
    },
    audio,
    scene,
    girl,
    gesture,
    resetView() {
      orbit.velYaw = 0;
      orbit.velPitch = 0;
      orbit.userOrbited = false;
      orbit.handActive = false;
      resetOrbit(true);
    },
  };
}
