import { expect, test } from 'vitest';
import { removeTealCast } from '../geospatial/imagery/Orthophoto';

const corrected = (...rgb: number[]) => {
  const data = new Uint8ClampedArray([...rgb, 255]);
  removeTealCast(data);
  return [...data];
};

test('distant forest turns from teal to green', () => {
  const [r, g, b, a] = corrected(45, 80, 91);
  expect(r).toBe(45);
  expect(g).toBeGreaterThan(b);
  expect(g).toBeGreaterThan(r);
  expect(a).toBe(255);
});

test('the sea keeps its colour, including compression noise', () => {
  expect(corrected(24, 60, 74)).toEqual([24, 60, 74, 255]);
  expect(corrected(25, 59, 76)).toEqual([25, 59, 76, 255]);
});

test('neutral and warm colours stay as they are', () => {
  expect(corrected(120, 118, 110)).toEqual([120, 118, 110, 255]);
});
