import type { AircraftConfig } from '../aircraft/config';
import type { PilotInput } from '../physics/FlightModel';
import { approach, clamp } from '../physics/math';
import { ACTIONS, ACTION_IDS, actionFor } from './bindings';
import type { ActionId, Command } from './bindings';
import { connectedPads, readPad } from './gamepad';
import type { PadInput, PadState } from './gamepad';
import { controls } from './store';

export type { Command } from './bindings';

/** Lever movement that counts as deliberate, so that a resting lever does not fight the keyboard. */
const LEVER_STEP = 0.015;

const STICK_KEYS = {
  pitch: ['pitchUp', 'pitchDown'], roll: ['rollRight', 'rollLeft'], yaw: ['yawRight', 'yawLeft'],
} as const;

/** Turns keys, sticks and gamepads into pilot input. */
export class Controls {
  enabled = false;
  private readonly keys = new Set<string>();
  private readonly abort = new AbortController();
  /** Stick position flown with the keyboard. */
  private key = { pitch: 0, roll: 0, yaw: 0, brake: 0 };
  private pads: PadInput[] = [];
  /** Buttons that were down in the last frame, per device. */
  private readonly down = new Map<number, Set<ActionId>>();
  /** Last lever position that was used, per device. */
  private readonly levers = new Map<number, number>();

  constructor(
    private readonly input: PilotInput,
    private readonly cfg: AircraftConfig,
    private readonly onCommand: (c: Command) => void,
    private readonly onGround: () => boolean,
    private readonly devices: () => PadState[] = connectedPads,
  ) {
    const { signal } = this.abort;
    window.addEventListener('keydown', (e) => this.keydown(e), { signal });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), { signal });
    // A key released in another window would otherwise stay stuck.
    window.addEventListener('blur', () => this.keys.clear(), { signal });
  }

  /** Centres the keyboard stick, for a new start. */
  reset() {
    this.key = { pitch: 0, roll: 0, yaw: 0, brake: 0 };
  }

  private keydown(e: KeyboardEvent) {
    if (controls.suspended || e.ctrlKey || e.metaKey || e.altKey) return;
    const action = e.code === 'Escape' ? 'pause' : actionFor(controls.get().keys, e.code);
    if (!action) return;
    if (ACTIONS[action].kind === 'command') {
      if (!e.repeat) this.act(action);
      e.preventDefault();
      return;
    }
    // A key still held from flying must not press the button of a dialog that just opened.
    if (this.enabled || e.repeat) e.preventDefault();
    if (!this.enabled) return;
    controls.usingPad = false;
    if (!e.repeat) this.act(action);
    this.keys.add(e.code);
  }

  /** Runs actions that happen once per press. */
  private act(action: ActionId) {
    const { kind } = ACTIONS[action];
    if (kind === 'command') this.onCommand(action as Command);
    if (kind !== 'press' || !this.enabled) return;
    const { input, cfg } = this;
    const last = cfg.flaps.detents.length - 1;
    if (action === 'flapsDown') input.flapDetent = clamp(input.flapDetent + 1, 0, last);
    if (action === 'flapsUp') input.flapDetent = clamp(input.flapDetent - 1, 0, last);
    if (action === 'gear' && cfg.gear.retractable && !(this.onGround() && input.gearDown)) input.gearDown = !input.gearDown;
    if (action === 'spoilers' && cfg.spoilers) input.spoilers = !input.spoilers;
  }

  /** Reads the devices. Call every frame, also while paused, so that the pause button can resume. */
  poll() {
    this.pads = [];
    for (const device of this.devices()) {
      const pad = readPad(device, controls.get());
      const before = this.down.get(device.index);
      const now = new Set(ACTION_IDS.filter((id) => (pad.held[id] ?? 0) >= 0.5));
      this.down.set(device.index, now);
      if (controls.suspended) continue;
      this.pads.push(pad);
      if (now.size || Math.hypot(pad.pitch, pad.roll, pad.yaw) > 0.2) controls.usingPad = true;
      // Buttons already down when the device appears are not new presses.
      if (before) for (const id of now) if (!before.has(id)) this.act(id);
      if (pad.throttle === null) continue;
      const used = this.levers.get(device.index);
      if (used === undefined) this.levers.set(device.index, pad.throttle);
      else if (this.enabled && Math.abs(pad.throttle - used) > LEVER_STEP) {
        this.levers.set(device.index, pad.throttle);
        this.input.throttle = pad.throttle;
        controls.usingPad = true;
      }
    }
  }

  update(dt: number) {
    const { input, key, enabled } = this;
    const pads = enabled ? this.pads : [];
    const { keys, sensitivity } = controls.get();
    const held = (id: ActionId) => Math.max(
      enabled && keys[id].some((code) => this.keys.has(code)) ? 1 : 0, ...pads.map((p) => p.held[id] ?? 0),
    );
    for (const axis of ['pitch', 'roll', 'yaw'] as const) {
      const [plus, minus] = STICK_KEYS[axis];
      const target = held(plus) - held(minus);
      // Deflect gradually and centre quickly, so taps give small corrections.
      key[axis] = approach(key[axis], target, dt * (target === 0 ? 6 : 2.8 * sensitivity[axis]));
      input[axis] = clamp(pads.reduce((sum, p) => sum + p[axis], key[axis]), -1, 1);
    }
    input.throttle = clamp(input.throttle + (held('throttleUp') - held('throttleDown')) * 0.45 * dt, 0, 1);
    key.brake = approach(key.brake, held('brake'), dt * 4);
    input.brake = key.brake;
  }

  destroy() {
    this.abort.abort();
  }
}
