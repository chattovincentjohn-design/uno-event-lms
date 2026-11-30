import { useEffect, useMemo, useState } from 'react';
import { useAsync } from '../../hooks/useAsync';
import { store } from '../../lib/store';
import { displayName } from '../../lib/roster';
import { downloadText, toCsv } from '../../lib/csv';
import { Empty } from '../../components/ui';
import { ordinal, rankScore } from '../../lib/ranking';
import TriviaManager from '../../components/TriviaManager';
import type { ActivityScore, Group } from '../../types/db';

interface Member {
  key: string;
  name: string;
  email: string | null;
  rep: boolean;
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));
const pct = (score: number, max: number) => (max > 0 ? Math.round((score / max) * 100) : 0);
const pctColor = (p: number) => (p >= 90 ? 'text-emerald-300' : p >= 75 ? 'text-lime-300' : p >= 60 ? 'text-amber-300' : 'text-rose-300');
const byGroup = (a: Group, b: Group) => (a.section ?? '').localeCompare(b.section ?? '') || a.name.localeCompare(b.name, undefined, { numeric: true });

/**
 * Simple class activity grading: the instructor types one score per group for an activity,
 * and every member of the group automatically receives that same score.
 */
export default function ClassActivity() {
  const [data, error, reload] = useAsync(async () => {
    const [groups, roster, profiles, activities, scores, questions, answers] = await Promise.all([
      store.listGroups(),
      store.listRoster(),
      store.listProfiles(),
      store.listActivities(),
      store.listActivityScores(),
      store.listTriviaQuestions(),
      store.listTriviaAnswers(),
    ]);
    return { groups, roster, students: profiles.filter((p) => p.role === 'student'), activities, scores, questions, answers };
  }, []);
  useEffect(() => store.subscribeSubmissions(reload), [reload]);

  const [section, setSection] = useState('');
  const [activityId, setActivityId] = useState('');
  const [tab, setTab] = useState<'enter' | 'trivia' | 'grades'>('enter');
  const [newTitle, setNewTitle] = useState('');
  const [newMax, setNewMax] = useState('100');
  const [draft, setDraft] = useState<Record<string, { score: string; remarks: string }>>({});
  const [saved, setSaved] = useState<Record<string, 'ok' | 'saving' | string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [rule, setRule] = useState<{ step: string; floor: string } | null>(null);
  const [busyDone, setBusyDone] = useState<string | null>(null);

  const sections = useMemo(() => [...new Set((data?.groups ?? []).map((g) => g.section ?? ''))].filter(Boolean).sort(), [data]);
  useEffect(() => {
    if (!section && sections.length) setSection(sections[0]);
  }, [sections, section]);

  if (error) return <div className="rounded-lg border border-rose-700/50 bg-rose-950/50 p-3 text-sm text-rose-200">Could not load: {error.message}</div>;
  if (!data) return <div className="text-slate-400">Loading class activity…</div>;

  const groups = data.groups.filter((g) => section === 'ALL' || (g.section ?? '') === section).sort(byGroup);
  // The picked activity, or the newest one. (A just-added activity is picked once the reload brings it in.)
  const activity = data.activities.find((a) => a.id === activityId) ?? data.activities.at(-1) ?? null;
  const aid = activity?.id ?? '';
  const scoreOf = (aid: string, gid: string): ActivityScore | undefined => data.scores.find((s) => s.activity_id === aid && s.group_id === gid);

  const membersOf = (gid: string): Member[] => {
    const fromList = data.roster
      .filter((r) => r.group_id === gid)
      .sort((a, b) => a.position - b.position)
      .map((r) => ({ key: r.id, name: displayName(r), email: r.email, rep: r.is_representative }));
    const linked = new Set(data.roster.map((r) => r.student_id).filter(Boolean));
    const extra = data.students
      .filter((s) => s.group_id === gid && !linked.has(s.id))
      .map((s) => ({ key: s.id, name: s.full_name, email: null, rep: false }));
    return [...fromList, ...extra];
  };

  const keyOf = (gid: string) => `${aid}:${gid}`;
  const valueOf = (gid: string) => {
    const d = draft[keyOf(gid)];
    if (d) return d;
    const s = activity ? scoreOf(activity.id, gid) : undefined;
    return { score: s ? fmt(s.score) : '', remarks: s?.remarks ?? '' };
  };

  const save = async (gid: string) => {
    if (!activity) return;
    const k = keyOf(gid);
    const d = draft[k];
    if (!d) return;
    const raw = d.score.trim();
    const n = raw === '' ? null : Number(raw);
    if (n !== null && (!Number.isFinite(n) || n < 0 || n > activity.max_score)) {
      setSaved((x) => ({ ...x, [k]: `Enter 0–${fmt(activity.max_score)}` }));
      return;
    }
    const prev = scoreOf(activity.id, gid);
    if ((prev?.score ?? null) === n && (prev?.remarks ?? '') === d.remarks.trim()) {
      setDraft(({ [k]: _drop, ...rest }) => rest);
      return;
    }
    setSaved((x) => ({ ...x, [k]: 'saving' }));
    try {
      await store.setActivityScore(activity.id, gid, n, d.remarks.trim() || null);
      setSaved((x) => ({ ...x, [k]: 'ok' }));
      setDraft(({ [k]: _drop, ...rest }) => rest);
      reload();
    } catch (e) {
      setSaved((x) => ({ ...x, [k]: (e as Error).message }));
    }
  };

  const addActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      const a = await store.upsertActivity({ title: newTitle, max_score: Number(newMax) });
      setNewTitle('');
      setActivityId(a.id);
      setTab('enter');
      reload();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const editActivity = async () => {
    if (!activity) return;
    const title = window.prompt('Activity title', activity.title);
    if (title === null) return;
    const max = window.prompt('Maximum score', fmt(activity.max_score));
    if (max === null) return;
    try {
      await store.upsertActivity({ id: activity.id, title, max_score: Number(max) });
      reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const removeActivity = async () => {
    if (!activity || !window.confirm(`Delete "${activity.title}" and all of its scores?`)) return;
    await store.deleteActivity(activity.id);
    setActivityId('');
    reload();
  };

  const markDone = async (gid: string, done: boolean) => {
    if (!activity) return;
    const g = data.groups.find((x) => x.id === gid);
    if (!done && !window.confirm(`Undo ${g?.name}'s finish? Groups that finished after it move up one rank.`)) return;
    setBusyDone(gid);
    setErr(null);
    try {
      await store.markActivityDone(activity.id, gid, done);
      setDraft(({ [keyOf(gid)]: _drop, ...rest }) => rest);
      setSaved((x) => ({ ...x, [keyOf(gid)]: '' }));
      reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusyDone(null);
    }
  };

  const applyRankScore = async (gid: string) => {
    if (!activity) return;
    const cur = scoreOf(activity.id, gid);
    await store.setActivityScore(activity.id, gid, null, cur?.remarks ?? null);
    setDraft(({ [keyOf(gid)]: _drop, ...rest }) => rest);
    reload();
  };

  const ruleValue = activity ? (rule ?? { step: fmt(activity.rank_step_pct), floor: fmt(activity.rank_floor_pct) }) : null;
  const saveRule = async () => {
    if (!activity || !rule) return;
    const step = Number(rule.step);
    const floor = Number(rule.floor);
    if (!(step >= 0 && step <= 100) || !(floor >= 0 && floor <= 100)) {
      setErr('Step and minimum must be between 0 and 100 (%).');
      return;
    }
    setErr(null);
    try {
      await store.upsertActivity({ id: activity.id, title: activity.title, max_score: activity.max_score, rank_step_pct: step, rank_floor_pct: floor });
      // Keep the typed values (a second box may have been edited while this one saved); they are cleared when another activity is picked.
      reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });

  // ---- trivia bonus (added on top of the activity score) ----
  const triviaOf = (aid: string, gid: string) => {
    const mine = data.answers.filter((a) => a.activity_id === aid && a.group_id === gid);
    return { points: mine.reduce((t, a) => t + a.points, 0), right: mine.filter((a) => a.correct).length, answered: mine.length };
  };
  const questionCount = (aid: string) => data.questions.filter((q) => q.activity_id === aid).length;

  // ---- student grade sheet (every member gets the group's score + trivia bonus) ----
  const sheet = groups.flatMap((g) =>
    membersOf(g.id).map((m) => {
      const base = data.activities.map((a) => scoreOf(a.id, g.id)?.score ?? null);
      const bonus = data.activities.map((a) => triviaOf(a.id, g.id));
      const cells = base.map((b, i) => (b === null && !bonus[i].answered ? null : (b ?? 0) + bonus[i].points));
      const ranks = data.activities.map((a) => scoreOf(a.id, g.id)?.rank ?? null);
      const graded = data.activities.filter((_, i) => cells[i] !== null);
      const total = cells.reduce<number>((t, c) => t + (c ?? 0), 0);
      const max = graded.reduce((t, a) => t + a.max_score, 0);
      const bonusTotal = bonus.reduce((t, b) => t + b.points, 0);
      return { group: g, member: m, cells, bonus: bonus.map((b) => b.points), ranks, total, max, bonusTotal };
    }),
  );

  const exportCsv = () => {
    const head = ['Section', 'Group', 'Student', 'Email', ...data.activities.map((a) => `${a.title} (/${fmt(a.max_score)}, incl. trivia)`), 'Total', 'Out of', 'Percent', 'Trivia bonus included'];
    const rows = sheet.map((r) => [
      r.group.section ?? '',
      r.group.name,
      r.member.name,
      r.member.email ?? '',
      ...r.cells.map((c) => (c === null ? '' : fmt(c))),
      fmt(r.total),
      fmt(r.max),
      r.max ? `${pct(r.total, r.max)}%` : '',
      fmt(r.bonusTotal),
    ]);
    downloadText(`class-activity-${(section || 'all').replace(/\s+/g, '_')}.csv`, toCsv([head, ...rows]));
  };

  const graded = activity ? groups.filter((g) => scoreOf(activity.id, g.id)).length : 0;
  const finishedHere = activity
    ? groups
        .map((g) => scoreOf(activity.id, g.id))
        .filter((s): s is ActivityScore => !!s?.finished_at && s.rank !== null)
        .sort((a, b) => a.finished_at!.localeCompare(b.finished_at!))
    : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold text-slate-100">Class activity</h1>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select className="input w-auto" aria-label="Section" value={section} onChange={(e) => setSection(e.target.value)}>
            {sections.map((s) => (
              <option key={s}>{s}</option>
            ))}
            <option value="ALL">All sections</option>
          </select>
          <button className="btn-ghost" onClick={exportCsv} disabled={!data.activities.length}>
            ⬇ Grades CSV
          </button>
        </div>
      </div>
      <p className="text-sm text-slate-400">
        Click <b className="text-slate-200">Done</b> when a group shows you a working output. Groups are ranked by who finished first (separately per section) and the score follows the rank.{' '}
        <b className="text-slate-200">Every member of the group gets the group's score.</b> You can still type a score by hand; it is kept as typed.
      </p>

      {/* activity picker */}
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-56 flex-1">
          <label className="label" htmlFor="act">Activity</label>
          <select id="act" className="input" value={aid} onChange={(e) => (setActivityId(e.target.value), setRule(null))} disabled={!data.activities.length}>
            {!data.activities.length && <option value="">No activities yet: add one →</option>}
            {data.activities.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title} (out of {fmt(a.max_score)})
              </option>
            ))}
          </select>
        </div>
        {activity && (
          <div className="flex gap-2">
            <button className="btn-ghost" onClick={editActivity}>Edit</button>
            <button className="btn-danger" onClick={removeActivity}>Delete</button>
          </div>
        )}
        <form className="flex flex-wrap items-end gap-2 border-l border-slate-800 pl-3" onSubmit={addActivity}>
          <div>
            <label className="label" htmlFor="new-act">New activity</label>
            <input id="new-act" className="input w-56" placeholder="e.g. Lab 3 output" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="new-max">Out of</label>
            <input id="new-max" className="input w-20" type="number" min="1" step="any" value={newMax} onChange={(e) => setNewMax(e.target.value)} />
          </div>
          <button className="btn-primary" disabled={!newTitle.trim() || !(Number(newMax) > 0)}>+ Add</button>
        </form>
        {err && <div className="w-full text-sm text-rose-300">{err}</div>}
      </div>

      <div className="flex gap-1">
        <button className={tab === 'enter' ? 'tab-active' : 'tab'} onClick={() => setTab('enter')}>Enter group scores</button>
        <button className={tab === 'trivia' ? 'tab-active' : 'tab'} onClick={() => setTab('trivia')}>
          Trivia{activity?.trivia_open ? ' ●' : ''}
        </button>
        <button className={tab === 'grades' ? 'tab-active' : 'tab'} onClick={() => setTab('grades')}>Student grades</button>
      </div>

      {tab === 'enter' &&
        (!activity ? (
          <Empty>Add an activity above (for example “Lab 3 output”, out of 50), then type each group's score.</Empty>
        ) : !groups.length ? (
          <Empty>No groups in this section.</Empty>
        ) : (
          <div className="card overflow-x-auto">
            <div className="space-y-2 border-b border-slate-800 px-4 py-3 text-sm text-slate-400">
              <div>
                <b className="text-slate-200">{activity.title}</b> · out of {fmt(activity.max_score)} · {finishedHere.length} of {groups.length} groups finished · {graded} scored
              </div>
              {ruleValue && (
                <div className="flex flex-wrap items-center gap-2">
                  <span>Scoring by rank: 1st = {fmt(activity.max_score)}, then</span>
                  <input
                    className="input w-16 py-1"
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    aria-label="Step per rank (%)"
                    value={ruleValue.step}
                    onChange={(e) => setRule({ ...ruleValue, step: e.target.value })}
                    onBlur={saveRule}
                    onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
                  />
                  <span>% less per rank, never below</span>
                  <input
                    className="input w-16 py-1"
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    aria-label="Minimum (%)"
                    value={ruleValue.floor}
                    onChange={(e) => setRule({ ...ruleValue, floor: e.target.value })}
                    onBlur={saveRule}
                    onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
                  />
                  <span>%.</span>
                  <span className="text-xs text-slate-500">
                    ({[1, 2, 3, 4].map((r) => `${ordinal(r)} ${fmt(rankScore(activity.max_score, r, Number(ruleValue.step) || 0, Number(ruleValue.floor) || 0))}`).join(' · ')} … lowest{' '}
                    {fmt((activity.max_score * (Number(ruleValue.floor) || 0)) / 100)})
                  </span>
                </div>
              )}
              {finishedHere.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  <span>Finish order:</span>
                  {finishedHere.map((s) => (
                    <span key={s.group_id} className="chip bg-slate-800 text-slate-200">
                      {ordinal(s.rank!)} {data.groups.find((g) => g.id === s.group_id)?.name}
                      {section === 'ALL' && <span className="text-slate-500"> ({data.groups.find((g) => g.id === s.group_id)?.section})</span>}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-2">Group</th>
                  <th className="px-2 py-2">Members (each gets the group score)</th>
                  <th className="px-2 py-2">Finished</th>
                  <th className="px-2 py-2">Score</th>
                  <th className="px-2 py-2">Remarks</th>
                  <th className="px-2 py-2 text-right">Trivia</th>
                  <th className="px-4 py-2 text-right">Grade</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => {
                  const v = valueOf(g.id);
                  const st = saved[keyOf(g.id)];
                  const n = v.score.trim() === '' ? null : Number(v.score);
                  const ok = n !== null && Number.isFinite(n) && n >= 0 && n <= activity.max_score;
                  const members = membersOf(g.id);
                  const cur = scoreOf(activity.id, g.id);
                  const tv = triviaOf(activity.id, g.id);
                  const set = (patch: Partial<{ score: string; remarks: string }>) => {
                    setDraft((x) => ({ ...x, [keyOf(g.id)]: { ...v, ...patch } }));
                    setSaved((x) => ({ ...x, [keyOf(g.id)]: '' }));
                  };
                  return (
                    <tr key={g.id} className="border-t border-slate-800 align-top">
                      <td className="whitespace-nowrap px-4 py-2.5 font-medium text-slate-100">
                        {g.name}
                        {section === 'ALL' && <div className="text-xs font-normal text-slate-500">{g.section}</div>}
                      </td>
                      <td className="px-2 py-2.5 text-slate-300">
                        {members.length ? (
                          members.map((m) => (
                            <span key={m.key} className="mr-3 inline-block whitespace-nowrap">
                              {m.rep && <span className="text-amber-300" title="Representative">★ </span>}
                              {m.name.split(',')[0]}
                            </span>
                          ))
                        ) : (
                          <span className="text-slate-500">no members</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">
                        {cur?.finished_at && cur.rank !== null ? (
                          <div className="flex items-center gap-2">
                            <span className={`chip ${cur.rank <= 3 ? 'bg-amber-500/20 text-amber-200' : 'bg-slate-800 text-slate-200'}`}>
                              {cur.rank === 1 ? '🥇 ' : cur.rank === 2 ? '🥈 ' : cur.rank === 3 ? '🥉 ' : ''}
                              {ordinal(cur.rank)}
                            </span>
                            <span className="text-xs text-slate-500">{timeOf(cur.finished_at)}</span>
                            <button className="text-xs text-slate-500 underline hover:text-slate-200" disabled={busyDone === g.id} onClick={() => markDone(g.id, false)}>
                              undo
                            </button>
                          </div>
                        ) : (
                          <button className="btn-primary px-3 py-1" disabled={busyDone === g.id} onClick={() => markDone(g.id, true)} aria-label={`${g.name} done`}>
                            {busyDone === g.id ? '…' : '✓ Done'}
                          </button>
                        )}
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex items-center gap-1.5">
                          <input
                            className={`input w-24 ${v.score && !ok ? 'border-rose-500' : ''}`}
                            type="number"
                            min="0"
                            max={activity.max_score}
                            step="any"
                            inputMode="decimal"
                            aria-label={`${g.name} score`}
                            value={v.score}
                            onChange={(e) => set({ score: e.target.value })}
                            onBlur={() => save(g.id)}
                            onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
                          />
                          <span className="text-slate-500">/ {fmt(activity.max_score)}</span>
                        </div>
                        {cur && !draft[keyOf(g.id)] && (
                          <div className="mt-0.5 text-xs text-slate-500">
                            {cur.manual ? (
                              <>
                                typed by hand
                                {cur.finished_at && (
                                  <>
                                    {' · '}
                                    <button className="underline hover:text-slate-200" onClick={() => applyRankScore(g.id)}>
                                      use rank score
                                    </button>
                                  </>
                                )}
                              </>
                            ) : (
                              'from rank'
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-2">
                        <input
                          className="input min-w-40"
                          placeholder="optional"
                          aria-label={`${g.name} remarks`}
                          value={v.remarks}
                          onChange={(e) => set({ remarks: e.target.value })}
                          onBlur={() => save(g.id)}
                          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
                        />
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums">
                        {tv.answered ? (
                          <span title={`${tv.right} of ${questionCount(activity.id)} trivia answers correct`}>
                            <span className="font-semibold text-emerald-300">+{fmt(tv.points)}</span>
                            <span className="text-xs text-slate-500"> ({tv.right}/{questionCount(activity.id)})</span>
                          </span>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        {ok || tv.answered ? (
                          <span className={`font-semibold ${pctColor(pct((ok ? n! : 0) + tv.points, activity.max_score))}`} title="Score + trivia bonus">
                            {fmt((ok ? n! : 0) + tv.points)} · {pct((ok ? n! : 0) + tv.points, activity.max_score)}%
                          </span>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                        <div className="text-xs">
                          {st === 'saving' ? (
                            <span className="text-slate-400">saving…</span>
                          ) : st === 'ok' ? (
                            <span className="text-emerald-400">✓ saved · {members.length} members</span>
                          ) : st ? (
                            <span className="text-rose-300">{st}</span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}

      {tab === 'trivia' &&
        (activity ? (
          <TriviaManager activity={activity} groups={groups} questions={data.questions} answers={data.answers} showSection={section === 'ALL'} reload={reload} />
        ) : (
          <Empty>Add an activity first.</Empty>
        ))}

      {tab === 'grades' &&
        (!data.activities.length ? (
          <Empty>No activities yet.</Empty>
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-2">Group</th>
                  <th className="px-2 py-2">Student</th>
                  {data.activities.map((a) => (
                    <th key={a.id} className="px-2 py-2 text-right align-bottom" title={`${a.title} (out of ${fmt(a.max_score)})`}>
                      {/* "Project 7 · RGB LED" → "Project 7" on top, the name below in small text */}
                      <div className="whitespace-nowrap">{a.title.split(' · ')[0]}</div>
                      {a.title.includes(' · ') && (
                        <div className="ml-auto max-w-28 text-[10px] font-normal normal-case leading-tight tracking-normal text-slate-500">{a.title.split(' · ').slice(1).join(' · ')}</div>
                      )}
                      <div className="font-normal normal-case text-slate-600">/ {fmt(a.max_score)}</div>
                    </th>
                  ))}
                  <th className="px-4 py-2 text-right">Total</th>
                  <th className="px-4 py-2 text-right">%</th>
                </tr>
              </thead>
              <tbody>
                {sheet.map((r, i) => {
                  const first = i === 0 || sheet[i - 1].group.id !== r.group.id;
                  return (
                    <tr key={`${r.group.id}:${r.member.key}`} className={first ? 'border-t border-slate-700' : ''}>
                      <td className="whitespace-nowrap px-4 py-1.5 text-slate-400">{first ? `${section === 'ALL' ? `${r.group.section} · ` : ''}${r.group.name}` : ''}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-slate-200">
                        {r.member.rep && <span className="text-amber-300">★ </span>}
                        {r.member.name}
                      </td>
                      {r.cells.map((c, j) => (
                        <td key={data.activities[j].id} className="px-2 py-1.5 text-right tabular-nums text-slate-300">
                          {c === null ? <span className="text-slate-600">—</span> : fmt(c)}
                          {c !== null && r.bonus[j] > 0 && <span className="ml-1 text-[10px] text-emerald-400" title="trivia bonus included">+{fmt(r.bonus[j])}</span>}
                          {c !== null && r.ranks[j] !== null && <span className="ml-1 text-[10px] text-slate-500">{ordinal(r.ranks[j]!)}</span>}
                        </td>
                      ))}
                      <td className="whitespace-nowrap px-4 py-1.5 text-right tabular-nums text-slate-300">
                        {r.max ? `${fmt(r.total)} / ${fmt(r.max)}` : '—'}
                      </td>
                      <td className={`px-4 py-1.5 text-right font-semibold tabular-nums ${r.max ? pctColor(pct(r.total, r.max)) : 'text-slate-600'}`}>
                        {r.max ? `${pct(r.total, r.max)}%` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="border-t border-slate-800 px-4 py-2 text-xs text-slate-500">
              Scores include the trivia bonus (green +). Total and % count only the activities that group has been scored on, so % can go above 100 with bonus points. “—” means not scored yet.
            </p>
          </div>
        ))}
    </div>
  );
}
