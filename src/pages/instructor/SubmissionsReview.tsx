import { useEffect, useMemo, useState } from 'react';
import { useAsync } from '../../hooks/useAsync';
import { store } from '../../lib/store';
import { finalScore, submissionsCsv } from '../../lib/grading';
import { downloadText } from '../../lib/csv';
import type { Submission, SubmissionStatus } from '../../types/db';
import ReviewModal from '../../components/ReviewModal';
import { Empty, ScoreBadge, StatusPill, relTime } from '../../components/ui';

export default function SubmissionsReview() {
  const [data, , reload] = useAsync(async () => {
    const [profiles, lessons, subs, groups] = await Promise.all([store.listProfiles(), store.listLessons(), store.listSubmissions(), store.listGroups()]);
    return { profiles, lessons, subs, groups };
  }, []);
  useEffect(() => store.subscribeSubmissions(reload), [reload]);
  const [lesson, setLesson] = useState('ALL');
  const [status, setStatus] = useState<'ALL' | SubmissionStatus>('ALL');
  const [q, setQ] = useState('');
  const [review, setReview] = useState<Submission | null>(null);

  const rows = useMemo(() => {
    if (!data) return [];
    const p = new Map(data.profiles.map((x) => [x.id, x]));
    const gname = new Map(data.groups.map((g) => [g.id, g.name]));
    return data.subs.filter((s) => {
      const st = p.get(s.student_id);
      return (
        (lesson === 'ALL' || s.lesson_id === lesson) &&
        (status === 'ALL' || s.status === status) &&
        (!q || `${st?.full_name} ${st?.section} ${s.group_id ? (gname.get(s.group_id) ?? '') : ''}`.toLowerCase().includes(q.toLowerCase()))
      );
    });
  }, [data, lesson, status, q]);

  if (!data) return <div className="text-slate-400">Loading…</div>;
  const prof = new Map(data.profiles.map((x) => [x.id, x]));
  const lt = new Map(data.lessons.map((l) => [l.id, l]));
  const grp = new Map(data.groups.map((g) => [g.id, g]));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-2xl font-semibold text-slate-100">Submissions</h1>
        <input className="input w-48" placeholder="Search group / student / section" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input w-auto" value={lesson} onChange={(e) => setLesson(e.target.value)} aria-label="Lesson">
          <option value="ALL">All labs</option>
          {data.lessons.map((l) => (
            <option key={l.id} value={l.id}>
              {l.title}
            </option>
          ))}
        </select>
        <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status">
          <option value="ALL">Any status</option>
          <option value="auto_graded">Awaiting review</option>
          <option value="graded">Graded</option>
          <option value="returned">Returned</option>
        </select>
        <button className="btn-ghost" onClick={() => downloadText('submissions_filtered.csv', submissionsCsv(data.profiles, data.lessons, rows, data.groups))}>
          ⬇ CSV ({rows.length})
        </button>
      </div>
      {rows.length === 0 ? (
        <Empty>No submissions match.</Empty>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-400">
              <tr className="border-b border-slate-800">
                <th className="px-3 py-2">Group · submitted by</th>
                <th className="px-3">Lab</th>
                <th className="px-3">Submitted</th>
                <th className="px-3">Status</th>
                <th className="px-3 text-center">Static</th>
                <th className="px-3 text-center">Trace</th>
                <th className="px-3 text-center">Final</th>
                <th className="px-3">Top issue</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const top = s.static_audit_json.findings.find((f) => f.severity === 'error') ?? s.static_audit_json.findings[0];
                return (
                  <tr key={s.id} className="cursor-pointer border-t border-slate-800/70 hover:bg-slate-800/40" onClick={() => setReview(s)}>
                    <td className="px-3 py-2">
                      <div className="text-slate-200">{s.group_id ? (grp.get(s.group_id)?.name ?? '(deleted group)') : `${prof.get(s.student_id)?.full_name ?? '?'} (individual)`}</div>
                      <div className="text-[11px] text-slate-500">
                        {s.group_id ? `by ${prof.get(s.student_id)?.full_name ?? '?'} · ` : ''}
                        {prof.get(s.student_id)?.section}
                      </div>
                    </td>
                    <td className="px-3 text-slate-300">{lt.get(s.lesson_id)?.title.split(' · ')[0]}</td>
                    <td className="px-3 text-xs text-slate-400">{relTime(s.submitted_at)}</td>
                    <td className="px-3">
                      <StatusPill status={s.status} />
                    </td>
                    <td className="px-3 text-center">
                      <ScoreBadge score={s.static_audit_json.score} />
                    </td>
                    <td className="px-3 text-center">
                      <ScoreBadge score={s.trace_report_json.score} />
                    </td>
                    <td className="px-3 text-center">
                      <ScoreBadge score={finalScore(s)} />
                    </td>
                    <td className="max-w-xs truncate px-3 font-mono text-xs text-slate-400">{top ? `${top.rule}${top.line ? ` (L${top.line})` : ''}` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ReviewModal sub={review} lesson={review ? lt.get(review.lesson_id) : undefined} student={review ? prof.get(review.student_id) : undefined} group={review?.group_id ? grp.get(review.group_id) : undefined} onClose={() => setReview(null)} onSaved={reload} />
    </div>
  );
}
