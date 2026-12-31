// @ts-expect-error The project has no Node types; only this test reads a file.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../game/aircraft/config';
import { AIRPORTS, gradeTerrain, layoutPosition, offsetPosition } from '../game/airport/airports';
import { LAYOUTS, insidePolygon } from '../game/airport/layouts';
import { City, CityObstacles, decodeCity } from '../game/city/city';
import { cityGround, fromCity, toCity } from '../game/city/ground';
import { TIERS } from '../game/city/landmarks';
import { FlightModel } from '../game/physics/FlightModel';

const DEG = Math.PI / 180;
const file = readFileSync('public/data/taipei-buildings.bin');
const solids = decodeCity(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
const obstacles = new CityObstacles(solids);
const tower = TIERS[0].lower;
const middle = (p: number[]) => {
  const n = p.length / 2;
  return [0, 1].map((k) => p.reduce((s, v, i) => (i % 2 === k ? s + v / n : s), 0));
};

describe('Taipei buildings', () => {
  it('decode to sensible, counter-clockwise shapes', () => {
    expect(solids.length).toBeGreaterThan(25000);
    for (const b of solids) {
      let area = 0;
      for (let i = 0; i < b.p.length; i += 2) {
        const j = (i + 2) % b.p.length;
        area += b.p[i] * b.p[j + 1] - b.p[j] * b.p[i + 1];
      }
      expect(area).toBeGreaterThan(0);
      expect(b.top).toBeGreaterThan(b.bottom);
      expect(b.top).toBeLessThan(300);
      expect(b.kind).toBeGreaterThan(0);
      expect(b.kind).toBeLessThan(6);
    }
  });

  it('mark which heights are estimates and keep those modest', () => {
    const guessed = solids.filter((b) => b.estimated);
    expect(guessed.length).toBeGreaterThan(5000);
    expect(guessed.length).toBeLessThan(solids.length * 0.6);
    // Parts inherit the height of their building, which may be mapped.
    expect(Math.max(...guessed.map((b) => b.top))).toBeLessThan(110);
  });

  it('puts Taipei 101 where it stands, 508 m high', () => {
    const { lat, lon } = fromCity(...(middle(tower) as [number, number]));
    expect(lat / DEG).toBeCloseTo(25.0337, 2);
    expect(lon / DEG).toBeCloseTo(121.5645, 2);
    expect(obstacles.ceiling).toBe(508);
    const street = gradeTerrain(lat, lon, 0);
    expect(obstacles.hits(lat, lon, street + 300)).toBe(true);
    expect(obstacles.hits(lat, lon, street + 515)).toBe(false);
  });

  it('agrees with a plain search over every building', () => {
    for (let i = 0; i < 400; i++) {
      const x = ((i * 137) % 6000) - 3000, y = ((i * 211) % 5000) - 2500;
      const { lat, lon } = fromCity(x, y);
      const all = [...solids.map((b) => b), ...TIERS.map((t) => ({ p: t.wide, bottom: t.z0, top: t.z1 }))];
      expect(obstacles.hits(lat, lon, gradeTerrain(lat, lon, 0) + 6)).toBe(all.some((b) => b.bottom < 6 && b.top > 6 && insidePolygon(b.p, x, y)));
    }
  });

  it('leaves the runway, the taxiways and a normal approach clear', () => {
    const [r] = AIRPORTS.RCSS.runways;
    for (const { p } of LAYOUTS.RCSS!.taxiways) {
      for (let i = 0; i < p.length; i += 2) {
        for (const [dx, dy] of [[0, 0], [18, 0], [-18, 0], [0, 18], [0, -18]]) {
          const { lat, lon } = layoutPosition('RCSS', p[i] + dx, p[i + 1] + dy);
          expect(obstacles.hits(lat, lon, gradeTerrain(lat, lon, 0) + 2)).toBe(false);
        }
      }
    }
    for (const end of [0, 1] as const) {
      const away = r.heading + (end ? 0 : Math.PI);
      const { lat, lon, elevation } = r.ends[end];
      for (let d = -200; d < 4000; d += 20) {
        for (const side of [-20, 0, 20]) {
          const p = offsetPosition(lat, lon, Math.sin(away) * d + Math.cos(away) * side, Math.cos(away) * d - Math.sin(away) * side);
          // Three degree glide path that crosses the threshold at 15 m; 5 m of aircraft below it.
          expect(obstacles.hits(p.lat, p.lon, elevation + Math.max(1, 10 + d * Math.tan(3 * DEG)))).toBe(false);
        }
      }
    }
  });

  it('ends the flight on contact', () => {
    const f = new FlightModel(AIRCRAFT.swallow, (lat, lon) => gradeTerrain(lat, lon, 0), obstacles.hits);
    const [x, y] = middle(tower);
    f.spawn({ ...fromCity(x - 400, y), alt: 300, heading: Math.PI / 2, speed: 55 });
    for (let i = 0; i < 200 && !f.crashed; i++) f.update(0.05);
    expect(f.crashed).toBe('撞上建築物');
  });
});

describe('street level', () => {
  it('is low and even in the basin, and leaves the hills and the surroundings alone', () => {
    let steepest = 0;
    for (let x = -2500; x < 1500; x += 50) {
      for (let y = -1500; y < 1500; y += 50) {
        const at = (dx: number) => { const p = fromCity(x + dx, y); return cityGround(p.lat, p.lon, 0); };
        expect(at(0)).toBeGreaterThanOrEqual(0);
        expect(at(0)).toBeLessThan(20);
        steepest = Math.max(steepest, Math.abs(at(50) - at(0)) / 50);
      }
    }
    expect(steepest).toBeLessThan(0.08);
    const far = fromCity(9000, 0);
    expect(cityGround(far.lat, far.lon, 123)).toBe(123);
    // Elephant Mountain, about 180 m high, just inside the south-east corner.
    let hill = 0;
    for (let x = 2200; x < 3300; x += 50) for (let y = -2750; y < -1800; y += 50) { const p = fromCity(x, y); hill = Math.max(hill, cityGround(p.lat, p.lon, 0)); }
    expect(hill).toBeGreaterThan(80);
  });

  it('reports the distance to the city', () => {
    const p = fromCity(100, 100);
    expect(City.distance(p.lat, p.lon)).toBe(0);
    const tp = AIRPORTS.RCTP.runways[0].ends[0];
    expect(City.distance(tp.lat, tp.lon)).toBeGreaterThan(25000);
    expect(toCity(p.lat, p.lon)[0]).toBeCloseTo(100, 3);
  });
});
