import { describe, expect, it } from 'vitest';
import { decodeTerrarium, mercatorTile, removeSpikes, removeTowers } from '../geospatial/terrain/TerrainSource';
import { AIRPORTS, RUNWAYS, gradeTerrain, offsetPosition, runwayCoords, takeoffPosition, touchesGraded } from '../game/airport/airports';
import { CameraRig } from '../game/camera/CameraRig';
import { DEG, quatFromEuler } from '../game/physics/math';

describe('airports', () => {
  it('derives lengths and headings that match published values', () => {
    const songshan = AIRPORTS.RCSS.runways[0];
    expect(songshan.length).toBeGreaterThan(2550);
    expect(songshan.length).toBeLessThan(2680);
    expect(songshan.heading / DEG).toBeCloseTo(92, 0);
    expect(AIRPORTS.RCTP.runways[0].heading / DEG).toBeCloseTo(49, 0);
  });
  it('grades every runway to its published elevation, whatever the raw terrain', () => {
    for (const r of RUNWAYS) {
      for (const end of r.ends) expect(gradeTerrain(end.lat, end.lon, 500)).toBeCloseTo(end.elevation, 0);
    }
  });
  it('leaves terrain alone away from airports and blends without steps', () => {
    expect(gradeTerrain(23.47 * DEG, 120.957 * DEG, 3952)).toBe(3952);
    expect(touchesGraded(120.9 * DEG, 23.4 * DEG, 121 * DEG, 23.5 * DEG)).toBe(false);
    // Songshan would not do here: around it the city ground replaces the raw terrain.
    const r = AIRPORTS.RCKH.runways[0];
    const mid = offsetPosition(r.ends[0].lat, r.ends[0].lon, 1300, 0);
    let previous = gradeTerrain(mid.lat, mid.lon, 60);
    for (let n = 5; n < 900; n += 5) {
      const p = offsetPosition(mid.lat, mid.lon, 0, n);
      const h = gradeTerrain(p.lat, p.lon, 60);
      expect(Math.abs(h - previous)).toBeLessThan(1.5);
      previous = h;
    }
    expect(previous).toBe(60);
  });
  it('lines the aircraft up on the centreline from both ends', () => {
    for (const r of RUNWAYS) {
      for (const end of [0, 1] as const) {
        const p = takeoffPosition(r, end);
        const [along, across] = runwayCoords(r, p.lat, p.lon);
        expect(Math.abs(across)).toBeLessThan(1);
        expect(end === 0 ? along : r.length - along).toBeCloseTo(60, 0);
      }
    }
  });
});

describe('terrain tiles', () => {
  it('decodes Terrarium heights', () => {
    expect(decodeTerrarium(128, 0, 0)).toBe(0);
    expect(decodeTerrarium(143, 112, 128)).toBe(3952.5);
  });
  it('removes lowland spikes but keeps hills and mountains', () => {
    const size = 64;
    const land = (f: (x: number, y: number) => number) => Float32Array.from({ length: size * size }, (_, i) => f(i % size, Math.floor(i / size)));
    const spike = land((x, y) => (x === 30 && y === 30 ? 97 : 18));
    removeSpikes(spike, size, 4);
    expect(Math.max(...spike)).toBe(18);
    const hill = land((x, y) => 18 + 60 * Math.exp(-((x - 32) ** 2 + (y - 32) ** 2) / 120));
    const before = hill.slice();
    removeSpikes(hill, size, 4);
    expect(hill).toEqual(before);
    const ridge = land((x) => 900 + Math.abs(x - 32) * -25);
    const same = ridge.slice();
    removeSpikes(ridge, size, 4);
    expect(ridge).toEqual(same);
  });
  it('removes false towers several points wide but keeps what the finest level confirms', async () => {
    const size = 64;
    const land = (f: (distance: number) => number) => Float32Array.from({ length: size * size }, (_, i) => f(Math.hypot((i % size) - 32, Math.floor(i / size) - 32)));
    // As found near Yilan: 1640 m on a plain at 11 m.
    const tower = land((d) => Math.max(11, 1640 - 560 * d));
    const asked: number[][] = [];
    await removeTowers(tower, size, 4, async (...place) => asked.push(place) < 0);
    expect(asked).toEqual([[32, 32, 1640]]);
    expect(Math.max(...tower)).toBe(11);
    const islet = land((d) => Math.max(0, 105 - 30 * d));
    const same = islet.slice();
    await removeTowers(islet, size, 4, async () => true);
    expect(islet).toEqual(same);
    // Wide mountains are not even suspected.
    const mountain = land((d) => Math.max(0, 1200 - 60 * d));
    const before = mountain.slice();
    await removeTowers(mountain, size, 4, async () => false);
    expect(mountain).toEqual(before);
  });
  it('locates Songshan airport in the tile grid', () => {
    const [x, y] = mercatorTile(25.0697 * DEG, 121.5525 * DEG, 12);
    expect([Math.floor(x), Math.floor(y)]).toEqual([3430, 1753]);
  });
});

describe('camera', () => {
  const subject = { yaw: 0, pitch: 0, attitude: quatFromEuler({ roll: 0, pitch: 0, yaw: 0 }), velocity: [60, 0, 0] as [number, number, number], groundBelow: () => -300 };
  it('sits behind and above the aircraft and looks at it', () => {
    const rig = new CameraRig({ distance: 13, height: 3 });
    rig.reset(0);
    const { offset, direction, up } = rig.update(subject, 1 / 60);
    expect(offset[1]).toBeLessThan(-10);
    expect(offset[2]).toBeGreaterThan(2);
    expect(direction[1]).toBeGreaterThan(0.9);
    expect(Math.hypot(...up)).toBeCloseTo(1, 6);
    expect(direction[0] * up[0] + direction[1] * up[1] + direction[2] * up[2]).toBeCloseTo(0, 6);
  });
  it('never goes underground', () => {
    const rig = new CameraRig({ distance: 13, height: 3 });
    rig.reset(0);
    rig.drag(0, -2000);
    expect(rig.update({ ...subject, groundBelow: () => -1.3 }, 1 / 60).offset[2]).toBeGreaterThan(-0.2);
  });
});
