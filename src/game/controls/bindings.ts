import { clamp } from '../physics/math';

export type Command = 'camera' | 'pause' | 'assist' | 'restart' | 'help' | 'map' | 'sound';

/** `keys` are physical keys, so the layout of the keyboard does not matter. `button` is for standard gamepads. */
interface ActionInfo {
  label: string;
  /** Held down, pressed once, or a command that also works while paused. */
  kind: 'hold' | 'press' | 'command';
  keys: string[];
  button?: number;
}

export const ACTIONS = {
  pitchUp: { label: '拉桿（機頭向上）', kind: 'hold', keys: ['KeyS', 'ArrowDown'] },
  pitchDown: { label: '推桿（機頭向下）', kind: 'hold', keys: ['KeyW', 'ArrowUp'] },
  rollLeft: { label: '向左滾轉', kind: 'hold', keys: ['KeyA', 'ArrowLeft'] },
  rollRight: { label: '向右滾轉', kind: 'hold', keys: ['KeyD', 'ArrowRight'] },
  yawLeft: { label: '方向舵、地面轉向：左', kind: 'hold', keys: ['KeyQ'] },
  yawRight: { label: '方向舵、地面轉向：右', kind: 'hold', keys: ['KeyE'] },
  throttleUp: { label: '油門增加', kind: 'hold', keys: ['KeyR'], button: 7 },
  throttleDown: { label: '油門減少', kind: 'hold', keys: ['KeyF'], button: 6 },
  brake: { label: '煞車（按住）', kind: 'hold', keys: ['Space'], button: 0 },
  flapsDown: { label: '襟翼放下一段', kind: 'press', keys: ['KeyX'], button: 5 },
  flapsUp: { label: '襟翼收起一段', kind: 'press', keys: ['KeyZ'], button: 4 },
  gear: { label: '起落架', kind: 'press', keys: ['KeyG'], button: 1 },
  spoilers: { label: '減速板', kind: 'press', keys: ['KeyN'], button: 3 },
  camera: { label: '切換視角（駕駛艙、外部）', kind: 'command', keys: ['KeyC'], button: 2 },
  map: { label: '地圖', kind: 'command', keys: ['KeyM'], button: 8 },
  sound: { label: '聲音開關', kind: 'command', keys: ['KeyV'] },
  assist: { label: '飛行輔助開關', kind: 'command', keys: ['KeyT'] },
  help: { label: '操作說明', kind: 'command', keys: ['KeyH'], button: 12 },
  pause: { label: '暫停', kind: 'command', keys: ['KeyP'], button: 9 },
  restart: { label: '重新開始', kind: 'command', keys: ['Backspace'] },
} as const satisfies Record<string, ActionInfo>;

export type ActionId = keyof typeof ACTIONS;
export const ACTION_IDS = Object.keys(ACTIONS) as ActionId[];

export type AxisId = 'pitch' | 'roll' | 'yaw' | 'throttle';
export const AXES: Record<AxisId, string> = { roll: '左右滾轉', pitch: '機頭上下', yaw: '方向舵', throttle: '油門桿' };
export const AXIS_IDS = Object.keys(AXES) as AxisId[];

export interface PadConfig {
  /** Which axis of the device does what; null when unused. */
  axes: Record<AxisId, { index: number | null; invert: boolean }>;
  buttons: Partial<Record<ActionId, number>>;
}

export interface ControlSettings {
  keys: Record<ActionId, string[]>;
  /** 1 is normal, more reacts faster. Full deflection is always reachable. */
  sensitivity: Record<'pitch' | 'roll' | 'yaw', number>;
  /** Part of the stick's travel around the centre that is ignored. */
  deadzone: number;
  /** By device name, so that every stick keeps its own set-up. */
  pads: Record<string, PadConfig>;
}

export const SENSITIVITY = { min: 0.4, max: 2 };
export const MAX_DEADZONE = 0.4;
export const KEYS_PER_ACTION = 2;

export const defaultControls = (): ControlSettings => ({
  keys: Object.fromEntries(ACTION_IDS.map((id) => [id, [...ACTIONS[id].keys]])) as ControlSettings['keys'],
  sensitivity: { pitch: 1, roll: 1, yaw: 1 },
  deadzone: 0.1,
  pads: {},
});

/** Escape always pauses and closes, browsers need the others, and modifiers cannot be told from shortcuts. */
const RESERVED = /^(Escape|Tab|F\d+|Control\w+|Alt\w+|Meta\w+|ContextMenu|OS\w+|)$/;
export const canBind = (code: string) => !RESERVED.test(code);

const NAMES: Record<string, string> = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: '空白鍵', ShiftLeft: '左 Shift', ShiftRight: '右 Shift',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.',
  Slash: '/', Backquote: '`', NumpadAdd: '數字鍵 +', NumpadSubtract: '數字鍵 -', NumpadMultiply: '數字鍵 *', NumpadDivide: '數字鍵 /',
  NumpadDecimal: '數字鍵 .', NumpadEnter: '數字鍵 Enter',
};
export const keyName = (code: string) =>
  NAMES[code] ?? code.replace(/^Key|^Digit/, '').replace(/^Numpad(\d)$/, '數字鍵 $1');

/** Puts a key in a slot. A key does one thing only, so any other action loses it; that action is returned. */
export function assignKey(keys: ControlSettings['keys'], action: ActionId, slot: number, code: string) {
  const previous = ACTION_IDS.find((id) => id !== action && keys[id].includes(code)) ?? null;
  const next = { ...keys };
  if (previous) next[previous] = keys[previous].filter((k) => k !== code);
  const own = keys[action].filter((k, i) => k !== code || i === slot);
  own[Math.min(slot, own.length)] = code;
  next[action] = own.slice(0, KEYS_PER_ACTION);
  return { keys: next, previous };
}

export function actionFor(keys: ControlSettings['keys'], code: string): ActionId | null {
  return ACTION_IDS.find((id) => keys[id].includes(code)) ?? null;
}

/** Rows for the help panel. */
export function keyHelp(keys: ControlSettings['keys']): [string, string][] {
  const rows = ACTION_IDS.map((id): [string, string] => [
    [...keys[id].map(keyName), ...(id === 'pause' ? ['Esc'] : [])].join(' / ') || '未設定', ACTIONS[id].label,
  ]);
  return [...rows, ['滑鼠拖曳 / 滾輪', '環視（含駕駛艙）/ 縮放']];
}

/** Repairs stored settings: unknown or broken parts fall back to the defaults. */
export function readControls(stored: unknown): ControlSettings {
  const out = defaultControls();
  if (!stored || typeof stored !== 'object') return out;
  const s = stored as Partial<ControlSettings>;
  const number = (v: unknown, min: number, max: number, otherwise: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, min, max) : otherwise);
  if (s.keys && typeof s.keys === 'object') {
    const used = new Set<string>();
    const saved = ACTION_IDS.filter((id) => Array.isArray(s.keys![id]));
    for (const id of saved) {
      out.keys[id] = s.keys[id].filter((k) => typeof k === 'string' && canBind(k) && !used.has(k)).slice(0, KEYS_PER_ACTION);
      out.keys[id].forEach((k) => used.add(k));
    }
    // An action added in a later version keeps its default key only if that is still free.
    for (const id of ACTION_IDS) if (!saved.includes(id)) out.keys[id] = out.keys[id].filter((k) => !used.has(k));
  }
  for (const axis of ['pitch', 'roll', 'yaw'] as const) {
    out.sensitivity[axis] = number(s.sensitivity?.[axis], SENSITIVITY.min, SENSITIVITY.max, 1);
  }
  out.deadzone = number(s.deadzone, 0, MAX_DEADZONE, 0.1);
  for (const [id, pad] of Object.entries(s.pads ?? {})) {
    const index = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 64 ? (v as number) : null);
    out.pads[id] = {
      axes: Object.fromEntries(AXIS_IDS.map((a) => [a, { index: index(pad?.axes?.[a]?.index), invert: pad?.axes?.[a]?.invert === true }])) as PadConfig['axes'],
      buttons: Object.fromEntries(ACTION_IDS.flatMap((a) => (index(pad?.buttons?.[a]) === null ? [] : [[a, index(pad.buttons[a])]]))),
    };
  }
  return out;
}
