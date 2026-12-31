import { describe, expect, it } from 'vitest';
import { Trail } from '../game/navigation/Trail';
import { DEG } from '../game/physics/math';
import { airportAt } from '../ui/map/drawMap';
import { fillPuddles, shade, tint } from '../ui/map/ReliefTiles';
import {
  MAX_ZOOM, MIN_ZOOM, limit, metresPerPixel, pan, project, scaleBar, toPosition, toWorld, wholeIsland, zoomAt,
} from '../ui/map/view';
import type { MapView } from '../ui/map/view';

const viewAt = (lat: number, lon: number, zoom: number): MapView => {
  const [x, y] = toWorld(lat * DEG, lon * DEG);
  return { x, y, zoom };
};

describe('map view', () => {
  const taipei = viewAt(25.07, 121.55, 11);
  it('converts positions both ways', () => {
    const p = toPosition(...toWorld(23.5 * DEG, 120.9 * DEG));
    expect(p.lat / DEG).toBeCloseTo(23.5, 9);
    expect(p.lon / DEG).toBeCloseTo(120.9, 9);
  });
  it('has north up, east right and true distances', () => {
    const [x, y] = project(taipei, 25.08 * DEG, 121.56 * DEG);
    expect(x).toBeGreaterThan(0);
    expect(y).toBeLessThan(0);
    expect(-y * metresPerPixel(taipei)).toBeCloseTo(0.01 * DEG * 6378137, -1);
  });
  it('zooms around the pointer', () => {
    const before = toPosition(taipei.x + 100 / (256 * 2 ** 11), taipei.y - 60 / (256 * 2 ** 11));
    const [x, y] = project(zoomAt(taipei, 1.5, 100, -60), before.lat, before.lon);
    expect(x).toBeCloseTo(100, 6);
    expect(y).toBeCloseTo(-60, 6);
  });
  it('moves with the pointer and stays over Taiwan', () => {
    const [x] = project(pan(taipei, 50, 0), 25.07 * DEG, 121.55 * DEG);
    expect(x).toBeCloseTo(50, 6);
    const far = toPosition(pan(taipei, 1e7, -1e7).x, pan(taipei, 1e7, -1e7).y);
    expect(far.lon / DEG).toBeCloseTo(117.8, 5);
    expect(far.lat / DEG).toBeCloseTo(21.2, 5);
    expect(limit({ ...taipei, zoom: 40 }).zoom).toBe(MAX_ZOOM);
    expect(limit({ ...taipei, zoom: 1 }).zoom).toBe(MIN_ZOOM);
  });
  it('fits the whole island', () => {
    const v = wholeIsland(500, 520);
    for (const [lat, lon] of [[25.29, 121.55], [21.9, 120.85], [23.1, 120.03], [25.0, 122.0]]) {
      const [x, y] = project(v, lat * DEG, lon * DEG);
      expect(Math.abs(x)).toBeLessThan(250);
      expect(Math.abs(y)).toBeLessThan(260);
    }
  });
  it('uses a round scale bar that fits', () => {
    for (const perPixel of [2, 37, 98, 410]) {
      const { metres, pixels } = scaleBar(perPixel, 110);
      expect(pixels).toBeLessThanOrEqual(110);
      expect(pixels).toBeGreaterThan(40);
      expect(String(metres)).toMatch(/^[125]0*$/);
    }
  });
  it('finds the airport under a click', () => {
    expect(airportAt(taipei, 0, 0)).toBe('RCSS');
    expect(airportAt(taipei, 0, 200)).toBeNull();
  });
});

describe('relief', () => {
  it('separates sea from land and lightens slopes facing north-west', () => {
    expect(tint(0)).not.toEqual(tint(1));
    expect(tint(9000)).toEqual(tint(3300));
    const slope = (sign: number) => Float32Array.from({ length: 16 }, (_, i) => 100 + sign * ((i % 4) + Math.floor(i / 4)) * 5);
    expect(shade(slope(1), 4, 100)[20]).toBeGreaterThan(shade(slope(-1), 4, 100)[20]);
  });
});

it('keeps the sea but not low-lying dry ground', () => {
  const size = 64;
  // Sea on the left third, a small dip inland.
  const heights = Float32Array.from({ length: size * size }, (_, i) => (i % size < 20 ? 0 : 5));
  heights[30 * size + 40] = heights[30 * size + 41] = 0;
  const out = fillPuddles(heights, size, 100);
  expect(out[30 * size + 5]).toBe(0);
  expect(out[30 * size + 40]).toBeGreaterThan(0);
});

describe('trail', () => {
  it('ignores standing still and stays bounded on long flights', () => {
    const t = new Trail();
    for (let i = 0; i < 10; i++) t.add(25 * DEG, 121 * DEG);
    expect(t.points.length).toBe(2);
    for (let i = 0; i < 40000; i++) t.add(25 * DEG - i * 1e-5, 121 * DEG);
    expect(t.points.length).toBeLessThanOrEqual(6000);
    expect(t.points[0]).toBeCloseTo(25 * DEG, 10);
    t.clear();
    expect(t.points.length).toBe(0);
  });
});
