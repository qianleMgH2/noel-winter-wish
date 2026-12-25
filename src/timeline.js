/**
 * All story beats live here (seconds since “轻轻开启”).
 * Keeping the choreography in one place makes the film-like sequence easy to tune.
 */
export const TL = Object.freeze({
  WALK_START: 0.15,
  WALK_END: 3.75,
  BEND_START: 3.8,
  BEND_END: 4.85,
  PICK_END: 5.35,
  WIND_START: 5.35,
  RELEASE: 5.78,
  IMPACT: 6.15,
  ARC_RAISE_START: 7.15,
  ARC_DRAW_START: 8.0,
  ARC_DRAW_END: 10.05,
  TRAIL_HOLD_END: 11.08,
  TRAIL_FADE_END: 11.78,
  ASCEND_START: 11.95,
  ASCEND_DURATION: 4.15,
  TREE_READY: 16.1,
});

/**
 * Shared winter-ground parallax while the camera tilts upward. The backdrop,
 * footprints and the character all use this exact scroll distance so her feet
 * stay planted on the snow instead of drifting off it.
 */
export const WINTER_SCROLL = 0.56;
