import { useMemo, useState } from 'react';
import type { Lesson } from '../types/db';
import { auditSketch } from '../lib/staticAudit';
import CodeView from './CodeView';
import { downloadText } from '../lib/csv';

type Pane = 'blocking' | 'event' | 'starter';

export default function CodeInspector({ lesson, canSeeSolution }: { lesson: Lesson; canSeeSolution: boolean }) {
  const options: { key: Pane; label: string; code: string }[] = [
    { key: 'blocking', label: 'Blocking kit sketch (original)', code: lesson.blocking_reference_sketch },
    { key: 'starter', label: 'Starter .ino template', code: lesson.starter_sketch },
    ...(canSeeSolution ? [{ key: 'event' as Pane, label: 'Event-driven refactor (reference)', code: lesson.event_driven_sketch }] : []),
  ];
  const [left, setLeft] = useState<Pane>('blocking');
  const [right, setRight] = useState<Pane>(canSeeSolution ? 'event' : 'starter');
  const [annotate, setAnnotate] = useState(true);
  const audits = useMemo(() => Object.fromEntries(options.map((o) => [o.key, auditSketch(o.code, lesson.expected_events_json.staticRules)])), [lesson, canSeeSolution]); // eslint-disable-line react-hooks/exhaustive-deps

  const pane = (which: Pane, set: (p: Pane) => void) => {
    const o = options.find((x) => x.key === which) ?? options[0];
    const a = audits[o.key];
    const errs = a.findings.filter((f) => f.severity === 'error').length;
    return (
      <CodeView
        code={o.code}
        findings={annotate ? a.findings : []}
        maxHeight="36rem"
        title={
          <>
            <select className="input w-auto py-0.5 text-xs" value={o.key} onChange={(e) => set(e.target.value as Pane)} aria-label="Choose sketch">
              {options.map((x) => (
                <option key={x.key} value={x.key}>
                  {x.label}
                </option>
              ))}
            </select>
            <span className="flex items-center gap-2">
              <span className={errs ? 'text-rose-300' : 'text-emerald-300'}>{errs ? `${errs} anti-pattern errors` : 'event-driven ✔'}</span>
              <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => downloadText(`${o.key}_${lesson.simulator_firmware}.ino`, o.code, 'text/plain')}>
                ⬇ .ino
              </button>
            </span>
          </>
        }
      />
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-sm text-slate-400">
        <span>Compare any two sketches side by side. Lines flagged by the static auditor are highlighted (hover for the rule).</span>
        <label className="ml-auto flex items-center gap-1.5">
          <input type="checkbox" checked={annotate} onChange={(e) => setAnnotate(e.target.checked)} className="accent-uno-400" /> Annotate anti-patterns
        </label>
      </div>
      {!canSeeSolution && (
        <div className="rounded-md border border-slate-700 bg-slate-900 p-2 text-xs text-slate-400">
          The instructor has not released the reference refactor for this lab yet. Compare the blocking kit sketch with your starter template.
        </div>
      )}
      <div className="grid gap-3 xl:grid-cols-2">
        {pane(left, setLeft)}
        {pane(right, setRight)}
      </div>
    </div>
  );
}
