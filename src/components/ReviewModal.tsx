import { useEffect, useState } from 'react';
import type { Group, Lesson, Profile, Submission } from '../types/db';
import { store } from '../lib/store';
import { validateSubmission } from '../lib/traceValidator';
import { downloadText } from '../lib/csv';
import CodeView from './CodeView';
import StateVisualizer from './StateVisualizer';
import TimingPlot from './TimingPlot';
import ValidationReport from './ValidationReport';
import MemberAdjustments from './MemberAdjustments';
import { Modal, StatusPill, relTime } from './ui';

export default function ReviewModal({ sub, lesson, student, group, onClose, onSaved }: { sub: Submission | null; lesson?: Lesson; student?: Profile; group?: Group; onClose: () => void; onSaved: () => void }) {
  const [score, setScore] = useState<string>('');
  const [feedback, setFeedback] = useState('');
  const [tab, setTab] = useState<'report' | 'code' | 'trace'>('report');
  const [busy, setBusy] = useState(false);
  const [rerun, setRerun] = useState<ReturnType<typeof validateSubmission> | null>(null);
  useEffect(() => {
    setScore(sub?.instructor_score?.toString() ?? '');
    setFeedback(sub?.instructor_feedback ?? '');
    setRerun(null);
    setTab('report');
  }, [sub]);
  if (!sub) return null;

  const save = async (status: 'graded' | 'returned') => {
    setBusy(true);
    try {
      const n = score.trim() === '' ? null : Math.max(0, Math.min(100, Math.round(Number(score))));
      await store.gradeSubmission(sub.id, { instructor_score: Number.isNaN(n) ? null : n, instructor_feedback: feedback, status });
      onSaved();
      onClose();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const shown = rerun ?? { audit: sub.static_audit_json, trace: sub.trace_report_json, score: sub.validation_score };

  return (
    <Modal open onClose={onClose} title={`${group?.name ?? student?.full_name ?? 'Student'} · ${lesson?.title ?? 'Lesson'}`} wide>
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm text-slate-400">
        <StatusPill status={sub.status} />
        <span>{group?.section ?? student?.section}</span>
        <span>submitted by {student?.full_name ?? 'unknown'}</span>
        {group && <span className="chip bg-uno-500/15 text-uno-300">grade applies to every member of {group.name} unless adjusted below</span>}
        <span>submitted {relTime(sub.submitted_at)}</span>
        <span>{sub.event_trace_json.length} frames</span>
        <button className="btn-ghost ml-auto px-2 py-1 text-xs" onClick={() => downloadText(`${student?.full_name ?? 'student'}_${lesson?.simulator_firmware ?? 'lab'}.ino`, sub.sketch_code, 'text/plain')}>
          ⬇ .ino
        </button>
        {lesson && (
          <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setRerun(validateSubmission(sub.sketch_code, sub.event_trace_json, lesson.expected_events_json))} title="Re-grade with the lesson's current rubric">
            ↻ Re-run validator
          </button>
        )}
      </div>
      <div className="mb-3 flex gap-1 border-b border-slate-800">
        {(['report', 'code', 'trace'] as const).map((t) => (
          <button key={t} className={`tab ${tab === t ? 'tab-active' : ''}`} onClick={() => setTab(t)}>
            {t === 'report' ? 'Validation report' : t === 'code' ? 'Sketch' : 'Event trace'}
          </button>
        ))}
      </div>
      {rerun && <div className="mb-2 rounded bg-sky-500/10 p-2 text-xs text-sky-300">Showing a re-run against the current rubric (stored auto score: {sub.validation_score}).</div>}
      {tab === 'report' && <ValidationReport audit={shown.audit} trace={shown.trace} score={shown.score} />}
      {tab === 'code' && <CodeView code={sub.sketch_code} findings={shown.audit.findings} maxHeight="30rem" />}
      {tab === 'trace' && lesson && (
        <div className="space-y-3">
          <StateVisualizer frames={sub.event_trace_json} expected={lesson.expected_events_json} />
          <TimingPlot frames={sub.event_trace_json} />
        </div>
      )}
      <div className="mt-4 grid gap-3 border-t border-slate-800 pt-4 md:grid-cols-[10rem_1fr_auto]">
        <div>
          <label className="label">{group ? 'Group score' : 'Score override'}</label>
          <input className="input" type="number" min={0} max={100} placeholder={`auto ${sub.validation_score}`} value={score} onChange={(e) => setScore(e.target.value)} />
        </div>
        <div>
          <label className="label">{group ? 'Feedback to the group' : 'Feedback to student'}</label>
          <textarea className="input h-20" value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="e.g. Great FSM! Your ISR still calls Serial.print(); move it to loop()." />
        </div>
        <div className="flex flex-col justify-end gap-2">
          <button className="btn-primary" disabled={busy} onClick={() => save('graded')}>
            Save grade
          </button>
          <button className="btn-ghost" disabled={busy} onClick={() => save('returned')}>
            Return for revision
          </button>
        </div>
      </div>
      {group && <MemberAdjustments sub={sub} group={group} onChanged={onSaved} />}
    </Modal>
  );
}
