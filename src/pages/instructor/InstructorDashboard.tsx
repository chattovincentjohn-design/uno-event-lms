import { useEffect, useMemo, useState } from 'react';
import { useAsync } from '../../hooks/useAsync';
import { store } from '../../lib/store';
import { bestByStudentLesson, commonBugs, finalScore, gradesCsv, submissionsCsv } from '../../lib/grading';
import { downloadText } from '../../lib/csv';
import type { Submission } from '../../types/db';
import ReviewModal from '../../components/ReviewModal';
import { ScoreBadge } from '../../components/ui';

export default function InstructorDashboard() {
  const [data, , reload] = useAsync(async () => {
    const [profiles, modules, lessons, subs] = await Promise.all([store.listProfiles(), store.listModules(), store.listLessons(), store.listSubmissions()]);
    const order = new Map(modules.map((m) => [m.id, m.order_index]));
    lessons.sort((a, b) => (order.get(a.module_id) ?? 0) - (order.get(b.module_id) ?? 0) || a.order_index - b.order_index);
    return { profiles, lessons, subs };
  }, []);
  useEffect(() => store.subscribeSubmissions(reload), [reload]);
  const [section, setSection] = useState('ALL');
  const [review, setReview] = useState<Submission | null>(null);

  const view = useMemo(() => {
    if (!data) return null;
    const students = data.profiles.filter((p) => p.role === 'student' && (section === 'ALL' || p.section === section)).sort((a, b) => a.full_name.localeCompare(b.full_name));
    const ids = new Set(students.map((s) => s.id));
    const subs = data.subs.filter((s) => ids.has(s.student_id));
    return { students, subs, best: bestByStudentLesson(subs), bugs: commonBugs(subs).slice(0, 10) };
  }, [data, section]);

  if (!data || !view) return <div className="text-slate-400">Loading dashboard…</div>;
  const sections = [...new Set(data.profiles.filter((p) => p.role === 'student').map((p) => p.section ?? ''))].filter(Boolean).sort();
  const pending = view.subs.filter((s) => s.status === 'auto_graded' || s.status === 'submitted').length;
  const avg = view.subs.length ? Math.round(view.subs.reduce((a, s) => a + finalScore(s), 0) / view.subs.length) : 0;
  const completion = view.students.length * data.lessons.length ? Math.round((view.best.size / (view.students.length * data.lessons.length)) * 100) : 0;
  const maxBug = Math.max(1, ...view.bugs.map((b) => b.students));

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
          <button className="btn-primary" onClick={() => downloadText(`grades_${section}_${new Date().toISOString().slice(0, 10)}.csv`, gradesCsv(view.students, data.lessons, view.subs))}>
            ⬇ Grades CSV
          </button>
          <button className="btn-ghost" onClick={() => downloadText(`submissions_${section}_${new Date().toISOString().slice(0, 10)}.csv`, submissionsCsv(view.students, data.lessons, view.subs))}>
            ⬇ Submissions CSV
          </button>
          {store.resetDemo && (
            <button className="btn-danger" onClick={() => confirm('Reset all local demo data?') && store.resetDemo!().then(reload)}>
              Reset demo data
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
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
          <h2 className="font-semibold text-slate-100">Progress matrix</h2>
          <span className="text-xs text-slate-500">Best final score per lab · completion {completion}% · click a cell to review</span>
        </div>
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-400">
                <th className="sticky left-0 bg-slate-900 py-2 pr-3">Student</th>
                {data.lessons.map((l) => (
                  <th key={l.id} className="px-1 py-2 text-center font-normal" title={l.title}>
                    {l.title.split(' · ')[0]}
                  </th>
                ))}
                <th className="px-2 text-center">Avg</th>
              </tr>
            </thead>
            <tbody>
              {view.students.map((st) => {
                const cells = data.lessons.map((l) => view.best.get(`${st.id}:${l.id}`));
                const done = cells.filter(Boolean) as Submission[];
                const a = Math.round(done.reduce((x, s) => x + finalScore(s), 0) / data.lessons.length);
                return (
                  <tr key={st.id} className="border-t border-slate-800">
                    <td className="sticky left-0 bg-slate-900 py-1.5 pr-3">
                      <div className="text-slate-200">{st.full_name}</div>
                      <div className="text-[11px] text-slate-500">{st.section}</div>
                    </td>
                    {cells.map((s, i) => (
                      <td key={i} className="px-1 text-center">
                        {s ? (
                          <button onClick={() => setReview(s)} className="relative" title={`${s.status} · ${s.static_audit_json.findings.filter((f) => f.severity === 'error').length} errors`}>
                            <ScoreBadge score={finalScore(s)} />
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
        <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-500">
          <span className="h-2 w-2 rounded-full bg-sky-400" /> awaiting instructor review
        </div>
      </section>

      <section className="card p-4">
        <h2 className="mb-1 font-semibold text-slate-100">Common student event bugs</h2>
        <p className="mb-3 text-xs text-slate-500">From each student's latest submission per lab: static audit findings + runtime trace issues, ranked by students affected.</p>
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
                    <div className="h-full bg-uno-400" style={{ width: `${(b.students / maxBug) * 100}%` }} />
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-500" title={b.example}>
                    {b.example}
                  </div>
                </div>
                <div className="text-right text-xs text-slate-400">
                  {b.students} student{b.students === 1 ? '' : 's'} · {b.occurrences}×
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
        onClose={() => setReview(null)}
        onSaved={reload}
      />
    </div>
  );
}
