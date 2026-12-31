import type { AircraftConfig } from '../game/aircraft/config';
import type { FlightData } from '../game/physics/FlightModel';
import { clamp } from '../game/physics/math';
import { StallHorn, TouchdownListener, mixFor } from './mix';
import { Synth } from './Synth';

/** Turns flight data into sound, once per frame. Silent where the browser has no audio. */
export class FlightSound {
  private readonly ctx: AudioContext | null = null;
  private readonly synth: Synth | null = null;
  private readonly touchdown = new TouchdownListener();
  private readonly stall = new StallHorn();
  private crashed = false;
  private readonly abort = new AbortController();

  constructor() {
    try {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.synth = new Synth(this.ctx);
    } catch (e) {
      console.warn('Sound is not available', e);
      return;
    }
    const { signal } = this.abort;
    // The picture stops while the page is hidden, so the sound must stop too.
    document.addEventListener('visibilitychange', () => this.wake(), { signal });
    // Browsers may refuse sound until the first key or click on the page.
    window.addEventListener('keydown', () => this.wake(), { signal });
    window.addEventListener('pointerdown', () => this.wake(), { signal });
    this.wake();
  }

  private wake() {
    const { ctx } = this;
    if (!ctx || ctx.state === 'closed') return;
    if (document.hidden) void ctx.suspend();
    else if (ctx.state !== 'running') void ctx.resume().catch(() => {});
  }

  /** 0..1 */
  setVolume(v: number) {
    if (this.synth) this.synth.volume = clamp(v, 0, 1);
  }

  /** Call when the aircraft is put at a new start position. */
  reset() {
    this.touchdown.reset();
    this.crashed = false;
  }

  update(d: FlightData, cfg: AircraftConfig, inside: boolean, flying: boolean, dt: number) {
    const { synth } = this;
    if (!synth) return;
    if (d.crashed && !this.crashed) {
      this.crashed = true;
      synth.crash();
    }
    synth.active = flying && !d.crashed;
    const stall = this.stall.update(d, dt);
    synth.setStall(flying && !d.crashed && stall, cfg.engine.kind === 'jet');
    if (!flying) return;
    synth.apply(mixFor(d, cfg, inside));
    const strength = this.touchdown.update(d, cfg.id, dt);
    if (strength !== null && !d.crashed) synth.touchdown(strength, clamp(d.groundSpeedKt / cfg.speeds.approach, 0, 1), cfg.engine.kind === 'jet');
  }

  destroy() {
    this.abort.abort();
    void this.ctx?.close();
  }
}
