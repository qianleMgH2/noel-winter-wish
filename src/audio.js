/**
 * audio.js — 无任何音频素材依赖的 Web Audio 小乐队。
 *
 *   playIntroScore()  开场极轻的八音盒风和声
 *   whoosh()          魔法扬起时的气声
 *   snowImpact()      雪球「啪」地扑到镜头上的松软声
 *   sparkle()         指尖每颗星的清脆闪光
 *   footstep()        小女孩踩雪的轻响
 *   ding()            点一下屏幕，奏出 Jingle Bells 的下一个音
 *
 * 所有声音都是现场合成的：清脆的玻璃钟音 + 很轻的瞬态噪声。
 */

import { JINGLE_BELLS } from './melody.js';

export const JINGLE_BELLS_MIDI = JINGLE_BELLS.map((note) => note.midi);

const AMBIENT_NOTES = [
  [0.0, 76, 0.8], [0.16, 83, 0.55],
  [1.15, 79, 0.55],
  [2.2, 84, 0.45],
  [3.15, 88, 0.38],
  [4.85, 83, 0.55], [5.03, 79, 0.42],
  [5.78, 81, 0.48],
  [7.42, 84, 0.48], [7.95, 88, 0.36],
  [8.7, 86, 0.46],
  [9.88, 91, 0.38],
  [11.2, 88, 0.45],
  [12.45, 86, 0.45], [12.63, 83, 0.36],
  [14.35, 79, 0.58], [14.52, 83, 0.5], [14.70, 86, 0.46],
  [15.42, 91, 0.36],
];

const midiToHz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
const TAU = Math.PI * 2;

export class NoelAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.compressor = null;
    this.noiseBuffer = null;
    this.introBus = null;
    this.muted = false;
    this.clickIndex = 0;
    this.totalDings = 0;
    this.supported = Boolean(window.AudioContext || window.webkitAudioContext);
  }

  /** 必须在用户手势（开始按钮 / 点击 / 按键）的调用栈里调用。 */
  async unlock() {
    if (!this.supported) return false;
    try {
      if (!this.ctx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        this.ctx = new Ctx({ latencyHint: 'interactive' });
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.82;
        // 多枚铃声同时响起时，压缩器会柔和地托住峰值，避免手机上出现破音。
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -15;
        this.compressor.knee.value = 22;
        this.compressor.ratio.value = 3;
        this.compressor.attack.value = 0.004;
        this.compressor.release.value = 0.22;
        this.master.connect(this.compressor);
        this.compressor.connect(this.ctx.destination);
        this._noiseBuffer = this._makeNoise(3);
      }
      if (this.ctx.state !== 'running') await this.ctx.resume();
      return this.ctx.state === 'running';
    } catch (err) {
      console.warn('[Noel] AudioContext unavailable:', err);
      return false;
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.82, now, 0.035);
  }

  _ready() {
    return Boolean(this.ctx && this.master && this.ctx.state === 'running');
  }

  _makeNoise(seconds) {
    const ctx = this.ctx;
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  /** 一粒冰晶般的钟音。返回本次是否成功排程。 */
  _bell(midi, when, velocity = 0.3, duration = 2.4, destination = this.master) {
    if (!this._ready()) return false;
    const ctx = this.ctx;
    const start = Math.max(ctx.currentTime + 0.003, when);
    const freq = midiToHz(midi);

    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, velocity), start + 0.009);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0001, velocity * 0.24), start + 0.11);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    envelope.connect(destination);

    // 基频 + 非整数泛音：像小玻璃铃，而不是电子「哔」声。
    const partials = [
      [1, 1, duration],
      [2.003, 0.36, duration * 0.72],
      [3.012, 0.17, duration * 0.5],
      [4.18, 0.085, duration * 0.35],
      [5.43, 0.055, duration * 0.26],
      [6.79, 0.03, duration * 0.2],
    ];
    for (const [ratio, level, life] of partials) {
      // Above roughly a fifth of the sample rate, baked-in shimmer is inaudible
      // on phones and makes some browsers log a clamped-oscillator warning.
      const partialFreq = freq * ratio;
      if (partialFreq >= ctx.sampleRate * 0.46) continue;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = partialFreq;
      gain.gain.setValueAtTime(level, start);
      gain.gain.exponentialRampToValueAtTime(0.0002, start + Math.max(0.22, life));
      osc.connect(gain).connect(envelope);
      osc.start(start);
      osc.stop(start + Math.max(0.24, life) + 0.04);
    }

    // 很轻的起音噪声，带来「叮」的玻璃边缘。
    const strike = ctx.createBufferSource();
    strike.buffer = this.noiseBuffer || this._makeNoise(0.08);
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = Math.min(11000, freq * 8.5);
    band.Q.value = 1.6;
    const strikeGain = ctx.createGain();
    strikeGain.gain.setValueAtTime(0.0001, start);
    strikeGain.gain.exponentialRampToValueAtTime(Math.max(0.0003, velocity * 0.16), start + 0.003);
    strikeGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.045);
    strike.connect(band).connect(strikeGain).connect(destination);
    strike.start(start);
    strike.stop(start + 0.07);

    return true;
  }

  /** 轻点屏幕：按 Jingle Bells 的音符顺序奏出下一个音。 */
  ding(velocity = 1) {
    if (!this._ready()) return null;
    const note = JINGLE_BELLS[this.clickIndex % JINGLE_BELLS.length];
    const midi = note.midi;
    const noteNumber = this.clickIndex + 1;
    this.clickIndex = (this.clickIndex + 1) % JINGLE_BELLS.length;
    this.totalDings++;
    const now = this.ctx.currentTime;
    // Longer notes ring longer, so the bell shape follows the carol's rhythm.
    const ring = Math.min(3.1, Math.max(1.65, note.seconds * 4.2));
    const ok = this._bell(midi, now + 0.008, 0.3 * velocity, ring);
    // A soft octave shimmer gives every tap a little extra glassy sparkle.
    this._bell(midi + 12, now + 0.008, 0.055 * velocity, 1.55);
    return ok ? { noteNumber, total: this.totalDings, midi, index: this.clickIndex } : null;
  }

  /** 开场八音盒：给雪夜加一点温度，音量刻意压得很低。 */
  playIntroScore() {
    if (!this._ready()) return;
    this.stopIntroScore(0.04);
    const bus = this.ctx.createGain();
    bus.gain.value = 0.48;
    bus.connect(this.master);
    this.introBus = bus;
    const t0 = this.ctx.currentTime + 0.06;
    for (const [offset, midi, vel] of AMBIENT_NOTES) {
      this._bell(midi, t0 + offset, 0.115 * vel, 3.4, bus);
      if (offset < 0.3) this._bell(midi + 12, t0 + offset, 0.03 * vel, 2.5, bus);
    }
    // 开场曲结束之后自动释放这条总线。
    this._introBusTimer = window.setTimeout(() => {
      if (this.introBus === bus) {
        try { bus.disconnect(); } catch { /* noop */ }
        this.introBus = null;
      }
    }, 22500);
  }

  stopIntroScore(fade = 0.25) {
    clearTimeout(this._introBusTimer);
    if (!this.introBus || !this.ctx) return;
    const bus = this.introBus;
    this.introBus = null;
    try {
      const now = this.ctx.currentTime;
      bus.gain.cancelScheduledValues(now);
      bus.gain.setTargetAtTime(0, now, Math.max(0.012, fade / 3));
      window.setTimeout(() => { try { bus.disconnect(); } catch { /* noop */ } }, fade * 1000 + 1800);
    } catch { /* noop */ }
  }

  /** 白噪声扫频：扬起星雪时的「呼——」。 */
  whoosh(duration = 1.25, volume = 0.26) {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.01;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 1.15;
    band.frequency.setValueAtTime(420, now);
    band.frequency.exponentialRampToValueAtTime(1950, now + duration * 0.38);
    band.frequency.exponentialRampToValueAtTime(640, now + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + duration * 0.28);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(band).connect(gain).connect(this.master);
    source.start(now);
    source.stop(now + duration + 0.05);
  }

  /** 雪球扑上屏幕：低通噪声一记闷响，再带一把碎雪。 */
  snowImpact() {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.006;
    const makeBurst = (type, frequency, q, peak, attack, decay, when) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(peak, when + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + attack + decay);
      src.connect(filter).connect(gain).connect(this.master);
      src.start(when, Math.random() * 1.2);
      src.stop(when + attack + decay + 0.03);
    };
    makeBurst('lowpass', 680, 0.7, 0.46, 0.007, 0.32, now);
    makeBurst('highpass', 2700, 0.6, 0.13, 0.004, 0.21, now + 0.005);
    // 一声很低的雪地弹性「噗」。
    const thud = ctx.createOscillator();
    const tg = ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(122, now);
    thud.frequency.exponentialRampToValueAtTime(53, now + 0.22);
    tg.gain.setValueAtTime(0.0001, now);
    tg.gain.exponentialRampToValueAtTime(0.4, now + 0.014);
    tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
    thud.connect(tg).connect(this.master);
    thud.start(now);
    thud.stop(now + 0.36);
  }

  /** 星屑飘散，或魔法圈亮起：一串轻微的上行玻璃音。 */
  sparkle(count = 11, duration = 1.05, volume = 0.11) {
    if (!this._ready()) return;
    const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26];
    const now = this.ctx.currentTime + 0.015;
    for (let i = 0; i < count; i++) {
      const note = 83 + scale[i % scale.length];
      const offset = Math.pow(i / Math.max(1, count - 1), 0.86) * duration;
      this._bell(note, now + offset, volume * (0.7 + 0.3 * Math.random()), 1.7);
    }
    // 一枚很轻的噪声亮片。
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const high = this.ctx.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = 6200;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.035, now + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration + 0.3);
    src.connect(high).connect(gain).connect(this.master);
    src.start(now);
    src.stop(now + duration + 0.4);
  }

  /** 脚踩在新雪上：非常轻的带通噪声。 */
  footstep(volume = 0.07) {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.005;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 380 + Math.random() * 180;
    filter.Q.value = 0.9;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(now, Math.random() * 2);
    src.stop(now + 0.14);
  }

  /** 完整重播时重置铃声进度，不影响整体音量设置。 */
  reset() {
    this.clickIndex = 0;
    this.totalDings = 0;
    this.stopIntroScore(0.15);
  }
}

export default NoelAudio;
