import { useState } from 'react';
import type { MemberScore, Submission } from '../types/db';
import { finalScore } from '../lib/grading';
import CodeView from './CodeView';
import ValidationReport from './ValidationReport';
import { ScoreBadge, StatusPill, relTime } from './ui';

export default function SubmissionCard({ s, title, submittedBy, myScore }: { s: Submission; title?: string; submittedBy?: string; myScore?: MemberScore }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="card p-3">
      <div className="flex flex-wrap items-center gap-3">
        {title && <span className="font-medium text-slate-100">{title}</span>}
        <StatusPill status={s.status} />
        <span className="text-xs text-slate-500">
          {relTime(s.submitted_at)}
          {submittedBy ? ` · by ${submittedBy}` : ''}
        </span>
        <span className="text-xs text-slate-400">
          auto <ScoreBadge score={s.validation_score} /> {s.instructor_score !== null && <>· instructor <ScoreBadge score={s.instructor_score} /></>} · final <ScoreBadge score={finalScore(s)} />
        </span>
        <button className="btn-ghost ml-auto px-2 py-1 text-xs" onClick={() => setOpen(!open)}>
          {open ? 'Hide details' : 'Show report'}
        </button>
      </div>
      {myScore && (
        <div className="mt-2 rounded-md border-l-2 border-amber-400 bg-amber-500/10 p-2 text-sm text-slate-200">
          <span className="text-xs font-semibold uppercase text-amber-300">Your individual score · </span>
          <b>{myScore.score}</b> <span className="text-slate-400">(group grade {finalScore(s)})</span>
          {myScore.note && <span className="text-slate-300"> · {myScore.note}</span>}
        </div>
      )}
      {s.instructor_feedback && (
        <div className="mt-2 rounded-md border-l-2 border-uno-400 bg-uno-500/10 p-2 text-sm text-slate-200">
          <span className="text-xs font-semibold uppercase text-uno-300">Instructor feedback · </span>
          {s.instructor_feedback}
        </div>
      )}
      {open && (
        <div className="mt-3 space-y-3">
          <ValidationReport audit={s.static_audit_json} trace={s.trace_report_json} score={s.validation_score} />
          <CodeView code={s.sketch_code} findings={s.static_audit_json.findings} maxHeight="24rem" title={<span>Submitted sketch · {s.event_trace_json.length} trace frames</span>} />
        </div>
      )}
    </div>
  );
}
