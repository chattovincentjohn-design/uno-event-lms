import { useEffect, type ReactNode } from 'react';
import type { SubmissionStatus } from '../types/db';

export function scoreColor(s: number) {
  return s >= 85 ? 'text-emerald-300 bg-emerald-500/15' : s >= 65 ? 'text-amber-300 bg-amber-500/15' : 'text-rose-300 bg-rose-500/15';
}

export function ScoreBadge({ score, title }: { score: number | null | undefined; title?: string }) {
  if (score === null || score === undefined) return <span className="chip bg-slate-800 text-slate-500">—</span>;
  return (
    <span className={`chip tabular-nums ${scoreColor(score)}`} title={title}>
      {score}
    </span>
  );
}

export function StatusPill({ status }: { status: SubmissionStatus }) {
  const map: Record<SubmissionStatus, string> = {
    submitted: 'bg-sky-500/15 text-sky-300',
    auto_graded: 'bg-violet-500/15 text-violet-300',
    graded: 'bg-emerald-500/15 text-emerald-300',
    returned: 'bg-amber-500/15 text-amber-300',
  };
  const label: Record<SubmissionStatus, string> = { submitted: 'Submitted', auto_graded: 'Auto-graded', graded: 'Graded', returned: 'Returned for revision' };
  return <span className={`chip ${map[status]}`}>{label[status]}</span>;
}

export function ScoreRing({ score, label, size = 74 }: { score: number; label: string; size?: number }) {
  const r = size / 2 - 6;
  const c = 2 * Math.PI * r;
  const color = score >= 85 ? '#34d399' : score >= 65 ? '#fbbf24' : '#fb7185';
  return (
    <div className="flex flex-col items-center gap-1">
      <svg width={size} height={size} className="-rotate-90" role="img" aria-label={`${label} ${score}`}>
        <circle cx={size / 2} cy={size / 2} r={r} stroke="#1e293b" strokeWidth={7} fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={7} fill="none" strokeDasharray={c} strokeDashoffset={c * (1 - score / 100)} strokeLinecap="round" />
        <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" transform={`rotate(90 ${size / 2} ${size / 2})`} className="fill-slate-100 text-lg font-semibold">
          {score}
        </text>
      </svg>
      <span className="text-xs text-slate-400">{label}</span>
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4" onMouseDown={onClose}>
      <div className={`card my-6 w-full ${wide ? 'max-w-6xl' : 'max-w-2xl'} bg-slate-900`} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <h2 className="font-semibold text-slate-100">{title}</h2>
          <button className="btn-ghost px-2" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

/** Tiny Markdown subset: headings, bullets, numbered lists, tables, **bold**, `code`. */
export function Markdown({ text }: { text: string }) {
  const inline = (s: string) =>
    s.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith('`') ? (
        <code key={i} className="rounded bg-slate-800 px-1 py-0.5 font-mono text-[0.85em] text-uno-300">
          {part.slice(1, -1)}
        </code>
      ) : part.startsWith('**') ? (
        <strong key={i} className="text-slate-100">
          {part.slice(2, -2)}
        </strong>
      ) : (
        part
      ),
    );
  const out: ReactNode[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (ln.startsWith('```')) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++]);
      out.push(
        <pre key={i} className="scroll-thin my-2 overflow-x-auto rounded-lg bg-[#0b1220] p-3 font-mono text-[12px] leading-5 text-slate-300">
          {code.join('\n')}
        </pre>,
      );
      continue;
    }
    if (ln.startsWith('## ')) {
      out.push(<h3 key={i} className="mt-5 mb-1 text-lg font-semibold text-slate-100">{inline(ln.slice(3))}</h3>);
      continue;
    }
    if (ln.startsWith('# ')) {
      out.push(<h2 key={i} className="mb-2 text-2xl font-semibold text-slate-100">{inline(ln.slice(2))}</h2>);
      continue;
    }
    if (ln.startsWith('> ')) {
      out.push(<div key={i} className="rounded-md border-l-2 border-amber-400 bg-amber-500/10 px-3 py-1.5 text-amber-100">{inline(ln.slice(2))}</div>);
      continue;
    }
    if (ln.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        if (!/^\|[\s-|]+\|$/.test(lines[i])) rows.push(lines[i].split('|').slice(1, -1).map((c) => c.trim()));
        i++;
      }
      i--;
      out.push(
        <div key={i} className="my-2 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>{rows[0].map((c, k) => <th key={k} className="border-b border-slate-700 px-2 py-1 text-slate-300">{inline(c)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.slice(1).map((r, j) => (
                <tr key={j}>{r.map((c, k) => <td key={k} className="border-b border-slate-800 px-2 py-1 text-slate-400">{inline(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (ln.startsWith('### ')) out.push(<h4 key={i} className="mt-3 mb-1 font-semibold text-slate-100">{inline(ln.slice(4))}</h4>);
    else if (/^\s*- /.test(ln)) out.push(<div key={i} className={`flex gap-2 ${ln.startsWith('  ') ? 'pl-5' : ''}`}><span className="text-uno-400">•</span><span>{inline(ln.replace(/^\s*- /, ''))}</span></div>);
    else if (/^\d+\. /.test(ln)) out.push(<div key={i} className="flex gap-2"><span className="text-uno-400">{ln.match(/^\d+/)![0]}.</span><span>{inline(ln.replace(/^\d+\. /, ''))}</span></div>);
    else if (!ln.trim()) out.push(<div key={i} className="h-2" />);
    else out.push(<p key={i}>{inline(ln)}</p>);
  }
  return <div className="space-y-1 text-sm leading-relaxed text-slate-300">{out}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-slate-700 p-6 text-center text-sm text-slate-500">{children}</div>;
}

export function relTime(iso: string) {
  const d = (Date.now() - Date.parse(iso)) / 1000;
  if (d < 60) return `${Math.max(0, Math.round(d))}s ago`;
  if (d < 3600) return `${Math.round(d / 60)}m ago`;
  if (d < 86400) return `${Math.round(d / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}
