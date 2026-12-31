import { G0 } from './math';

const R = 287.053;
const GAMMA = 1.4;
const T0 = 288.15;
const P0 = 101325;
const LAPSE = 0.0065;
const TROPOPAUSE = 11000;
export const RHO0 = P0 / (R * T0);

export interface Air {
  temperature: number;
  pressure: number;
  density: number;
  /** Density ratio to sea level. */
  sigma: number;
  speedOfSound: number;
}

/** International Standard Atmosphere up to 20 km. */
export function isa(altitude: number): Air {
  const h = Math.min(altitude, 20000);
  let temperature: number;
  let pressure: number;
  if (h <= TROPOPAUSE) {
    temperature = T0 - LAPSE * h;
    pressure = P0 * Math.pow(temperature / T0, G0 / (R * LAPSE));
  } else {
    temperature = T0 - LAPSE * TROPOPAUSE;
    const p11 = P0 * Math.pow(temperature / T0, G0 / (R * LAPSE));
    pressure = p11 * Math.exp((-G0 * (h - TROPOPAUSE)) / (R * temperature));
  }
  const density = pressure / (R * temperature);
  return {
    temperature,
    pressure,
    density,
    sigma: density / RHO0,
    speedOfSound: Math.sqrt(GAMMA * R * temperature),
  };
}
