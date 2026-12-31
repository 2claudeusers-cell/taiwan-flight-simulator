import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../game/aircraft/config';
import { FlightModel } from '../game/physics/FlightModel';
import { WEATHER, extinction, gustiness, inDeck, sunTimes, sunlight } from '../game/weather/weather';

describe('weather', () => {
  it('leaves 2% contrast at the stated visibility', () => {
    for (const w of Object.values(WEATHER)) expect(Math.exp(-extinction(w, 0) * w.visibility)).toBeCloseTo(0.02, 3);
  });
  it('lets an aircraft climb out of the fog', () => {
    const { fog } = WEATHER;
    expect(extinction(fog, 600)).toBeLessThan(extinction(fog, 0) / 50);
    expect(sunlight(fog, 600)).toBeGreaterThan(0.98);
  });
  it('has sun above a closed deck and gloom below it', () => {
    const w = WEATHER.overcast;
    expect(sunlight(w, 100)).toBeLessThan(0.05);
    expect(sunlight(w, w.top + 200)).toBeGreaterThan(0.95);
    expect(sunlight(WEATHER.clear, 100)).toBeGreaterThan(0.95);
  });
  it('is rougher in wind and inside cloud', () => {
    const w = WEATHER.rain;
    expect(inDeck(w, 100)).toBe(0);
    expect(inDeck(w, 1500)).toBe(1);
    expect(gustiness(w, 1500, 14)).toBeGreaterThan(gustiness(w, 100, 14));
    expect(gustiness(WEATHER.windy, 100, 24)).toBeGreaterThan(gustiness(WEATHER.clear, 100, 5));
  });
});

describe('sun times', () => {
  // Approximate times for northern Taiwan.
  it('matches midsummer and midwinter days', () => {
    const june = sunTimes(new Date(2026, 5, 21));
    expect(Math.abs(june.rise - 5.1)).toBeLessThan(0.15);
    expect(Math.abs(june.set - 18.78)).toBeLessThan(0.15);
    const december = sunTimes(new Date(2026, 11, 31));
    expect(Math.abs(december.rise - 6.65)).toBeLessThan(0.15);
    expect(Math.abs(december.set - 17.25)).toBeLessThan(0.15);
  });
});

describe('flight in weather', () => {
  const stop = (grip: number) => {
    const cfg = AIRCRAFT.strait200;
    const m = new FlightModel(cfg);
    m.grip = grip;
    m.spawn({ lat: 0.4, lon: 2.1, alt: FlightModel.restHeight(cfg), heading: 0, speed: 60 });
    m.input.brake = 1;
    const start = m.lat;
    for (let i = 0; i < 120 * 120 && m.data().groundSpeedKt > 1; i++) m.step(1 / 120);
    expect(m.crashed).toBeNull();
    return (m.lat - start) * 6371000;
  };
  it('needs more runway when wet', () => {
    const dry = stop(1), wet = stop(WEATHER.rain.grip);
    expect(wet).toBeGreaterThan(dry * 1.2);
    expect(wet).toBeLessThan(dry * 2.2);
  });
  it('stays controllable hands-off in the roughest weather', () => {
    for (const cfg of Object.values(AIRCRAFT)) {
      const m = new FlightModel(cfg);
      m.wind = { from: 1, speed: 12, turbulence: gustiness(WEATHER.windy, 800, 24) };
      m.input.throttle = 0.75;
      m.input.flapDetent = 0;
      m.input.gearDown = false;
      m.spawn({ lat: 0.4, lon: 2.1, alt: 800, heading: 0, speed: cfg.speeds.cruise / 1.944 });
      let bank = 0;
      for (let i = 0; i < 120 * 60; i++) {
        m.step(1 / 120);
        bank = Math.max(bank, Math.abs(m.data().rollDeg));
      }
      expect(m.crashed).toBeNull();
      expect(bank).toBeLessThan(35);
    }
  });
});
