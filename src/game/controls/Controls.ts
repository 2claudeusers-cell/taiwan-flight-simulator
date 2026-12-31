import type { AircraftConfig } from '../aircraft/config';
import type { PilotInput } from '../physics/FlightModel';
import { approach, clamp } from '../physics/math';

export type Command = 'camera' | 'pause' | 'assist' | 'restart' | 'help' | 'map' | 'sound';

const COMMANDS: Record<string, Command> = {
  KeyC: 'camera', KeyP: 'pause', Escape: 'pause', KeyT: 'assist', Backspace: 'restart', KeyH: 'help', KeyM: 'map', KeyV: 'sound',
};

/** Shown in the menu and the in-flight help panel. */
export const KEY_HELP: [string, string][] = [
  ['S / ↓', '拉桿（機頭向上）'],
  ['W / ↑', '推桿（機頭向下）'],
  ['A D / ← →', '左右滾轉'],
  ['Q / E', '方向舵、地面轉向'],
  ['R / F', '油門增加 / 減少'],
  ['Z / X', '襟翼收起 / 放下'],
  ['G', '起落架'],
  ['N', '減速板'],
  ['空白鍵', '煞車（按住）'],
  ['C', '切換視角（駕駛艙、外部）'],
  ['M', '地圖'],
  ['V', '聲音開關'],
  ['T', '飛行輔助開關'],
  ['P / Esc', '暫停'],
  ['Backspace', '重新開始'],
  ['滑鼠拖曳 / 滾輪', '環視（含駕駛艙）/ 縮放'],
];

/** Turns keys into smooth pilot input. */
export class Controls {
  enabled = false;
  private readonly keys = new Set<string>();
  private readonly abort = new AbortController();

  constructor(
    private readonly input: PilotInput,
    private readonly cfg: AircraftConfig,
    private readonly onCommand: (c: Command) => void,
    private readonly onGround: () => boolean,
  ) {
    const { signal } = this.abort;
    window.addEventListener('keydown', (e) => this.keydown(e), { signal });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), { signal });
    // A key released in another window would otherwise stay stuck.
    window.addEventListener('blur', () => this.keys.clear(), { signal });
  }

  private keydown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const command = COMMANDS[e.code];
    if (command) {
      if (!e.repeat) this.onCommand(command);
      e.preventDefault();
      return;
    }
    if (!this.enabled) return;
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    if (!e.repeat) this.toggle(e.code);
    this.keys.add(e.code);
  }

  private toggle(code: string) {
    const { input, cfg } = this;
    const last = cfg.flaps.detents.length - 1;
    if (code === 'KeyX') input.flapDetent = clamp(input.flapDetent + 1, 0, last);
    if (code === 'KeyZ') input.flapDetent = clamp(input.flapDetent - 1, 0, last);
    if (code === 'KeyG' && cfg.gear.retractable && !(this.onGround() && input.gearDown)) input.gearDown = !input.gearDown;
    if (code === 'KeyN' && cfg.spoilers) input.spoilers = !input.spoilers;
  }

  update(dt: number) {
    const { input } = this;
    const held = (...codes: string[]) => (this.enabled && codes.some((c) => this.keys.has(c)) ? 1 : 0);
    // Deflect gradually and centre quickly, so taps give small corrections.
    const axis = (value: number, target: number) => approach(value, target, dt * (target === 0 ? 6 : 2.8));
    input.pitch = axis(input.pitch, held('KeyS', 'ArrowDown') - held('KeyW', 'ArrowUp'));
    input.roll = axis(input.roll, held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft'));
    input.yaw = axis(input.yaw, held('KeyE') - held('KeyQ'));
    input.throttle = clamp(input.throttle + (held('KeyR') - held('KeyF')) * 0.45 * dt, 0, 1);
    input.brake = approach(input.brake, held('Space'), dt * 4);
  }

  destroy() {
    this.abort.abort();
  }
}
