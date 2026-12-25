# 自动化测试

页面、摄像头与性能测试都在真实 Chromium 内核中运行，使用本机已安装的 Chrome（或 Edge），不需要另外下载 Playwright 浏览器；手势分类与防抖测试是纯 Node 逻辑测试。先在项目根目录运行：

```powershell
npm install
npm run test:all
```

`test:all` 串行跑八组，约需 3 分钟。也可以单独执行：

| 命令 | 覆盖内容 | 产物 |
| --- | --- | --- |
| `npm run test:gestures` | [gesture-core.mjs](gesture-core.mjs)：用合成的 21 点手部数据验证张开 / 握拳 / 指向 / 双指分类、5 帧多数防抖、单帧抖动不误触、镜像方向与平滑位置 | 控制台断言（不需要浏览器） |
| `npm run test:character` | [character.mjs](character.mjs)：检查 11 张原像素分层图、旧 SVG 已移除；在真实页面中调用动作求解器，验证走路时整条腿摆动且抬脚不露膝缝、弯腰时整身由同一个闭合矩阵连续俯身且手掌落在雪球上、投掷与举杖手臂 IK、举杖轨迹避开脸部；验证专注 / 用力 / 惊喜 / 放松的嘴形与腮红随时间变化，并断言全片没有任何眨眼帧（眼睛保持原画睁开） | 控制台断言 |
| `npm test` / `npm run test` | [smoke.mjs](smoke.mjs)：封面、开场 12 个关键帧、镜头上抬时人物与积雪同步下移不向上飘、光球从螺旋到成树、点铃、拖动运镜、重播、全程无报错 / 无外部请求 | `docs/screenshots/01-cover.png` 到 `17-replay.png` 等 19 张分镜图 |
| `npm run test:ui` | [interactions.mjs](interactions.mjs)：逐音检查 51 个《Jingle Bells》音高、铃声次数循环、上下限旋转、手势窗口焦点 / 关闭、无权限降级、手势演示；向真实控制回调喂入张开 / 指向 / 握拳手掌，断言张开手聚合并可左右与上下连续运镜、握拳散成含 1,800 颗额外星尘的全屏星云且不转视角、满屏散开时标题与提示退场、指向手势保持树形与视角不动；照片只在本地预览 | 控制台断言、`docs/screenshots/16-gesture-demo-open.png`、`16-gesture-demo-fist.png` |
| `npm run test:camera` | [camera-real.mjs](camera-real.mjs)：用假摄像头播放真人手掌画面，加载真实 MediaPipe Hand Landmarker；检查张开 / 握拳分类、骨架绘制、树的状态变化与默认值收回 | `docs/screenshots/16-camera-real-open.png`、`17-camera-real-fist.png`、`16-gesture-demo-fist.png` |
| `npm run test:camera:motion` | [camera-motion.mjs](camera-motion.mjs)：播放一只真实移动的张开手掌（向右、抬起、回中并循环），逐帧检查 MediaPipe 跟踪、左右 / 上下连续转视角、视角不回弹与向内聚合同时生效 | `docs/screenshots/20-camera-hand-motion.png` |
| `npm run test:responsive` | [responsive.mjs](responsive.mjs)：320×568、360×640、390×844、430×932、1440×960 五种视口 × 封面 / 树 / 摄像头卡片；检查裁切、横向溢出、按钮触碰尺寸；权限拒绝正常显示 | `docs/screenshots/responsive/` 下 15 张图 |
| `npm run test:perf` | [performance.mjs](performance.mjs)：真实无头 Chrome 在 390×844、2× DPR 下分别统计空闲树动画与握拳全屏星尘云（3,480 颗粒子）的 FPS；另做 4× CPU 节流下的“卡死兜底”，并确认采样期间 bloom 保持在 0.8 以上 | 控制台统计 |
| `npm run test:live` | [live.mjs](live.mjs)：直接打开已部署的 GitHub Pages 线上地址，重新验证资源加载、开场成树、三次铃声与真实 MediaPipe 手势；默认地址见脚本，可用 `LIVE_URL` 覆盖 | `docs/screenshots/18-live-pages-tree.png`、`19-live-pages-camera.png` |

测试会自动启动/停止本地静态服务器（默认自动寻找空闲端口），除了 `npm install` 与首次下载依赖外不需要联网。

## 相机测试是怎么做的

没有实体摄像头也能验证真实识别链路：测试通过 Chrome 的假媒体流参数把一小段循环 MJPEG 当作摄像头画面喂给页面，页面仍会正常走 `getUserMedia → HTMLVideoElement → MediaPipe → 手势分类 → 圣诞树状态` 的全流程。

- `fixtures/open.mjpeg`：MediaPipe 官方手部样例 `woman_hands.jpg` 的前 6 秒 / 8fps 循环，640×480。
- `fixtures/fist.mjpeg`：握拳的人手局部裁剪，640×480，由 Pexels 图片 6028572 制作。原图作者 [kaboompics](https://www.pexels.com/photo/a-woman-in-white-long-sleeve-shirt-looking-angry-while-having-a-phone-call-6028572/)，按 [Pexels License](https://www.pexels.com/license/) 可用于测试；图片本身只作为测试输入，不参与线上页面。
- `fixtures/pan.mjpeg`：由 `open.mjpeg` 的清晰帧平移、上移生成的 7.2 秒 / 10fps 移动手掌循环，用来验证“手在动时”的视角控制；生成脚本是 [tools/make-pan-fixture.py](tools/make-pan-fixture.py)。
- 夹具目录只保留这三段循环视频；原始来源大图不随项目分发。
- 测试假摄像头的参数是：`--use-fake-device-for-media-stream --use-file-for-fake-video-capture=<file>.mjpeg --use-fake-ui-for-media-stream`，只在无头测试浏览器里使用。

如果测试失败并提示找不到 Chrome/Edge，可以把环境变量 `CHROME_PATH` 设成浏览器的可执行文件路径，例如：

```powershell
$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
npm run test:camera
```

## 为什么性能阈值分两种

- **主指标**：`390×844 @ 2× DPR`、不节流、无头 Chrome。验收下限 32fps；开发机最近一次全量测试实测 54.4fps（会随机器波动）。这是真实手机会遇到的高像素密度场景。
- **兜底指标**：同一场景强制 4× CPU 节流且 `1× DPR`，验收下限 12fps；最近一次实测 16.0fps。它故意模拟慢机器来防止“越改越卡到不可用”，不代表中端手机的真实绝对帧数；无头浏览器使用软件光栅化，CPU 数字会显著低于真机硬件 GPU。
- [performance.mjs](performance.mjs) 的帧数来自页面自己的 `requestAnimationFrame` 统计，而非测试脚本的定时器。如果机器负载很高，多跑几次取稳定结果即可。

## 截图说明

`docs/screenshots/` 里的分镜不是手绘稿，都是 `npm run test:all` 在无头 Chrome 中从真实页面抓取的 390×844 截图；重播后会重新生成。`docs/screenshots/responsive/` 里包含大屏桌面视图，方便检查居中窄舞台和全屏背景。

`tests/helpers.mjs` 封装了最简的静态服务器、Chromium 启动、截图与断言；没有使用 Jest、Playwright Test 等重型测试框架，方便任何人直接读脚本复现。
