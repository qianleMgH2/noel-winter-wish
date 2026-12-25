import {
  clamp,
  lerp,
  smoothstep,
  easeInOutCubic,
  easeOutCubic,
} from './utils.js';
import { TL, WINTER_SCROLL } from './timeline.js';

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;

function easeInOutSine(t) {
  return -(Math.cos(Math.PI * clamp(t, 0, 1)) - 1) / 2;
}

/* The supplied blue-haired character is kept pixel-faithful.  The artwork is
 * split into layered, rounded-joint pieces.  To keep every cut edge sealed,
 * the walk swings each whole leg from the hip and the bow applies one shared
 * affine matrix to the complete figure.  Both arms use two-bone IK for the
 * reach, throw, and wand pose.  Coordinates below are in a 400 × 520 rig
 * space backed by an 800 × 1040 canvas. */
const VIEW = Object.freeze({
  w: 400,
  h: 520,
  footY: 500,
  hip: [200, 303.296],
  hipLeft: [180.105, 303.296],
  hipRight: [220.455, 303.296],
  shoulderPick: [164.414, 185.609],
  shoulderMagic: [223.257, 185.609],
  elbowPick: [148.162, 260.704],
  handPick: [136.393, 320.108],
  elbowMagic: [241.751, 264.067],
  handMagic: [243.992, 320.108],
  kneeLeft: [174.501, 374.468],
  ankleLeft: [173.38, 446.201],
  kneeRight: [214.851, 374.468],
  ankleRight: [219.895, 447.321],
  ballRadius: 8.4,
  wandLength: 45,
});

const PART_URLS = Object.freeze({
  upper: new URL('../assets/character/upper.png', import.meta.url).href,
  legLThigh: new URL('../assets/character/leg-left-thigh.png', import.meta.url).href,
  legLShin: new URL('../assets/character/leg-left-shin.png', import.meta.url).href,
  legLFoot: new URL('../assets/character/leg-left-foot.png', import.meta.url).href,
  legRThigh: new URL('../assets/character/leg-right-thigh.png', import.meta.url).href,
  legRShin: new URL('../assets/character/leg-right-shin.png', import.meta.url).href,
  legRFoot: new URL('../assets/character/leg-right-foot.png', import.meta.url).href,
  armPickUpper: new URL('../assets/character/arm-pick-upper.png', import.meta.url).href,
  armPickFore: new URL('../assets/character/arm-pick-fore.png', import.meta.url).href,
  armMagicUpper: new URL('../assets/character/arm-magic-upper.png', import.meta.url).href,
  armMagicFore: new URL('../assets/character/arm-magic-fore.png', import.meta.url).href,
});

// Tight alpha bounds of the 800 × 1040 PNGs (backing-store pixels).
const INK_BOX = Object.freeze({
  upper: [302, 127, 482, 621],
  legLThigh: [301, 605, 381, 779],
  legLShin: [326, 720, 374, 919],
  legLFoot: [296, 867, 371, 991],
  legRThigh: [379, 605, 465, 781],
  legRShin: [402, 718, 465, 923],
  legRFoot: [396, 867, 462, 1001],
  armPickUpper: [269, 349, 341, 553],
  armPickFore: [259, 491, 320, 649],
  armMagicUpper: [428, 339, 528, 563],
  armMagicFore: [441, 494, 530, 660],
});

const BASE = new DOMMatrix([2, 0, 0, 2, 0, 0]);
const T = (x, y) => new DOMMatrix().translate(x, y);
const R_AT = (deg, px, py) => new DOMMatrix().translate(px, py).rotate(deg).translate(-px, -py);
const compose = (...matrices) => matrices.reduce((out, m) => out.multiply(m), new DOMMatrix());
const pointOf = (m, [x, y]) => {
  const p = m.transformPoint(new DOMPoint(x, y));
  return { x: p.x, y: p.y };
};
const mix = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });
const pointInQuad = (a, c, b, t) => {
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
};

const length = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const ARM_PICK = Object.freeze([length(VIEW.shoulderPick, VIEW.elbowPick), length(VIEW.elbowPick, VIEW.handPick)]);
const ARM_MAGIC = Object.freeze([length(VIEW.shoulderMagic, VIEW.elbowMagic), length(VIEW.elbowMagic, VIEW.handMagic)]);
const LEG_LEFT = Object.freeze([length(VIEW.hipLeft, VIEW.kneeLeft), length(VIEW.kneeLeft, VIEW.ankleLeft)]);
const LEG_RIGHT = Object.freeze([length(VIEW.hipRight, VIEW.kneeRight), length(VIEW.kneeRight, VIEW.ankleRight)]);
const REST_PICK_VEC = Object.freeze([VIEW.handPick[0] - VIEW.shoulderPick[0], VIEW.handPick[1] - VIEW.shoulderPick[1]]);
const REST_MAGIC_VEC = Object.freeze([VIEW.handMagic[0] - VIEW.shoulderMagic[0], VIEW.handMagic[1] - VIEW.shoulderMagic[1]]);
const BEND_BALL = Object.freeze({ x: 154, y: 426 });
const WIND_TARGET = Object.freeze({ x: 94, y: 122 });
const WIND_CONTROL = Object.freeze({ x: 80, y: 150 });
const FOLLOW_TARGET = Object.freeze({ x: 96, y: 258 });
const WALK_RATE = 6.3;
// A bow is one continuous affine bend of the whole intact figure.  Nothing is
// hinged away from her waist or shorts, so the art can never open a seam.
const BOW = Object.freeze({
  anchorX: 200,
  anchorY: VIEW.footY,
  dx: 10,
  sx: 0.95,
  sy: 0.68,
  rot: -18,
  shearDeg: 10,
});

// 2-bone solve.  `bend` = +1 / -1 simply selects which side of the root→target
// line the elbow or knee sits on.  Targets beyond reach are clamped smoothly.
function solveTwoBone(root, target, l1, l2, bend) {
  let dx = target.x - root.x;
  let dy = target.y - root.y;
  let d = Math.hypot(dx, dy);
  if (d < 1e-5) {
    dx = 0;
    dy = 1;
    d = 1e-5;
  }
  const ux = dx / d;
  const uy = dy / d;
  const reach = clamp(d, Math.abs(l1 - l2) + 0.01, l1 + l2 - 0.001);
  const base = Math.atan2(dy, dx);
  const cosA = clamp((l1 * l1 + reach * reach - l2 * l2) / (2 * l1 * reach), -1, 1);
  const angle = base + bend * Math.acos(cosA);
  return {
    elbow: { x: root.x + l1 * Math.cos(angle), y: root.y + l1 * Math.sin(angle) },
    end: { x: root.x + ux * reach, y: root.y + uy * reach },
    reached: reach,
  };
}

// A rigid transform that carries rest joint A→posed A and rest AB→posed AB.
function orient(restA, restB, posedA, posedB) {
  const restAngle = Math.atan2(restB[1] - restA[1], restB[0] - restA[0]);
  const posedAngle = Math.atan2(posedB.y - posedA.y, posedB.x - posedA.x);
  return new DOMMatrix()
    .translate(posedA.x, posedA.y)
    .rotate((posedAngle - restAngle) / RAD)
    .translate(-restA[0], -restA[1]);
}

// Face landmarks in rig space (mapped from the untouched source art).
const FACE = Object.freeze({
  mouth: [192.4, 148.6],
  cheekLeft: [170.8, 144.2],
  cheekRight: [213.2, 143.7],
});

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
    this.groundScroll = 0;

    const $ = (id) => layer.querySelector(`#${id}`);
    this.canvas = $('girlCanvas');
    this.canvas.width = VIEW.w * 2;
    this.canvas.height = VIEW.h * 2;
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

    // Wand follows the forearm; its handle sits just inside her left palm.
    const mx = REST_MAGIC_VEC[0];
    const my = REST_MAGIC_VEC[1];
    const ml = Math.hypot(mx, my) || 1;
    this._wandDir = [mx / ml, my / ml];
    this._wandStart = [VIEW.handMagic[0] - this._wandDir[0] * 12, VIEW.handMagic[1] - this._wandDir[1] * 12];
    this._wandTipLocal = [
      VIEW.handMagic[0] + this._wandDir[0] * VIEW.wandLength,
      VIEW.handMagic[1] + this._wandDir[1] * VIEW.wandLength,
    ];
  }

  resize(w, h) {
    this.w = w;
    this.h = h;
    this.girlH = clamp(h * 0.4, 252, 356);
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
      this.ballBase = [154, 426];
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
    this.groundScroll = 0;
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
      y: (this.ballBase?.[1] ?? 426) * this.scale,
    };
  }

  _upperMatrix(pose) {
    return compose(T(pose.rigX, pose.crouch), R_AT(pose.upper, VIEW.hip[0], VIEW.hip[1]));
  }

  _bowMatrix(b) {
    return new DOMMatrix()
      .translate(BOW.anchorX + BOW.dx * b, BOW.anchorY)
      .rotate(BOW.rot * b)
      .skewX(BOW.shearDeg * b)
      .scale(lerp(1, BOW.sx, b), lerp(1, BOW.sy, b))
      .translate(-BOW.anchorX, -BOW.anchorY);
  }

  /** One deterministic, frame-accurate pose for time t (seconds since start). */
  _poseAt(t, time) {
    const baseBreathe = Math.sin(time * 1.35) * 0.55;
    const pose = {
      x: this.centerX,
      rigX: Math.sin(time * 0.82) * 0.7,
      crouch: Math.max(0, Math.sin(time * 1.15)) * 0.45,
      upper: baseBreathe,
      phase: 'rest',
      bend: 0,
      walkAmp: 0,
      bodyMatrix: null,
      rigidLegs: false,
      legLeft: { x: VIEW.ankleLeft[0], y: VIEW.ankleLeft[1], foot: 0 },
      legRight: { x: VIEW.ankleRight[0], y: VIEW.ankleRight[1], foot: 0 },
      handPick: null,
      // Keep the throwing elbow outside her silhouette on the viewer's left.
      pickBend: -1,
      handMagic: null,
      magicBend: 1,
      inHand: false,
      wandVisible: false,
      groundBallOpacity: 0,
      groundBallTransfer: smoothstep(this.transferStart, this.transferEnd, t),
      face: { smile: 0.42, mouthOpen: 0, blush: 0.2 },
    };

    let walk = null;
    let bendReach = 0;
    let throwKind = 'none';
    let windT = 0;
    let swing = 0;
    let follow = 0;
    let settle = 0;
    let arc = null;

    // ── 1. Quiet walk-in: planted / lifted feet and opposite arm swing ───────
    if (t < TL.WALK_END) {
      pose.x = this.walkX(t);
      const phase = Math.max(0, t - TL.WALK_START) * WALK_RATE;
      const p = clamp((t - TL.WALK_START) / (TL.WALK_END - TL.WALK_START), 0, 1);
      const amp = smoothstep(0, 0.12, p) * (1 - smoothstep(0.84, 1, p));
      // Match stride length to the horizontal velocity of the entrance so
      // planted boots stay planted in the snow instead of moonwalking.
      const velocity = (this.walkX(t + 0.016) - this.walkX(t - 0.016)) / 0.032;
      const stride = clamp(velocity / this.scale * (Math.PI / (2 * WALK_RATE)), 0, 20) * amp;
      const lift = 8.5 * amp;
      const cycL = phase;
      const cycR = phase + Math.PI;
      const sinL = Math.sin(cycL);
      const sinR = Math.sin(cycR);
      const liftL = Math.max(0, -sinL) ** 1.35 * lift;
      const liftR = Math.max(0, -sinR) ** 1.35 * lift;
      const rad = Math.PI / 180;
      const legAngle = (hip, ankle, dxOffset) => (
        Math.atan2(ankle[1] - hip[1], ankle[0] - hip[0] + dxOffset)
        - Math.atan2(ankle[1] - hip[1], ankle[0] - hip[0])
      ) / rad;
      const stepL = Math.cos(cycL) * stride;
      const stepR = Math.cos(cycR) * stride;
      pose.legLeft = {
        x: VIEW.ankleLeft[0] + stepL, y: VIEW.ankleLeft[1] - liftL,
        foot: 0, rot: legAngle(VIEW.hipLeft, VIEW.ankleLeft, stepL), lift: liftL,
      };
      pose.legRight = {
        x: VIEW.ankleRight[0] + stepR, y: VIEW.ankleRight[1] - liftR,
        foot: 0, rot: legAngle(VIEW.hipRight, VIEW.ankleRight, stepR), lift: liftR,
      };
      // One rigid matrix per whole leg keeps every knee seam perfectly closed.
      pose.rigidLegs = true;
      pose.rigX = Math.sin(phase) * 1.15 * amp;
      pose.crouch = (0.65 + 0.55 * Math.cos(phase * 2)) * amp;
      pose.upper = lerp(baseBreathe, 0.75 + Math.sin(phase) * 0.65, amp);
      pose.walkAmp = amp;
      pose.phase = 'walk';
      walk = { amp, phase };
    }

    // ── 2. Bow as one continuous figure and reach for the snowball ───────────
    if (t >= TL.BEND_START && t <= TL.PICK_END) {
      const bendUp = smoothstep(TL.BEND_START, TL.BEND_END, t);
      const bendDown = 1 - smoothstep(TL.BEND_END + 0.035, TL.PICK_END, t);
      const b = bendUp * bendDown;
      pose.bend = b;
      pose.bodyMatrix = compose(
        T(pose.rigX, pose.crouch),
        R_AT(pose.upper, VIEW.hip[0], VIEW.hip[1]),
        this._bowMatrix(b),
      );
      pose.shadowX = VIEW.hip[0] + pose.rigX + BOW.dx * b;
      pose.phase = b > 0.035 ? 'bend' : pose.phase;
      pose.face.smile = lerp(pose.face.smile, 0.08, b);
      pose.face.mouthOpen = Math.max(pose.face.mouthOpen, 0.32 * b);
      pose.face.blush = lerp(pose.face.blush, 0.36, b);
      bendReach = smoothstep(0.18, 0.9, b);
    }
    if (t >= TL.BEND_START - 0.22 && t < this.transferEnd + 0.02) {
      pose.groundBallOpacity = smoothstep(TL.BEND_START - 0.22, TL.BEND_START, t);
    }
    pose.inHand = t >= this.transferEnd && t < TL.RELEASE;

    // ── 3. Wind up, release, follow through, and settle ─────────────────────
    if (t >= TL.WIND_START && t < TL.ARC_RAISE_START) {
      const tau = t - TL.RELEASE;
      if (tau < 0) {
        windT = easeInOutSine(clamp((t - TL.WIND_START) / (TL.RELEASE - TL.WIND_START), 0, 1));
        pose.upper = lerp(baseBreathe, -7.5, windT);
        pose.crouch += 2.2 * windT;
        pose.rigX += -2.0 * windT;
        throwKind = 'windup';
        pose.phase = 'windup';
        pose.face.smile = lerp(pose.face.smile, 0.2, windT);
        pose.face.mouthOpen = lerp(pose.face.mouthOpen, 0.12, windT);
      } else {
        swing = easeOutCubic(clamp(tau / 0.22, 0, 1));
        settle = smoothstep(0.28, 0.9, tau);
        follow = 1 - settle;
        pose.upper = lerp(baseBreathe, lerp(-7.5, 5.2, swing), follow);
        pose.crouch += lerp(2.2, 4.3, swing) * follow;
        pose.rigX += lerp(-2.0, 1.6, swing) * follow;
        throwKind = 'release';
        pose.phase = settle < 0.98 ? 'release' : 'rest';
        pose.face.mouthOpen = lerp(0.3, 0.65, swing) * follow;
        pose.face.smile = lerp(0.3, 0.2, swing) * follow + 0.42 * settle;
      }
    }

    // ── 4. Raise the left arm, draw the halo, hold it, and lower it ──────────
    if (t >= TL.ARC_RAISE_START) {
      const lowerEnd = TL.ASCEND_START + 0.34;
      if (t < lowerEnd) {
        let theta = Math.atan2(REST_MAGIC_VEC[1], REST_MAGIC_VEC[0]);
        let radius = Math.hypot(REST_MAGIC_VEC[0], REST_MAGIC_VEC[1]);
        let bendSign = 1;
        let stage = 'arc-raise';
        if (t < TL.ARC_DRAW_START) {
          const u = easeInOutSine(clamp((t - TL.ARC_RAISE_START) / (TL.ARC_DRAW_START - TL.ARC_RAISE_START), 0, 1));
          theta = lerp(theta, -5 * RAD, u);
          radius = lerp(136.091, 132, u);
          bendSign = lerp(-1, 1, smoothstep(0.08, 0.82, u));
          stage = 'arc-raise';
        } else if (t < TL.ARC_DRAW_END) {
          const raw = clamp((t - TL.ARC_DRAW_START) / (TL.ARC_DRAW_END - TL.ARC_DRAW_START), 0, 1);
          const u = easeInOutSine(raw);
          // Sweep within the open space on her left side (viewer's right) and
          // above the crown.  Keeping the wrist outside the face silhouette is
          // what makes the halo read as a raised arm rather than a hand poking
          // out from behind her head.
          theta = lerp(-20, -88, u) * RAD + 1.35 * Math.sin(raw * Math.PI * 6) * Math.sin(Math.PI * raw) * RAD;
          radius = lerp(132, 126, u) + 0.9 * Math.sin(raw * Math.PI * 2) * Math.sin(Math.PI * raw);
          bendSign = 1;
          stage = 'arc-draw';
        } else if (t < TL.TRAIL_HOLD_END) {
          const ht = t - TL.ARC_DRAW_END;
          theta = (-88 + Math.sin(ht * 1.9) * 2.1) * RAD;
          radius = 126 + Math.sin(ht * 2.5 + 0.6) * 1.2;
          bendSign = 1;
          stage = 'arc-hold';
        } else {
          const lu = easeInOutSine(clamp((t - TL.TRAIL_HOLD_END) / (lowerEnd - TL.TRAIL_HOLD_END), 0, 1));
          theta = lerp(-88, Math.atan2(REST_MAGIC_VEC[1], REST_MAGIC_VEC[0]) / RAD, lu) * RAD;
          radius = lerp(126 + Math.sin(0.6) * 1.2, 136.091, lu);
          bendSign = lerp(1, -1, smoothstep(0.28, 0.9, lu));
          stage = 'arc-lower';
        }
        const arcSpan = clamp((t - TL.ARC_RAISE_START) / (TL.ARC_DRAW_END - TL.ARC_RAISE_START), 0, 1);
        const pulse = Math.sin(Math.PI * arcSpan);
        pose.upper = baseBreathe + 2.0 * pulse;
        pose.crouch += 1.2 * pulse;
        pose.rigX += -1.2 * pulse;
        arc = { theta, radius, bendSign, stage, pulse };
        pose.phase = stage;
        pose.wandVisible = t >= TL.ARC_RAISE_START + 0.18 && t <= TL.TRAIL_HOLD_END + 0.55;
      }
    }

    // Shoulders after all torso motion has been applied.
    const upperBase = pose.bodyMatrix ?? this._upperMatrix(pose);
    const SwP = pointOf(upperBase, VIEW.shoulderPick);
    const SwM = pointOf(upperBase, VIEW.shoulderMagic);
    // While bowing, both arms should hang under gravity from the shoulders
    // that moved with the bow.  Rotating the relaxed arm targets with the
    // torso made her free arm stick out sideways like a mannequin.
    const restPick = pose.bodyMatrix
      ? pointOf(pose.bodyMatrix, VIEW.handPick)
      : { x: SwP.x + REST_PICK_VEC[0], y: SwP.y + REST_PICK_VEC[1] };
    const restMagic = pose.bodyMatrix
      ? { x: SwM.x + 1.5, y: SwM.y + 134.2 }
      : { x: SwM.x + REST_MAGIC_VEC[0], y: SwM.y + REST_MAGIC_VEC[1] };

    pose.handPick = { ...restPick };
    pose.handMagic = { ...restMagic };
    pose.pickBend = 1;
    pose.magicBend = 1;

    // Relaxed counter-swing of the arms during the walk.
    if (walk) {
      const opposite = -Math.cos(walk.phase) * walk.amp;
      pose.handPick.x += 12.0 * opposite;
      pose.handPick.y -= 1.2 * Math.max(0, opposite);
      pose.handMagic.x -= 12.0 * opposite;
      pose.handMagic.y -= 1.2 * Math.max(0, -opposite);
    }

    // Bend: the right palm reaches the little snowball as the torso bows.
    if (pose.bend > 0.0001) {
      pose.handPick = mix(restPick, BEND_BALL, bendReach);
      pose.handMagic.x += 4 * pose.bend;
      pose.handMagic.y -= 1.5 * pose.bend;
    }

    // Wind-up and throw stay left of her face, so no limb ever crosses it.
    if (throwKind === 'windup') {
      pose.handPick = pointInQuad(restPick, WIND_CONTROL, WIND_TARGET, windT);
      pose.handMagic.x += 8 * windT;
      pose.handMagic.y -= 4 * windT;
      pose.pickBend = -1;
    } else if (throwKind === 'release') {
      const down = pointInQuad(WIND_TARGET, WIND_CONTROL, FOLLOW_TARGET, swing);
      pose.handPick = mix(down, restPick, settle);
      pose.handMagic.x += 15 * follow;
      pose.handMagic.y -= 8 * follow;
      pose.pickBend = -1;
    }

    // Arc: the wand hand travels through the open space above her right-side
    // shoulder (viewer's right), never behind her face or ears.
    if (arc) {
      pose.handMagic = { x: SwM.x + Math.cos(arc.theta) * arc.radius, y: SwM.y + Math.sin(arc.theta) * arc.radius };
      pose.magicBend = arc.bendSign;
      pose.handPick = { x: restPick.x - 4.5 * arc.pulse, y: restPick.y + 1.0 * arc.pulse };
    }

    // ── 5. A face that actually performs along with the body ────────────────
    const face = pose.face;
    if (walk) {
      face.smile = 0.42;
      face.mouthOpen = 0.035 + 0.035 * Math.max(0, Math.sin(walk.phase * 0.5)) * walk.amp;
      face.blush = 0.24;
    }
    if (arc) {
      const u = clamp((t - TL.ARC_DRAW_START) / (TL.ARC_DRAW_END - TL.ARC_DRAW_START), 0, 1);
      const seen = smoothstep(0.02, 0.4, u);
      const joyful = smoothstep(0.35, 1, u);
      if (t < TL.ARC_DRAW_START) {
        face.smile = 0.45;
        face.mouthOpen = 0.18 + 0.12 * Math.sin(Math.PI * clamp((t - TL.ARC_RAISE_START) / (TL.ARC_DRAW_START - TL.ARC_RAISE_START), 0, 1));
      } else if (t < TL.ARC_DRAW_END) {
        face.smile = lerp(0.4, 0.92, joyful);
        face.mouthOpen = lerp(0.32, 0.18, seen) + 0.1 * Math.sin(u * Math.PI);
      } else {
        const calm = smoothstep(TL.TRAIL_HOLD_END, TL.TRAIL_HOLD_END + 0.75, t);
        face.smile = lerp(0.92, 0.5, calm);
        face.mouthOpen = lerp(0.2 + 0.055 * (0.5 + 0.5 * Math.sin((t - TL.ARC_DRAW_END) * 2.2)), 0, calm);
      }
      face.blush = lerp(0.25, 0.55, joyful) * (1 - 0.3 * smoothstep(TL.TRAIL_HOLD_END, TL.TRAIL_HOLD_END + 0.8, t));
    }
    if (throwKind === 'release' && t - TL.RELEASE < 0.85) {
      face.blush = Math.max(face.blush, 0.42);
    }
    return pose;
  }

  _matrices(pose) {
    const upperBase = pose.bodyMatrix ?? this._upperMatrix(pose);

    const roots = {
      left: { x: VIEW.hipLeft[0] + pose.rigX, y: VIEW.hipLeft[1] + pose.crouch },
      right: { x: VIEW.hipRight[0] + pose.rigX, y: VIEW.hipRight[1] + pose.crouch },
    };
    let legL = null;
    let legR = null;
    let legLThigh;
    let legLShin;
    let legLFoot;
    let legRThigh;
    let legRShin;
    let legRFoot;

    if (pose.bodyMatrix) {
      // The entire intact figure shares one bow matrix: hips, knees and ankles
      // cannot pull apart because no joint is cut loose during the bow.
      legLThigh = legLShin = legLFoot = upperBase;
      legRThigh = legRShin = legRFoot = upperBase;
    } else if (pose.rigidLegs) {
      // A calm real stride: each straight leg swings as one unbroken piece and
      // only lifts a little in the air.  Keeping the knee closed avoids the
      // cut-out seam, and velocity-matched stride length avoids foot sliding.
      const legMatrix = (side, hip, config) => compose(
        T(pose.rigX, pose.crouch - (config.lift || 0)),
        R_AT(config.rot || 0, hip[0], hip[1]),
      );
      const matrixL = legMatrix('left', VIEW.hipLeft, pose.legLeft);
      const matrixR = legMatrix('right', VIEW.hipRight, pose.legRight);
      legLThigh = legLShin = legLFoot = matrixL;
      legRThigh = legRShin = legRFoot = matrixR;
    } else {
      // Raised-leg / pickup fallback poses still use the rounded-joint IK.
      legL = solveTwoBone(roots.left, pose.legLeft, LEG_LEFT[0], LEG_LEFT[1], 1);
      legR = solveTwoBone(roots.right, pose.legRight, LEG_RIGHT[0], LEG_RIGHT[1], -1);
      legLThigh = orient(VIEW.hipLeft, VIEW.kneeLeft, roots.left, legL.elbow);
      legLShin = orient(VIEW.kneeLeft, VIEW.ankleLeft, legL.elbow, legL.end);
      legLFoot = T(legL.end.x - VIEW.ankleLeft[0], legL.end.y - VIEW.ankleLeft[1])
        .multiply(R_AT(pose.legLeft.foot, VIEW.ankleLeft[0], VIEW.ankleLeft[1]));
      legRThigh = orient(VIEW.hipRight, VIEW.kneeRight, roots.right, legR.elbow);
      legRShin = orient(VIEW.kneeRight, VIEW.ankleRight, legR.elbow, legR.end);
      legRFoot = T(legR.end.x - VIEW.ankleRight[0], legR.end.y - VIEW.ankleRight[1])
        .multiply(R_AT(pose.legRight.foot, VIEW.ankleRight[0], VIEW.ankleRight[1]));
    }

    const shoulderPick = pointOf(upperBase, VIEW.shoulderPick);
    const pick = solveTwoBone(shoulderPick, pose.handPick, ARM_PICK[0], ARM_PICK[1], pose.pickBend);
    const armPickUpper = orient(VIEW.shoulderPick, VIEW.elbowPick, shoulderPick, pick.elbow);
    const armPickFore = orient(VIEW.elbowPick, VIEW.handPick, pick.elbow, pick.end);

    const shoulderMagic = pointOf(upperBase, VIEW.shoulderMagic);
    const magic = solveTwoBone(shoulderMagic, pose.handMagic, ARM_MAGIC[0], ARM_MAGIC[1], pose.magicBend);
    const armMagicUpper = orient(VIEW.shoulderMagic, VIEW.elbowMagic, shoulderMagic, magic.elbow);
    const armMagicFore = orient(VIEW.elbowMagic, VIEW.handMagic, magic.elbow, magic.end);

    return {
      upperBase, legL, legR,
      legLThigh, legLShin, legLFoot,
      legRThigh, legRShin, legRFoot,
      armPickUpper, armPickFore, armMagicUpper, armMagicFore,
      pickHandWorld: pick.end,
    };
  }

  _drawPart(matrix, name, alpha = 1) {
    const image = this.images[name];
    if (alpha <= 0.002 || !image || !image.complete || !image.naturalWidth) return;
    const box = INK_BOX[name];
    const [sx, sy, ex, ey] = [box[0] - 2, box[1] - 2, box[2] + 2, box[3] + 2];
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
    // Rig coordinates are half of the 2× backing-store pixels.
    ctx.drawImage(image, sx, sy, ex - sx, ey - sy, sx / 2, sy / 2, (ex - sx) / 2, (ey - sy) / 2);
    ctx.restore();
  }

  _drawShadow(pose) {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(BASE.a, BASE.b, BASE.c, BASE.d, BASE.e, BASE.f);
    const cx = pose.shadowX ?? (VIEW.hip[0] + pose.rigX);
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

  _drawSnowMound() {
    // A soft snow drift grows up from the real ground (rig y≈500) to cradle
    // the snowball at rig y≈430, so the ball never floats in mid-air.
    const ctx = this.ctx;
    const cx = 154;
    ctx.save();
    ctx.setTransform(BASE.a, BASE.b, BASE.c, BASE.d, BASE.e, BASE.f);
    const grad = ctx.createLinearGradient(cx - 35, 433, cx + 45, 506);
    grad.addColorStop(0, '#eaf5fd');
    grad.addColorStop(0.38, '#c9deef');
    grad.addColorStop(0.76, '#a0bdd5');
    grad.addColorStop(1, '#7f9fb9');
    ctx.fillStyle = grad;
    // Broad base plus a rounded crown — one continuous drift, not a disc.
    ctx.beginPath();
    ctx.ellipse(cx, 490, 62, 20, 0.02, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx - 2, 463, 42, 29, -0.05, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx + 1, 447, 24, 19, -0.06, 0, TAU);
    ctx.fill();
    const sheen = ctx.createRadialGradient(cx - 8, 446, 2, cx - 8, 446, 34);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.68)');
    sheen.addColorStop(0.62, 'rgba(236, 248, 255, 0.26)');
    sheen.addColorStop(1, 'rgba(236, 248, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.beginPath();
    ctx.ellipse(cx - 8, 448, 30, 18, -0.08, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(111, 145, 174, 0.32)';
    ctx.beginPath();
    ctx.ellipse(cx + 18, 480, 24, 6, -0.2, 0, TAU);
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
    const grad = ctx.createRadialGradient(point.x - r * 0.34, point.y - r * 0.38, r * 0.08, point.x, point.y, r * 1.06);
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
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.transform(armMagicMatrix.a, armMagicMatrix.b, armMagicMatrix.c, armMagicMatrix.d, armMagicMatrix.e, armMagicMatrix.f);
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

  /** Warm cheek blush and an animated mouth in the torso's space. The original
   *  artwork's open eyes are kept untouched: there is deliberately no blink. */
  _drawExpression(upperBase, pose) {
    const ctx = this.ctx;
    const face = pose.face;

    ctx.save();
    ctx.transform(upperBase.a, upperBase.b, upperBase.c, upperBase.d, upperBase.e, upperBase.f);

    // Soft cheek glow: it warms up when she is concentrating or delighted.
    if (face.blush > 0.01) {
      for (const [cx, cy, radius] of [[FACE.cheekLeft[0], FACE.cheekLeft[1], 10.5], [FACE.cheekRight[0], FACE.cheekRight[1], 10.5]]) {
        const g = ctx.createRadialGradient(cx, cy, 0.4, cx, cy, radius);
        g.addColorStop(0, `rgba(255, 118, 140, ${(0.34 * face.blush).toFixed(3)})`);
        g.addColorStop(0.58, `rgba(255, 126, 146, ${(0.16 * face.blush).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255, 126, 146, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(cx, cy, radius, radius * 0.66, 0, 0, TAU);
        ctx.fill();
      }
    }

    // Mouth: patch the tiny neutral mark then draw the current expression.
    const [mx, my] = FACE.mouth;
    const smile = clamp(face.smile, 0, 1);
    const open = clamp(face.mouthOpen, 0, 1);
    const patch = ctx.createLinearGradient(0, my - 3.3, 0, my + 3.3);
    patch.addColorStop(0, '#f4cbbd');
    patch.addColorStop(0.5, '#f9d9ca');
    patch.addColorStop(1, '#fbdfd0');
    ctx.fillStyle = patch;
    ctx.beginPath();
    ctx.ellipse(mx, my, 4.6, 2.75, 0, 0, TAU);
    ctx.fill();

    if (open > 0.055) {
      const width = lerp(3.9, 6.2, smoothstep(0.06, 0.85, open)) + 1.05 * smile;
      const height = 1.0 + 3.8 * open + 0.65 * smile;
      ctx.fillStyle = '#6c3e4b';
      ctx.beginPath();
      ctx.ellipse(mx, my + 0.25, width * 0.5, height * 0.5, 0, 0, TAU);
      ctx.fill();
      if (height > 1.8) {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(mx, my + 0.25, width * 0.5, height * 0.5, 0, 0, TAU);
        ctx.clip();
        ctx.fillStyle = '#d98d96';
        ctx.beginPath();
        ctx.ellipse(mx, my + height * 0.5 + 0.25, width * 0.34, height * 0.36, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
      ctx.strokeStyle = 'rgba(125, 69, 78, 0.85)';
      ctx.lineWidth = 0.55;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(mx - width * 0.48, my - 0.1 * smile);
      ctx.quadraticCurveTo(mx, my - height * 0.52 - 0.55 * smile, mx + width * 0.48, my - 0.1 * smile);
      ctx.stroke();
    } else {
      const width = 3.05 + 1.75 * smile;
      const cornerLift = 1.0 * smile;
      ctx.strokeStyle = '#965c63';
      ctx.lineWidth = 0.78;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(mx - width * 0.5, my - cornerLift);
      ctx.quadraticCurveTo(mx, my + 0.8 + 1.35 * smile, mx + width * 0.5, my - cornerLift);
      ctx.stroke();
    }
    ctx.restore();
  }

  _render(pose, matrices, pickHandWorld) {
    if (!this.loaded || !this.ctx) return;
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, VIEW.w * 2, VIEW.h * 2);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.setTransform(BASE.a, BASE.b, BASE.c, BASE.d, BASE.e, BASE.f);

    this._drawShadow(pose);
    this._drawSnowMound();

    // Feet planted on the snow, knees bending through their shared seams.
    this._drawPart(matrices.legLThigh, 'legLThigh');
    this._drawPart(matrices.legLShin, 'legLShin');
    this._drawPart(matrices.legLFoot, 'legLFoot');
    this._drawPart(matrices.legRThigh, 'legRThigh');
    this._drawPart(matrices.legRShin, 'legRShin');
    this._drawPart(matrices.legRFoot, 'legRFoot');

    // When the wand sweeps over her head, that arm passes behind her hair —
    // just like a real arm behind the head — so it never cuts across her face.
    const wandDeg = Math.atan2(pose.handMagic.y - pointOf(matrices.upperBase, VIEW.shoulderMagic).y, pose.handMagic.x - pointOf(matrices.upperBase, VIEW.shoulderMagic).x) / RAD;
    this._drawPart(matrices.upperBase, 'upper');
    this._drawExpression(matrices.upperBase, pose);

    this._drawPart(matrices.armPickUpper, 'armPickUpper');
    this._drawPart(matrices.armPickFore, 'armPickFore');
    if (this._showHandBall) this._drawSnowballAt(pickHandWorld);

    this._drawPart(matrices.armMagicUpper, 'armMagicUpper');
    this._drawPart(matrices.armMagicFore, 'armMagicFore');
    if (this._showWand) this._drawWand(matrices.armMagicFore);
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
    // Ride the same downward winter-ground scroll as the backdrop and
    // footprints. Her feet therefore stay planted in the snow while the
    // camera tilts up and she leaves the frame naturally with the ground.
    this.groundScroll = lift * this.h * WINTER_SCROLL;
    const pickHandWorld = matrices.pickHandWorld;
    const wandTipWorld = pointOf(matrices.armMagicFore, this._wandTipLocal);
    this._pickHandLayer = { x: pickHandWorld.x * this.scale, y: pickHandWorld.y * this.scale };
    this._wandTipLayer = { x: wandTipWorld.x * this.scale, y: wandTipWorld.y * this.scale };
    this._framePose = pose;

    if (t < TL.WALK_END) {
      const phase = Math.max(0, t - TL.WALK_START) * WALK_RATE;
      const stepIndex = Math.floor(phase / Math.PI);
      if (
        this.lastStepIndex >= 0
        && stepIndex !== this.lastStepIndex
        && t > TL.WALK_START + 0.22
        && t < TL.WALK_END - 0.18
        && this.onFootstep
      ) {
        const side = stepIndex % 2 === 0 ? -1 : 1;
        this.onFootstep(pose.x + side * 18 * this.scale, this.groundY + 17, side, time);
      }
      this.lastStepIndex = stepIndex;
    }

    const left = pose.x - this.girlW / 2;
    this.layer.style.transform = `translate3d(${left.toFixed(2)}px, ${(this.baseTop + this.groundScroll).toFixed(2)}px, 0)`;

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
