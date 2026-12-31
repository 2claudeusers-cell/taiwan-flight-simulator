import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AIRCRAFT } from '../game/aircraft/config';
import type { AircraftId } from '../game/aircraft/config';
import { ACTION_IDS, assignKey, canBind, defaultControls, keyHelp, keyName, readControls } from '../game/controls/bindings';
import type { ControlSettings } from '../game/controls/bindings';
import { defaultPad, readPad, shape } from '../game/controls/gamepad';
import type { PadState } from '../game/controls/gamepad';
import type { PilotInput } from '../game/physics/FlightModel';

const pad = (over: Partial<PadState> = {}, down: Record<number, number> = {}): PadState => ({
  id: 'Test pad', index: 0, mapping: 'standard', axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: (down[i] ?? 0) > 0.5, value: down[i] ?? 0 })), ...over,
});

describe('key bindings', () => {
  it('have no key twice by default', () => {
    const all = ACTION_IDS.flatMap((id) => defaultControls().keys[id]);
    expect(new Set(all).size).toBe(all.length);
  });
  it('move a key that is already in use', () => {
    const { keys, previous } = assignKey(defaultControls().keys, 'gear', 0, 'KeyC');
    expect(previous).toBe('camera');
    expect(keys.gear).toEqual(['KeyC']);
    expect(keys.camera).toEqual([]);
  });
  it('fill the second slot, replace a slot, and swap within one action', () => {
    const { keys } = defaultControls();
    expect(assignKey(keys, 'gear', 1, 'KeyJ').keys.gear).toEqual(['KeyG', 'KeyJ']);
    expect(assignKey(keys, 'pitchUp', 0, 'KeyJ').keys.pitchUp).toEqual(['KeyJ', 'ArrowDown']);
    expect(new Set(assignKey(keys, 'pitchUp', 0, 'ArrowDown').keys.pitchUp).size).toBe(assignKey(keys, 'pitchUp', 0, 'ArrowDown').keys.pitchUp.length);
  });
  it('leave browser and system keys alone', () => {
    for (const code of ['Escape', 'F5', 'F11', 'Tab', 'ControlLeft', 'MetaLeft', '']) expect(canBind(code)).toBe(false);
    for (const code of ['KeyA', 'Space', 'ShiftLeft', 'Numpad4', 'Digit1']) expect(canBind(code)).toBe(true);
  });
  it('have readable names and appear in the help', () => {
    expect(['KeyA', 'Digit4', 'Numpad4', 'Space', 'ArrowUp'].map(keyName)).toEqual(['A', '4', '數字鍵 4', '空白鍵', '↑']);
    const { keys } = assignKey(defaultControls().keys, 'gear', 0, 'KeyJ');
    expect(keyHelp(keys)).toContainEqual(['J', '起落架']);
  });
  it('survive damaged storage', () => {
    for (const bad of [null, 5, 'x', {}, { keys: 3, pads: { a: null } }, { sensitivity: { pitch: 'fast' }, deadzone: 9 }]) {
      const s = readControls(bad);
      expect(s.keys.pitchUp).toEqual(['KeyS', 'ArrowDown']);
      expect(s.sensitivity.pitch).toBe(1);
      expect(s.deadzone).toBeLessThanOrEqual(0.4);
    }
    const stored = { ...defaultControls(), keys: { gear: ['KeyJ', 'Escape'], camera: ['KeyJ'], flapsUp: [] } };
    const s = readControls(JSON.parse(JSON.stringify(stored)));
    expect(s.keys.gear).toEqual(['KeyJ']);
    expect(s.keys.camera).toEqual([]);
    expect(s.keys.flapsUp).toEqual([]);
  });
  it('are the same after saving and loading', () => {
    const s: ControlSettings = { ...defaultControls(), pads: { 'Test pad': defaultPad(pad()) }, deadzone: 0.2 };
    expect(readControls(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
});

describe('stick', () => {
  it('ignores the centre and always reaches full deflection', () => {
    for (const sensitivity of [0.4, 1, 2]) {
      expect(shape(0.08, 0.1, sensitivity)).toBe(0);
      expect(shape(1, 0.1, sensitivity)).toBe(1);
      expect(shape(-1, 0.1, sensitivity)).toBe(-1);
    }
    expect(shape(0.5, 0.1, 2)).toBeGreaterThan(shape(0.5, 0.1, 0.5));
    expect(shape(NaN, 0.1, 1)).toBe(0);
  });
  it('pulls the nose up when moved back, unless inverted', () => {
    const s = defaultControls();
    expect(readPad(pad({ axes: [0, 1, 0, 0] }), s).pitch).toBe(1);
    const config = defaultPad(pad());
    config.axes.pitch.invert = true;
    expect(readPad(pad({ axes: [0, 1, 0, 0] }), { ...s, pads: { 'Test pad': config } }).pitch).toBe(-1);
  });
  it('reads a throttle lever from end to end', () => {
    const config = defaultPad(pad({ mapping: '' }));
    expect(config.axes.throttle.index).toBeNull();
    config.axes.throttle.index = 3;
    const s = { ...defaultControls(), pads: { 'Test pad': config } };
    expect(readPad(pad({ axes: [0, 0, 0, 1] }), s).throttle).toBe(0);
    expect(readPad(pad({ axes: [0, 0, 0, -1] }), s).throttle).toBe(1);
  });
});

describe('Controls', () => {
  const target = new EventTarget();
  beforeEach(() => void vi.stubGlobal('window', target));
  afterEach(() => void vi.unstubAllGlobals());

  async function setUp(id: AircraftId = 'strait200') {
    const { Controls } = await import('../game/controls/Controls');
    const { controls } = await import('../game/controls/store');
    controls.set(defaultControls());
    controls.suspended = false;
    const input: PilotInput = { pitch: 0, roll: 0, yaw: 0, throttle: 0.3, flapDetent: 0, gearDown: true, spoilers: false, brake: 0 };
    const commands: string[] = [];
    const device = { now: pad(), connected: true };
    const c = new Controls(input, AIRCRAFT[id], (x) => commands.push(x), () => false, () => (device.connected ? [device.now] : []));
    c.enabled = true;
    const key = (type: string, code: string, repeat = false) => {
      const e = Object.assign(new Event(type, { cancelable: true }), { code, repeat });
      target.dispatchEvent(e);
      return e;
    };
    const run = (seconds: number) => {
      for (let t = 0; t < seconds; t += 0.02) {
        c.poll();
        c.update(0.02);
      }
    };
    run(0.02);
    return { c, controls, input, commands, device, key, run };
  }

  it('flies with the keys the player chose', async () => {
    const { c, controls, input, key, run } = await setUp();
    controls.set({ keys: assignKey(controls.get().keys, 'pitchUp', 0, 'KeyJ').keys });
    key('keydown', 'KeyS');
    run(0.5);
    expect(input.pitch).toBe(0);
    key('keydown', 'KeyJ');
    run(1);
    expect(input.pitch).toBe(1);
    key('keyup', 'KeyJ');
    run(1);
    expect(input.pitch).toBe(0);
    c.destroy();
  });
  it('reacts faster with more sensitivity', async () => {
    const { c, controls, input, key, run } = await setUp();
    const after = (roll: number) => {
      controls.set({ sensitivity: { pitch: 1, roll, yaw: 1 } });
      key('keydown', 'KeyD');
      run(0.2);
      const { roll: value } = input;
      key('keyup', 'KeyD');
      run(1);
      return value;
    };
    expect(after(2)).toBeGreaterThan(after(0.5) * 2);
    c.destroy();
  });
  it('uses each press of a button once', async () => {
    const { c, input, commands, device, run } = await setUp();
    device.now = pad({}, { 5: 1, 9: 1 });
    run(0.3);
    expect(input.flapDetent).toBe(1);
    expect(commands).toEqual(['pause']);
    c.enabled = false;
    device.now = pad();
    run(0.1);
    device.now = pad({}, { 5: 1, 9: 1 });
    run(0.1);
    // Paused: only commands work.
    expect(input.flapDetent).toBe(1);
    expect(commands).toEqual(['pause', 'pause']);
    c.destroy();
  });
  it('adds stick, triggers and keyboard together', async () => {
    const { c, input, device, key, run } = await setUp();
    device.now = pad({ axes: [-1, 0, 0, 0] }, { 7: 1 });
    run(0.5);
    expect(input.roll).toBe(-1);
    expect(input.throttle).toBeGreaterThan(0.45);
    key('keydown', 'KeyD');
    run(1);
    expect(input.roll).toBe(0);
    device.connected = false;
    run(0.1);
    expect(input.roll).toBe(1);
    c.destroy();
  });
  it('lets a throttle lever take over only when it moves', async () => {
    const { c, controls, input, device, run } = await setUp();
    const config = defaultPad(pad());
    config.axes.throttle.index = 3;
    controls.set({ pads: { 'Test pad': config } });
    device.now = pad({ axes: [0, 0, 0, 1] });
    run(0.5);
    expect(input.throttle).toBeCloseTo(0.3);
    device.now = pad({ axes: [0, 0, 0, -1] });
    run(0.1);
    expect(input.throttle).toBe(1);
    c.destroy();
  });
  it('does nothing while the settings are open', async () => {
    const { c, controls, input, commands, device, key, run } = await setUp();
    controls.suspended = true;
    key('keydown', 'KeyP');
    device.now = pad({ axes: [1, 1, 0, 0] }, { 9: 1 });
    run(0.5);
    expect(commands).toEqual([]);
    expect(input.roll).toBe(0);
    // A button still held when the settings close is not a new press.
    controls.suspended = false;
    run(0.1);
    expect(commands).toEqual([]);
    c.destroy();
  });
  it('a held brake key does not press a dialog button', async () => {
    const { c, key } = await setUp();
    key('keydown', 'Space');
    c.enabled = false;
    expect(key('keydown', 'Space', true).defaultPrevented).toBe(true);
    expect(key('keydown', 'Space').defaultPrevented).toBe(false);
    c.destroy();
  });
});
