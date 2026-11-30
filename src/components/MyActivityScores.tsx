import { useAsync } from '../hooks/useAsync';
import { store } from '../lib/store';
import type { Group } from '../types/db';
import { ordinal } from '../lib/ranking';

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));
const pctColor = (p: number) => (p >= 90 ? 'text-emerald-300' : p >= 75 ? 'text-lime-300' : p >= 60 ? 'text-amber-300' : 'text-rose-300');

/** Student view of the instructor's class-activity scores. The group's score is every member's score. */
export default function MyActivityScores({ group, refresh = 0 }: { group: Group | null; refresh?: number }) {
  const [data, error] = useAsync(async () => {
    const [activities, scores, answers] = await Promise.all([store.listActivities(), store.listActivityScores(), store.listTriviaAnswers()]);
    return { activities, scores: scores.filter((s) => s.group_id === group?.id), answers: answers.filter((a) => a.group_id === group?.id) };
  }, [group?.id, refresh]);

  if (!group) return null;
  if (error) return <div className="card p-4 text-sm text-rose-300">Could not load your activity scores: {error.message}</div>;
  if (!data) return <div className="card p-4 text-sm text-slate-400">Loading activity scores…</div>;

  const rows = data.activities.map((a) => {
    const mine = data.answers.filter((x) => x.activity_id === a.id);
    return { a, s: data.scores.find((x) => x.activity_id === a.id) ?? null, bonus: mine.reduce((t, x) => t + x.points, 0), answered: mine.length > 0 };
  });
  const graded = rows.filter((r) => r.s || r.answered);
  const total = graded.reduce((t, r) => t + (r.s?.score ?? 0) + r.bonus, 0);
  const max = graded.reduce((t, r) => t + r.a.max_score, 0);
  const overall = max ? Math.round((total / max) * 100) : null;

  return (
    <section className="card p-4">
      <div className="mb-3 flex flex-wrap items-baseline gap-2">
        <h2 className="text-lg font-semibold text-slate-100">My activity scores</h2>
        <span className="text-sm text-slate-400">{group.name} · every member gets the group's score</span>
        {overall !== null && (
          <span className="ml-auto text-sm text-slate-300">
            Overall <b className={pctColor(overall)}>{overall}%</b>{' '}
            <span className="text-slate-500">
              ({fmt(total)} / {fmt(max)})
            </span>
          </span>
        )}
      </div>
      {!rows.length ? (
        <p className="text-sm text-slate-500">No class activities yet. Scores appear here once your instructor grades your group.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="py-1.5 pr-2">Activity</th>
              <th className="px-2 py-1.5">Finished</th>
              <th className="px-2 py-1.5 text-right">Score</th>
              <th className="px-2 py-1.5 text-right">Trivia</th>
              <th className="px-2 py-1.5 text-right">%</th>
              <th className="py-1.5 pl-3">Remarks</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ a, s, bonus, answered }) => {
              const p = s || answered ? Math.round((((s?.score ?? 0) + bonus) / a.max_score) * 100) : null;
              return (
                <tr key={a.id} className="border-t border-slate-800">
                  <td className="py-2 pr-2 text-slate-200">{a.title}</td>
                  <td className="whitespace-nowrap px-2 py-2 text-slate-300">
                    {s?.rank ? `${s.rank === 1 ? '🥇 ' : s.rank === 2 ? '🥈 ' : s.rank === 3 ? '🥉 ' : ''}${ordinal(s.rank)} in section` : <span className="text-slate-600">—</span>}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-slate-300">
                    {s ? `${fmt(s.score)} / ${fmt(a.max_score)}` : <span className="text-slate-500">not graded yet</span>}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">
                    {answered ? <span className="font-semibold text-emerald-300">+{fmt(bonus)}</span> : <span className="text-slate-600">—</span>}
                  </td>
                  <td className={`px-2 py-2 text-right font-semibold tabular-nums ${p === null ? 'text-slate-600' : pctColor(p)}`}>{p === null ? '—' : `${p}%`}</td>
                  <td className="py-2 pl-3 text-slate-400">{s?.remarks ?? ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
