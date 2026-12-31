import { AIRCRAFT } from '../../game/aircraft/config';
import { bestScores, starsFor } from '../../game/missions/best';
import { MISSIONS } from '../../game/missions/missions';
import type { MissionId } from '../../game/missions/missions';
import { WEATHER } from '../../game/weather/weather';

/** Mission cards with the best result so far. */
export function MissionList({ value, onChange }: { value: MissionId; onChange: (id: MissionId) => void }) {
  const best = bestScores();
  return (
    <div className="missions" role="radiogroup" aria-label="選擇任務">
      {MISSIONS.map((m) => {
        const score = best[m.id] ?? 0;
        const wind = m.windKt >= 10 ? ` ${m.windKt} 節` : '';
        return (
          <button key={m.id} role="radio" aria-checked={m.id === value} onClick={() => onChange(m.id)}>
            <b>{m.name}</b>
            <span className="mission-facts">{m.level} · 約 {m.minutes} 分鐘 · {AIRCRAFT[m.aircraft].name} · {WEATHER[m.weather].label}{wind}</span>
            <span className="mission-brief">{m.brief}</span>
            <span className="mission-best">
              {score ? <>{'★'.repeat(starsFor(score))}{'☆'.repeat(3 - starsFor(score))} 最佳 {score} 分</> : '尚未完成'}
            </span>
          </button>
        );
      })}
    </div>
  );
}
