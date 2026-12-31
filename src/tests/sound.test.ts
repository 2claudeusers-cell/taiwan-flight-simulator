import { describe, expect, it } from 'vitest';
import { StallHorn, TouchdownListener, mixFor } from '../audio/mix';
import { AIRCRAFT } from '../game/aircraft/config';
import type { AircraftId } from '../game/aircraft/config';
import { engineSpeed } from '../game/physics/aero';
import type { FlightData } from '../game/physics/FlightModel';

function data(id: AircraftId, engine: number, over: Partial<FlightData> = {}): FlightData {
  return {
    engine, engineSpeed: engineSpeed(AIRCRAFT[id].engine, engine), iasKt: 0, groundSpeedKt: 0, verticalSpeedFpm: 0,
    flaps: 0, gear: 0, spoilers: 0, onGround: false, stallWarning: false, crashed: null, ...over,
  } as FlightData;
}

describe.each(['swallow', 'strait200'] as const)('sound of %s', (id) => {
  const cfg = AIRCRAFT[id];
  const mix = (engine: number, over?: Partial<FlightData>, inside = false) => mixFor(data(id, engine, over), cfg, inside);

  it('gets louder and higher with power', () => {
    const idle = mix(0.06), full = mix(1);
    expect(full.piston + full.blast).toBeGreaterThan(idle.piston + idle.blast);
    expect(full.pistonHz + full.whineHz).toBeGreaterThan(idle.pistonHz + idle.whineHz);
  });
  it('has silent engines once they have stopped', () => {
    const off = mixFor({ ...data(id, 0), engineSpeed: 0 }, cfg, false);
    expect(off.piston + off.blast + off.whine).toBe(0);
  });
  it('has wind that grows with speed and with flaps', () => {
    expect(mix(0.5).wind).toBe(0);
    const slow = mix(0.5, { iasKt: cfg.speeds.approach }), fast = mix(0.5, { iasKt: cfg.speeds.cruise });
    expect(fast.wind).toBeGreaterThan(slow.wind);
    expect(fast.windHz).toBeGreaterThan(slow.windHz);
    expect(mix(0.5, { iasKt: cfg.speeds.approach, flaps: 1 }).wind).toBeGreaterThan(slow.wind);
  });
  it('hears the tyres only on the ground', () => {
    expect(mix(0.5, { groundSpeedKt: 80 }).roll).toBe(0);
    expect(mix(0.5, { groundSpeedKt: 80, onGround: true }).roll).toBeGreaterThan(0.1);
    expect(mix(0.5, { onGround: true }).roll).toBe(0);
  });
  it('is muffled in the cockpit', () => {
    expect(mix(1, {}, true).cabinCutoff).toBeLessThan(mix(1).cabinCutoff);
  });
});

describe('touchdown', () => {
  const air = (fpm: number) => data('swallow', 0, { verticalSpeedFpm: fpm });
  const ground = data('swallow', 0, { onGround: true });
  const land = (fpm: number, seconds: number) => {
    const t = new TouchdownListener();
    t.update(air(fpm), 'swallow', seconds);
    return t.update(ground, 'swallow', 0.02);
  };
  it('is stronger after a faster descent', () => {
    expect(land(-500, 5)!).toBeGreaterThan(land(-100, 5)!);
    expect(land(-3000, 5)).toBe(1);
  });
  it('sounds once, and not for tiny hops or at the start', () => {
    expect(land(-200, 0.1)).toBeNull();
    const t = new TouchdownListener();
    expect(t.update(ground, 'swallow', 0.02)).toBeNull();
    t.update(air(-200), 'swallow', 1);
    expect(t.update(ground, 'swallow', 0.02)).not.toBeNull();
    expect(t.update(ground, 'swallow', 0.02)).toBeNull();
  });
});

it('the stall warning does not stutter', () => {
  const horn = new StallHorn();
  expect(horn.update(data('swallow', 0), 0.02)).toBe(false);
  expect(horn.update(data('swallow', 0, { stallWarning: true }), 0.02)).toBe(true);
  expect(horn.update(data('swallow', 0), 0.1)).toBe(true);
  expect(horn.update(data('swallow', 0), 0.4)).toBe(false);
});
