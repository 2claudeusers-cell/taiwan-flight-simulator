import type { AircraftConfig } from '../../game/aircraft/config';
import { hintFor } from '../../game/controls/store';
import type { Guidance, MissionResult, MissionRun } from '../../game/missions/MissionRun';
import type { FlightData } from '../../game/physics/FlightModel';

const metres = (m: number) => (m < 950 ? `${Math.round(m / 10) * 10} 公尺` : `${(m / 1000).toFixed(1)} 公里`);
const feet = (ft: number) => `${Math.max(10, Math.round(Math.abs(ft) / 10) * 10)} 呎`;

function height(g: Guidance): string {
  const near = g.landing ? Math.max(30, g.distance * 0.02) : 150;
  if (Math.abs(g.climbFt) < near) return g.landing ? '高度剛好' : '高度正確';
  if (g.landing) return g.climbFt < 0 ? `偏高 ${feet(g.climbFt)}` : `偏低 ${feet(g.climbFt)}`;
  return g.climbFt > 0 ? `再爬升 ${feet(g.climbFt)}` : `再下降 ${feet(g.climbFt)}`;
}

function centreline(across: number): string {
  if (Math.abs(across) < 8) return '對準中心線';
  return `在中心線${across > 0 ? '右' : '左'}側 ${metres(Math.max(10, Math.abs(across)))}`;
}

/** Where to go next: direction arrow, distance and height. */
export function MissionPanel({ run, data }: { run: MissionRun; data: FlightData }) {
  const g = run.guidance(data);
  const arrived = g.landing && g.distance === 0;
  return (
    <section className="mission" aria-label="任務指引">
      <h2>{run.mission.name}</h2>
      <div className="mission-target">
        {!arrived && (
          <svg viewBox="-12 -12 24 24" aria-hidden="true" style={{ transform: `rotate(${g.turn}deg)` }}>
            <path d="M0-10 8 9 0 5-8 9z" />
          </svg>
        )}
        <div>
          <b>{g.title}</b>
          {!arrived && <span>{metres(g.distance)}</span>}
        </div>
      </div>
      {!arrived && <p>{height(g)}</p>}
      {g.landing && Math.abs(g.across) < 2500 && <p>{centreline(g.across)}</p>}
    </section>
  );
}

/** Next useful action in a mission, or null to fall back on the general hints. */
export function missionHint(run: MissionRun, d: FlightData, cfg: AircraftConfig): string | null {
  if (run.touchdown && d.onGround) return d.throttle > 0.05
    ? `按住 ${hintFor('throttleDown')} 收油門，按住 ${hintFor('brake')} 煞車`
    : `按住 ${hintFor('brake')} 煞車，停住就完成任務`;
  if (d.onGround) return null;
  const g = run.guidance(d);
  if (!g.landing || g.distance > 7000) return null;
  if (d.aglFt < (cfg.id === 'swallow' ? 25 : 60)) return `收油門（${hintFor('throttleDown')}），輕輕拉桿（${hintFor('pitchUp')}）放慢下沉`;
  if (cfg.gear.retractable && d.gear < 0.1) return `按 ${hintFor('gear')} 放下起落架`;
  if (d.iasKt > cfg.speeds.approach + 25) return `按住 ${hintFor('throttleDown')} 收油門，減速到 ${cfg.speeds.approach} 節`;
  if (d.flaps < 0.99 && g.distance < 3000) return `按 ${hintFor('flapsDown')} 放襟翼，降低落地速度`;
  if (d.iasKt < cfg.speeds.approach - 6) return `速度太慢，按 ${hintFor('throttleUp')} 加油門`;
  return null;
}

export function ResultCard({ result, record }: { result: MissionResult; record: boolean }) {
  if (!result.success) return <p>{result.reason}</p>;
  return (
    <>
      <div className="stars" role="img" aria-label={`${result.stars} 顆星，共 3 顆`}>
        {[1, 2, 3].map((n) => <i key={n} className={n <= result.stars ? 'won' : ''}>★</i>)}
      </div>
      <p className="score"><b>{result.score}</b> 分{record && <em>新紀錄</em>}</p>
      <table>
        <tbody>
          {result.lines.map((l) => (
            <tr key={l.label}><th scope="row">{l.label}</th><td>{l.value}</td><td>{l.points} / {l.max}</td></tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
