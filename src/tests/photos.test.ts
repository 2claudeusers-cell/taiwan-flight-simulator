import { describe, expect, it } from 'vitest';
import { PhotoAhead, sharpLevel, tilesAhead } from '../geospatial/imagery/PhotoAhead';
import { mercatorTile } from '../geospatial/terrain/TerrainSource';

const LAT = 25.03 * Math.PI / 180, LON = 121.5 * Math.PI / 180, PIXEL = 0.0008;
const wait = () => new Promise((r) => setTimeout(r));

describe('photos ahead', () => {
  it('are finer close to the ground and never beyond what the service has', () => {
    expect(sharpLevel(LAT, 5, PIXEL)).toBe(20);
    expect(sharpLevel(LAT, 1000, PIXEL)).toBeLessThan(sharpLevel(LAT, 300, PIXEL));
    expect(sharpLevel(LAT, 1e6, PIXEL)).toBe(14);
  });
  it('lie in the direction of flight', () => {
    const tiles = tilesAhead(LAT, LON, 0, 100, 300, PIXEL);
    expect(tiles.length).toBeGreaterThan(10);
    expect(tiles.length).toBeLessThan(150);
    for (const t of tiles) {
      const [z, , x] = t.split('/').map(Number);
      expect(x).toBeGreaterThanOrEqual(Math.floor(mercatorTile(LAT, LON, z)[0]));
    }
    expect(new Set(tiles).size).toBe(tiles.length);
  });
  it('are not needed on the ground or when slow', () => {
    expect(tilesAhead(LAT, LON, 10, 0, 2, PIXEL)).toEqual([]);
  });
  it('are asked for once, two at a time, and dropped after a turn', async () => {
    const asked: string[] = [], finish: (() => void)[] = [];
    const ahead = new PhotoAhead((url) => {
      asked.push(url);
      return new Promise<void>((r) => finish.push(r));
    });
    ahead.want(['17/1/1', '17/1/2', '17/1/3']);
    expect(asked.length).toBe(2);
    ahead.want(['17/1/1', '17/9/9']);
    finish.forEach((f) => f());
    await wait();
    expect(asked.map((u) => u.split('/').slice(-3).join('/'))).toEqual(['17/1/1', '17/1/2', '17/9/9']);
    ahead.destroy();
  });
});
