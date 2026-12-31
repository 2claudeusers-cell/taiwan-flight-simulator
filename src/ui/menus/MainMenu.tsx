import { useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { QUALITY } from '../../config/settings';
import type { FlightSettings, QualityId } from '../../config/settings';
import { AIRCRAFT } from '../../game/aircraft/config';
import type { AircraftId } from '../../game/aircraft/config';
import { AIRPORTS } from '../../game/airport/airports';
import type { AirportId } from '../../game/airport/airports';
import { LAYOUTS } from '../../game/airport/layouts';
import { keyHelp } from '../../game/controls/bindings';
import { controls } from '../../game/controls/store';
import { MISSIONS, missionById } from '../../game/missions/missions';
import { WEATHER, sunTimes, visibilityText } from '../../game/weather/weather';
import type { WeatherId } from '../../game/weather/weather';
import { ControlsPanel } from './ControlsPanel';
import { Hangar } from './Hangar';
import { MissionList } from './MissionList';
import { ScrollHint } from './ScrollHint';

interface Props {
  settings: FlightSettings;
  onChange: (s: FlightSettings) => void;
  onStart: () => void;
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="field"><span>{label}</span>{children}</label>
);

function clock(h: number) {
  const m = Math.round(h * 60);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Quick picks; dawn and dusk follow today's real sun. */
function timePresets(): [string, number][] {
  const { rise, set } = sunTimes(new Date());
  return [['日出', rise + 0.2], ['正午', 12], ['日落', set - 0.25], ['夜晚', 21]];
}

export function MainMenu({ settings: s, onChange, onStart }: Props) {
  const set = (patch: Partial<FlightSettings>) => onChange({ ...s, ...patch });
  const mission = missionById(s.mission);
  // A mission brings its own aircraft; the pilot's choice for free flight stays as it was.
  const aircraft = mission?.aircraft ?? s.aircraft;
  const cfg = AIRCRAFT[aircraft];
  const { keys } = useSyncExternalStore(controls.subscribe, controls.get);
  const [setup, setSetup] = useState(false);
  const options = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLParagraphElement>(null);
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
          <p>在真實的臺灣地形上飛行</p>
        </header>
        <h2 id="pick-aircraft">{mission ? '這個任務使用的飛機' : '選擇飛機'}</h2>
        <div className="aircraft-picker" role="radiogroup" aria-labelledby="pick-aircraft">
          {(Object.keys(AIRCRAFT) as AircraftId[]).filter((id) => !mission || id === aircraft).map((id) => (
            <button key={id} role="radio" aria-checked={id === aircraft} disabled={!!mission} onClick={() => set({ aircraft: id })}>
              <b>{AIRCRAFT[id].name}</b>
              <span>{AIRCRAFT[id].subtitle}</span>
              <i>{mission ? '任務指定' : id === aircraft ? '✓ 已選擇' : '點選更換'}</i>
            </button>
          ))}
        </div>
        <Hangar aircraft={aircraft} />
        <p className="blurb">{cfg.description}</p>
        <dl className="specs">
          {specs.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      </section>

      <section className="setup">
        <div className="options" ref={options}>
          <div className="modes" role="group" aria-label="遊戲模式">
            <button aria-pressed={!mission} onClick={() => set({ mission: null })}>自由飛行</button>
            <button aria-pressed={!!mission} onClick={() => set({ mission: mission?.id ?? MISSIONS[0].id })}>飛行任務</button>
          </div>
          {mission && <MissionList value={mission.id} onChange={(id) => set({ mission: id })} />}
          {!mission && <>
            <h2>飛行設定</h2>
            <Field label="機場">
              <select value={s.airport} onChange={(e) => {
                  const airport = e.target.value as AirportId;
                  set({ airport, runway: 0, end: 0, start: s.start === 'ramp' && !LAYOUTS[airport] ? 'runway' : s.start });
                }}>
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
                {LAYOUTS[s.airport] && <option value="ramp">停機坪，自行滑行到跑道</option>}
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
            <div className="quick" role="group" aria-label="快速選擇時間">
              {timePresets().map(([label, hour]) => (
                <button key={label} aria-pressed={Math.abs(s.hour - hour) < 0.05} onClick={() => set({ hour })}>{label}</button>
              ))}
            </div>
            <Field label="天氣">
              <select
                value={s.weather}
                onChange={(e) => {
                  const weather = e.target.value as WeatherId;
                  set({ weather, windKt: WEATHER[weather].windKt });
                }}
              >
                {Object.entries(WEATHER).map(([id, w]) => <option key={id} value={id}>{w.label}（能見度 {visibilityText(w)}）</option>)}
              </select>
            </Field>
            <Field label={`風　${String(s.windFromDeg).padStart(3, '0')}° / ${s.windKt} 節`}>
              <div className="pair">
                <input type="range" aria-label="風向" min={0} max={350} step={10} value={s.windFromDeg} onChange={(e) => set({ windFromDeg: Number(e.target.value) })} />
                <input type="range" aria-label="風速" min={0} max={30} step={1} value={s.windKt} onChange={(e) => set({ windKt: Number(e.target.value) })} />
              </div>
            </Field>
          </>}
          <Field label={`音量　${Math.round(s.volume * 100)}%`}>
            <input type="range" min={0} max={1} step={0.05} value={s.volume} onChange={(e) => set({ volume: Number(e.target.value) })} />
          </Field>
          <Field label="畫質">
            <select value={s.quality} onChange={(e) => set({ quality: e.target.value as QualityId })}>
              {Object.entries(QUALITY).map(([id, q]) => <option key={id} value={id}>{q.label}</option>)}
            </select>
          </Field>
          <details>
            <summary>操作說明</summary>
            <dl className="keys">
              {keyHelp(keys).map(([key, action]) => <div key={key}><dt>{key}</dt><dd>{action}</dd></div>)}
            </dl>
          </details>
          <p className="legal" ref={end}>娛樂用途，不可用於真實飛行訓練或導航。</p>
        </div>
        <div className="launch">
          <ScrollHint list={options} end={end} what={mission ? '任務' : '設定'} />
          <button className="secondary" onClick={() => setSetup(true)}>操控設定（按鍵、搖桿、手把）</button>
          <button className="start" onClick={onStart}>{mission ? '開始任務' : '開始飛行'}</button>
        </div>
      </section>
      {setup && <ControlsPanel onClose={() => setSetup(false)} />}
    </main>
  );
}
