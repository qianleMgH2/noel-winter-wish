import {
  TAU,
  clamp,
  lerp,
  smoothstep,
  easeInOutCubic,
  easeOutBack,
  mulberry32,
  randomRange,
} from './utils.js';
import { WINTER_SCROLL } from './timeline.js';

const SPRITE_COLORS = {
  white: [255, 255, 255],
  ice: [188, 224, 255],
  cyan: [103, 224, 255],
  sky: [140, 203, 255],
  deep: [66, 143, 255],
  gold: [255, 202, 92],
  goldLight: [255, 235, 180],
  amber: [255, 164, 61],
};

const POINT_COLOR_NAMES = ['white', 'cyan', 'ice', 'deep'];

function drawStarFour(ctx, x, y, radius, rotation) {
  ctx.beginPath();
  const waist = radius * 0.22;
  for (let i = 0; i < 8; i += 1) {
    const angle = rotation + (i * Math.PI) / 4;
    const r = i % 2 === 0 ? radius : waist;
    const px = x + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawFivePointStar(ctx, x, y, outer, inner, rotation = 0) {
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const angle = rotation - Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outer : inner;
    const px = x + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawPine(g, x, baseY, height, color, seed, lightCount = 0) {
  const random = mulberry32(seed);
  g.save();
  g.fillStyle = '#06111d';
  g.fillRect(x - height * 0.035, baseY - height * 0.24, height * 0.07, height * 0.25);
  g.fillStyle = color;
  const tiers = 5;
  for (let tier = 0; tier < tiers; tier += 1) {
    const top = baseY - height + tier * height * 0.132;
    const bottom = top + height * 0.34;
    const half = height * (0.065 + tier * 0.049) * (0.95 + random() * 0.08);
    g.beginPath();
    g.moveTo(x, top);
    g.quadraticCurveTo(x + half * 0.28, top + height * 0.15, x + half, bottom);
    g.quadraticCurveTo(x, bottom - height * 0.042, x - half, bottom);
    g.quadraticCurveTo(x - half * 0.24, top + height * 0.14, x, top);
    g.closePath();
    g.fill();

    // A thin rim of snow on the windward branch tips.
    g.beginPath();
    g.moveTo(x, top + height * 0.011);
    g.quadraticCurveTo(x - half * 0.3, top + height * 0.15, x - half * 0.94, bottom - height * 0.018);
    g.strokeStyle = 'rgba(188, 223, 250, 0.16)';
    g.lineWidth = Math.max(1, height * 0.006);
    g.stroke();
  }
  g.restore();

  if (lightCount > 0) {
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < lightCount; i += 1) {
      const t = random();
      const y = baseY - height * (0.12 + t * 0.78);
      const spread = height * (0.06 + (1 - t) * 0.2);
      const lx = x + (random() * 2 - 1) * spread;
      const radius = height * (0.008 + random() * 0.013);
      const halo = radius * (4.2 + random() * 3);
      const grad = g.createRadialGradient(lx, y, 0, lx, y, halo);
      grad.addColorStop(0, 'rgba(255, 232, 172, 0.95)');
      grad.addColorStop(0.18, 'rgba(255, 196, 100, 0.58)');
      grad.addColorStop(0.52, 'rgba(255, 163, 68, 0.14)');
      grad.addColorStop(1, 'rgba(255, 163, 68, 0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(lx, y, halo, 0, TAU);
      g.fill();
      g.fillStyle = 'rgba(255, 246, 220, 0.92)';
      g.beginPath();
      g.arc(lx, y, radius * 0.42, 0, TAU);
      g.fill();
    }
    g.restore();
  }
}

/**
 * Canvas art director for the whole experience:
 *  - two cached painted backdrops (snowy night → weightless starfield)
 *  - a 1,680-point three-dimensional tree with an orbital ice ribbon
 *  - every particle transition between the little girl's snow and the tree
 *  - foreground snow, star trail, impact snow and bell sparkles
 */
export class SceneRenderer {
  constructor(skyCanvas, fxCanvas) {
    this.sky = skyCanvas;
    this.fx = fxCanvas;
    this.sctx = skyCanvas.getContext('2d');
    this.fctx = fxCanvas.getContext('2d');
    this.w = 0;
    this.h = 0;
    this.dpr = 1;
    this.layout = null;
    this.sprites = {};
    this.introBackdrop = null;
    this.cosmicBackdrop = null;
    this.snowBack = [];
    this.snowFront = [];
    this.footprints = [];
    this.impact = [];
    this.impactFlash = null;
    this.trail = [];
    this.arcPoints = [];
    this.sparks = [];
    this.brightStars = [];
    this.reducedMotion = false;
    this.tree = { points: [], dust: [], ribbon: [] };
    this.lastCounts = {};
  }

  setReducedMotion(reduced) {
    this.reducedMotion = Boolean(reduced);
  }

  resize(w, h, dpr) {
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    for (const canvas of [this.sky, this.fx]) {
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
    }
    this.sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.fctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const treeHeight = Math.min(h * 0.535, w * 1.16);
    this.layout = {
      w,
      h,
      cx: w * 0.5,
      cy: h * 0.438,
      treeHeight,
      treeScale: treeHeight / 2.1,
      groundY: h * 0.89,
      greetingTop: h * 0.755,
    };

    this.buildSprites();
    this.buildTree();
    this.buildSnow();
    this.buildBackdrops();
  }

  makeSprite(rgb) {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(size * this.dpr);
    canvas.height = Math.round(size * this.dpr);
    const g = canvas.getContext('2d');
    g.scale(this.dpr, this.dpr);
    const [r, gg, b] = rgb;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 31.5);
    grad.addColorStop(0, `rgba(255,255,255,1)`);
    grad.addColorStop(0.085, `rgba(${r},${gg},${b},1)`);
    grad.addColorStop(0.21, `rgba(${r},${gg},${b},0.58)`);
    grad.addColorStop(0.46, `rgba(${r},${gg},${b},0.14)`);
    grad.addColorStop(1, `rgba(${r},${gg},${b},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return canvas;
  }

  buildSprites() {
    for (const [name, rgb] of Object.entries(SPRITE_COLORS)) {
      this.sprites[name] = this.makeSprite(rgb);
    }
  }

  buildTree() {
    const random = mulberry32(0x5a0f2026);
    const points = [];
    const count = this.reducedMotion ? 1250 : 1680;

    for (let i = 0; i < count; i += 1) {
      const v = Math.pow(random(), 0.82); // 0 = star crown, 1 = bottom skirt
      const scallop = 0.945 + 0.055 * Math.sin(v * 7.2 * TAU) + 0.018 * Math.sin(v * 59);
      const coneRadius = 0.845 * Math.pow(v, 0.96) * scallop;
      const radial = Math.pow(random(), 0.36);
      const radius = coneRadius * radial;
      const angle = random() * TAU;
      const outer = radial > 0.74;

      let colorPick = random();
      let color;
      if (outer) color = colorPick < 0.5 ? 'white' : colorPick < 0.86 ? 'cyan' : 'ice';
      else color = colorPick < 0.16 ? 'white' : colorPick < 0.48 ? 'cyan' : colorPick < 0.83 ? 'ice' : 'deep';

      points.push({
        v,
        x: radius * Math.cos(angle),
        y: -1.05 + 2.1 * v + (random() - 0.5) * 0.03,
        z: radius * Math.sin(angle),
        color,
        size: lerp(0.9, 2.35, Math.pow(random(), 1.5)) * (outer ? 1.12 : 0.84) + v * 0.12,
        alpha: lerp(0.36, 0.96, radial) * (0.82 + 0.18 * random()),
        spread: 0.45 + random() * 0.95,
        phase: random() * TAU,
        twinkle: 0.75 + random() * 2.5,
        jx: (random() - 0.5) * 0.17,
        jy: (random() - 0.5) * 0.075,
        jz: (random() - 0.5) * 0.17,
        delay: random(),
      });
    }

    const dust = [];
    for (let i = 0; i < (this.reducedMotion ? 100 : 170); i += 1) {
      const angle = random() * TAU;
      const radius = 0.35 + random() * 0.95;
      dust.push({
        x: Math.cos(angle) * radius,
        y: -1.15 + random() * 2.35,
        z: Math.sin(angle) * radius,
        color: random() < 0.55 ? 'ice' : random() < 0.75 ? 'cyan' : 'white',
        size: 0.6 + random() * 1.25,
        alpha: 0.16 + random() * 0.5,
        phase: random() * TAU,
        twinkle: 0.7 + random() * 2.2,
        drift: 0.025 + random() * 0.055,
      });
    }

    const ribbon = [];
    const samples = 300;
    for (let i = 0; i < samples; i += 1) {
      const s = i / (samples - 1);
      const theta = 1.4 + s * TAU * 3.05;
      const radius = 0.07 + 0.925 * Math.pow(s, 1.02);
      ribbon.push({
        x: radius * Math.cos(theta),
        y: -1.045 + 2.09 * s,
        z: radius * Math.sin(theta),
        s,
      });
    }

    // Fist-scatter only. These motes share the tree's volume invisibly at
    // rest, then wake up as the canopy opens into a full-screen cloud of
    // stardust. Keeping them in world space lets every mote swirl with the
    // same camera orbit instead of looking like a flat screen-space overlay.
    const stardust = [];
    const shedCount = this.reducedMotion ? 650 : 1800;
    for (let i = 0; i < shedCount; i += 1) {
      const v = Math.pow(random(), 0.93);
      const scallop = 0.945 + 0.055 * Math.sin(v * 7.2 * TAU) + 0.018 * Math.sin(v * 59);
      const coneRadius = 0.86 * Math.pow(v, 0.96) * scallop;
      const radial = Math.pow(random(), 0.5);
      const radius = coneRadius * radial;
      const angle = random() * TAU;
      const outer = radial > 0.78;
      const colorPick = random();
      const color = colorPick < 0.44 ? 'white' : colorPick < 0.8 ? 'cyan' : colorPick < 0.94 ? 'ice' : 'deep';
      stardust.push({
        x: radius * Math.cos(angle),
        y: -1.05 + 2.1 * v + (random() - 0.5) * 0.05,
        z: radius * Math.sin(angle),
        color,
        size: lerp(0.34, 1.14, Math.pow(random(), 1.32)) * (outer ? 1.12 : 0.94) + v * 0.04,
        alpha: lerp(0.5, 0.98, radial) * (0.8 + 0.2 * random()),
        spread: 0.48 + random() * 0.92,
        phase: random() * TAU,
        twinkle: 0.9 + random() * 3.1,
      });
    }
    this.tree = { points, dust, ribbon, stardust };
  }

  buildSnow() {
    const random = mulberry32(0xc0ffee);
    const area = this.w * this.h;
    const backCount = this.reducedMotion ? 75 : clamp(Math.round(area / 2700), 90, 210);
    const frontCount = this.reducedMotion ? 12 : clamp(Math.round(area / 9000), 14, 32);
    this.snowBack = Array.from({ length: backCount }, () => this.makeSnow(random, false, true));
    this.snowFront = Array.from({ length: frontCount }, () => this.makeSnow(random, true, true));
  }

  makeSnow(random, front, initial = false) {
    const scale = clamp(this.h / 844, 0.72, 1.35);
    const radius = front
      ? randomRange(random, 1.5, 3.5) * scale
      : randomRange(random, 0.75, 2.15) * scale;
    return {
      x: random() * this.w,
      y: initial ? random() * this.h : -12 - random() * 50,
      r: radius,
      vy: (front ? randomRange(random, 48, 100) : randomRange(random, 24, 68)) * scale,
      amp: randomRange(random, 14, front ? 44 : 31) * scale,
      sway: randomRange(random, 0.35, 1.2),
      phase: random() * TAU,
      wind: randomRange(random, -7, 12) * scale,
      alpha: front ? randomRange(random, 0.25, 0.6) : randomRange(random, 0.28, 0.92),
      color: random() < 0.74 ? 'white' : 'ice',
      layer: front ? 'front' : 'back',
    };
  }

  buildBackdrops() {
    this.introBackdrop = this.buildIntroBackdrop();
    this.cosmicBackdrop = this.buildCosmicBackdrop();
  }

  buildIntroBackdrop() {
    const { w, h, groundY } = this.layout;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * this.dpr);
    canvas.height = Math.round(h * this.dpr);
    const g = canvas.getContext('2d');
    g.scale(this.dpr, this.dpr);
    const random = mulberry32(0x123456);

    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#02040c');
    sky.addColorStop(0.34, '#04101e');
    sky.addColorStop(0.64, '#0a2237');
    sky.addColorStop(0.86, '#16384d');
    sky.addColorStop(1, '#1b3042');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);

    // Quiet winter stars in the top of the painting.
    for (let i = 0; i < 150; i += 1) {
      const x = random() * w;
      const y = random() * h * 0.68;
      const r = 0.3 + Math.pow(random(), 2) * 1.15;
      g.fillStyle = `rgba(218,236,255,${0.12 + random() * 0.62})`;
      g.beginPath();
      g.arc(x, y, r, 0, TAU);
      g.fill();
    }

    // A cold moon-halo, tucked behind the branches on the right.
    const moon = g.createRadialGradient(w * 0.82, h * 0.19, 0, w * 0.82, h * 0.19, w * 0.48);
    moon.addColorStop(0, 'rgba(191,226,255,0.22)');
    moon.addColorStop(0.24, 'rgba(122,182,228,0.11)');
    moon.addColorStop(1, 'rgba(30,80,120,0)');
    g.fillStyle = moon;
    g.fillRect(0, 0, w, h * 0.8);
    g.fillStyle = 'rgba(221,240,255,0.74)';
    g.beginPath();
    g.arc(w * 0.82, h * 0.19, Math.min(w * 0.04, 17), 0, TAU);
    g.fill();

    // Distant snowy ridge.
    g.fillStyle = '#081a2b';
    g.beginPath();
    g.moveTo(0, h * 0.77);
    g.bezierCurveTo(w * 0.2, h * 0.7, w * 0.34, h * 0.79, w * 0.54, h * 0.75);
    g.bezierCurveTo(w * 0.72, h * 0.7, w * 0.85, h * 0.78, w, h * 0.73);
    g.lineTo(w, groundY + 30);
    g.lineTo(0, groundY + 30);
    g.closePath();
    g.fill();

    // A small pine wood: darker at the sides, mistier toward the horizon.
    drawPine(g, -w * 0.035, groundY + 6, h * 0.5, '#04101c', 301, 15);
    drawPine(g, w * 0.15, groundY + 2, h * 0.335, '#071a2b', 302, 10);
    drawPine(g, w * 0.93, groundY + 3, h * 0.43, '#051320', 303, 14);
    drawPine(g, w * 0.79, groundY, h * 0.27, '#071c2d', 304, 7);
    drawPine(g, w * 0.985, groundY + 9, h * 0.29, '#061522', 305, 7);

    // Low mist over the clearing behind the girl.
    const mist = g.createLinearGradient(0, h * 0.7, 0, groundY + 18);
    mist.addColorStop(0, 'rgba(111,169,205,0)');
    mist.addColorStop(0.72, 'rgba(105,161,198,0.09)');
    mist.addColorStop(1, 'rgba(164,204,229,0.18)');
    g.fillStyle = mist;
    g.fillRect(0, h * 0.67, w, groundY - h * 0.67 + 30);

    // A proper, pillowy snow bank: about 2 cm deep on a 16 cm-tall phone.
    g.beginPath();
    g.moveTo(0, groundY + 3);
    g.bezierCurveTo(w * 0.14, groundY - 15, w * 0.3, groundY + 13, w * 0.47, groundY + 1);
    g.bezierCurveTo(w * 0.64, groundY - 12, w * 0.79, groundY + 9, w, groundY - 6);
    g.lineTo(w, h + 4);
    g.lineTo(0, h + 4);
    g.closePath();
    const snow = g.createLinearGradient(0, groundY - 12, 0, h);
    snow.addColorStop(0, '#f6fbff');
    snow.addColorStop(0.16, '#e6f2fb');
    snow.addColorStop(0.47, '#bfd6e9');
    snow.addColorStop(0.78, '#8cabc5');
    snow.addColorStop(1, '#6185a5');
    g.fillStyle = snow;
    g.fill();

    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(-5, groundY + 4);
    g.bezierCurveTo(w * 0.15, groundY - 14, w * 0.31, groundY + 12, w * 0.47, groundY);
    g.bezierCurveTo(w * 0.64, groundY - 12, w * 0.8, groundY + 8, w + 5, groundY - 6);
    g.strokeStyle = 'rgba(255,255,255,0.82)';
    g.lineWidth = 4.5;
    g.stroke();
    g.beginPath();
    g.moveTo(w * 0.02, groundY + 14);
    g.bezierCurveTo(w * 0.22, groundY + 2, w * 0.38, groundY + 23, w * 0.56, groundY + 13);
    g.bezierCurveTo(w * 0.72, groundY + 2, w * 0.87, groundY + 19, w, groundY + 9);
    g.strokeStyle = 'rgba(126,165,198,0.28)';
    g.lineWidth = 2.4;
    g.stroke();

    // Soft drifts and the tiny crystals that catch the moon.
    for (let i = 0; i < 15; i += 1) {
      const dx = random() * w;
      const dy = groundY + 24 + random() * (h - groundY - 30);
      g.beginPath();
      g.ellipse(dx, dy, 18 + random() * 50, 2 + random() * 5, -0.12, Math.PI * 1.03, Math.PI * 1.92);
      g.strokeStyle = 'rgba(255,255,255,0.22)';
      g.lineWidth = 1.5;
      g.stroke();
    }
    for (let i = 0; i < 110; i += 1) {
      const dx = random() * w;
      const dy = groundY + 10 + random() * (h - groundY - 14);
      const r = 0.45 + random() * 1.25;
      g.fillStyle = `rgba(255,255,255,${0.2 + random() * 0.58})`;
      g.beginPath();
      g.arc(dx, dy, r, 0, TAU);
      g.fill();
    }
    return canvas;
  }

  buildCosmicBackdrop() {
    const { w, h, cx, cy, treeHeight } = this.layout;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * this.dpr);
    canvas.height = Math.round(h * this.dpr);
    const g = canvas.getContext('2d');
    g.scale(this.dpr, this.dpr);
    const random = mulberry32(0x0f1e2d);

    g.fillStyle = '#01030a';
    g.fillRect(0, 0, w, h);
    const depth = g.createLinearGradient(0, 0, 0, h);
    depth.addColorStop(0, 'rgba(3,7,20,0.86)');
    depth.addColorStop(0.5, 'rgba(2,8,21,0.48)');
    depth.addColorStop(1, 'rgba(1,3,9,0.95)');
    g.fillStyle = depth;
    g.fillRect(0, 0, w, h);

    // Two soft nebula washes. They give the black background a sense of depth.
    let neb = g.createRadialGradient(w * 0.12, h * 0.18, 0, w * 0.12, h * 0.18, w * 0.75);
    neb.addColorStop(0, 'rgba(19,104,143,0.22)');
    neb.addColorStop(0.45, 'rgba(9,49,84,0.1)');
    neb.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = neb;
    g.fillRect(0, 0, w, h);

    neb = g.createRadialGradient(w * 0.9, h * 0.64, 0, w * 0.9, h * 0.64, w * 0.8);
    neb.addColorStop(0, 'rgba(33,63,141,0.16)');
    neb.addColorStop(0.55, 'rgba(14,37,86,0.07)');
    neb.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = neb;
    g.fillRect(0, 0, w, h);

    // Cold aura just behind the star tree.
    g.save();
    g.translate(cx, cy);
    g.scale(1, 1.14);
    neb = g.createRadialGradient(0, 0, 0, 0, 0, treeHeight * 0.76);
    neb.addColorStop(0, 'rgba(46,146,202,0.25)');
    neb.addColorStop(0.36, 'rgba(24,97,146,0.12)');
    neb.addColorStop(0.72, 'rgba(11,43,76,0.045)');
    neb.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = neb;
    g.beginPath();
    g.arc(0, 0, treeHeight * 0.76, 0, TAU);
    g.fill();
    g.restore();

    // A faint diagonal river of faraway stardust.
    for (let i = 0; i < 220; i += 1) {
      const t = random();
      const x = w * (t * 1.15 - 0.05) + (random() - 0.5) * w * 0.24;
      const y = h * (0.06 + t * 0.62) + (random() - 0.5) * h * 0.24;
      const r = 0.25 + Math.pow(random(), 2) * 0.9;
      g.fillStyle = `rgba(167,216,255,${0.05 + random() * 0.24})`;
      g.beginPath();
      g.arc(x, y, r, 0, TAU);
      g.fill();
    }

    // The brighter fixed stars.
    for (let i = 0; i < 105; i += 1) {
      const x = random() * w;
      const y = random() * h;
      const r = 0.55 + Math.pow(random(), 2.3) * 1.75;
      const a = 0.26 + random() * 0.58;
      g.fillStyle = `rgba(${random() < 0.2 ? 164 : 235},${random() < 0.5 ? 224 : 238},255,${a})`;
      g.beginPath();
      g.arc(x, y, r, 0, TAU);
      g.fill();
      if (r > 1.55) {
        g.strokeStyle = `rgba(191,233,255,${a * 0.35})`;
        g.lineWidth = 0.65;
        g.beginPath();
        g.moveTo(x - r * 3.5, y);
        g.lineTo(x + r * 3.5, y);
        g.moveTo(x, y - r * 3.5);
        g.lineTo(x, y + r * 3.5);
        g.stroke();
      }
    }

    this.brightStars = [];
    for (let i = 0; i < 26; i += 1) {
      this.brightStars.push({
        x: random() * w,
        y: random() * h,
        size: 1.5 + random() * 3.2,
        phase: random() * TAU,
        speed: 0.5 + random() * 1.3,
        color: random() < 0.45 ? 'icyWhite' : 'white',
      });
    }
    this.brightStars.push(
      ...Array.from({ length: 14 }, () => ({
        x: random() * w,
        y: random() * h,
        size: 1.2 + random() * 2.2,
        phase: random() * TAU,
        speed: 0.6 + random() * 1.1,
        color: 'goldLight',
      })),
    );
    return canvas;
  }

  resetStoryFx() {
    this.footprints = [];
    this.impact = [];
    this.impactFlash = null;
    this.trail = [];
    this.arcPoints = [];
    this.sparks = [];
  }

  clearStoryFx() {
    this.footprints = [];
    this.trail = [];
    this.arcPoints = [];
    this.impact = [];
    this.impactFlash = null;
    this.sparks = [];
  }

  addFootprint(x, y, born, side = 1) {
    this.footprints.push({ x, y, born, side, drift: (Math.random() - 0.5) * 3 });
    if (this.footprints.length > 50) this.footprints.shift();
  }

  addTrailParticle(x, y, created) {
    const isStar = Math.random() < 0.34;
    const angle = Math.random() * TAU;
    const speed = 2 + Math.random() * 18;
    this.trail.push({
      x: x + (Math.random() - 0.5) * 8,
      y: y + (Math.random() - 0.5) * 8,
      created,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 4,
      ay: 1.6 + Math.random() * 2.8,
      size: isStar ? 2.8 + Math.random() * 4.8 : 0.75 + Math.random() * 1.7,
      kind: isStar ? 'star' : 'dot',
      color: Math.random() < 0.77 ? 'goldLight' : 'cyan',
      rotation: Math.random() * TAU,
      spin: (Math.random() - 0.5) * 2.3,
      twinkle: 5 + Math.random() * 6.5,
      phase: Math.random() * TAU,
      drift: 2 + Math.random() * 6,
    });
    if (this.trail.length > 650) this.trail.shift();
  }

  addArcPoint(x, y, created) {
    const previous = this.arcPoints[this.arcPoints.length - 1];
    if (previous) {
      const dx = x - previous.x;
      const dy = y - previous.y;
      if (dx * dx + dy * dy < 8) return;
    }
    this.arcPoints.push({ x, y, created });
    if (this.arcPoints.length > 180) this.arcPoints.shift();
  }

  triggerImpact(x, y, time) {
    this.impactFlash = { x, y, start: time, duration: 0.65 };
    const burstCount = this.reducedMotion ? 95 : 230;
    const { w, h } = this.layout;
    for (let i = 0; i < burstCount; i += 1) {
      const angle = Math.random() * TAU;
      const speed = 100 + Math.pow(Math.random(), 0.72) * 470;
      const size = 1.1 + Math.pow(Math.random(), 2.1) * 5.4;
      this.impact.push({
        x: x + (Math.random() - 0.5) * 16,
        y: y + (Math.random() - 0.5) * 16,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed * 0.7 + 70,
        gravity: 460 + Math.random() * 150,
        size,
        life: 0.95 + Math.random() * 1.65,
        delay: Math.random() * 0.04,
        born: time,
        alpha: 0.52 + Math.random() * 0.42,
        kind: 'burst',
      });
    }

    // Heavy snow that tumbles down from the whole top edge after the hit.
    const curtainCount = this.reducedMotion ? 44 : 112;
    for (let i = 0; i < curtainCount; i += 1) {
      this.impact.push({
        x: Math.random() * w,
        y: -20 - Math.random() * h * 0.3,
        vx: (Math.random() - 0.5) * 26,
        vy: 120 + Math.random() * 260,
        gravity: 24 + Math.random() * 42,
        size: 1.1 + Math.pow(Math.random(), 1.6) * 2.5,
        life: 2.8 + Math.random() * 1.9,
        delay: Math.random() * 0.26,
        born: time,
        alpha: 0.32 + Math.random() * 0.48,
        kind: 'curtain',
      });
    }
  }

  addBellSpark(x, y, time, count = 9) {
    for (let i = 0; i < count; i += 1) {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.6;
      const speed = 26 + Math.random() * 80;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        gravity: -9,
        born: time,
        delay: Math.random() * 0.05,
        life: 0.55 + Math.random() * 0.65,
        size: 1.1 + Math.random() * 2.2,
        kind: 'star',
        color: Math.random() < 0.72 ? 'goldLight' : 'icyWhite',
        phase: Math.random() * TAU,
        rotation: Math.random() * TAU,
      });
    }
  }

  triggerFinale(time) {
    const { cx, cy, treeHeight, w } = this.layout;
    for (let i = 0; i < (this.reducedMotion ? 48 : 120); i += 1) {
      const angle = Math.random() * TAU;
      const radius = Math.random() * treeHeight * 0.55;
      const sx = cx + Math.cos(angle) * radius * 0.72;
      const sy = cy + Math.sin(angle) * radius;
      this.sparks.push({
        x: sx,
        y: sy,
        vx: (Math.random() - 0.5) * w * 0.12,
        vy: -20 - Math.random() * 75,
        gravity: 16 + Math.random() * 20,
        born: time,
        delay: Math.random() * 0.6,
        life: 1.6 + Math.random() * 1.8,
        size: 1.1 + Math.random() * 2.6,
        kind: Math.random() < 0.5 ? 'star' : 'dot',
        color: Math.random() < 0.62 ? 'goldLight' : Math.random() < 0.8 ? 'cyan' : 'white',
        phase: Math.random() * TAU,
        rotation: Math.random() * TAU,
      });
    }
  }

  resizeCheck() {
    return this.layout !== null;
  }

  drawGlow(ctx, color, x, y, diameter, alpha) {
    if (alpha <= 0.002) return;
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.drawImage(this.sprites[color], x - diameter / 2, y - diameter / 2, diameter, diameter);
  }

  updateSnow(dt, time) {
    const { w, h } = this.layout;
    const all = [this.snowBack, this.snowFront];
    for (const list of all) {
      for (const flake of list) {
        flake.y += flake.vy * dt;
        flake.x += (Math.sin(time * flake.sway + flake.phase) * flake.amp + flake.wind) * dt;
        if (flake.y - flake.r > h + 12) {
          flake.y = -12 - Math.random() * 36;
          flake.x = Math.random() * w;
        }
        if (flake.x < -30) flake.x += w + 60;
        else if (flake.x > w + 30) flake.x -= w + 60;
      }
    }
  }

  drawSnow(ctx, list, time) {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    for (const flake of list) {
      const sway = Math.sin(time * flake.sway * 0.7 + flake.phase) * 1.4;
      const diameter = flake.r * (flake.layer === 'front' ? 6.4 : 5.2);
      this.drawGlow(ctx, flake.color, flake.x + sway, flake.y, diameter, flake.alpha);
    }
    ctx.restore();
  }

  projectWorld(x, y, z, yaw, pitch) {
    const cosYaw = Math.cos(yaw);
    const sinYaw = Math.sin(yaw);
    const x1 = x * cosYaw + z * sinYaw;
    const z1 = -x * sinYaw + z * cosYaw;
    const cosPitch = Math.cos(pitch);
    const sinPitch = Math.sin(pitch);
    const y2 = y * cosPitch - z1 * sinPitch;
    const z2 = y * sinPitch + z1 * cosPitch;
    const depth = clamp(1 + z2 * 0.17, 0.7, 1.3);
    const { cx, cy, treeScale } = this.layout;
    return {
      x: cx + x1 * treeScale * depth,
      y: cy + y2 * treeScale * depth,
      depth,
      z: z2,
    };
  }

  helixPoint(u, p) {
    const theta = -2.22 + u * TAU * 2.35;
    const radius = 0.035 + 0.965 * Math.pow(1 - u, 1.02);
    return {
      x: radius * Math.cos(theta) + p.jx * 0.8,
      y: 1.4 - 2.44 * u + p.jy * 0.7,
      z: radius * Math.sin(theta) + p.jz * 0.8,
    };
  }

  particlePosition(p, state, time) {
    const bloom = state.bloom;
    if (bloom > 0) {
      const s = bloom * bloom * (3 - 2 * bloom);
      const radial = 1 + s * (0.95 + 0.72 * p.spread + 0.07 * Math.sin(time * 0.78 + p.phase));
      const turn = s * (
        1.15 * (p.spread - 0.82)
        + 0.28 * Math.sin(time * 0.55 + p.phase)
        + time * 0.22 * (p.spread - 0.42)
      );
      const bx = p.x * radial;
      const bz = p.z * radial;
      const cosTurn = Math.cos(turn);
      const sinTurn = Math.sin(turn);
      return {
        x: bx * cosTurn - bz * sinTurn,
        y: p.y * (1 + s * 0.92) + s * 0.82 + Math.sin(time * 0.86 + p.phase) * 0.09 * s,
        z: bx * sinTurn + bz * cosTurn,
      };
    }
    const rScale = 1 + bloom * (0.34 + 0.10 * p.spread);
    let x = p.x * rScale;
    let z = p.z * rScale;
    const y = p.y * (1 - 0.085 * bloom);
    if (bloom < 0) {
      const pull = -bloom;
      const swirl = pull * 0.035 * p.spread;
      x += Math.cos(p.phase) * swirl;
      z += Math.sin(p.phase) * swirl;
    }
    return { x, y, z };
  }

  drawParticles(ctx, time, state) {
    const particles = this.tree.points;
    const { cx, cy, treeScale } = this.layout;
    const { viewYaw, viewPitch, bloom, treeReveal } = state;
    const cosYaw = Math.cos(viewYaw);
    const sinYaw = Math.sin(viewYaw);
    const cosPitch = Math.cos(viewPitch);
    const sinPitch = Math.sin(viewPitch);
    const sprites = this.sprites;
    const scatter = bloom > 0 ? bloom : 0;
    const scatterEase = scatter > 0 ? scatter * scatter * (3 - 2 * scatter) : 0;
    const energy = 1 + 0.26 * (bloom < 0 ? -bloom : 0) + 0.10 * scatterEase;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      // This runs for 1,680 points on every frame. Keeping the rotation
      // inline (rather than allocating position + projection objects per
      // point) makes a noticeable difference on older phones.
      let x;
      let y;
      let z;
      if (scatterEase > 0.0001) {
        const radial = 1 + scatterEase * (
          0.95 + 0.72 * p.spread + 0.07 * Math.sin(time * 0.78 + p.phase)
        );
        const turn = scatterEase * (
          1.15 * (p.spread - 0.82)
          + 0.28 * Math.sin(time * 0.55 + p.phase)
          + time * 0.22 * (p.spread - 0.42)
        );
        const bx = p.x * radial;
        const bz = p.z * radial;
        const cosTurn = Math.cos(turn);
        const sinTurn = Math.sin(turn);
        x = bx * cosTurn - bz * sinTurn;
        z = bx * sinTurn + bz * cosTurn;
        y = p.y * (1 + scatterEase * 0.92) + scatterEase * 0.82 + Math.sin(time * 0.86 + p.phase) * 0.09 * scatterEase;
      } else {
        const rScale = 1 + bloom * (0.34 + 0.10 * p.spread);
        x = p.x * rScale;
        z = p.z * rScale;
        y = p.y * (1 - 0.085 * bloom);
        if (bloom < 0) {
          const pull = -bloom;
          const swirl = pull * 0.035 * p.spread;
          x += Math.cos(p.phase) * swirl;
          z += Math.sin(p.phase) * swirl;
        }
      }
      const x1 = x * cosYaw + z * sinYaw;
      const z1 = -x * sinYaw + z * cosYaw;
      const y2 = y * cosPitch - z1 * sinPitch;
      const z2 = y * sinPitch + z1 * cosPitch;
      const depth = clamp(1 + z2 * 0.17, 0.7, 1.3);
      const qx = cx + x1 * treeScale * depth;
      const qy = cy + y2 * treeScale * depth;
      const twinkle = 0.82 + 0.18 * Math.sin(time * p.twinkle + p.phase);
      const depthAlpha = 0.72 + 0.28 * clamp((depth - 0.72) / 0.46, 0, 1);
      const alpha = p.alpha * twinkle * depthAlpha * treeReveal * (0.94 + 0.16 * Math.abs(bloom) + 0.25 * scatterEase);
      const breathe = 1 + 0.07 * Math.sin(time * p.twinkle * 0.73 + p.phase);
      const diameter = p.size * depth * breathe * 4.85 * energy;
      if (alpha <= 0.002) continue;
      ctx.globalAlpha = alpha > 1 ? 1 : alpha;
      ctx.drawImage(sprites[p.color], qx - diameter / 2, qy - diameter / 2, diameter, diameter);
    }

    // Extra stardust wakes up as the canopy opens. At full scatter this adds
    // ~1,800 smaller motes around the original 1,680, giving the cloud the
    // dense, sparkling Milky-Way body instead of a sparse outline.
    const shed = smoothstep(0.03, 0.52, scatter);
    if (shed > 0.002) {
      const shedEnergy = 1 + 0.10 * scatterEase;
      const stardust = this.tree.stardust;
      for (let i = 0; i < stardust.length; i += 1) {
        const p = stardust[i];
        const radial = 1 + scatterEase * (
          0.95 + 0.72 * p.spread + 0.07 * Math.sin(time * 0.78 + p.phase)
        );
        const turn = scatterEase * (
          1.15 * (p.spread - 0.82)
          + 0.28 * Math.sin(time * 0.55 + p.phase)
          + time * 0.22 * (p.spread - 0.42)
        );
        const bx = p.x * radial;
        const bz = p.z * radial;
        const cosTurn = Math.cos(turn);
        const sinTurn = Math.sin(turn);
        const x = bx * cosTurn - bz * sinTurn;
        const z = bx * sinTurn + bz * cosTurn;
        const y = p.y * (1 + scatterEase * 0.92) + scatterEase * 0.82 + Math.sin(time * 0.86 + p.phase) * 0.09 * scatterEase;
        const x1 = x * cosYaw + z * sinYaw;
        const z1 = -x * sinYaw + z * cosYaw;
        const y2 = y * cosPitch - z1 * sinPitch;
        const z2 = y * sinPitch + z1 * cosPitch;
        const depth = clamp(1 + z2 * 0.19, 0.58, 1.45);
        const qx = cx + x1 * treeScale * depth;
        const qy = cy + y2 * treeScale * depth;
        const twinkle = 0.72 + 0.28 * Math.sin(time * p.twinkle + p.phase);
        const depthAlpha = 0.62 + 0.38 * clamp((depth - 0.6) / 0.8, 0, 1);
        const alpha = p.alpha * twinkle * depthAlpha * treeReveal * shed * (0.95 + 0.22 * scatterEase);
        if (alpha <= 0.002) continue;
        const breathe = 1 + 0.11 * Math.sin(time * p.twinkle * 0.81 + p.phase);
        const diameter = p.size * depth * breathe * 4.25 * shedEnergy;
        ctx.globalAlpha = alpha > 1 ? 1 : alpha;
        ctx.drawImage(sprites[p.color], qx - diameter / 2, qy - diameter / 2, diameter, diameter);
      }
    }
    ctx.restore();
  }

  drawDust(ctx, time, state, alpha = 1) {
    const { cx, cy, treeScale } = this.layout;
    const bloom = state.bloom;
    const scatter = bloom > 0 ? bloom : 0;
    const scatterEase = scatter > 0 ? scatter * scatter * (3 - 2 * scatter) : 0;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.tree.dust) {
      const angle = time * p.drift * 0.22 + p.phase;
      const wobbleX = Math.cos(angle) * 0.035;
      const wobbleZ = Math.sin(angle) * 0.035;
      const dustScale = 1 + (bloom < 0 ? bloom * 0.48 : scatterEase * 0.65);
      const x = (p.x + wobbleX) * dustScale;
      const z = (p.z + wobbleZ) * dustScale;
      const y = p.y * (1 + (bloom < 0 ? -0.075 * bloom : scatterEase * 0.6))
        + scatterEase * 0.82 + Math.sin(time * p.drift + p.phase) * 0.035;
      const q = this.projectWorld(x, y, z, state.viewYaw, state.viewPitch);
      const twinkle = 0.56 + 0.44 * Math.sin(time * p.twinkle + p.phase);
      this.drawGlow(
        ctx,
        p.color,
        q.x,
        q.y,
        p.size * q.depth * 5.5 * (1 + 0.2 * Math.abs(bloom) + 0.35 * scatterEase),
        p.alpha * twinkle * alpha * (1 + 0.24 * Math.abs(bloom) + 0.5 * scatterEase),
      );
    }
    // A very soft breath of cyan behind the tree; it follows the cloud's
    // centre and opens up into a wider halo once the fist scatters it.
    this.drawGlow(
      ctx,
      'cyan',
      cx,
      cy + treeScale * (0.12 + scatterEase * 0.82),
      treeScale * (2.05 * (1 + 0.2 * Math.max(0, bloom)) + scatterEase * 0.95),
      0.055 * alpha * (1 + 0.9 * Math.max(0, bloom) + 0.95 * scatterEase),
    );
    ctx.restore();
  }

  drawRibbon(ctx, time, state, alpha) {
    if (alpha <= 0.002) return;
    const scatter = state.bloom > 0 ? state.bloom : 0;
    // The icy filament lets go first and dissolves into the stardust.
    alpha *= 1 - smoothstep(0.06, 0.55, scatter);
    if (alpha <= 0.002) return;
    const ribbon = this.tree.ribbon;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const bloom = state.bloom;
    const rScale = 1 + bloom * 0.38 + scatter * scatter * 0.72;
    const energy = 1 + 0.26 * Math.abs(bloom);
    const { cx, cy, treeScale } = this.layout;
    const { viewYaw, viewPitch } = state;
    const cosYaw = Math.cos(viewYaw);
    const sinYaw = Math.sin(viewYaw);
    const cosPitch = Math.cos(viewPitch);
    const sinPitch = Math.sin(viewPitch);
    // A ribbon has 299 segments. Styling each one with its own beginPath /
    // stroke call means ~600 GPU state changes a frame; grouping the
    // segments into six depth bands draws the same ribbon with 12 strokes.
    const bands = 6;
    const halo = Array.from({ length: bands }, () => []);
    const filament = Array.from({ length: bands }, () => []);
    let previous = null;
    for (let i = 0; i < ribbon.length; i += 1) {
      const p = ribbon[i];
      let x = p.x * rScale;
      let z = p.z * rScale;
      let y = p.y * (1 - 0.085 * bloom);
      if (bloom > 0) {
        const wobble = 0.08 * bloom * Math.sin(p.s * 21 + time * 0.8);
        x += wobble * Math.cos(p.s * 19);
        z += wobble * Math.sin(p.s * 19);
      }
      const x1 = x * cosYaw + z * sinYaw;
      const z1 = -x * sinYaw + z * cosYaw;
      const y2 = y * cosPitch - z1 * sinPitch;
      const z2 = y * sinPitch + z1 * cosPitch;
      const depth = clamp(1 + z2 * 0.17, 0.7, 1.3);
      const current = {
        x: cx + x1 * treeScale * depth,
        y: cy + y2 * treeScale * depth,
        depth,
        s: p.s,
      };
      if (previous) {
        const frontness = (previous.depth + current.depth) / 2;
        const haloLight = smoothstep(0.86, 1.08, frontness);
        const crispLight = smoothstep(0.88, 1.1, frontness);
        const haloBand = Math.min(bands - 1, Math.round(haloLight * (bands - 1)));
        const crispBand = Math.min(bands - 1, Math.round(crispLight * (bands - 1)));
        halo[haloBand].push(previous.x, previous.y, current.x, current.y);
        filament[crispBand].push(previous.x, previous.y, current.x, current.y);
      }
      previous = current;
    }
    // Wide halo pass, grouped by depth so the front of the ribbon still
    // glows brightest without paying for a stroke per segment.
    for (let band = 0; band < bands; band += 1) {
      const segments = halo[band];
      if (!segments.length) continue;
      const strength = band / (bands - 1);
      ctx.beginPath();
      for (let i = 0; i < segments.length; i += 4) {
        ctx.moveTo(segments[i], segments[i + 1]);
        ctx.lineTo(segments[i + 2], segments[i + 3]);
      }
      ctx.strokeStyle = `rgba(93,206,255,${Math.min(1, (0.022 + strength * 0.045) * alpha * energy)})`;
      ctx.lineWidth = (7 + strength * 4) * (0.94 + 0.14 * Math.abs(bloom));
      ctx.stroke();
    }
    // Crisp icy filament.
    for (let band = 0; band < bands; band += 1) {
      const segments = filament[band];
      if (!segments.length) continue;
      const strength = band / (bands - 1);
      ctx.beginPath();
      for (let i = 0; i < segments.length; i += 4) {
        ctx.moveTo(segments[i], segments[i + 1]);
        ctx.lineTo(segments[i + 2], segments[i + 3]);
      }
      ctx.strokeStyle = `rgba(174,236,255,${Math.min(1, (0.16 + strength * 0.56) * alpha * energy)})`;
      ctx.lineWidth = (0.72 + strength * 1.12) * (0.94 + 0.14 * Math.abs(bloom));
      ctx.stroke();
    }
    // Bright flecks, as if frost were sliding down the ribbon.
    for (let i = 5; i < ribbon.length; i += 7) {
      const p = ribbon[i];
      // Project just the flecks again; they are only a small subset.
      let x = p.x * rScale;
      let z = p.z * rScale;
      let y = p.y * (1 - 0.085 * bloom);
      if (bloom > 0) {
        const wobble = 0.08 * bloom * Math.sin(p.s * 21 + time * 0.8);
        x += wobble * Math.cos(p.s * 19);
        z += wobble * Math.sin(p.s * 19);
      }
      const x1 = x * cosYaw + z * sinYaw;
      const z1 = -x * sinYaw + z * cosYaw;
      const y2 = y * cosPitch - z1 * sinPitch;
      const z2 = y * sinPitch + z1 * cosPitch;
      const depth = clamp(1 + z2 * 0.17, 0.7, 1.3);
      const px = cx + x1 * treeScale * depth;
      const py = cy + y2 * treeScale * depth;
      const twinkle = 0.55 + 0.45 * Math.sin(time * 2.7 + i * 1.91);
      const frontness = smoothstep(0.88, 1.05, depth);
      this.drawGlow(ctx, 'white', px, py, (5 + frontness * 6) * twinkle * energy, Math.min(1, (0.25 + frontness * 0.5) * alpha * energy));
    }
    ctx.restore();
  }

  drawStar(ctx, time, state) {
    const reveal = state.starReveal;
    const scatter = state.bloom > 0 ? state.bloom : 0;
    const dissolve = 1 - smoothstep(0.03, 0.48, scatter);
    if (reveal <= 0.002 || dissolve <= 0.002) return;
    const starY = -1.075 * (1 - 0.085 * state.bloom) - 0.03;
    const q = this.projectWorld(0, starY, 0, state.viewYaw, state.viewPitch);
    const appear = easeOutBack(clamp(reveal, 0, 1), 1.5);
    const baseRadius = Math.max(20, this.layout.treeScale * 0.118);
    const radius = baseRadius * (0.55 + 0.45 * appear) * (1 + 0.085 * state.bellPulse) * (1 + scatter * 0.5);
    const alpha = clamp(reveal, 0, 1) * dissolve;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const glow = 0.62 + 0.16 * Math.sin(time * 1.7) + state.bellPulse * 0.28;
    this.drawGlow(ctx, 'gold', q.x, q.y, radius * 8.5, 0.4 * glow * alpha);
    this.drawGlow(ctx, 'goldLight', q.x, q.y, radius * 4.2, 0.42 * glow * alpha);

    // Orbiting fairy lights.
    for (let i = 0; i < 10; i += 1) {
      const angle = time * (0.26 + (i % 3) * 0.03) + (i / 10) * TAU;
      const orbit = radius * (1.42 + 0.26 * Math.sin(i * 2.3));
      const sx = q.x + Math.cos(angle) * orbit;
      const sy = q.y + Math.sin(angle) * orbit * 0.42;
      const a = (0.35 + 0.45 * (0.5 + 0.5 * Math.sin(time * 3 + i * 1.7))) * alpha;
      this.drawGlow(ctx, i % 4 === 0 ? 'white' : 'goldLight', sx, sy, 6.5 + (i % 3) * 2, a);
    }

    ctx.globalAlpha = 1;
    ctx.translate(q.x, q.y);
    ctx.rotate(Math.sin(time * 0.42) * 0.065);
    drawFivePointStar(ctx, 0, 0, radius, radius * 0.46, 0);
    const fill = ctx.createLinearGradient(0, -radius, 0, radius);
    fill.addColorStop(0, '#fffbe0');
    fill.addColorStop(0.32, '#ffe99c');
    fill.addColorStop(0.66, '#ffd15c');
    fill.addColorStop(1, '#f3a526');
    ctx.fillStyle = fill;
    ctx.shadowColor = 'rgba(255,196,87,0.9)';
    ctx.shadowBlur = 16 + state.bellPulse * 18;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,247,203,0.88)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    // Faceted inner glint gives the flat star some jewellery-like depth.
    drawFivePointStar(ctx, 0, -radius * 0.02, radius * 0.58, radius * 0.26, 0);
    ctx.fillStyle = 'rgba(255,252,227,0.34)';
    ctx.fill();
    ctx.restore();
  }

  drawOrbs(ctx, time, state) {
    const { points } = this.tree;
    const t = state.ascendT;
    const travel = 2.25;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of points) {
      const delay = 0.04 + p.delay * 0.88;
      const q = clamp((t - delay) / travel, 0, 1);
      if (q <= 0) continue;
      const uArrive = 0.09 + 0.89 * p.v;
      let world;
      let settle = 0;

      if (q < 0.7) {
        const u = (q / 0.7) * uArrive;
        world = this.helixPoint(u, p);
      } else {
        settle = smoothstep(0, 1, (q - 0.7) / 0.3);
        const start = this.helixPoint(uArrive, p);
        const swirl = Math.sin(settle * Math.PI) * 0.085 * p.spread;
        world = {
          x: lerp(start.x, p.x, settle) + Math.cos(p.phase + state.viewYaw) * swirl,
          y: lerp(start.y, p.y, settle) + Math.sin(settle * Math.PI) * 0.05,
          z: lerp(start.z, p.z, settle) + Math.sin(p.phase + state.viewYaw) * swirl,
        };
      }
      const proj = this.projectWorld(world.x, world.y, world.z, state.viewYaw, state.viewPitch);
      const twinkle = 0.74 + 0.26 * Math.sin(time * p.twinkle * 1.5 + p.phase);
      const orbColor = p.color === 'deep' ? 'cyan' : p.color;
      const streamSize = lerp(p.size * 2.25, p.size * 4.85, settle);
      const streamAlpha = lerp(0.9, p.alpha, settle) * twinkle * (0.72 + 0.28 * clamp((proj.depth - 0.7) / 0.5, 0, 1));
      this.drawGlow(ctx, settle > 0.85 && p.color === 'deep' ? 'deep' : orbColor, proj.x, proj.y, streamSize * proj.depth, streamAlpha);
      if (q < 0.7) {
        // A bright head on each travelling mote makes the ascending stream read clearly.
        this.drawGlow(ctx, 'white', proj.x, proj.y, 5.2 * proj.depth, 0.5 * twinkle);
      }
    }
    ctx.restore();
  }

  drawImpact(ctx, time) {
    const { w, h } = this.layout;
    const flash = this.impactFlash;
    if (flash) {
      const age = time - flash.start;
      if (age >= 0 && age < 2.5) {
        const fade = 1 - smoothstep(0.35, 2.5, age);
        if (fade > 0) {
          // A translucent rime creeping in from the edges of the “glass”.
          const frost = ctx.createRadialGradient(w * 0.5, h * 0.46, w * 0.1, w * 0.5, h * 0.46, Math.max(w, h) * 0.7);
          frost.addColorStop(0, 'rgba(205,234,255,0)');
          frost.addColorStop(0.62, 'rgba(198,228,255,0.02)');
          frost.addColorStop(1, `rgba(215,238,255,${0.32 * fade})`);
          ctx.save();
          ctx.fillStyle = frost;
          ctx.fillRect(0, 0, w, h);
          ctx.restore();
        }
      }
      if (age >= 0 && age < flash.duration) {
        const t = age / flash.duration;
        const inv = 1 - t;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const radial = ctx.createRadialGradient(flash.x, flash.y, 0, flash.x, flash.y, Math.max(w, h) * (0.35 + t * 0.9));
        radial.addColorStop(0, `rgba(255,255,255,${0.72 * inv * inv})`);
        radial.addColorStop(0.28, `rgba(206,239,255,${0.28 * inv * inv})`);
        radial.addColorStop(1, 'rgba(170,225,255,0)');
        ctx.fillStyle = radial;
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 0.25 * inv;
        ctx.fillStyle = '#eaf8ff';
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 0.6 * inv;
        ctx.beginPath();
        ctx.arc(flash.x, flash.y, w * (0.04 + t * 0.68), 0, TAU);
        ctx.strokeStyle = 'rgba(239,250,255,0.82)';
        ctx.lineWidth = 2.4 * inv + 0.5;
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const alive = [];
    for (const p of this.impact) {
      const age = time - p.born - p.delay;
      // A freshly launched flurry may have a short stagger delay. Keep those
      // particles alive until their turn comes; only drop them when expired.
      if (age >= p.life) continue;
      alive.push(p);
      if (age <= 0) continue;
      const x = p.x + p.vx * age * (p.kind === 'burst' ? Math.exp(-0.55 * age) / Math.max(0.4, 1 - 0.0) : 1);
      const y = p.y + p.vy * age + 0.5 * p.gravity * age * age * (p.kind === 'burst' ? Math.exp(-0.22 * age) : 1);
      p._draw = { x, y, age };
      const fadeIn = smoothstep(0, 0.12, age);
      const fadeOut = 1 - smoothstep(p.life * 0.55, p.life, age);
      const alpha = p.alpha * fadeIn * fadeOut;
      this.drawGlow(ctx, 'white', x, y, p.size * (p.kind === 'burst' ? 4.9 : 5.6), alpha * 0.85);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    for (const p of alive) {
      if (!p._draw) continue;
      const { x, y, age } = p._draw;
      const fadeIn = smoothstep(0, 0.1, age);
      const fadeOut = 1 - smoothstep(p.life * 0.55, p.life, age);
      ctx.fillStyle = `rgba(248,253,255,${p.alpha * fadeIn * fadeOut})`;
      ctx.beginPath();
      ctx.arc(x, y, p.size * 0.47, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    this.impact = alive;
  }

  drawTrail(ctx, time, state) {
    const fade = state.trailAlpha;
    if (fade <= 0.002) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (this.arcPoints.length > 1) {
      const arc = this.arcPoints;
      ctx.beginPath();
      ctx.moveTo(arc[0].x, arc[0].y);
      for (let i = 1; i < arc.length - 1; i += 1) {
        const midX = (arc[i].x + arc[i + 1].x) / 2;
        const midY = (arc[i].y + arc[i + 1].y) / 2;
        ctx.quadraticCurveTo(arc[i].x, arc[i].y, midX, midY);
      }
      const last = arc[arc.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.strokeStyle = `rgba(255,211,126,${0.2 * fade})`;
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.strokeStyle = `rgba(255,244,207,${0.66 * fade})`;
      ctx.lineWidth = 1.7;
      ctx.stroke();
    }

    for (const p of this.trail) {
      const age = time - p.created;
      if (age < 0 || age > 5.2) continue;
      const x = p.x + p.vx * age + Math.sin(age * 1.2 + p.phase) * p.drift;
      const y = p.y + p.vy * age + p.ay * age * age * 0.34;
      const twinkle = 0.55 + 0.45 * Math.sin(time * p.twinkle + p.phase);
      const alpha = fade * (0.62 + 0.38 * twinkle);
      if (p.kind === 'star') {
        p.rotation += 0;
        const rot = p.rotation + age * p.spin;
        this.drawGlow(ctx, p.color, x, y, p.size * 7.5, alpha * 0.7);
        drawStarFour(ctx, x, y, p.size * (0.86 + twinkle * 0.2), rot);
        ctx.fillStyle = p.color === 'cyan' ? `rgba(184,240,255,${alpha})` : `rgba(255,244,202,${alpha})`;
        ctx.fill();
        ctx.fillStyle = `rgba(255,255,255,${alpha * 0.9})`;
        ctx.beginPath();
        ctx.arc(x, y, p.size * 0.23, 0, TAU);
        ctx.fill();
      } else {
        this.drawGlow(ctx, p.color, x, y, p.size * 6.5, alpha * 0.9);
      }
    }
    ctx.restore();
  }

  drawSparks(ctx, time) {
    if (!this.sparks.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const kept = [];
    for (const p of this.sparks) {
      const age = time - p.born - p.delay;
      if (age < 0) {
        kept.push(p);
        continue;
      }
      if (age > p.life) continue;
      kept.push(p);
      const fadeIn = smoothstep(0, 0.08, age);
      const fadeOut = 1 - smoothstep(p.life * 0.48, p.life, age);
      const x = p.x + p.vx * age;
      const y = p.y + p.vy * age + 0.5 * p.gravity * age * age;
      const alpha = fadeIn * fadeOut;
      const twinkle = 0.75 + 0.25 * Math.sin(time * 6 + p.phase);
      const color = p.color === 'icyWhite' ? 'white' : p.color;
      this.drawGlow(ctx, color, x, y, p.size * 6.2, alpha * twinkle * 0.9);
      if (p.kind === 'star') {
        drawStarFour(ctx, x, y, p.size * (1.2 + 0.2 * twinkle), p.rotation + age * 1.2);
        ctx.fillStyle = p.color === 'cyan' ? `rgba(180,242,255,${alpha})` : `rgba(255,244,202,${alpha})`;
        ctx.fill();
      }
    }
    ctx.restore();
    this.sparks = kept;
  }

  render(time, dt, state) {
    if (!this.layout) return;
    this.updateSnow(dt, time);
    const sctx = this.sctx;
    const fctx = this.fctx;
    const { w, h, cx, cy, treeHeight, groundY } = this.layout;

    // ------------------------------ sky canvas ------------------------------
    sctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    sctx.clearRect(0, 0, w, h);
    sctx.fillStyle = '#01030a';
    sctx.fillRect(0, 0, w, h);

    if (state.skyMix > 0) {
      sctx.save();
      sctx.globalAlpha = state.skyMix;
      sctx.drawImage(this.cosmicBackdrop, 0, 0, w, h);
      sctx.restore();
    }

    const introAlpha = 1 - smoothstep(0.58, 1, state.lift);
    if (introAlpha > 0.002) {
      sctx.save();
      sctx.globalAlpha = introAlpha;
      sctx.drawImage(this.introBackdrop, 0, state.lift * h * WINTER_SCROLL, w, h);
      sctx.restore();
    }

    // Twinkling stars live above the painted backdrop.
    if (state.skyMix > 0.01) {
      sctx.save();
      sctx.globalCompositeOperation = 'lighter';
      for (const star of this.brightStars) {
        const tw = 0.46 + 0.54 * Math.pow(0.5 + 0.5 * Math.sin(time * star.speed + star.phase), 2);
        const color = star.color === 'icyWhite' ? 'white' : star.color;
        this.drawGlow(sctx, color, star.x, star.y, star.size * 6.2, tw * state.skyMix);
        if (star.size > 3.2) {
          sctx.globalAlpha = tw * state.skyMix * 0.7;
          sctx.strokeStyle = 'rgba(205,238,255,0.6)';
          sctx.lineWidth = 0.7;
          sctx.beginPath();
          sctx.moveTo(star.x - star.size * 3, star.y);
          sctx.lineTo(star.x + star.size * 3, star.y);
          sctx.moveTo(star.x, star.y - star.size * 3);
          sctx.lineTo(star.x, star.y + star.size * 3);
          sctx.stroke();
        }
      }
      sctx.restore();
    }

    this.drawSnow(sctx, this.snowBack, time);

    // Footprints stay on the snow only while the winter clearing is on-screen.
    if (introAlpha > 0.01 && this.footprints.length) {
      sctx.save();
      sctx.globalAlpha = introAlpha;
      for (const print of this.footprints) {
        const age = time - print.born;
        if (age < 0 || age > 28) continue;
        const fade = Math.max(0, 1 - age / 28);
        sctx.save();
        sctx.translate(print.x, print.y + state.lift * h * WINTER_SCROLL);
        sctx.rotate(print.side * 0.22 + print.drift * 0.02);
        sctx.fillStyle = `rgba(43,83,121,${0.4 * fade})`;
        sctx.beginPath();
        sctx.ellipse(0, 0, 6.4, 2.8, 0, 0, TAU);
        sctx.fill();
        sctx.fillStyle = `rgba(255,255,255,${0.32 * fade})`;
        sctx.beginPath();
        sctx.ellipse(-0.8, -2, 4.4, 1, 0, 0, TAU);
        sctx.fill();
        sctx.restore();
      }
      sctx.restore();
    }

    const showTree = state.mode === 'tree' || state.ascendP >= 1 || state.ascendT >= 0;
    if (showTree) {
      if (state.mode === 'tree' || state.ascendP >= 1) {
        this.drawDust(sctx, time, state, 1);
        this.drawRibbon(sctx, time, state, 1);
        this.drawParticles(sctx, time, state);
        this.drawStar(sctx, time, state);
      } else {
        this.drawOrbs(sctx, time, state);
        const dustAlpha = smoothstep(2.72, 3.6, state.ascendT);
        this.drawDust(sctx, time, state, dustAlpha);
        const ribbonAlpha = smoothstep(2.58, 3.5, state.ascendT);
        this.drawRibbon(sctx, time, state, ribbonAlpha);
        this.drawStar(sctx, time, state);
      }
    }

    // ------------------------------ fx canvas -------------------------------
    fctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    fctx.clearRect(0, 0, w, h);
    this.drawSnow(fctx, this.snowFront, time);
    this.drawImpact(fctx, time);
    this.drawTrail(fctx, time, state);
    this.drawSparks(fctx, time);
  }
}
