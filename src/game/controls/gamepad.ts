import { clamp } from '../physics/math';
import { ACTIONS, ACTION_IDS } from './bindings';
import type { ActionId, ControlSettings, PadConfig } from './bindings';

/** The parts of the browser's Gamepad that are used. */
export interface PadState {
  id: string;
  index: number;
  mapping: string;
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
}

const BUTTON_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', '左搖桿按下', '右搖桿按下', '十字鍵上', '十字鍵下', '十字鍵左', '十字鍵右'];
export const isStandard = (pad: PadState) => pad.mapping === 'standard';
export const buttonName = (pad: PadState, index: number) => (isStandard(pad) && BUTTON_NAMES[index]) || `按鈕 ${index + 1}`;
const AXIS_NAMES = ['左搖桿左右', '左搖桿上下', '右搖桿左右', '右搖桿上下'];
export const axisName = (pad: PadState, index: number) => (isStandard(pad) && AXIS_NAMES[index]) || `軸 ${index + 1}`;

/** Gamepads have a known layout. Joysticks do not, beyond the first two axes, so the player assigns the rest. */
export function defaultPad(pad: PadState): PadConfig {
  const standard = isStandard(pad);
  const axis = (index: number | null) => ({ index, invert: false });
  return {
    axes: { roll: axis(0), pitch: axis(1), yaw: axis(standard ? 2 : null), throttle: axis(null) },
    buttons: standard
      ? Object.fromEntries(ACTION_IDS.flatMap((id) => {
        const info = ACTIONS[id];
        return 'button' in info ? [[id, info.button]] : [];
      }))
      : { brake: 0 },
  };
}

export const padConfig = (s: ControlSettings, pad: PadState): PadConfig => s.pads[pad.id] ?? defaultPad(pad);

/**
 * Ignores small movements around the centre and gives fine control near it.
 * Whatever the sensitivity, the end of the travel is full deflection.
 */
export function shape(value: number, deadzone: number, sensitivity: number): number {
  const v = clamp(Number.isFinite(value) ? value : 0, -1, 1);
  const size = Math.max(0, Math.abs(v) - deadzone) / (1 - deadzone);
  return Math.sign(v) * size ** (1.5 ** (1 / sensitivity)) || 0;
}

export interface PadInput {
  pitch: number;
  roll: number;
  yaw: number;
  /** Position of a throttle lever, 0..1; null without one. */
  throttle: number | null;
  /** How far each assigned button is pressed. */
  held: Partial<Record<ActionId, number>>;
}

export function readPad(pad: PadState, settings: ControlSettings): PadInput {
  const config = padConfig(settings, pad);
  const raw = (axis: keyof PadConfig['axes']): number | null => {
    const { index, invert } = config.axes[axis];
    if (index === null || pad.axes[index] === undefined) return null;
    return invert ? -pad.axes[index] : pad.axes[index];
  };
  const stick = (axis: 'pitch' | 'roll' | 'yaw') => shape(raw(axis) ?? 0, settings.deadzone, settings.sensitivity[axis]);
  const lever = raw('throttle');
  const held: PadInput['held'] = {};
  for (const id of ACTION_IDS) {
    const button = pad.buttons[config.buttons[id] ?? -1];
    if (button) held[id] = button.pressed ? Math.max(button.value, 0.5) : button.value > 0.1 ? button.value : 0;
  }
  // Levers report -1 when pushed forward. The last few percent count as the end stop.
  const throttle = lever === null ? null : clamp(((1 - clamp(lever, -1, 1)) / 2 - 0.02) / 0.96, 0, 1);
  return { pitch: stick('pitch'), roll: stick('roll'), yaw: stick('yaw'), throttle, held };
}

export function connectedPads(): PadState[] {
  try {
    return [...navigator.getGamepads()].filter((p): p is Gamepad => !!p?.connected);
  } catch {
    // Blocked by the page's permissions.
    return [];
  }
}
