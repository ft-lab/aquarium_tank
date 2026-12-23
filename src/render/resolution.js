const SLOW = 27; // ms per frame above which the resolution drops
const FAST = 19.5; // ms per frame below which there may be room to raise it again
const STEP = 0.85;
const MIN_WAIT = 6, MAX_WAIT = 240; // seconds of fast frames needed before raising
const HOLD = 60, MAX_HOLD = 960; // seconds to leave the resolution alone after lowering it did not help

/**
 * Lowers the render resolution on slow machines and raises it again when there is room.
 * A raise that turns out too slow is undone, and the next attempt waits twice as long.
 * If lowering does not speed things up (for example when the browser limits the frame rate),
 * the previous resolution is restored.
 */
export class AdaptiveResolution {
  constructor(min = 0.5) {
    this.min = min;
    this.scale = 1;
    this.wait = MIN_WAIT;
    this.good = 0; // seconds of fast frames so far
    this.hold = 0;
    this.nextHold = HOLD; // doubles each time lowering fails to help
    this.trial = false; // the last change was a raise that has not proven itself yet
    this.run = null; // state at the start of a series of reductions
    this.restart();
  }

  /** Discards the current measurement, for example after the tab was hidden */
  restart() {
    this.time = this.frames = 0;
    this.skip = 0.5;
  }

  /** Call once per frame with the elapsed seconds. Returns true when the scale changed */
  frame(dt) {
    if (dt > 0.25) { this.restart(); return false; } // a pause, not a slow frame
    if (this.skip > 0) { this.skip -= dt; return false; }
    this.time += dt;
    this.frames++;
    if (this.frames < 90 && this.time < 3) return false;
    const ms = (this.time / this.frames) * 1000, seconds = this.time, before = this.scale;
    this.time = this.frames = 0;
    this.hold = Math.max(0, this.hold - seconds);
    if (ms > SLOW) this.lower(ms);
    else this.raise(ms, seconds);
    if (this.scale === before) return false;
    this.skip = 0.5; // resizing causes a hitch of its own
    return true;
  }

  lower(ms) {
    this.good = 0;
    if (this.hold > 0) return;
    if (this.trial) { this.wait = Math.min(this.wait * 2, MAX_WAIT); this.trial = false; }
    this.run ??= { from: this.scale, ms, steps: 0 };
    const atMin = this.scale <= this.min;
    // Display sync can hide the gain of a single step, so judge after three
    if (this.run.steps > 0 && (atMin || this.run.steps % 3 === 0) && ms > this.run.ms * 0.92) {
      this.scale = this.run.from;
      this.hold = this.nextHold;
      this.nextHold = Math.min(this.nextHold * 2, MAX_HOLD);
      this.run = null;
    } else if (!atMin) {
      this.scale = Math.max(this.min, this.scale * STEP);
      this.run.steps++;
    }
  }

  raise(ms, seconds) {
    this.run = null;
    if (ms <= FAST) this.nextHold = HOLD;
    if (ms > FAST || this.scale >= 1) { this.good = 0; return; }
    this.good += seconds;
    if (this.good < this.wait) return;
    if (this.trial) this.wait = Math.max(MIN_WAIT, this.wait / 2); // the previous raise held up
    this.good = 0;
    this.trial = true;
    this.scale = Math.min(1, this.scale / STEP);
    if (this.scale > 0.97) this.scale = 1;
  }
}
