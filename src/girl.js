import {
  clamp,
  lerp,
  smoothstep,
  easeInOutCubic,
  easeOutCubic,
} from './utils.js';
import { TL } from './timeline.js';

function easeInOutSine(t) {
  return -(Math.cos(Math.PI * clamp(t, 0, 1)) - 1) / 2;
}

/* ───────────────────────────── the little snow girl ─────────────────────────
 * The supplied blue-haired character is kept pixel-faithful: her clean cut-out
 * was split into six paper-doll layers (torso, two legs, two sleeves, full
 * portrait).  Canvas just poses those layers.  The canvas coordinate system is
 * 400 × 520 with a 2× backing store; all rig numbers below use those units.
 */
const VIEW = Object.freeze({
  w: 400,
  h: 520,
  footY: 500,
  hip: [200, 303.296],
  hipY: 303.296,
  legLeft: [180.105, 303.296],
  legRight: [220.455, 303.296],
  shoulderPick: [164.414, 185.609],
  shoulderMagic: [223.257, 185.609],
  // Palm / wand-grip centres in the neutral cut-out.
  handPick: [136.4, 320.5],
  handMagic: [239.0, 321.5],
  wandLength: 45,
  ballRadius: 8.4,
});

const PART_URLS = Object.freeze({
  upper: new URL('../assets/character/upper.png', import.meta.url).href,
  legLeft: new URL('../assets/character/leg-left.png', import.meta.url).href,
  legRight: new URL('../assets/character/leg-right.png', import.meta.url).href,
  armPick: new URL('../assets/character/arm-pick.png', import.meta.url).href,
  armMagic: new URL('../assets/character/arm-magic.png', import.meta.url).href,
});

// Tight bounds of the 800×1040 PNGs (keeps the canvas upload small each frame).
const INK_BOX = Object.freeze({
  upper: [302, 127, 482, 621],
  legLeft: [296, 605, 381, 991],
  legRight: [379, 605, 465, 1001],
  armPick: [259, 349, 341, 649],
  armMagic: [428, 339, 530, 660],
});

const BASE = new DOMMatrix([2, 0, 0, 2, 0, 0]);
const T = (x, y) => new DOMMatrix().translate(x, y);
const S = (x, y) => new DOMMatrix().scale(x, y);
const R = (deg) => new DOMMatrix().rotate(deg);
const R_AT = (deg, px, py) => new DOMMatrix().translate(px, py).rotate(deg).translate(-px, -py);
const compose = (...matrices) => matrices.reduce((out, m) => out.multiply(m), new DOMMatrix());
const pointOf = (m, [x, y]) => {
  const p = m.transformPoint(new DOMPoint(x, y));
  return { x: p.x, y: p.y };
};

/** The left arm's sleeve follows a slightly longer, slimmer line than the
 *  original chibi vector arm, so its throwing angles are a little gentler. */
const WIND_ANGLE = 112;
const RELEASE_ANGLE = 168;
const BEND_UPPER = 27;
const BEND_PICK = -22;
const BEND_CROUCH = 15;

export class GirlController {
  constructor(layer, { onFootstep } = {}) {
    this.layer = layer;
    this.onFootstep = onFootstep ?? null;
    this.w = 0;
    this.h = 0;
    this.girlH = 300;
    this.girlW = 231;
    this.centerX = 195;
    this.startX = 78;
    this.groundY = 750;
    this.baseTop = 440;
    this.scale = this.girlH / VIEW.h;
    this.lastStepIndex = -1;
    this.transferStart = TL.BEND_END - 0.16;
    this.transferEnd = TL.PICK_END - 0.12;
    this._throwFrom = null;
    this._pickHandLayer = null;
    this._wandTipLayer = null;
    this._framePose = null;

    const $ = (id) => layer.querySelector(`#${id}`);
    this.canvas = $('girlCanvas');
    this.ctx = this.canvas.getContext('2d');
    this.el = {
      canvas: this.canvas,
      wand: $('starWand'),
      groundBall: $('groundBall'),
      handBall: $('handBall'),
      thrownBall: $('thrownBall'),
    };

    this.images = {};
    this.loaded = false;
    for (const [name, url] of Object.entries(PART_URLS)) {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => {
        if (Object.values(this.images).every((item) => item.complete && item.naturalWidth > 0)) {
          this.loaded = true;
        }
      };
      image.src = url;
      this.images[name] = image;
    }

    // Wand direction in the neutral arm layer (from shoulder through her hand).
    const mx = VIEW.handMagic[0] - VIEW.shoulderMagic[0];
    const my = VIEW.handMagic[1] - VIEW.shoulderMagic[1];
    const ml = Math.hypot(mx, my) || 1;
    this._wandDir = [mx / ml, my / ml];
    this._wandStart = [
      VIEW.handMagic[0] - this._wandDir[0] * 12,
      VIEW.handMagic[1] - this._wandDir[1] * 12,
    ];
    this._wandTipLocal = [
      VIEW.handMagic[0] + this._wandDir[0] * VIEW.wandLength,
      VIEW.handMagic[1] + this._wandDir[1] * VIEW.wandLength,
    ];
  }

  resize(w, h) {
    this.w = w;
    this.h = h;
    // Similar on-screen stature to the previous intro character (~one third of
    // the phone height), while keeping the supplied figure's long-legged build.
    this.girlH = clamp(h * 0.38, 244, 340);
    this.girlW = this.girlH * (VIEW.w / VIEW.h);
    this.scale = this.girlH / VIEW.h;
    this.centerX = w * 0.5;
    this.startX = w * 0.2;
    this.groundY = h * 0.89;
    this.baseTop = this.groundY + 6 - VIEW.footY * this.scale;

    this.layer.style.width = `${this.girlW}px`;
    this.layer.style.height = `${this.girlH}px`;

    const ground = this.el.groundBall;
    if (ground) {
      this.ballBase = [154, 497];
      const diameter = (VIEW.ballRadius * 2 + 4) * this.scale;
      ground.style.width = `${diameter}px`;
      ground.style.height = `${diameter}px`;
      ground.style.left = `${this.ballBase[0] * this.scale - diameter / 2}px`;
      ground.style.top = `${this.ballBase[1] * this.scale - diameter / 2}px`;
    }
  }

  reset() {
    this.lastStepIndex = -1;
    this._throwFrom = null;
    this._pickHandLayer = null;
    this._wandTipLayer = null;
    this._framePose = null;
    this.layer.style.visibility = 'hidden';
    this.layer.style.opacity = '0';
    this.layer.style.transform = 'translate3d(-999px, 0, 0)';
    if (this.ctx) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.setBallHand(false);
    this.setWand(false);
    if (this.el.groundBall) {
      this.el.groundBall.style.opacity = '0';
      this.el.groundBall.style.transform = 'translate(0px, 0px) scale(1)';
    }
    if (this.el.thrownBall) this.el.thrownBall.style.opacity = '0';
  }

  setBallHand(visible) {
    if (this.el.handBall) this.el.handBall.style.opacity = visible ? '1' : '0';
    this._showHandBall = Boolean(visible);
  }

  setWand(visible) {
    if (this.el.wand) this.el.wand.style.opacity = visible ? '1' : '0';
    this._showWand = Boolean(visible);
  }

  walkX(t) {
    const p = clamp((t - TL.WALK_START) / (TL.WALK_END - TL.WALK_START), 0, 1);
    return lerp(this.startX, this.centerX, easeInOutCubic(p));
  }

  groundBallBasePoint() {
    return {
      x: (this.ballBase?.[0] ?? 154) * this.scale,
      y: (this.ballBase?.[1] ?? 497) * this.scale,
    };
  }

  /** Work out one completely deterministic pose for frame time t. */
  _poseAt(t, time) {
    const pose = {
      rigX: 0,
      bob: 0,
      crouch: 0,
      upper: 0,
      armPick: 0,
      armMagic: 0,
      legLeft: 0,
      legRight: 0,
      legLiftL: 0,
      legLiftR: 0,
      groundBallOpacity: 0,
      groundBallTransfer: 0,
      inHand: false,
      wandVisible: false,
      x: this.centerX,
    };
    const breathe = Math.sin(time * 1.35) * 0.55;

    if (t < TL.WALK_END) {
      pose.x = this.walkX(t);
      const elapsed = Math.max(0, t - TL.WALK_START);
      const phase = elapsed * 7.45;
      const p = clamp((t - TL.WALK_START) / (TL.WALK_END - TL.WALK_START), 0, 1);
      const amp = smoothstep(0, 0.12, p) * (1 - smoothstep(0.84, 1, p));
      const swing = Math.sin(phase) * amp;
      pose.legLeft = swing * 6.4;
      pose.legRight = -swing * 6.4;
      pose.legLiftL = Math.max(0, Math.sin(phase)) * 3.6 * amp;
      pose.legLiftR = Math.max(0, -Math.sin(phase)) * 3.6 * amp;
      pose.armPick = -swing * 7.2;
      pose.armMagic = swing * 7.2;
      pose.upper = swing * 1.15 + breathe * amp;
      pose.bob = -Math.abs(Math.cos(phase)) * 2.8 * amp;
      pose.rigX = Math.sin(phase) * 0.8 * amp;
      return pose;
    }

    this.lastStepIndex = -1;
    const bendUp = smoothstep(TL.BEND_START, TL.BEND_END, t);
    const bendDown = 1 - smoothstep(TL.BEND_END + 0.05, TL.PICK_END, t);
    const bend = bendUp * bendDown;
    pose.upper = BEND_UPPER * bend + breathe * (1 - bend);
    pose.armPick = BEND_PICK * bend;
    pose.armMagic = 8 * bend;
    pose.crouch = BEND_CROUCH * bend;
    pose.legLeft = -2.2 * bend;
    pose.legRight = 2.2 * bend;
    pose.rigX = -1.6 * bend;

    if (t >= TL.BEND_START - 0.22 && t < this.transferEnd + 0.02) {
      pose.groundBallOpacity = smoothstep(TL.BEND_START - 0.22, TL.BEND_START, t);
    }
    pose.groundBallTransfer = smoothstep(this.transferStart, this.transferEnd, t);
    pose.inHand = t >= this.transferEnd && t < TL.RELEASE;

    // Wind up over her shoulder, then let the snowball fly toward the glass.
    if (t >= TL.WIND_START && t < TL.RELEASE) {
      const w = easeInOutSine((t - TL.WIND_START) / (TL.RELEASE - TL.WIND_START));
      pose.armPick = lerp(0, WIND_ANGLE, w);
      pose.armMagic = lerp(0, 12, w);
      pose.upper = lerp(0, -6, w);
    } else if (t >= TL.RELEASE) {
      const swing = easeOutCubic(clamp((t - TL.RELEASE) / 0.22, 0, 1));
      const releaseHold = 1 - smoothstep(0.22, 0.82, t - TL.RELEASE);
      const settle = smoothstep(TL.RELEASE + 0.6, TL.ARC_RAISE_START - 0.05, t);
      let armPick = lerp(WIND_ANGLE, RELEASE_ANGLE, swing) * releaseHold
        + Math.sin((t - TL.RELEASE) * 3.1) * 1.6 * releaseHold;
      if (t > TL.RELEASE + 0.6) armPick = lerp(armPick, 0, settle);
      pose.armPick = armPick;
      pose.armMagic = 12 * releaseHold * (1 - settle);
      pose.upper = lerp(-6, 5, swing) * releaseHold * (1 - settle);
      pose.crouch = 0;
    }

    // Her LEFT hand (viewer's right) rises and draws the whole star arc.
    const raise = easeInOutCubic(clamp((t - TL.ARC_RAISE_START) / (TL.ARC_DRAW_START - TL.ARC_RAISE_START), 0, 1));
    const draw = easeInOutSine(clamp((t - TL.ARC_DRAW_START) / (TL.ARC_DRAW_END - TL.ARC_DRAW_START), 0, 1));
    if (t >= TL.ARC_RAISE_START) {
      const raised = -52 * raise;
      const drawn = lerp(-52, -247, draw);
      pose.armMagic = t < TL.ARC_DRAW_START ? raised : drawn;
      if (t > TL.ARC_DRAW_END) {
        pose.armMagic = -247 + Math.sin((t - TL.ARC_DRAW_END) * 1.7) * 2.2;
      }
      pose.wandVisible = t >= TL.ARC_RAISE_START + 0.22;
      pose.upper = -2.2 * smoothstep(TL.ARC_DRAW_START, TL.ARC_DRAW_END, t);
      pose.crouch = 0;
      pose.armPick = lerp(pose.armPick, 6, smoothstep(TL.ARC_RAISE_START, TL.ARC_DRAW_START, t));
    }

    return pose;
  }

  _legMatrix(pose, side) {
    const {
      rigX, bob, crouch, legLeft, legRight, legLiftL, legLiftR,
    } = pose;
    const legScale = clamp(1 - crouch / (VIEW.footY - VIEW.hipY), 0.82, 1);
    const pivot = side === 'left' ? VIEW.legLeft : VIEW.legRight;
    const angle = side === 'left' ? legLeft : legRight;
    const lift = side === 'left' ? legLiftL : legLiftR;
    return compose(
      T(rigX, bob),
      T(0, VIEW.footY),
      S(1, legScale),
      T(0, -VIEW.footY - lift),
      T(pivot[0], pivot[1]),
      R(angle),
      T(-pivot[0], -pivot[1]),
    );
  }

  _matrices(pose) {
    const upperBase = compose(
      T(pose.rigX, pose.bob + pose.crouch),
      R_AT(pose.upper, VIEW.hip[0], VIEW.hip[1]),
    );
    const armPick = compose(
      upperBase,
      R_AT(pose.armPick, VIEW.shoulderPick[0], VIEW.shoulderPick[1]),
    );
    const armMagic = compose(
      upperBase,
      R_AT(pose.armMagic, VIEW.shoulderMagic[0], VIEW.shoulderMagic[1]),
    );
    return {
      upperBase,
      legLeft: this._legMatrix(pose, 'left'),
      legRight: this._legMatrix(pose, 'right'),
      armPick,
      armMagic,
    };
  }

  _drawPart(matrix, name, alpha = 1) {
    const image = this.images[name];
    if (alpha <= 0.002 || !image || !image.complete || !image.naturalWidth) return;
    const box = INK_BOX[name];
    const [sx, sy, ex, ey] = [box[0] - 2, box[1] - 2, box[2] + 2, box[3] + 2];
    const m = BASE.multiply(matrix);
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
    // Rig coordinates are half of the 2× backing-store pixels.
    ctx.drawImage(image, sx, sy, ex - sx, ey - sy, sx / 2, sy / 2, (ex - sx) / 2, (ey - sy) / 2);
    ctx.restore();
  }

  _drawShadow(pose) {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(BASE.a, BASE.b, BASE.c, BASE.d, BASE.e, BASE.f);
    const cx = VIEW.hip[0] + pose.rigX;
    const cy = VIEW.footY + 1.5;
    ctx.translate(cx, cy);
    ctx.scale(1, 0.18);
    const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, 61);
    grad.addColorStop(0, 'rgba(0, 5, 15, 0.5)');
    grad.addColorStop(0.62, 'rgba(0, 5, 15, 0.27)');
    grad.addColorStop(1, 'rgba(0, 5, 15, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, 61, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawSnowballAt(point) {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(BASE.a, BASE.b, BASE.c, BASE.d, BASE.e, BASE.f);
    const r = VIEW.ballRadius;
    const glow = ctx.createRadialGradient(point.x, point.y, r * 0.65, point.x, point.y, r * 1.9);
    glow.addColorStop(0, 'rgba(193, 239, 255, 0.42)');
    glow.addColorStop(1, 'rgba(170, 229, 255, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(point.x, point.y, r * 1.9, 0, Math.PI * 2);
    ctx.fill();
    const grad = ctx.createRadialGradient(
      point.x - r * 0.34, point.y - r * 0.38, r * 0.08,
      point.x, point.y, r * 1.06,
    );
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.48, '#eefaff');
    grad.addColorStop(0.82, '#c8e9fb');
    grad.addColorStop(1, '#92c1e2');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(point.x, point.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(196, 232, 250, 0.58)';
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.arc(point.x - r * 0.28, point.y - r * 0.32, r * 0.21, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawWand(armMagicMatrix, alpha = 1) {
    if (alpha <= 0.002) return;
    const ctx = this.ctx;
    const m = BASE.multiply(armMagicMatrix);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
    const [sx, sy] = this._wandStart;
    const [tx, ty] = this._wandTipLocal;
    const glow = ctx.createLinearGradient(sx, sy, tx, ty);
    glow.addColorStop(0, 'rgba(255, 238, 180, 0.3)');
    glow.addColorStop(0.55, '#ffe19a');
    glow.addColorStop(1, '#fffbe7');
    ctx.shadowColor = 'rgba(255, 224, 138, 0.95)';
    ctx.shadowBlur = 15;
    ctx.strokeStyle = glow;
    ctx.lineWidth = 2.7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.shadowBlur = 13;
    ctx.fillStyle = 'rgba(255, 240, 183, 0.26)';
    ctx.beginPath();
    ctx.arc(tx, ty, 7.2, 0, Math.PI * 2);
    ctx.fill();
    // A tiny four-point star crowns the wand.
    const ro = 11.2;
    const ri = 2.5;
    ctx.fillStyle = '#fff6cf';
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 4;
      const rr = i % 2 === 0 ? ro : ri;
      const px = tx + Math.cos(a) * rr;
      const py = ty + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(tx, ty, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _render(pose, matrices, pickHandWorld) {
    if (!this.loaded || !this.ctx) return;
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, VIEW.w * 2, VIEW.h * 2);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    this._drawShadow(pose);
    this._drawPart(matrices.legLeft, 'legLeft');
    this._drawPart(matrices.legRight, 'legRight');
    // Once her left arm sweeps far across the top arc, let it pass behind her
    // head and upper body so her face stays readable. The wand re-emerges on
    // the open side and the trail still leads into the starry sky.
    const armBehind = smoothstep(126, 158, -pose.armMagic);
    if (armBehind > 0.002) {
      this._drawPart(matrices.armMagic, 'armMagic', armBehind);
      if (this._showWand) this._drawWand(matrices.armMagic, armBehind);
    }
    this._drawPart(matrices.upperBase, 'upper');
    this._drawPart(matrices.armPick, 'armPick');
    const armInFront = 1 - armBehind;
    if (armInFront > 0.002) {
      this._drawPart(matrices.armMagic, 'armMagic', armInFront);
      if (this._showWand) this._drawWand(matrices.armMagic, armInFront);
    }
    if (this._showHandBall) this._drawSnowballAt(pickHandWorld);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  update(t, time, state = {}) {
    const lift = state.lift ?? 0;

    if (t < TL.WALK_START - 0.16) {
      this.layer.style.opacity = '0';
      this.layer.style.visibility = 'hidden';
      this.setBallHand(false);
      this.setWand(false);
      if (this.el.groundBall) this.el.groundBall.style.opacity = '0';
      if (this.el.thrownBall) this.el.thrownBall.style.opacity = '0';
      this._pickHandLayer = null;
      this._wandTipLayer = null;
      return;
    }
    if (lift >= 1 || t > TL.ASCEND_START + TL.ASCEND_DURATION * 0.72) {
      this.layer.style.opacity = '0';
      this.layer.style.visibility = 'hidden';
      this.setBallHand(false);
      this.setWand(false);
      if (this.el.thrownBall) this.el.thrownBall.style.opacity = '0';
      this._pickHandLayer = null;
      this._wandTipLayer = null;
      return;
    }

    this.layer.style.visibility = 'visible';
    const fadeIn = smoothstep(TL.WALK_START - 0.16, TL.WALK_START + 0.16, t);
    const fadeOut = 1 - smoothstep(0.06, 0.66, lift);
    this.layer.style.opacity = String(Math.min(fadeIn, fadeOut));

    const pose = this._poseAt(t, time);
    const matrices = this._matrices(pose);
    const pickHandWorld = pointOf(matrices.armPick, VIEW.handPick);
    const wandTipWorld = pointOf(matrices.armMagic, this._wandTipLocal);
    this._pickHandLayer = { x: pickHandWorld.x * this.scale, y: pickHandWorld.y * this.scale };
    this._wandTipLayer = { x: wandTipWorld.x * this.scale, y: wandTipWorld.y * this.scale };
    this._framePose = pose;

    // Footsteps on the snow keep their old cadence / click sound.
    if (t < TL.WALK_END) {
      const phase = Math.max(0, t - TL.WALK_START) * 7.45;
      const stepIndex = Math.floor(phase / Math.PI);
      if (
        this.lastStepIndex >= 0
        && stepIndex !== this.lastStepIndex
        && t > TL.WALK_START + 0.22
        && t < TL.WALK_END - 0.18
        && this.onFootstep
      ) {
        const side = stepIndex % 2 === 0 ? -1 : 1;
        this.onFootstep(
          pose.x + side * 18 * this.scale,
          this.groundY + 17,
          side,
          time,
        );
      }
      this.lastStepIndex = stepIndex;
    }

    // Move the stage-space layer box once per frame, as before.
    const left = pose.x - this.girlW / 2;
    this.layer.style.transform = `translate3d(${left.toFixed(2)}px, ${this.baseTop.toFixed(2)}px, 0)`;

    this.setWand(pose.wandVisible);
    this.setBallHand(pose.inHand);
    this._render(pose, matrices, pickHandWorld);

    const ground = this.el.groundBall;
    if (ground) {
      const transfer = pose.groundBallTransfer;
      ground.style.opacity = String(pose.groundBallOpacity * (transfer >= 0.995 ? 0 : 1));
      if (pose.groundBallOpacity > 0.01 && transfer < 0.995) {
        const base = this.groundBallBasePoint();
        const dx = this._pickHandLayer.x - base.x;
        const dy = this._pickHandLayer.y - base.y;
        const arc = Math.sin(transfer * Math.PI) * this.girlH * 0.14;
        ground.style.transform = `translate(${(dx * transfer).toFixed(2)}px, ${(dy * transfer - arc).toFixed(2)}px) scale(${(1 - 0.15 * transfer).toFixed(3)}) rotate(${(transfer * 140).toFixed(1)}deg)`;
      } else {
        ground.style.transform = 'translate(0px, 0px) scale(1)';
      }
    }

    // The snowball peels off her palm at release and grows toward the viewer.
    const thrown = this.el.thrownBall;
    if (thrown) {
      if (t >= TL.RELEASE && t < TL.IMPACT) {
        if (!this._throwFrom) {
          this._throwFrom = {
            x: this._pickHandLayer.x,
            y: this._pickHandLayer.y,
            targetX: this.w * 0.5 - left,
            targetY: this.h * 0.42 - this.baseTop,
          };
        }
        const p = clamp((t - TL.RELEASE) / (TL.IMPACT - TL.RELEASE), 0, 1);
        const eased = easeInOutSine(p);
        const from = this._throwFrom;
        const bx = lerp(from.x, from.targetX, eased);
        const by = lerp(from.y, from.targetY, eased) - Math.sin(p * Math.PI) * this.girlH * 0.12;
        const scale = lerp(0.72, 2.75, Math.pow(p, 1.45));
        thrown.style.opacity = String(smoothstep(0, 0.08, p));
        thrown.style.transform = `translate(${bx.toFixed(2)}px, ${by.toFixed(2)}px) scale(${scale.toFixed(3)}) rotate(${(p * 260).toFixed(1)}deg)`;
      } else {
        if (t >= TL.IMPACT) this._throwFrom = null;
        thrown.style.opacity = '0';
      }
    }
  }

  getWandTip(stageRect) {
    if (!this._wandTipLayer || !this.ctx) return null;
    const rect = this.layer.getBoundingClientRect();
    return {
      x: rect.left + this._wandTipLayer.x - stageRect.left,
      y: rect.top + this._wandTipLayer.y - stageRect.top,
    };
  }

  getPickHand(stageRect) {
    if (!this._pickHandLayer || !this.ctx) return null;
    const rect = this.layer.getBoundingClientRect();
    return {
      x: rect.left + this._pickHandLayer.x - stageRect.left,
      y: rect.top + this._pickHandLayer.y - stageRect.top,
    };
  }
}
