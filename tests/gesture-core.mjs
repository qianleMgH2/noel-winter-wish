import { classifyHand, GestureController } from '../src/gestures.js';
import { check } from './helpers.mjs';

/*
 * Deterministic gesture logic checks. These do not use a camera: they verify
 * that natural hand shapes are classified sensibly, that one noisy frame does
 * not flip the tree, and that a pointing finger can steer while it moves.
 */

function makeHand({ extended = [true, true, true, true], x = 0.5, y = 0.5 } = {}) {
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  lm[0] = { x: 0.5, y: 0.9, z: 0 }; // wrist
  // Thumb chain (not used for the four-finger openness test).
  lm[1] = { x: 0.43, y: 0.82, z: 0 };
  lm[2] = { x: 0.36, y: 0.77, z: 0 };
  lm[3] = { x: 0.31, y: 0.72, z: 0 };
  lm[4] = { x: 0.27, y: 0.69, z: 0 };
  const bases = [
    [5, 6, 7, 8, 0.36, 0.63],
    [9, 10, 11, 12, 0.46, 0.6],
    [13, 14, 15, 16, 0.55, 0.61],
    [17, 18, 19, 20, 0.64, 0.65],
  ];
  bases.forEach(([mcp, pip, dip, tip, bx, by], i) => {
    lm[mcp] = { x: bx, y: by, z: 0 };
    lm[pip] = { x: bx - 0.004, y: by - 0.085, z: 0 };
    lm[dip] = { x: bx - 0.003, y: by - (extended[i] ? 0.13 : 0.035), z: 0 };
    lm[tip] = { x: bx - 0.002, y: by - (extended[i] ? 0.19 : -0.055), z: 0 };
  });
  const dx = x - 0.5;
  const dy = y - 0.5;
  return lm.map((p) => ({ x: p.x + dx, y: p.y + dy, z: p.z }));
}

console.log('\n[gestures] Natural hand shapes');
const open = classifyHand(makeHand());
const fist = classifyHand(makeHand({ extended: [false, false, false, false] }));
const pointing = classifyHand(makeHand({ extended: [true, false, false, false] }));
const twoFinger = classifyHand(makeHand({ extended: [true, true, false, false] }));
check(open.gesture === 'open' && open.extended === 4, 'A natural open palm is recognized as open without any special finger count');
check(fist.gesture === 'fist' && fist.extended === 0, 'A closed fist is recognized as fist');
check(pointing.gesture === 'move', 'A pointing index finger is treated as move, never as a fist');
check(twoFinger.gesture === 'move', 'A two-finger hand is treated as move so those users can steer too');

console.log('\n[gestures] Five-frame majority and smooth hand position');
const events = [];
const controller = new GestureController({
  video: {}, overlay: { width: 0, height: 0, getContext: () => ({}) },
  stage: {}, card: {}, placeholder: {}, placeholderLabel: {},
  onGesture: (gesture) => events.push(gesture),
});
for (let i = 0; i < 3; i++) controller.feed(makeHand({ x: 0.3, y: 0.5 }), i * 34);
check(controller.stableGesture === 'open', 'Three consistent frames switch the stable gesture to open');
controller.feed(makeHand({ extended: [false, false, false, false] }), 140);
check(controller.stableGesture === 'open', 'One noisy fist-like frame does not flip a held open palm');
for (let i = 0; i < 3; i++) controller.feed(makeHand({ extended: [false, false, false, false], x: 0.3 }), 180 + i * 34);
check(controller.stableGesture === 'fist', 'A sustained fist wins the majority and becomes fist');
for (let i = 0; i < 3; i++) controller.feed(makeHand({ extended: [true, false, false, false], x: 0.3 }), 300 + i * 34);
check(controller.stableGesture === 'move', 'A sustained pointing hand becomes move while keeping the tree at rest');
check(controller.smoothPoint.x > 0.6, 'The webcam image is mirrored so moving right on screen gives the expected x direction');

const first = events.at(-1).point;
controller.feed(makeHand({ extended: [true, false, false, false], x: 0.38, y: 0.44 }), 500);
const moved = events.at(-1);
check(moved.point.x < first.x && moved.point.y < first.y, 'Moving the hand left and up changes the smoothed control point in both axes');
check(moved.type === 'move' && moved.info.raw === 'move', 'The emitted gesture keeps the stable type and raw classification separate');

controller.feed([], 540);
check(controller.stableGesture === 'none' && controller.gestureHistory.length === 0, 'Losing the hand clears history so re-entry starts fresh');
console.log('\nAll deterministic gesture tests passed.');
