import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ACTIONS, ACTION_IDS, AXES, AXIS_IDS, KEYS_PER_ACTION, MAX_DEADZONE, SENSITIVITY, assignKey, canBind, defaultControls, keyName,
} from '../../game/controls/bindings';
import type { ActionId, AxisId, PadConfig } from '../../game/controls/bindings';
import { axisName, buttonName, connectedPads, defaultPad, isStandard, padConfig, readPad } from '../../game/controls/gamepad';
import type { PadState } from '../../game/controls/gamepad';
import { controls } from '../../game/controls/store';

/** What the next key press, button or axis movement will be assigned to. */
type Waiting =
  | { for: 'key'; action: ActionId; slot: number }
  | { for: 'button'; action: ActionId; down: Set<number> }
  | { for: 'axis'; axis: AxisId; rest: number[] };

const pressed = (pad: PadState) => new Set(pad.buttons.flatMap((b, i) => (b.pressed || b.value > 0.5 ? [i] : [])));
const percent = (v: number) => `${Math.round(v * 100)}%`;
/** Browsers add long vendor codes to the name. */
const deviceName = (pad: PadState) => pad.id.replace(/\s*\(.*(Vendor|STANDARD).*\)\s*$/i, '') || '控制器';

function Slider({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="field">
      <span>{label}　{percent(value)}</span>
      <input type="range" min={min} max={max} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

/** Keys, sensitivity, joystick and gamepad. Opens over the menu or over a paused flight. */
export function ControlsPanel({ onClose }: { onClose: () => void }) {
  const settings = useSyncExternalStore(controls.subscribe, controls.get);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [notice, setNotice] = useState('');
  const [pads, setPads] = useState<PadState[]>([]);
  const [chosen, setChosen] = useState(0);
  const pad = pads.find((p) => p.index === chosen) ?? pads[0];

  // The listeners below live as long as the panel and need the newest values.
  const live = useRef({ waiting, onClose, chosen });
  live.current = { waiting, onClose, chosen };

  const savePad = (device: PadState, change: (c: PadConfig) => PadConfig) => {
    const { pads: saved } = controls.get();
    controls.set({ pads: { ...saved, [device.id]: change(padConfig(controls.get(), device)) } });
  };

  useEffect(() => {
    controls.suspended = true;
    const keydown = (e: KeyboardEvent) => {
      const { waiting: w } = live.current;
      if (!w && e.code !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') {
        if (w) setWaiting(null);
        else live.current.onClose();
        return;
      }
      if (w?.for !== 'key') return;
      if (!canBind(e.code)) {
        setNotice('這個按鍵保留給瀏覽器或系統，請換一個。');
        return;
      }
      const { keys, previous } = assignKey(controls.get().keys, w.action, w.slot, e.code);
      controls.set({ keys });
      setNotice(previous ? `「${keyName(e.code)}」原本是「${ACTIONS[previous].label}」，已改成「${ACTIONS[w.action].label}」。` : '');
      setWaiting(null);
    };
    window.addEventListener('keydown', keydown, { capture: true });

    let raf = 0, last = 0, count = -1;
    const watch = (now: number) => {
      raf = requestAnimationFrame(watch);
      if (now - last < 50) return;
      last = now;
      const found = connectedPads();
      // Without a device there is nothing to redraw.
      if (found.length || count !== found.length) {
        count = found.length;
        setPads(found.map(({ id, index, mapping, axes, buttons }) => ({
          id, index, mapping, axes: [...axes], buttons: buttons.map(({ pressed: p, value }) => ({ pressed: p, value })),
        })));
      }
      const { waiting: w } = live.current;
      const device = found.find((p) => p.index === live.current.chosen) ?? found[0];
      if (!w || w.for === 'key' || !device) return;
      if (w.for === 'button') {
        const down = pressed(device);
        for (const i of w.down) if (!down.has(i)) w.down.delete(i);
        const fresh = [...down].find((i) => !w.down.has(i));
        if (fresh === undefined) return;
        savePad(device, (c) => {
          const buttons = Object.fromEntries(Object.entries(c.buttons).filter(([, b]) => b !== fresh));
          return { ...c, buttons: { ...buttons, [w.action]: fresh } };
        });
      } else {
        const moved = device.axes.map((v, i) => Math.abs(v - (w.rest[i] ?? 0)));
        const most = moved.indexOf(Math.max(...moved));
        if (!(moved[most] > 0.5)) return;
        savePad(device, (c) => {
          const axes = { ...c.axes };
          for (const id of AXIS_IDS) if (axes[id].index === most) axes[id] = { ...axes[id], index: null };
          axes[w.axis] = { ...axes[w.axis], index: most };
          return { ...c, axes };
        });
      }
      setWaiting(null);
    };
    raf = requestAnimationFrame(watch);
    return () => {
      controls.suspended = false;
      window.removeEventListener('keydown', keydown, { capture: true });
      cancelAnimationFrame(raf);
    };
  }, []);

  const isWaiting = (kind: Waiting['for'], id: string, slot = 0) =>
    waiting?.for === kind && (waiting.for === 'axis' ? waiting.axis === id : waiting.action === id && (waiting.for !== 'key' || waiting.slot === slot));
  const begin = (w: Waiting) => {
    setNotice('');
    setWaiting(w);
  };
  const config = pad && padConfig(settings, pad);
  const reading = pad && readPad(pad, settings);

  return (
    <div className="controls-backdrop">
      <section className="controls" role="dialog" aria-modal="true" aria-label="操控設定">
        <header>
          <h2>操控設定</h2>
          <button autoFocus onClick={onClose}>完成</button>
        </header>
        <div className="controls-body">
          <h3>靈敏度</h3>
          <p>數字越大反應越快；不管多少，按住或推到底都是最大動作。</p>
          <div className="controls-sliders">
            {(['pitch', 'roll', 'yaw'] as const).map((axis) => (
              <Slider
                key={axis} label={AXES[axis]} value={settings.sensitivity[axis]} {...SENSITIVITY}
                onChange={(v) => controls.set({ sensitivity: { ...settings.sensitivity, [axis]: v } })}
              />
            ))}
          </div>

          <h3>鍵盤</h3>
          <p>點一格再按新的按鍵，按 Esc 取消。每個動作最多兩個按鍵。</p>
          {notice && <p className="controls-notice" role="status">{notice}</p>}
          <table>
            <tbody>
              {ACTION_IDS.map((id) => (
                <tr key={id} className={settings.keys[id].length ? '' : 'unset'}>
                  <th scope="row">{ACTIONS[id].label}</th>
                  <td>
                    {Array.from({ length: KEYS_PER_ACTION }, (_, slot) => {
                      const code = settings.keys[id][slot];
                      const active = isWaiting('key', id, slot);
                      return (
                        <span key={slot} className="slot">
                          <button
                            aria-label={`${ACTIONS[id].label}，按鍵 ${slot + 1}：${code ? keyName(code) : '未設定'}`} className={active ? 'waiting' : ''}
                            onClick={() => begin({ for: 'key', action: id, slot })}
                          >
                            {active ? '按下按鍵…' : code ? keyName(code) : '＋'}
                          </button>
                          {code && !active && (
                            <button
                              className="clear" aria-label={`移除 ${keyName(code)}`} title="移除"
                              onClick={() => controls.set({ keys: { ...settings.keys, [id]: settings.keys[id].filter((k) => k !== code) } })}
                            >✕</button>
                          )}
                        </span>
                      );
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button onClick={() => {
            controls.set({ keys: defaultControls().keys, sensitivity: defaultControls().sensitivity });
            setNotice('已恢復預設的按鍵與靈敏度。');
          }}>恢復預設按鍵與靈敏度</button>

          <h3>搖桿與手把</h3>
          {!pad || !config || !reading ? (
            <p>尚未偵測到。請接上搖桿或手把，再按一下它的任何一個按鈕。</p>
          ) : (
            <>
              {pads.length > 1 ? (
                <label className="field">
                  <span>裝置</span>
                  <select value={pad.index} onChange={(e) => setChosen(Number(e.target.value))}>
                    {pads.map((p) => <option key={p.index} value={p.index}>{deviceName(p)}</option>)}
                  </select>
                </label>
              ) : <p>已連接：{deviceName(pad)}</p>}
              {!isStandard(pad) && <p>這是搖桿類裝置，每一款的軸都不同。請確認下面的長條會跟著你的動作移動，不對就按「設定」重新指定。</p>}
              <Slider label="中央不反應範圍" value={settings.deadzone} min={0} max={MAX_DEADZONE} onChange={(v) => controls.set({ deadzone: v })} />
              <table>
                <tbody>
                  {AXIS_IDS.map((id) => {
                    const { index, invert } = config.axes[id];
                    const value = id === 'throttle' ? (reading.throttle ?? 0) * 2 - 1 : reading[id];
                    return (
                      <tr key={id}>
                        <th scope="row">{AXES[id]}</th>
                        <td>
                          <span className="meter" aria-hidden="true">{index !== null && <i style={{ left: `${(value + 1) * 50}%` }} />}</span>
                          <button className={isWaiting('axis', id) ? 'waiting' : ''} onClick={() => begin({ for: 'axis', axis: id, rest: [...pad.axes] })}>
                            {isWaiting('axis', id) ? '移動那個軸…' : index === null ? '設定' : axisName(pad, index)}
                          </button>
                          <label className="invert">
                            <input
                              type="checkbox" checked={invert} disabled={index === null}
                              onChange={(e) => savePad(pad, (c) => ({ ...c, axes: { ...c.axes, [id]: { index, invert: e.target.checked } } }))}
                            />反向
                          </label>
                          {index !== null && (
                            <button className="clear" aria-label={`移除${AXES[id]}`} title="移除"
                              onClick={() => savePad(pad, (c) => ({ ...c, axes: { ...c.axes, [id]: { index: null, invert } } }))}>✕</button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {ACTION_IDS.map((id) => {
                    const button = config.buttons[id];
                    const active = isWaiting('button', id);
                    return (
                      <tr key={id} className={(reading.held[id] ?? 0) > 0.5 ? 'pressed' : ''}>
                        <th scope="row">{ACTIONS[id].label}</th>
                        <td>
                          <span className="slot">
                            <button className={active ? 'waiting' : ''} onClick={() => begin({ for: 'button', action: id, down: pressed(pad) })}>
                              {active ? '按下按鈕…' : button === undefined ? '＋' : buttonName(pad, button)}
                            </button>
                            {button !== undefined && !active && (
                              <button className="clear" aria-label={`移除${ACTIONS[id].label}的按鈕`} title="移除" onClick={() => savePad(pad, (c) => {
                                const buttons = { ...c.buttons };
                                delete buttons[id];
                                return { ...c, buttons };
                              })}>✕</button>
                            )}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <button onClick={() => savePad(pad, () => defaultPad(pad))}>恢復這個裝置的預設</button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
