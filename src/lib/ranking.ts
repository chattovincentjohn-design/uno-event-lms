import type { Activity, ActivityScore } from '../types/db';

/** Score for a finish rank: 1st = max, each later rank loses step % of max, never below floor %. Same rule as SQL. */
export function rankScore(max: number, rank: number, stepPct: number, floorPct: number): number {
  const pct = Math.max(floorPct, 100 - stepPct * (rank - 1));
  return Math.round(max * pct) / 100;
}

/**
 * Re-ranks one activity's finished groups by finish time, separately per section (mirrors
 * public.recompute_activity_ranks). Rows typed by hand (manual) keep their score but still get a rank.
 */
export function recomputeRanks(rows: ActivityScore[], activity: Activity, sectionOf: (groupId: string) => string): ActivityScore[] {
  const mine = rows.filter((r) => r.activity_id === activity.id);
  const finished = mine
    .filter((r) => r.finished_at)
    .sort((a, b) => a.finished_at!.localeCompare(b.finished_at!) || a.group_id.localeCompare(b.group_id));
  const counters = new Map<string, number>();
  const rankOf = new Map<string, number>();
  for (const r of finished) {
    const sec = sectionOf(r.group_id);
    const n = (counters.get(sec) ?? 0) + 1;
    counters.set(sec, n);
    rankOf.set(r.group_id, n);
  }
  return rows.map((r) => {
    if (r.activity_id !== activity.id) return r;
    const rank = rankOf.get(r.group_id) ?? null;
    const score = rank !== null && !r.manual ? rankScore(activity.max_score, rank, activity.rank_step_pct, activity.rank_floor_pct) : r.score;
    return { ...r, rank, score };
  });
}

export const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};
