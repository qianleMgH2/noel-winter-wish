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

function rotateAbout(el, angle, cx, cy) {
  if (!el) return;
  if (Math.abs(angle) < 0.001) el.removeAttribute('transform');
  else el.setAttribute('transform', `rotate(${angle.toFixed(3)} ${cx} ${cy})`);
}

/**
 * The little snow girl is an original vector illustration with a compact,
 * hand-posed rig. Her head is about one sixth of her body height — deliberately
 * grown-up proportions, so she reads as a gentle fairytale character rather
 * than a chibi doll.
 */
export class GirlController {
  constructor(layer, { onFootstep } = {}) {
    this.layer = layer;
    this.onFootstep = onFootstep ?? null;
    this.w = 0;
    this.h = 0;
    this.girlH = 280;
    this.girlW = 140;
    this.centerX = 195;
    this.startX = 78;
    this.groundY = 750;
    this.baseTop = 470;
    this.lastStepIndex = -1;
    this.transferStart = TL.BEND_END - 0.16;
    this.transferEnd = TL.PICK_END - 0.12;

    const $ = (id) => layer.querySelector(`#${id}`);
    this.el = {
      svg: $('girlSvg'),
      rig: $('girlRig'),
      shadow: $('girlShadow'),
      upper: $('girlUpper'),
      head: $('girlHead'),
      legFront: $('legFront'),
      legBack: $('legBack'),
      armPick: $('armPick'),
      armMagic: $('armMagic'),
      skirt: $('girlSkirt'),
      hairBack: $('girlHairBack'),
      wand: $('starWand'),
      wandTip: $('wandTip'),
      groundBall: $('groundBall'),
      handBall: $('handBall'),
      handPickPoint: $('handPickPoint'),
      thrownBall: $('thrownBall'),
      flakesOnBall: layer.querySelectorAll('.ball-speck'),
    };
  }

  resize(w, h) {
    this.w = w;
    this.h = h;
    this.girlH = clamp(h * 0.35, 224, 322);
    this.girlW = this.girlH * 0.5;
    this.centerX = w * 0.5;
    this.startX = w * 0.2;
    this.groundY = h * 0.89;
    this.baseTop = this.groundY + 5 - (452 / 480) * this.girlH;
    this.layer.style.width = `${this.girlW}px`;
    this.layer.style.height = `${this.girlH}px`;
    if (this.el.groundBall) {
      this.ballBaseX = (164 / 240) * this.girlW;
      this.ballBaseY = (421 / 480) * this.girlH;
      const diameter = (25 / 480) * this.girlH;
      this.el.groundBall.style.left = `${this.ballBaseX - diameter / 2}px`;
      this.el.groundBall.style.top = `${this.ballBaseY - diameter / 2}px`;
      this.el.groundBall.style.width = `${diameter}px`;
      this.el.groundBall.style.height = `${diameter}px`;
    }
  }

  reset() {
    this.lastStepIndex = -1;
    this._throwFrom = null;
    this.layer.style.visibility = 'hidden';
    this.layer.style.opacity = '0';
    this.layer.style.transform = 'translate3d(-999px, 0, 0)';
    this.setBallHand(false);
    this.setWand(false);
    if (this.el.groundBall) {
      this.el.groundBall.style.opacity = '0';
      this.el.groundBall.style.transform = 'translate(0px, 0px) scale(1)';
    }
    if (this.el.thrownBall) this.el.thrownBall.style.opacity = '0';
    if (this.el.shadow) this.el.shadow.style.opacity = '0.38';
  }

  setBallHand(visible) {
    if (this.el.handBall) this.el.handBall.style.opacity = visible ? '1' : '0';
  }

  setWand(visible) {
    if (this.el.wand) this.el.wand.style.opacity = visible ? '1' : '0';
  }

  applyPose(pose) {
    const { rig, upper, head, legFront, legBack, armPick, armMagic, skirt, shadow } = this.el;
    if (rig) {
      const bobY = (pose.crouch ?? 0) + (pose.bob ?? 0);
      rig.setAttribute('transform', `translate(${(pose.rigX ?? 0).toFixed(2)} ${bobY.toFixed(2)})`);
    }
    rotateAbout(upper, pose.upper ?? 0, 120, 295);
    rotateAbout(head, pose.head ?? 0, 120, 193);
    rotateAbout(legFront, pose.legFront ?? 0, 128, 301);
    rotateAbout(legBack, pose.legBack ?? 0, 112, 301);
    rotateAbout(armPick, pose.armPick ?? 0, 92, 230);
    rotateAbout(armMagic, pose.armMagic ?? 0, 148, 230);
    rotateAbout(skirt, pose.skirt ?? 0, 120, 290);
    if (shadow) shadow.style.opacity = String(0.38 - (pose.crouch ?? 0) * 0.003);
  }

  walkX(t) {
    const p = clamp((t - TL.WALK_START) / (TL.WALK_END - TL.WALK_START), 0, 1);
    return lerp(this.startX, this.centerX, easeInOutCubic(p));
  }

  groundBallBasePoint() {
    return {
      x: this.ballBaseX ?? (164 / 240) * this.girlW,
      y: this.ballBaseY ?? (421 / 480) * this.girlH,
    };
  }

  update(t, time, state = {}) {
    const lift = state.lift ?? 0;
    const liftPx = lift * this.h * 0.56;

    if (t < TL.WALK_START - 0.16) {
      this.layer.style.opacity = '0';
      this.layer.style.visibility = 'hidden';
      return;
    }
    if (lift >= 1 || t > TL.ASCEND_START + TL.ASCEND_DURATION * 0.72) {
      this.layer.style.opacity = '0';
      this.layer.style.visibility = 'hidden';
      return;
    }

    this.layer.style.visibility = 'visible';
    const fadeOut = 1 - smoothstep(0.06, 0.66, lift);
    this.layer.style.opacity = String(fadeOut);

    let x = this.centerX;
    let pose = {};
    let groundBallOpacity = 0;
    let groundBallTransfer = 0;
    let inHand = false;
    let wandVisible = false;

    if (t < TL.WALK_END) {
      // ---------------------------- quiet walk ----------------------------
      x = this.walkX(t);
      const walkElapsed = Math.max(0, t - TL.WALK_START);
      const phase = walkElapsed * 7.45;
      const p = clamp((t - TL.WALK_START) / (TL.WALK_END - TL.WALK_START), 0, 1);
      const amplitude = smoothstep(0, 0.12, p) * (1 - smoothstep(0.84, 1, p));
      const swing = Math.sin(phase) * amplitude;
      pose = {
        legFront: swing * 11.5,
        legBack: -swing * 11.5,
        armPick: -swing * 8.5,
        armMagic: swing * 8.5,
        skirt: -swing * 2.6,
        upper: swing * 1.4,
        head: Math.sin(phase * 0.5) * 1.3 * amplitude,
        bob: -Math.abs(Math.cos(phase)) * 2.7 * amplitude,
        rigX: Math.sin(phase) * 0.8 * amplitude,
      };
      const stepIndex = Math.floor(phase / Math.PI);
      if (
        this.lastStepIndex >= 0 &&
        stepIndex !== this.lastStepIndex &&
        t > TL.WALK_START + 0.22 &&
        t < TL.WALK_END - 0.18 &&
        this.onFootstep
      ) {
        const side = stepIndex % 2 === 0 ? -1 : 1;
        const scale = this.girlW / 148;
        this.onFootstep(x + side * 11 * scale, this.groundY + 18, side, time);
      }
      this.lastStepIndex = stepIndex;
    } else {
      this.lastStepIndex = -1;

      // ------------------------- bend, scoop, stand -----------------------
      const bendUp = smoothstep(TL.BEND_START, TL.BEND_END, t);
      const bendDown = 1 - smoothstep(TL.BEND_END + 0.05, TL.PICK_END, t);
      const bend = bendUp * bendDown;
      let armPick = -42 * bend;
      let armMagic = 13 * bend;
      let upper = 27 * bend;
      let head = -13 * bend;
      let crouch = 23 * bend;
      let skirt = -2.5 * bend;
      let rigX = 3 * bend;

      // Snowball sits on its little drift, then arcs into her palm.
      if (t >= TL.BEND_START - 0.22 && t < this.transferEnd + 0.02) {
        groundBallOpacity = smoothstep(TL.BEND_START - 0.22, TL.BEND_START, t);
      }
      groundBallTransfer = smoothstep(this.transferStart, this.transferEnd, t);
      inHand = t >= this.transferEnd && t < TL.RELEASE;

      // -------------------------- wind up & throw -------------------------
      if (t >= TL.WIND_START && t < TL.RELEASE) {
        const w = easeInOutSine((t - TL.WIND_START) / (TL.RELEASE - TL.WIND_START));
        armPick = lerp(0, 117, w);
        armMagic = lerp(0, 15, w);
        upper = lerp(0, -7, w);
        head = lerp(0, 3, w);
      } else if (t >= TL.RELEASE) {
        const swing = easeOutCubic(clamp((t - TL.RELEASE) / 0.22, 0, 1));
        const releaseHold = 1 - smoothstep(0.22, 0.82, t - TL.RELEASE);
        const settle = smoothstep(TL.RELEASE + 0.6, TL.ARC_RAISE_START - 0.05, t);
        armPick = lerp(117, 177, swing) * releaseHold + Math.sin((t - TL.RELEASE) * 3.1) * 2 * releaseHold;
        if (t > TL.RELEASE + 0.6) armPick = lerp(armPick, 0, settle);
        armMagic = 14 * releaseHold * (1 - settle);
        upper = lerp(-7, 7, swing) * releaseHold * (1 - settle);
        head = 3 * releaseHold * (1 - settle);
        skirt = -2.8 * releaseHold * (1 - settle);
      }

      // --------------------- a hand draws stars in the air ----------------
      const raise = easeInOutCubic(clamp((t - TL.ARC_RAISE_START) / (TL.ARC_DRAW_START - TL.ARC_RAISE_START), 0, 1));
      const draw = easeInOutSine(clamp((t - TL.ARC_DRAW_START) / (TL.ARC_DRAW_END - TL.ARC_DRAW_START), 0, 1));
      if (t >= TL.ARC_RAISE_START) {
        const totalRaise = -52 * raise;
        const drawn = lerp(-52, -247, draw);
        armMagic = Math.min(-52 * raise, 0) + (drawn - -52) * smoothstep(TL.ARC_DRAW_START, TL.ARC_DRAW_START + 0.01, t);
        if (t < TL.ARC_DRAW_START) armMagic = totalRaise;
        else armMagic = drawn;
        wandVisible = t >= TL.ARC_RAISE_START + 0.22;
        upper = -2.2 * smoothstep(TL.ARC_DRAW_START, TL.ARC_DRAW_END, t);
        head = -4 * smoothstep(TL.ARC_RAISE_START, TL.ARC_DRAW_START + 0.3, t);
        if (t > TL.ARC_DRAW_END) {
          // Her hand stays aloft, fingers still humming with the last star.
          armMagic = -247 + Math.sin((t - TL.ARC_DRAW_END) * 1.7) * 2.2;
        }
        armPick = lerp(armPick, 7, smoothstep(TL.ARC_RAISE_START, TL.ARC_DRAW_START, t));
      }

      pose = {
        armPick,
        armMagic,
        upper,
        head,
        crouch,
        skirt,
        rigX,
      };
    }

    // --------------------------- move the layers ---------------------------
    const left = x - this.girlW / 2;
    const top = this.baseTop + liftPx;
    this.layer.style.transform = `translate3d(${left.toFixed(2)}px, ${top.toFixed(2)}px, 0)`;
    this.applyPose(pose);
    this.setWand(wandVisible);
    this.setBallHand(inHand);

    // Ground ball DOM transfer (arc from drift into her reaching palm).
    const groundBall = this.el.groundBall;
    if (groundBall) {
      groundBall.style.opacity = String(groundBallOpacity * (groundBallTransfer >= 0.995 ? 0 : 1));
      if (groundBallOpacity > 0.01 && groundBallTransfer < 0.995 && this.el.handPickPoint) {
        const layerRect = this.layer.getBoundingClientRect();
        const handRect = this.el.handPickPoint.getBoundingClientRect();
        const base = this.groundBallBasePoint();
        const baseX = layerRect.left + base.x;
        const baseY = layerRect.top + base.y;
        const dx = handRect.left + handRect.width / 2 - baseX;
        const dy = handRect.top + handRect.height / 2 - baseY;
        const s = groundBallTransfer;
        const arc = Math.sin(s * Math.PI) * this.girlH * 0.085;
        groundBall.style.transform = `translate(${(dx * s).toFixed(2)}px, ${(dy * s - arc).toFixed(2)}px) scale(${(1 - 0.15 * s).toFixed(3)}) rotate(${(s * 140).toFixed(1)}deg)`;
      } else {
        groundBall.style.transform = 'translate(0px, 0px) scale(1)';
      }
    }

    // ----------------------- the snowball, thrown at us ------------------
    // The ball joins the same transform space as the illustrated hand at the
    // instant of release, then grows toward the glass while tracing a small
    // parabolic arc. It is deliberately hidden again right after impact; the
    // scene's flash and falling snow take over from there.
    const thrownBall = this.el.thrownBall;
    if (thrownBall) {
      if (t >= TL.RELEASE && t < TL.IMPACT && this.el.handPickPoint) {
        if (!this._throwFrom) {
          const layerRect = this.layer.getBoundingClientRect();
          const handRect = this.el.handPickPoint.getBoundingClientRect();
          this._throwFrom = {
            x: handRect.left + handRect.width / 2 - layerRect.left,
            y: handRect.top + handRect.height / 2 - layerRect.top,
            targetX: this.w * 0.5 - layerRect.left,
            targetY: this.h * 0.42 - layerRect.top,
          };
        }
        const p = clamp((t - TL.RELEASE) / (TL.IMPACT - TL.RELEASE), 0, 1);
        const eased = easeInOutSine(p);
        const from = this._throwFrom;
        const bx = lerp(from.x, from.targetX, eased);
        const by = lerp(from.y, from.targetY, eased) - Math.sin(p * Math.PI) * this.girlH * 0.12;
        const scale = lerp(0.72, 2.75, Math.pow(p, 1.45));
        thrownBall.style.opacity = String(smoothstep(0, 0.08, p));
        thrownBall.style.transform = `translate(${bx.toFixed(2)}px, ${by.toFixed(2)}px) scale(${scale.toFixed(3)}) rotate(${(p * 260).toFixed(1)}deg)`;
      } else {
        if (t >= TL.IMPACT) this._throwFrom = null;
        thrownBall.style.opacity = '0';
      }
    }
  }

  getWandTip(stageRect) {
    if (!this.el.wandTip) return null;
    const rect = this.el.wandTip.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2 - stageRect.left,
      y: rect.top + rect.height / 2 - stageRect.top,
    };
  }

  getPickHand(stageRect) {
    if (!this.el.handPickPoint) return null;
    const rect = this.el.handPickPoint.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2 - stageRect.left,
      y: rect.top + rect.height / 2 - stageRect.top,
    };
  }
}
