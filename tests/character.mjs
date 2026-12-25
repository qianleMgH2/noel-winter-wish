import { startServer, launchBrowser, watchPage, openDebug, waitIntroTime, assertClean, check } from './helpers.mjs';

const server = await startServer();
const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
const page = await context.newPage();
const net = watchPage(page, server.url);
try {
  await openDebug(page, server.url);
  await page.tap('#startBtn');
  await waitIntroTime(page, 1.7);

  console.log('\n[1] Eleven-layer character rig');
  const rig = await page.evaluate(() => {
    const g = window.__NOEL__.girl;
    return {
      names: Object.keys(g.images).sort(),
      loaded: Object.values(g.images).every((image) => image.complete && image.naturalWidth === 800 && image.naturalHeight === 1040),
      local: Object.values(g.images).every((image) => image.src.includes('/assets/character/')),
      canvas: [g.canvas.width, g.canvas.height],
      legacy: Boolean(document.querySelector('#girlSvg')),
      oldParts: Object.keys(g.images).filter((name) => ['armMagic', 'armPick', 'legLeft', 'legRight'].includes(name)),
    };
  });
  const expected = ['armMagicFore', 'armMagicUpper', 'armPickFore', 'armPickUpper', 'legLFoot', 'legLShin', 'legLThigh', 'legRFoot', 'legRShin', 'legRThigh', 'upper'];
  check(JSON.stringify(rig.names) === JSON.stringify(expected), 'The girl loads eleven dedicated layers: torso, six leg segments, and four arm segments');
  check(rig.loaded && rig.local && rig.canvas.join('x') === '800x1040', 'Every layer is a local 800×1040 original-pixel PNG on the 2× backing canvas');
  check(!rig.legacy && rig.oldParts.length === 0, 'The retired SVG and rigid whole-limb layers are completely gone');

  console.log('\n[2] Seam-free walk, bow, and throw poses');
  const poses = await page.evaluate(() => {
    const g = window.__NOEL__.girl;
    const read = (t) => {
      const pose = g._poseAt(t, t);
      const matrices = g._matrices(pose);
      return {
        phase: pose.phase, upper: pose.upper, bend: pose.bend,
        rigidLegs: pose.rigidLegs === true,
        legRotation: Math.max(Math.abs(pose.legLeft.rot || 0), Math.abs(pose.legRight.rot || 0)),
        legLift: Math.max(Math.abs(pose.legLeft.y - 446.201), Math.abs(pose.legRight.y - 447.321)),
        closedBody: Boolean(pose.bodyMatrix)
          && ['legLThigh', 'legLShin', 'legLFoot', 'legRThigh', 'legRShin', 'legRFoot']
            .every((key) => ['a', 'b', 'c', 'd', 'e', 'f']
              .every((part) => Math.abs(matrices[key][part] - matrices.upperBase[part]) < 1e-7)),
        pickHand: matrices.pickHandWorld,
        handPick: pose.handPick, handMagic: pose.handMagic,
        face: { ...pose.face }, wand: pose.wandVisible, inHand: pose.inHand,
      };
    };
    let clearPath = true;
    let blinkFrames = 0;
    for (let t = 7.15; t <= 12.3; t += 0.02) {
      const hand = g._poseAt(t, t).handMagic;
      if (!(hand.x >= 240 || hand.y <= 104)) clearPath = false;
    }
    for (let t = 0; t <= 16.2; t += 0.02) {
      if ('blink' in g._poseAt(t, t).face) blinkFrames += 1;
    }
    return { clearPath, blinkFrames, walk: read(2.0), bend: read(4.85), windup: read(5.58), release: read(6.04), raise: read(7.6), bloom: read(9.4), hold: read(10.4), lower: read(11.5), rest: read(12.6) };
  });
  check(
    poses.walk.phase === 'walk' && poses.walk.rigidLegs && poses.walk.legRotation > 0.8 && poses.walk.legLift > 0.01,
    'The walk swings each whole unbroken leg with a lifted step — knees stay seamlessly joined instead of exposing cut-out seams',
  );
  check(
    poses.bend.bend > 0.98 && poses.bend.closedBody,
    'The bow gently folds the whole intact body as one matrix — hips, shorts, knees and boots stay joined with zero gaps',
  );
  check(Math.hypot(poses.bend.pickHand.x - poses.bend.handPick.x, poses.bend.pickHand.y - poses.bend.handPick.y) < 1.2, 'The right palm lands exactly on the snowball resting on its snow drift');
  check(poses.bend.face.mouthOpen > 0.25 && poses.bend.face.smile < 0.2, 'Her face concentrates and opens her mouth as she reaches down');
  check(poses.windup.phase === 'windup' && poses.windup.handPick.y < 185 && poses.windup.face.mouthOpen > 0.06, 'The wind-up lifts the snowball overhead with a focused, preparatory face');
  check(poses.release.phase === 'release' && poses.release.handPick.y < 360 && poses.release.face.mouthOpen > 0.45, 'The release follows through cleanly with an open, effortful expression');
  check(poses.raise.phase === 'arc-raise' && poses.raise.wand && poses.raise.face.mouthOpen > 0.12, 'The left arm rises along its IK arc while the wand appears in her hand');
  check(poses.clearPath, 'Throughout raise, halo, and lowering, the wand wrist stays in open sky and never crosses her face silhouette');
  check(poses.bloom.phase === 'arc-draw' && poses.bloom.handMagic.y < 130 && poses.bloom.wand, 'During the draw the raised left hand sweeps above her shoulder into the open space beside her crown');
  check(poses.bloom.face.smile > 0.62 && poses.bloom.face.blush > 0.3 && poses.bloom.face.mouthOpen > 0.08, 'Delight grows visibly: smile, blush and mouth all animate during the star arc');
  check(poses.blinkFrames === 0, 'Her open eyes stay untouched for the entire film — no blink animation');
  check(poses.hold.phase === 'arc-hold' && poses.hold.face.smile > 0.85 && poses.hold.face.blush > 0.3, 'While the halo is held her expression stays softly excited and flushed');
  check(poses.lower.phase === 'arc-lower' && poses.lower.face.smile < poses.hold.face.smile, 'When the wand lowers, her expression relaxes in step with the motion');
  check(poses.rest.phase === 'rest' && Math.abs(poses.rest.upper) < 2, 'After the performance she settles upright again');

  console.log('\n[3] Delivered animation is clean');
  assertClean(net, 'character test');
  check(true, 'No page errors, console errors, warnings, or external requests during the character performance');
  console.log('\nCharacter animation test passed');
} finally {
  await context.close();
  await browser.close();
  await server.stop();
}
