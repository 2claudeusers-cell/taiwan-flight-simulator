import type { MissionId } from './missions';

const KEY = 'tfs-best';

/** Best score of each mission, kept in this browser only. */
export function bestScores(): Partial<Record<MissionId, number>> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    return {};
  }
}

/** Stores a score if it is a new record. Returns true when it is. */
export function recordScore(id: MissionId, score: number): boolean {
  const best = bestScores();
  if (score <= (best[id] ?? 0)) return false;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...best, [id]: score }));
  } catch {
    // Private windows may refuse storage; the mission still counts for this session.
  }
  return true;
}

export const starsFor = (score: number) => (score >= 85 ? 3 : score >= 60 ? 2 : score > 0 ? 1 : 0);
