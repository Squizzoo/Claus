'use strict';
// Petting: the pet purrs only when it is really stroked, a few quick sweeps left and right over its body. A cursor that rests on it, drifts
// slowly across it or crosses it once is not petting. Pure: positions and times in, a yes or no out (no DOM).
// x is in art pixels (the 150 x 150 drawing), so the same stroke works at every pet size.
// Loaded as a plain script in the renderer (window.PetStroke) and with require() in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PetStroke = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const MIN_SWEEP = 10; // a sweep counts once the cursor went this far (art px) one way before turning
  const REVERSALS = 3; // left-right-left-right: three turns...
  const WINDOW_MS = 1200; // ...within this time
  const HOLD_MS = 800; // the purr goes on this long after the last turn

  function createStroke({ minSweep = MIN_SWEEP, reversals = REVERSALS, windowMs = WINDOW_MS, holdMs = HOLD_MS } = {}) {
    let start = null; // where the cursor was when no direction was known yet
    let dir = 0; // 1 = moving right, -1 = moving left, 0 = not yet known
    let extreme = 0; // the farthest point of the current sweep
    let lastT = 0;
    let turns = []; // times of the recent turns
    let until = 0; // petting while t < until

    const reset = () => {
      start = null;
      dir = 0;
      turns = [];
    };

    return {
      /** The cursor is on the pet's body at x (art px) at time t (ms). Returns whether the pet is being petted now. */
      move(x, t) {
        if (!Number.isFinite(x) || !Number.isFinite(t)) return t < until;
        if (start !== null && t - lastT > windowMs) reset(); // a pause ends the stroke
        lastT = t;
        if (start === null) {
          start = x;
          return t < until;
        }
        if (dir === 0) {
          if (Math.abs(x - start) >= minSweep) {
            dir = Math.sign(x - start);
            extreme = x;
          }
          return t < until;
        }
        if ((x - extreme) * dir > 0) {
          extreme = x; // still going the same way
        } else if ((extreme - x) * dir >= minSweep) {
          dir = -dir; // turned and came back far enough: one turn
          extreme = x;
          turns = turns.filter((at) => t - at <= windowMs);
          turns.push(t);
          if (turns.length >= reversals || t < until) until = t + holdMs; // enough turns, or a stroke that keeps going
        }
        return t < until;
      },
      /** The cursor left the body: the stroke in progress is lost (a purr already going fades out on its own). */
      leave: reset,
      /** Is the pet being petted at time t? */
      petting: (t) => t < until,
      /** When the current purr ends (0 if none). */
      until: () => until,
    };
  }

  return { createStroke, MIN_SWEEP, REVERSALS, WINDOW_MS, HOLD_MS };
});
