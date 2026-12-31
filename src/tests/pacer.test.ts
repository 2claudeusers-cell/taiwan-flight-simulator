import { describe, expect, it } from 'vitest';
import { FramePacer } from '../rendering/FramePacer';

/** Runs the pacer against a pretend GPU whose frame time depends on resolution. */
function simulate(pacer: FramePacer, seconds: number, frameMs: (scale: number) => number) {
  for (let t = 0; t < seconds; ) {
    const dt = frameMs(pacer.scale) / 1000;
    pacer.frame(dt);
    t += dt;
  }
}

describe('dynamic resolution', () => {
  it('lowers resolution until a pixel-bound GPU reaches the target', () => {
    const p = new FramePacer(0.5, 1.5);
    simulate(p, 30, (s) => Math.max(16.7, 14 * s * s));
    expect(p.scale).toBeLessThan(1.25);
    expect(14 * p.scale * p.scale).toBeLessThan(20.1);
  });
  it('restores full resolution when fewer pixels do not help', () => {
    const p = new FramePacer(0.5, 1.5);
    simulate(p, 30, () => 33.3);
    expect(p.scale).toBe(1.5);
  });
  it('ignores the slow frames right after loading', () => {
    const p = new FramePacer(0.5, 1);
    p.settle(4);
    simulate(p, 3, () => 200);
    expect(p.scale).toBe(1);
  });
});
