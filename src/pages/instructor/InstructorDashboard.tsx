import { Link } from 'react-router-dom';
import { useEffect, useMemo, useState } from 'react';
import { useAsync } from '../../hooks/useAsync';
import { store } from '../../lib/store';
import { bestByOwnerLesson, commonBugs, finalScore, gradesCsv, submissionsCsv } from '../../lib/grading';
import { downloadText } from '../../lib/csv';
import type { Submission } from '../../types/db';
import ReviewModal from '../../components/ReviewModal';
import { ScoreBadge } from '../../components/ui';

interface Row {
  key: string;
  owner: string;
  title: string;
  subtitle: string;
  members: string[];
  warn?: boolean;
}

export default function InstructorDashboard() {
  const [data, , reload] = useAsync(async () => {
    const [profiles, modules, lessons, subs, groups, memberScores] = await Promise.all([
      store.listProfiles(),
      store.listModules(),
      store.listLessons(),
      store.listSubmissions(),
      store.listGroups(),
      store.listMemberScores(),
    ]);
    const order = new Map(modules.map((m) => [m.id, m.order_index]));
    lessons.sort((a, b) => (order.get(a.module_id) ?? 0) - (order.get(b.module_id) ?? 0) || a.order_index - b.order_index);
    const adjustedSubs = new Set(memberScores.map((m) => m.submission_id));
    return { profiles, lessons, subs, groups, memberScores, adjustedSubs };
  }, []);
  useEffect(() => store.subscribeSubmissions(reload), [reload]);
  const [section, setSection] = useState('ALL');
  const [review, setReview] = useState<Submission | null>(null);

  const view = useMemo(() => {
    if (!data) return null;
    const inSection = (sec: string | null) => section === 'ALL' || (sec ?? '') === section;
    const students = data.profiles.filter((p) => p.role === 'student' && inSection(p.section)).sort((a, b) => a.full_name.localeCompare(b.full_name));
    const groups = data.groups.filter((g) => inSection(g.section));
    const groupIds = new Set(groups.map((g) => g.id));
    const studentIds = new Set(students.map((s) => s.id));
    // A group's work counts for the section the group belongs to; legacy individual work follows the student.
    const subs = data.subs.filter((s) => (s.group_id ? groupIds.has(s.group_id) : studentIds.has(s.student_id)));
    const rows: Row[] = groups.map((g) => {
      const ms = data.profiles.filter((p) => p.group_id === g.id).map((p) => p.full_name).sort();
      return { key: g.id, owner: `g:${g.id}`, title: g.name, subtitle: g.section ?? '', members: ms, warn: ms.length === 0 };
    });
    // Students without a group only get a row if they have (legacy) individual submissions.
    for (const st of students.filter((s) => !s.group_id)) {
      if (subs.some((s) => !s.group_id && s.student_id === st.id))
        rows.push({ key: st.id, owner: `u:${st.id}`, title: st.full_name, subtitle: `${st.section ?? ''} · individual (no group)`, members: [], warn: true });
    }
    const unassigned = students.filter((s) => !s.group_id);
    return { students, groups, subs, rows, unassigned, best: bestByOwnerLesson(subs), bugs: commonBugs(subs).slice(0, 10) };
  }, [data, section]);

  if (!data || !view) return <div className="text-slate-400">Loading dashboard…</div>;
  const sections = [...new Set([...data.profiles.filter((p) => p.role === 'student').map((p) => p.section ?? ''), ...data.groups.map((g) => g.section ?? '')])].filter(Boolean).sort();
  const pending = view.subs.filter((s) => s.status === 'auto_graded' || s.status === 'submitted').length;
  const avg = view.subs.length ? Math.round(view.subs.reduce((a, s) => a + finalScore(s), 0) / view.subs.length) : 0;
  const filled = view.rows.reduce((n, r) => n + data.lessons.filter((l) => view.best.has(`${r.owner}:${l.id}`)).length, 0);
  const completion = view.rows.length * data.lessons.length ? Math.round((filled / (view.rows.length * data.lessons.length)) * 100) : 0;
  const maxBug = Math.max(1, ...view.bugs.map((b) => b.teams));
  const nameOf = new Map(data.profiles.map((p) => [p.id, p.full_name]));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold text-slate-100">Class dashboard</h1>
        <select className="input w-auto" value={section} onChange={(e) => setSection(e.target.value)} aria-label="Section">
          <option value="ALL">All sections</option>
          {sections.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <div className="ml-auto flex flex-wrap gap-2">
          <button
            className="btn-primary"
            title="One row per student; scores come from the student's group"
            onClick={() => downloadText(`grades_${section}_${new Date().toISOString().slice(0, 10)}.csv`, gradesCsv(view.students, data.lessons, view.subs, data.groups, data.memberScores))}
          >
            ⬇ Grades CSV
          </button>
          <button className="btn-ghost" onClick={() => downloadText(`submissions_${section}_${new Date().toISOString().slice(0, 10)}.csv`, submissionsCsv(data.profiles, data.lessons, view.subs, data.groups))}>
            ⬇ Submissions CSV
          </button>
          {store.resetDemo && (
            <button className="btn-danger" onClick={() => confirm('Reset all local demo data?') && store.resetDemo!().then(reload)}>
              Reset demo data
            </button>
          )}
        </div>
      </div>

      {view.unassigned.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
          <span>
            <b>{view.unassigned.length}</b> student{view.unassigned.length === 1 ? ' is' : 's are'} not in a lab group and can't submit: {view.unassigned.slice(0, 5).map((s) => s.full_name).join(', ')}
            {view.unassigned.length > 5 ? '…' : ''}
          </span>
          <Link to="/instructor/groups" className="btn-ghost ml-auto px-2 py-1 text-xs">
            Assign groups →
          </Link>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          ['Groups', view.groups.length],
          ['Students', view.students.length],
          ['Submissions', view.subs.length],
          ['Awaiting review', pending],
          ['Average score', avg],
        ].map(([k, v]) => (
          <div key={k} className="card px-4 py-3">
            <div className="text-xs text-slate-400">{k}</div>
            <div className="text-2xl font-semibold text-slate-100 tabular-nums">{v}</div>
          </div>
        ))}
      </div>

      <section className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold text-slate-100">Group progress matrix</h2>
          <span className="text-xs text-slate-500">Best final score per lab · completion {completion}% · click a cell to review</span>
        </div>
        {view.rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700 p-6 text-center text-sm text-slate-500">
            No lab groups yet. <Link to="/instructor/groups" className="text-uno-300 underline">Create groups and assign students</Link>.
          </div>
        ) : (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-400">
                  <th className="sticky left-0 bg-slate-900 py-2 pr-3">Group</th>
                  {data.lessons.map((l) => (
                    <th key={l.id} className="px-1 py-2 text-center font-normal" title={l.title}>
                      {l.title.split(' · ')[0]}
                    </th>
                  ))}
                  <th className="px-2 text-center">Avg</th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((r) => {
                  const cells = data.lessons.map((l) => view.best.get(`${r.owner}:${l.id}`));
                  const done = cells.filter(Boolean) as Submission[];
                  const a = Math.round(done.reduce((x, s) => x + finalScore(s), 0) / data.lessons.length);
                  return (
                    <tr key={r.key} className="border-t border-slate-800">
                      <td className="sticky left-0 max-w-64 bg-slate-900 py-1.5 pr-3">
                        <div className={r.warn ? 'text-amber-200' : 'text-slate-200'}>{r.title}</div>
                        <div className="text-[11px] text-slate-500">
                          {r.subtitle}
                          {r.members.length > 0 && ` · ${r.members.join(', ')}`}
                          {r.owner.startsWith('g:') && r.members.length === 0 && ' · no members'}
                        </div>
                      </td>
                      {cells.map((s, i) => (
                        <td key={i} className="px-1 text-center">
                          {s ? (
                            <button
                              onClick={() => setReview(s)}
                              className="relative"
                              title={`${s.status} · by ${nameOf.get(s.student_id) ?? '?'} · ${s.static_audit_json.findings.filter((f) => f.severity === 'error').length} errors`}
                            >
                              <ScoreBadge score={finalScore(s)} />
                              {data.adjustedSubs.has(s.id) && (
                                <span className="absolute -bottom-1.5 -right-1.5 text-[10px] font-bold text-amber-300" title="Some members have an individual score">
                                  ±
                                </span>
                              )}
                              {(s.status === 'auto_graded' || s.status === 'submitted') && <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-sky-400" />}
                            </button>
                          ) : (
                            <span className="text-slate-700">·</span>
                          )}
                        </td>
                      ))}
                      <td className="px-2 text-center">
                        <ScoreBadge score={a} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-500">
          <span className="h-2 w-2 rounded-full bg-sky-400" /> awaiting instructor review · <span className="font-bold text-amber-300">±</span> some members individually adjusted · a group's grade counts for every member unless adjusted (see Grades CSV)
        </div>
      </section>

      <section className="card p-4">
        <h2 className="mb-1 font-semibold text-slate-100">Common event bugs</h2>
        <p className="mb-3 text-xs text-slate-500">From each group's latest submission per lab: static audit findings + runtime trace issues, ranked by groups affected.</p>
        {view.bugs.length === 0 ? (
          <div className="text-sm text-slate-500">No bugs found. 🎉</div>
        ) : (
          <div className="space-y-2">
            {view.bugs.map((b) => (
              <div key={b.key} className="grid items-center gap-3 md:grid-cols-[14rem_1fr_6rem]">
                <div className="flex items-center gap-2">
                  <span className={`chip ${b.kind === 'static' ? 'bg-violet-500/15 text-violet-300' : 'bg-amber-500/15 text-amber-300'}`}>{b.kind}</span>
                  <span className="font-mono text-xs text-slate-200">{b.label}</span>
                </div>
                <div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                    <div className="h-full bg-uno-400" style={{ width: `${(b.teams / maxBug) * 100}%` }} />
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-500" title={b.example}>
                    {b.example}
                  </div>
                </div>
                <div className="text-right text-xs text-slate-400">
                  {b.teams} group{b.teams === 1 ? '' : 's'} · {b.occurrences}×
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ReviewModal
        sub={review}
        lesson={data.lessons.find((l) => l.id === review?.lesson_id)}
        student={data.profiles.find((p) => p.id === review?.student_id)}
        group={data.groups.find((g) => g.id === review?.group_id)}
        onClose={() => setReview(null)}
        onSaved={reload}
      />
    </div>
  );
}
