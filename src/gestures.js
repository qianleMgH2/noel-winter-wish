/**
 * gestures.js
 * ---------------------------------------------------------------------------
 * 本地 MediaPipe Hand Landmarker 的薄封装：
 *   - 打开 / 关闭摄像头，所有轨道都会被正确释放；
 *   - 每帧把 21 个手部关键点变成「张开 / 握拳 / 移动 / 未检测到」；
 *   - 在视频上绘制能量感的手部骨架；
 *   - 摄像头不可用时提供手势演示，方便没有授权时也能体验。
 *
 * 模型、WASM 全部随站点发布，不依赖运行时的第三方 CDN。
 */

const VISION_BUNDLE = new URL('../vendor/mediapipe/vision_bundle.mjs', import.meta.url).href;
const WASM_ROOT = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const MODEL_URL = new URL('../vendor/models/hand_landmarker.task', import.meta.url).href;

export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const FINGER_CHAINS = [
  ['index', 5, 6, 8],
  ['middle', 9, 10, 12],
  ['ring', 13, 14, 16],
  ['pinky', 17, 18, 20],
];

const GESTURE_COPY = {
  open: { icon: '✋', label: '张开手掌 · 星光散开' },
  fist: { icon: '✊', label: '握紧拳头 · 星光聚合' },
  move: { icon: '👋', label: '上下左右移动手掌 · 转视角' },
  none: { icon: '✦', label: '等待你的手势' },
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

function vec(a, b) {
  return [a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0)];
}
function len(v) {
  return Math.hypot(v[0], v[1], v[2]);
}
function distance(a, b) {
  return len(vec(a, b));
}
function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * 单根手指的伸直程度：在 PIP 关节处，PIP→TIP 与 PIP→MCP 的夹角。
 * 手指完全伸直时两向量反向（cos≈-1）；蜷进掌心时同向（cos≈+1）。
 * 这个度量与手掌朝向基本无关，比单纯比较指尖到手腕的距离更稳。
 */
function fingerExtension(lm, mcpIndex, pipIndex, tipIndex) {
  const pip = lm[pipIndex];
  const towardMcp = vec(pip, lm[mcpIndex]);
  const towardTip = vec(pip, lm[tipIndex]);
  const denom = len(towardMcp) * len(towardTip) + 1e-8;
  const cos = clamp(dot(towardMcp, towardTip) / denom, -1, 1);
  const extension = clamp((0.35 - cos) / 1.1, 0, 1);
  return { cos, extension, extended: cos < -0.34 };
}

/**
 * 轻量、可单元测试的手势分类器。
 * 只需要 21 个 landmark 数组，不依赖 DOM 或 MediaPipe。
 *
 * @param {Array<{x:number,y:number,z?:number}>} lm
 * @returns {{gesture:'open'|'fist'|'move', extended:number, thumb:boolean, fingers:Object, metrics:Object, center:{x:number,y:number}}}
 */
export function classifyHand(lm) {
  if (!Array.isArray(lm) || lm.length < 21) {
    return {
      gesture: 'none', extended: 0, thumb: false, fingers: {},
      metrics: { error: 'need 21 landmarks' }, center: { x: 0.5, y: 0.5 },
    };
  }

  const palmSize = Math.max(1e-5, distance(lm[0], lm[9]));
  const fingers = {};
  let extended = 0;
  const cosines = [];
  const extensions = [];
  for (const [name, mcp, pip, tip] of FINGER_CHAINS) {
    const info = fingerExtension(lm, mcp, pip, tip);
    fingers[name] = info;
    cosines.push(info.cos);
    extensions.push(info.extension);
    if (info.extended) extended++;
  }
  // 0 = all four fingers curled, 1 = all four straight. A pointing index
  // finger has enough openness that it must not be mistaken for a fist.
  // This lets people steer with whichever comfortable hand shape they use.
  const openness = extensions.reduce((sum, value) => sum + value, 0) / extensions.length;

  // 拇指：伸展时拇指尖远离小指根部；握拳时会横贴在食指/中指旁。
  const thumbReach = distance(lm[4], lm[17]) / palmSize;
  const thumbMiddleGap = distance(lm[4], lm[9]) / palmSize;
  const thumb = thumbReach > 1.42 && thumbMiddleGap > 0.72;

  let gesture = 'move';
  if (extended >= 3) gesture = 'open';
  else if (extended === 0 && openness < 0.22) gesture = 'fist';
  // One finger, two fingers or a half-curled hand are all "move": a pointing
  // finger must never make the tree snap shut.

  return {
    gesture,
    extended,
    thumb,
    fingers,
    metrics: {
      cosines: cosines.map((c) => Number(c.toFixed(3))),
      extensions: extensions.map((value) => Number(value.toFixed(3))),
      openness: Number(openness.toFixed(3)),
      thumbReach: Number(thumbReach.toFixed(3)),
      thumbMiddleGap: Number(thumbMiddleGap.toFixed(3)),
      palmSize: Number(palmSize.toFixed(4)),
    },
    center: { x: lm[9].x, y: lm[9].y },
  };
}

class CameraError extends Error {
  constructor(code, title, message, cause) {
    super(message);
    this.name = 'GestureCameraError';
    this.code = code;
    this.title = title;
    this.userMessage = message;
    this.cause = cause;
  }
}

function errorDescription(err) {
  const name = err && err.name;
  if (name === 'InsecureContextError' || name === 'NotSupportedError') {
    return {
      code: 'unsupported',
      title: '这个浏览器暂时无法打开摄像头',
      message: '请使用手机 Safari / Chrome，或电脑 Chrome / Edge，并通过 HTTPS 或 localhost 访问。你仍然可以拖动旋转圣诞树，或点「手势演示」。',
    };
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return {
      code: 'denied',
      title: '摄像头权限还没有开启',
      message: '请点击地址栏旁的摄像头图标，允许访问后再点「再试一次」。如果不方便授权，也可以点「手势演示」看手势效果。',
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      code: 'missing',
      title: '没有找到可用的摄像头',
      message: '请检查摄像头是否连接，或换一台带前置摄像头的手机再试。拖动旋转与点击奏铃不受影响。',
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return {
      code: 'busy',
      title: '摄像头正被其他应用占用',
      message: '请先关闭正在使用摄像头的视频会议或相机应用，再点「再试一次」。也可以点「手势演示」继续体验。',
    };
  }
  if (name === 'ModelLoadError') {
    return {
      code: 'model',
      title: '手势模型没有成功载入',
      message: '请检查网络后刷新页面重试。手势模型随网站一起发布，通常只会在此次下载尚未完成时出现。',
    };
  }
  return {
    code: 'unknown',
    title: '摄像头暂时没有打开',
    message: '请再试一次，或拖动屏幕旋转圣诞树、点「手势演示」体验手势效果。',
    technical: String((err && err.message) || err || 'Unknown error').slice(0, 180),
  };
}

export class GestureController {
  /**
   * @param {Object} opts
   * @param {HTMLVideoElement} opts.video
   * @param {HTMLCanvasElement} opts.overlay
   * @param {HTMLElement} opts.stage       .cam-stage
   * @param {HTMLElement} opts.card        .camera-card
   * @param {HTMLElement} opts.placeholder .cam-placeholder
   * @param {HTMLElement} opts.placeholderLabel .cam-placeholder span
   * @param {(state:Object)=>void} opts.onState
   * @param {(gesture:Object)=>void} opts.onGesture
   * @param {(error:Object|null)=>void} opts.onError
   * @param {(text:string)=>void} [opts.onDebug]
   */
  constructor({ video, overlay, stage, card, placeholder, placeholderLabel, onState, onGesture, onError, onDebug }) {
    this.video = video;
    this.overlay = overlay;
    this.stage = stage;
    this.card = card;
    this.placeholder = placeholder;
    this.placeholderLabel = placeholderLabel;
    this.ctx = overlay.getContext('2d');
    this.onState = onState || (() => {});
    this.onGesture = onGesture || (() => {});
    this.onError = onError || (() => {});
    this.onDebug = onDebug || (() => {});

    this.isOpen = false;
    this.isDemo = false;
    this.session = 0;
    this.stream = null;
    this.detector = null;
    this.detectorDelegate = '';
    this.raf = 0;
    this.lastVideoTime = -1;
    this.lastDetectAt = 0;
    this.fps = 0;
    this.demoStart = 0;
    this.demoLastType = '';

    this.rawGesture = 'none';
    this.stableGesture = 'none';
    this.candidate = 'none';
    this.candidateCount = 0;
    this.gestureHistory = [];
    this.noHandCount = 0;
    this.smoothPoint = null;
    this.lastDebugAt = 0;
    this.lastResult = null;
    this.lastVideoWidth = 0;
    this.tick = this.tick.bind(this);
  }

  /**
   * 尝试打开真实摄像头。出错时返回 {ok:false,error}，不会抛出 rejection。
   * @returns {Promise<{ok:boolean, cancelled?:boolean, error?:Object}>}
   */
  async open() {
    if (this.isOpen) return { ok: true };
    this.isOpen = true;
    this.isDemo = false;
    const session = ++this.session;
    this.onError(null);
    this.card.classList.remove('error');
    this.stage.classList.remove('ready', 'demo');
    this.placeholderLabel.textContent = '等待镜头亮起';
    this.onState({ status: 'starting', message: '正在唤醒摄像头…' });
    this._emitGesture('none', null, null);

    try {
      if (!window.isSecureContext && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
        const insecure = new Error('Camera requires a secure context');
        insecure.name = 'InsecureContextError';
        throw insecure;
      }
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        const unsupported = new Error('getUserMedia is unavailable');
        unsupported.name = 'NotSupportedError';
        throw unsupported;
      }

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: 'user',
            width: { ideal: 640 },
            height: { ideal: 480 },
            aspectRatio: { ideal: 4 / 3 },
          },
        });
      } catch (firstError) {
        // 部分电脑摄像头不接受 4:3 / facingMode 的精确约束，退回最宽松的视频请求。
        if (['OverconstrainedError', 'ConstraintNotSatisfiedError'].includes(firstError && firstError.name)) {
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        } else {
          throw firstError;
        }
      }
      if (session !== this.session) {
        stream.getTracks().forEach((track) => track.stop());
        return { ok: false, cancelled: true };
      }
      this.stream = stream;
      this.video.srcObject = stream;
      this.video.muted = true;
      this.video.playsInline = true;
      await this.video.play();
      if (session !== this.session) return { ok: false, cancelled: true };
      this.stage.classList.add('ready');

      this.onState({ status: 'loading', message: '正在装载手势感知…' });
      const detector = await this._getDetector();
      if (session !== this.session) return { ok: false, cancelled: true };
      this.detector = detector;

      this.lastVideoTime = -1;
      this.lastDetectAt = 0;
      this.stableGesture = 'none';
      this.candidate = 'none';
      this.candidateCount = 0;
      this.gestureHistory = [];
      this.noHandCount = 0;
      this.smoothPoint = null;
      this.card.classList.add('live');
      this.onState({ status: 'ready', message: '手势感知已就绪' });
      this._startLoop();
      return { ok: true };
    } catch (err) {
      if (session !== this.session) return { ok: false, cancelled: true };
      this.isOpen = false;
      this.stage.classList.remove('ready', 'demo', 'live');
      this.card.classList.remove('live');
      this._releaseStream();
      const info = errorDescription(err);
      if (info.code === 'model' && err && err.cause) info.technical = String(err.cause.message || err.cause).slice(0, 180);
      this.onError(info);
      this.onState({ status: 'error', message: info.title });
      this._emitGesture('none', null, null);
      return { ok: false, error: info };
    }
  }

  /** 关闭摄像头、释放轨道、取消动画。可随时安全调用。 */
  close() {
    this.session++;
    this.isOpen = false;
    this.isDemo = false;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this._releaseStream();
    this.lastVideoTime = -1;
    this.gestureHistory = [];
    this.smoothPoint = null;
    this._clearOverlay();
    this.card.classList.remove('live', 'error');
    this.stage.classList.remove('ready', 'demo');
    this.onError(null);
    if (this.placeholderLabel) this.placeholderLabel.textContent = '等待镜头亮起';
    this._emitGesture('none', null, null);
    this.onState({ status: 'closed', message: '手势感知已关闭' });
  }

  /** 没有摄像头权限时的手势演示。完全不访问摄像头。 */
  startDemo() {
    this.close();
    const session = ++this.session;
    this.isOpen = true;
    this.isDemo = true;
    this.demoStart = performance.now();
    this.demoLastType = '';
    this.card.classList.remove('error');
    this.card.classList.add('live');
    this.stage.classList.remove('ready');
    this.stage.classList.add('demo');
    this.placeholderLabel.textContent = '手势演示中 · 无需摄像头';
    this.onState({ status: 'demo', message: '手势演示进行中' });
    this._emitGesture('none', null, null);
    this._startLoop();
    // 若等待期间被关闭，tick 会自行退出；session 仅用于避免误启动旧循环。
    return session;
  }

  _releaseStream() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    if (this.video) {
      try { this.video.pause(); } catch { /* noop */ }
      this.video.srcObject = null;
    }
  }

  async _getDetector() {
    if (this._detectorPromise) return this._detectorPromise;
    this._detectorPromise = (async () => {
      let vision;
      try {
        vision = await import(VISION_BUNDLE);
      } catch (err) {
        const wrapped = new Error('MediaPipe vision bundle failed to load');
        wrapped.name = 'ModelLoadError';
        wrapped.cause = err;
        throw wrapped;
      }
      let fileset;
      try {
        fileset = await vision.FilesetResolver.forVisionTasks(WASM_ROOT);
      } catch (err) {
        const wrapped = new Error('MediaPipe WASM runtime failed to load');
        wrapped.name = 'ModelLoadError';
        wrapped.cause = err;
        throw wrapped;
      }
      const baseOptions = { modelAssetPath: MODEL_URL };
      let lastError;
      try {
        const detector = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: { ...baseOptions, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numHands: 1,
          minHandDetectionConfidence: 0.52,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        this.detectorDelegate = 'GPU';
        return detector;
      } catch (gpuError) {
        lastError = gpuError;
      }
      // 某些手机 / 无硬件加速浏览器不支持 GPU delegate，自动落到 CPU。
      try {
        const detector = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: { ...baseOptions, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numHands: 1,
          minHandDetectionConfidence: 0.52,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        this.detectorDelegate = 'CPU';
        return detector;
      } catch (cpuError) {
        const wrapped = new Error('MediaPipe HandLandmarker failed to initialise');
        wrapped.name = 'ModelLoadError';
        wrapped.cause = gpuErrorSummary(gpuError) || cpuError;
        throw wrapped;
      }
    })().catch((err) => {
      this._detectorPromise = null; // 允许「再试一次」重新装载
      throw err;
    });
    return this._detectorPromise;
  }

  _startLoop() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.tick);
  }

  tick(now) {
    if (!this.isOpen) return;
    this.raf = requestAnimationFrame(this.tick);

    if (this.isDemo) {
      this._tickDemo(now);
      return;
    }
    if (!this.detector || !this.video || this.video.readyState < 2) return;
    if (this.video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.video.currentTime;

    // 摄像头 30fps 已足够；在 120Hz 手机上不需要 120 次推理。
    if (now - this.lastDetectAt < 29) return;
    this.lastDetectAt = now;

    let results;
    try {
      results = this.detector.detectForVideo(this.video, now);
    } catch (err) {
      this._handleDetectionFailure(err);
      return;
    }
    this.lastResult = results;
    const landmarks = results && results.landmarks && results.landmarks[0];
    if (!landmarks) {
      this.noHandCount++;
      this.rawGesture = 'none';
      this.candidate = 'none';
      this.candidateCount = 0;
      this.gestureHistory = [];
      this.smoothPoint = null;
      this._clearOverlay();
      if (this.noHandCount >= 2 && this.stableGesture !== 'none') {
        this.stableGesture = 'none';
        this.onState({ status: 'ready', message: '等待手掌进入画面' });
        this._emitGesture('none', null, null);
      }
      return;
    }
    this.noHandCount = 0;

    this._ensureOverlaySize();
    const info = classifyHand(landmarks);
    this._processGesture(info.gesture, info.center, info, landmarks);
    this._drawHand(landmarks, this.stableGesture, now);
    this._publishDebug(now, info, landmarks);
  }

  _handleDetectionFailure(err) {
    this._detectErrors = (this._detectErrors || 0) + 1;
    if (this._detectErrors < 3) return;
    this._detectErrors = 0;
    const error = new Error('Hand detector failed during inference');
    error.name = 'ModelLoadError';
    error.cause = err;
    this.close();
    const info = errorDescription(error);
    info.technical = String((err && err.message) || err).slice(0, 180);
    this.onError(info);
    this.onState({ status: 'error', message: info.title });
  }

  _ensureOverlaySize() {
    const width = this.video.videoWidth || 640;
    const height = this.video.videoHeight || 480;
    if (this.overlay.width !== width || this.overlay.height !== height) {
      this.overlay.width = width;
      this.overlay.height = height;
      this.lastVideoWidth = width;
      this.smoothPoint = null;
    }
  }

  /** 分类结果做短时稳定处理，再以平滑后的手掌中心驱动视角。 */
  _processGesture(raw, center, info, landmarks) {
    this.rawGesture = raw;
    // A 5-frame majority ignores the single-frame wobble real webcams show
    // between an open palm and a relaxed hand. A genuinely new pose still
    // wins in 3 frames (about 100 ms at 30 fps).
    this.gestureHistory.push(raw);
    if (this.gestureHistory.length > 5) this.gestureHistory.shift();
    if (this.gestureHistory.length >= 3) {
      let dominant = this.stableGesture;
      let best = 0;
      for (const gesture of ['open', 'fist', 'move']) {
        const count = this.gestureHistory.filter((value) => value === gesture).length;
        if (count > best) {
          best = count;
          dominant = gesture;
        }
      }
      if (best >= 3 && dominant !== this.stableGesture) this.stableGesture = dominant;
    }
    this.candidate = raw;
    this.candidateCount = this.gestureHistory.filter((value) => value === raw).length;

    // 第三张图上让主屏先稳定一小会儿，避免手掌刚伸出时树立刻突然散开。
    const sm = this.smoothPoint;
    const rawPoint = { x: 1 - center.x, y: center.y };
    const point = sm ? { x: lerp(sm.x, rawPoint.x, 0.42), y: lerp(sm.y, rawPoint.y, 0.42) } : rawPoint;
    this.smoothPoint = point;
    this._emitGesture(this.stableGesture, point, { ...info, raw: this.rawGesture, landmarks });
  }

  _emitGesture(type, point, details) {
    const copy = GESTURE_COPY[type] || GESTURE_COPY.none;
    this.onGesture({
      type,
      icon: copy.icon,
      label: copy.label,
      point: point ? { x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1) } : null,
      info: details || null,
    });
  }

  _tickDemo(now) {
    const elapsed = (now - this.demoStart) / 1000;
    const phase = elapsed % 7.4;
    let type = 'move';
    let icon = '✦';
    let statusText = '手掌移动 · 环绕视角';
    let label = '手掌移动 · 环绕视角';
    if (phase < 1.8) {
      type = 'open'; icon = '✋'; statusText = '张开手掌 · 星光散开'; label = statusText;
    } else if (phase >= 3.8 && phase < 5.7) {
      type = 'fist'; icon = '✊'; statusText = '握紧拳头 · 星光聚合'; label = statusText;
    }
    const point = {
      x: 0.5 + Math.sin(elapsed * 0.82) * 0.27,
      y: 0.5 + Math.cos(elapsed * 0.61) * 0.15,
    };
    this._emitGesture(type, point, null);
    this.onState({ status: 'demo', message: statusText, demo: true });
    if (type !== this.demoLastType) {
      this.demoLastType = type;
      this.onDebug(`DEMO MODE · ${elapsed.toFixed(1)}s\nstable: ${type}${type === 'move' ? ' (no pose held)' : ''}\nhand: (${point.x.toFixed(2)}, ${point.y.toFixed(2)})`);
    } else if (now - this.lastDebugAt > 180) {
      this.lastDebugAt = now;
      this.onDebug(`DEMO MODE · ${elapsed.toFixed(1)}s\nstable: ${type}\nhand: (${point.x.toFixed(2)}, ${point.y.toFixed(2)})`);
    }
  }

  /** 直接喂入 21 个 landmark（单元测试 / 调试 / 外部输入用），无需摄像头。 */
  feed(landmarks, now = performance.now()) {
    if (!Array.isArray(landmarks) || landmarks.length < 21) {
      this.rawGesture = 'none';
      this.candidate = 'none';
      this.candidateCount = 0;
      this.gestureHistory = [];
      this.stableGesture = 'none';
      this.smoothPoint = null;
      this._emitGesture('none', null, null);
      return null;
    }
    const info = classifyHand(landmarks);
    this._processGesture(info.gesture, info.center, info, landmarks);
    const points = this.overlay.width > 0 && this.overlay.height > 0;
    if (points) this._drawHand(landmarks, this.stableGesture, now);
    this._publishDebug(now, info, landmarks);
    return info;
  }

  _publishDebug(now, info, landmarks) {
    if (now - this.lastDebugAt < 180) return;
    this.lastDebugAt = now;
    const frameMs = this.lastDetectAt && now > this.lastDetectAt ? now - this.lastDetectAt : 34;
    this.fps = lerp(this.fps || 26, 1000 / Math.max(12, frameMs), 0.15);
    const flags = ['index', 'middle', 'ring', 'pinky']
      .map((name) => `${name[0].toUpperCase()}:${info.fingers[name].extended ? '1' : '0'}`)
      .join(' ');
    const cos = info.metrics.cosines.map((v) => v.toFixed(2)).join(' / ');
    const point = this.smoothPoint || { x: 1 - landmarks[9].x, y: landmarks[9].y };
    this.onDebug([
      `MODEL    ${this.detectorDelegate || 'local'} · MediaPipe HandLandmarker`,
      `GESTURE  ${this.rawGesture} → stable ${this.stableGesture}`,
      `FINGERS  ${flags}  thumb:${info.thumb ? '1' : '0'}`,
      `PIP cos  ${cos}`,
      `OPEN     ${info.metrics.openness} · extensions ${info.metrics.extensions.join(' / ')}`,
      `THUMB    reach ${info.metrics.thumbReach} · gap ${info.metrics.thumbMiddleGap}`,
      `HAND     x ${point.x.toFixed(2)} · y ${point.y.toFixed(2)} · ~${Math.round(this.fps)} fps`,
    ].join('\n'));
  }

  _clearOverlay() {
    this.ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
  }

  _drawHand(lm, gesture, now) {
    const ctx = this.ctx;
    const w = this.overlay.width;
    const h = this.overlay.height;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    const color = gesture === 'open' ? '#7cecff' : gesture === 'fist' ? '#ffd18b' : '#a8dcff';
    const glow = gesture === 'open' ? 'rgba(71,222,255,0.9)' : gesture === 'fist' ? 'rgba(255,189,102,0.9)' : 'rgba(131,203,255,0.9)';
    const scale = Math.max(0.8, w / 360);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = glow;
    ctx.shadowBlur = 8 * scale;

    // 两条淡淡的「能量掌纹」，让窗口更像一台小星象仪。
    const palm = [lm[0], lm[5], lm[9], lm[13], lm[17], lm[0]];
    ctx.beginPath();
    palm.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x * w, p.y * h);
      else ctx.lineTo(p.x * w, p.y * h);
    });
    ctx.strokeStyle = 'rgba(124,221,255,0.22)';
    ctx.lineWidth = 7 * scale;
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.lineWidth = 1.9 * scale;
    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.beginPath();
      ctx.moveTo(lm[a].x * w, lm[a].y * h);
      ctx.lineTo(lm[b].x * w, lm[b].y * h);
      ctx.stroke();
    }

    for (let i = 0; i < 21; i++) {
      const p = lm[i];
      const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
      const pulse = 1 + Math.sin(now * 0.004 + i) * 0.12;
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, (isTip ? 3.2 : i === 9 ? 4.2 : 2.1) * scale * (i === 9 ? pulse : 1), 0, Math.PI * 2);
      ctx.fillStyle = i === 9 ? '#ffffff' : (isTip ? '#fff8de' : color);
      ctx.fill();
    }
    ctx.restore();
  }
}

function gpuErrorSummary(err) {
  if (!err) return '';
  return `GPU: ${String(err.message || err).slice(0, 120)}`;
}

export default GestureController;
