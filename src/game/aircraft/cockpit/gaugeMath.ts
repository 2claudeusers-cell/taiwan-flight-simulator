/** Needle angles in degrees, clockwise from the top of the dial. Kept free of graphics so they can be tested. */
import { clamp } from '../../physics/math';

export interface Scale {
  min: number;
  max: number;
  /** Angles at min and max. */
  from: number;
  to: number;
}

export const needleAngle = (s: Scale, value: number) =>
  s.from + ((clamp(value, s.min, s.max) - s.min) / (s.max - s.min)) * (s.to - s.from);

export const ALTIMETER = {
  hundreds: (feet: number) => ((((feet % 1000) + 1000) % 1000) / 1000) * 360,
  thousands: (feet: number) => ((((feet % 10000) + 10000) % 10000) / 10000) * 360,
};

/** Zero points left; climbing turns the needle up over the top. */
export const VSI: Scale = { min: -2000, max: 2000, from: 100, to: 440 };
export const AIRSPEED: Scale = { min: 0, max: 200, from: 0, to: 330 };
export const TACHOMETER: Scale = { min: 0, max: 3000, from: -130, to: 130 };
export const FUEL: Scale = { min: 0, max: 1, from: -60, to: 60 };
/** A standard-rate turn (3 deg/s) lines the wing up with the outer mark at 20 degrees. */
export const turnNeedle = (degPerSecond: number) => clamp((degPerSecond / 3) * 20, -35, 35);
