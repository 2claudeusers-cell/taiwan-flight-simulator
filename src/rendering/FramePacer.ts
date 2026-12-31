import { clamp } from '../game/physics/math';

const TARGET_MS = 1000 / 60;
const SLOW_MS = 20;
const FAST_MS = 17.4;
const WINDOW = 0.75;

/** Measures frame rate and adapts render resolution to hold about 60 FPS. */
export class FramePacer {
  fps = 0;
  scale: number;
  private frames = 0;
  private elapsed = 0;
  /** Seconds to wait before changing resolution again. */
  private hold = 0;
  private fastWindows = 0;
  /** Resolution and frame time before the current run of reductions. */
  private trial: { scale: number; ms: number; cuts: number } | null = null;
  /** Frame time at which reductions were found useless; 0 while there is no such finding. */
  private accepted = 0;

  constructor(private min: number, private max: number) {
    this.scale = max;
  }

  setRange(min: number, max: number) {
    this.min = Math.min(min, max);
    this.max = max;
    this.scale = max;
    this.settle();
  }

  /** Call after loading: scenery uploads cause slow frames that resolution cannot fix. */
  settle(seconds = 4) {
    this.frames = this.elapsed = this.fastWindows = 0;
    this.hold = seconds;
    this.trial = null;
    this.accepted = 0;
  }

  /** Returns true when the resolution should change. */
  frame(dt: number): boolean {
    // Ignore gaps from hidden tabs and loading.
    if (dt > 0.5) {
      this.frames = this.elapsed = 0;
      return false;
    }
    this.frames++;
    this.elapsed += dt;
    if (this.elapsed < WINDOW) return false;
    const ms = (this.elapsed / this.frames) * 1000;
    this.fps = 1000 / ms;
    this.hold = Math.max(0, this.hold - this.elapsed);
    this.frames = this.elapsed = 0;
    // A much heavier view or a larger window makes the old finding worthless.
    if (this.accepted && ms > this.accepted * 1.25) this.hold = this.accepted = 0;
    if (this.hold > 0) return false;
    this.accepted = 0;

    const before = this.scale;
    if (ms > SLOW_MS) {
      this.fastWindows = 0;
      this.trial ??= { scale: this.scale, ms, cuts: 0 };
      if (this.trial.cuts >= 3 && ms > this.trial.ms * 0.95) {
        // Fewer pixels did not help: the limit is the display, the browser or the CPU.
        this.scale = this.trial.scale;
        this.trial = null;
        this.hold = 60;
        this.accepted = ms;
      } else {
        // Displays show whole refreshes only, so small savings can stay invisible. The further
        // from the target, the bigger the cut, and three cuts give a clear answer.
        this.scale = clamp(this.scale * clamp(Math.sqrt(TARGET_MS / ms), 0.75, 0.92), this.min, this.max);
        this.trial.cuts++;
      }
    } else {
      if (this.trial) {
        // Fast enough now; wait before trying more pixels, or it would oscillate.
        this.trial = null;
        this.hold = 15;
      } else if (ms < FAST_MS && ++this.fastWindows >= 4) {
        this.scale = clamp(this.scale * 1.05, this.min, this.max);
        this.fastWindows = 0;
      }
    }
    return this.scale !== before;
  }
}
