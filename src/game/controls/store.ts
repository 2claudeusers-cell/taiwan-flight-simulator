import { ACTIONS, defaultControls, keyName, readControls } from './bindings';
import type { ActionId, ControlSettings } from './bindings';
import { buttonName, connectedPads, padConfig } from './gamepad';

const KEY = 'tfs-controls';

function load(): ControlSettings {
  try {
    return readControls(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return defaultControls();
  }
}

let current = load();
const listeners = new Set<() => void>();

/** The player's control settings, shared by the menu and the running flight; changes work at once. */
export const controls = {
  get: () => current,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  set(patch: Partial<ControlSettings>) {
    current = { ...current, ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(current));
    } catch {
      // Private windows may refuse storage; the settings still work until the page closes.
    }
    listeners.forEach((fn) => fn());
  },
  /** True while the settings are open: keys and buttons then belong to them, not to the flight. */
  suspended: false,
  /** True when the stick or gamepad was used last; hints then name its buttons. */
  usingPad: false,
};

/** What to press for an action, for hints: a pad button for pad players, else the first key. */
export function hintFor(action: ActionId): string {
  if (controls.usingPad) {
    for (const pad of connectedPads()) {
      const config = padConfig(current, pad);
      const button = config.buttons[action];
      if (button !== undefined && pad.buttons[button]) return buttonName(pad, button);
      if (action === 'pitchUp' && config.axes.pitch.index !== null) return config.axes.pitch.invert ? '搖桿往前' : '搖桿往後';
      if ((action === 'throttleUp' || action === 'throttleDown') && config.axes.throttle.index !== null) return '油門桿';
    }
  }
  const [key] = current.keys[action];
  return key ? keyName(key) : `「${ACTIONS[action].label}」`;
}
