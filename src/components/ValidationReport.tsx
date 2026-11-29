import type { StaticAudit, TraceReport } from '../types/db';
import { ScoreRing } from './ui';

export default function ValidationReport({ audit, trace, score, onJumpLine }: { audit: StaticAudit; trace: TraceReport; score: number; onJumpLine?: (line: number) => void }) {
  const errs = audit.findings.filter((f) => f.severity === 'error').length;
  const warns = audit.findings.filter((f) => f.severity === 'warning').length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-6">
        <ScoreRing score={score} label="Auto score" size={86} />
        <ScoreRing score={audit.score} label="Static audit" />
        <ScoreRing score={trace.score} label="Event trace" />
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-slate-400">
          <span>Errors: <b className="text-rose-300">{errs}</b></span>
          <span>Warnings: <b className="text-amber-300">{warns}</b></span>
          <span>delay() calls: <b className="text-slate-200">{audit.stats.delayCalls}</b></span>
          <span>millis()/micros(): <b className="text-slate-200">{audit.stats.millisCalls}</b></span>
          <span>ISRs: <b className="text-slate-200">{audit.isrs.join(', ') || '—'}</b></span>
          <span>volatile: <b className="text-slate-200">{audit.volatileVars.join(', ') || '—'}</b></span>
          <span>Frames: <b className="text-slate-200">{trace.stats.frames}</b></span>
          <span>Trace length: <b className="text-slate-200">{(trace.stats.durationMs / 1000).toFixed(1)} s</b></span>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <h4 className="mb-2 text-sm font-semibold text-slate-200">Static sketch audit</h4>
          {audit.findings.length === 0 ? (
            <div className="rounded-md bg-emerald-500/10 p-3 text-sm text-emerald-300">No anti-patterns found. 🎉</div>
          ) : (
            <ul className="space-y-1.5">
              {audit.findings.map((f, i) => (
                <li key={i} className={`rounded-md border-l-2 bg-slate-950/50 p-2 text-xs ${f.severity === 'error' ? 'border-rose-500' : f.severity === 'warning' ? 'border-amber-400' : 'border-sky-400'}`}>
                  <div className="flex items-center gap-2">
                    <span className={`chip ${f.severity === 'error' ? 'bg-rose-500/20 text-rose-300' : f.severity === 'warning' ? 'bg-amber-500/20 text-amber-300' : 'bg-sky-500/20 text-sky-300'}`}>{f.rule}</span>
                    {f.line > 0 && (
                      <button className="font-mono text-slate-400 underline decoration-dotted hover:text-slate-200" onClick={() => onJumpLine?.(f.line)}>
                        line {f.line}
                      </button>
                    )}
                  </div>
                  <div className="mt-1 text-slate-300">{f.message}</div>
                  {f.snippet && f.line > 0 && <code className="mt-1 block truncate font-mono text-[11px] text-slate-500">{f.snippet}</code>}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h4 className="mb-2 text-sm font-semibold text-slate-200">Event-trace rubric</h4>
          <ul className="space-y-1">
            {trace.checks.map((c) => (
              <li key={c.id} className="flex items-start gap-2 text-xs">
                <span className={c.passed ? 'text-emerald-400' : 'text-rose-400'}>{c.passed ? '✔' : '✘'}</span>
                <span className="flex-1">
                  <span className="text-slate-200">{c.label}</span> <span className="text-slate-500">· {c.detail}</span>
                </span>
                <span className="text-slate-600">w{c.weight}</span>
              </li>
            ))}
          </ul>
          {trace.issues.length > 0 && (
            <>
              <h4 className="mb-1 mt-3 text-sm font-semibold text-slate-200">Flagged runtime issues</h4>
              <ul className="space-y-1">
                {trace.issues.slice(0, 12).map((iss, i) => (
                  <li key={i} className="rounded bg-amber-500/10 px-2 py-1 text-xs text-amber-200">
                    <b>{iss.kind}</b>
                    {iss.ms ? ` @${iss.ms} ms` : ''}: {iss.message}
                  </li>
                ))}
                {trace.issues.length > 12 && <li className="text-xs text-slate-500">…and {trace.issues.length - 12} more</li>}
              </ul>
            </>
          )}
          {trace.stats.transitions.length > 0 && (
            <div className="mt-3 text-xs text-slate-500">
              Transitions observed: <span className="font-mono text-slate-400">{[...new Set(trace.stats.transitions)].join('  ')}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
