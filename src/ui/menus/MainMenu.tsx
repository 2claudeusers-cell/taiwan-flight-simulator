import type { ReactNode } from 'react';
import { QUALITY, SKY } from '../../config/settings';
import type { FlightSettings, QualityId, SkyId } from '../../config/settings';
import { AIRCRAFT } from '../../game/aircraft/config';
import type { AircraftId } from '../../game/aircraft/config';
import { AIRPORTS } from '../../game/airport/airports';
import type { AirportId } from '../../game/airport/airports';
import { KEY_HELP } from '../../game/controls/Controls';
import { Hangar } from './Hangar';

interface Props {
  settings: FlightSettings;
  onChange: (s: FlightSettings) => void;
  onStart: () => void;
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="field"><span>{label}</span>{children}</label>
);

const clock = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;

export function MainMenu({ settings: s, onChange, onStart }: Props) {
  const set = (patch: Partial<FlightSettings>) => onChange({ ...s, ...patch });
  const cfg = AIRCRAFT[s.aircraft];
  const specs: [string, string][] = [
    ['翼展', `${cfg.aero.b} m`],
    ['起飛重量', `${(cfg.emptyMass + cfg.startFuel).toLocaleString()} kg`],
    ['抬輪速度', `${cfg.speeds.rotate} kt`],
    ['巡航速度', `${cfg.speeds.cruise} kt`],
    ['進場速度', `${cfg.speeds.approach} kt`],
  ];
  return (
    <main className="menu">
      <section className="stage">
        <header>
          <h1>Taiwan Flight Simulator</h1>
          <p>在真實的臺灣地形上自由飛行</p>
        </header>
        <Hangar aircraft={s.aircraft} />
        <div className="aircraft-picker" role="radiogroup" aria-label="選擇飛機">
          {(Object.keys(AIRCRAFT) as AircraftId[]).map((id) => (
            <button key={id} role="radio" aria-checked={id === s.aircraft} onClick={() => set({ aircraft: id })}>
              <b>{AIRCRAFT[id].name}</b>
              <span>{AIRCRAFT[id].subtitle}</span>
            </button>
          ))}
        </div>
        <p className="blurb">{cfg.description}</p>
        <dl className="specs">
          {specs.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      </section>

      <section className="setup">
        <h2>飛行設定</h2>
        <Field label="機場">
          <select value={s.airport} onChange={(e) => set({ airport: e.target.value as AirportId, runway: 0, end: 0 })}>
            {Object.values(AIRPORTS).map((a) => <option key={a.id} value={a.id}>{a.name}（{a.id}）</option>)}
          </select>
        </Field>
        <Field label="跑道">
          <select
            value={`${s.runway}-${s.end}`}
            onChange={(e) => {
              const [runway, end] = e.target.value.split('-').map(Number);
              set({ runway, end: end as 0 | 1 });
            }}
          >
            {AIRPORTS[s.airport].runways.flatMap((r, i) => r.ends.map((end, j) => (
              <option key={end.name} value={`${i}-${j}`}>{end.name}（{Math.round(r.length).toLocaleString()} m）</option>
            )))}
          </select>
        </Field>
        <Field label="起始狀態">
          <select value={s.start} onChange={(e) => set({ start: e.target.value as FlightSettings['start'] })}>
            <option value="runway">跑道頭起飛</option>
            <option value="air">空中，高度約 3,000 呎</option>
          </select>
        </Field>
        <Field label="導航目的地">
          <select value={s.destination} onChange={(e) => set({ destination: e.target.value as FlightSettings['destination'] })}>
            <option value="nearest">最近的機場</option>
            {Object.values(AIRPORTS).map((a) => <option key={a.id} value={a.id}>{a.name}（{a.id}）</option>)}
          </select>
        </Field>
        <Field label={`當地時間　${clock(s.hour)}`}>
          <input type="range" min={0} max={23.75} step={0.25} value={s.hour} onChange={(e) => set({ hour: Number(e.target.value) })} />
        </Field>
        <Field label="雲量">
          <select value={s.sky} onChange={(e) => set({ sky: e.target.value as SkyId })}>
            {Object.entries(SKY).map(([id, v]) => <option key={id} value={id}>{v.label}</option>)}
          </select>
        </Field>
        <Field label={`風　${String(s.windFromDeg).padStart(3, '0')}° / ${s.windKt} 節`}>
          <div className="pair">
            <input type="range" aria-label="風向" min={0} max={350} step={10} value={s.windFromDeg} onChange={(e) => set({ windFromDeg: Number(e.target.value) })} />
            <input type="range" aria-label="風速" min={0} max={30} step={1} value={s.windKt} onChange={(e) => set({ windKt: Number(e.target.value) })} />
          </div>
        </Field>
        <Field label="畫質">
          <select value={s.quality} onChange={(e) => set({ quality: e.target.value as QualityId })}>
            {Object.entries(QUALITY).map(([id, q]) => <option key={id} value={id}>{q.label}</option>)}
          </select>
        </Field>
        <button className="start" onClick={onStart}>開始飛行</button>
        <details>
          <summary>操作說明</summary>
          <dl className="keys">
            {KEY_HELP.map(([key, action]) => <div key={key}><dt>{key}</dt><dd>{action}</dd></div>)}
          </dl>
        </details>
        <p className="legal">娛樂用途，不可用於真實飛行訓練或導航。</p>
      </section>
    </main>
  );
}
