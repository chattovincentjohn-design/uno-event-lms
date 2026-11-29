import { useEffect, useMemo, useRef, useState } from 'react';
import type { StreamLine } from '../hooks/useEventStream';
import { pinLabel } from '../lib/protocol';

export default function SerialMonitor({
  lines,
  onSend,
  quickCommands,
  canSend,
  onClear,
}: {
  lines: StreamLine[];
  onSend: (line: string) => void;
  quickCommands: { label: string; line: string }[];
  canSend: boolean;
  onClear: () => void;
}) {
  const [filter, setFilter] = useState('');
  const [raw, setRaw] = useState(false);
  const [follow, setFollow] = useState(true);
  const [input, setInput] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => {
    const f = filter.trim().toUpperCase();
    const out = f ? lines.filter((l) => l.text.toUpperCase().includes(f)) : lines;
    return out.slice(-400);
  }, [lines, filter]);
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown, follow]);

  const send = (l: string) => {
    if (!l.trim()) return;
    onSend(l.trim());
  };

  return (
    <div className="card flex h-full flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-3 py-2">
        <span className="text-sm font-semibold text-slate-200">Serial Monitor</span>
        <span className="text-xs text-slate-500">{lines.length} lines</span>
        <input className="input ml-auto w-40 py-1 text-xs" placeholder="Filter (e.g. STATE)" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter lines" />
        <label className="flex items-center gap-1 text-xs text-slate-400">
          <input type="checkbox" checked={raw} onChange={(e) => setRaw(e.target.checked)} className="accent-uno-400" /> raw
        </label>
        <label className="flex items-center gap-1 text-xs text-slate-400">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} className="accent-uno-400" /> autoscroll
        </label>
        <button className="btn-ghost px-2 py-0.5 text-xs" onClick={onClear}>
          Clear
        </button>
      </div>
      <div ref={box} className="scroll-thin min-h-[14rem] flex-1 overflow-auto bg-[#070d18] px-2 py-1 font-mono text-[12px] leading-[18px]">
        {shown.map((l) => {
          if (l.dir === 'tx') return <div key={l.id} className="text-cyan-300">→ {l.text}</div>;
          if (l.dir === 'sys') return <div key={l.id} className="text-slate-500">· {l.text}</div>;
          const p = l.parsed;
          if (p.kind === 'malformed') return <div key={l.id} className="text-rose-300" title={p.error}>⚠ {l.text} <span className="text-rose-500">({p.error})</span></div>;
          if (p.kind === 'raw') return <div key={l.id} className="text-slate-300">{l.text}</div>;
          const f = p.frame;
          if (raw) return <div key={l.id} className={f.event.startsWith('SIM_') ? 'text-amber-300' : 'text-slate-300'}>{l.text}</div>;
          const diag = f.event.startsWith('SIM_');
          const extras = Object.entries(f).filter(([k]) => !['event', 'ms', 'pin', 'state', 'from', 'value'].includes(k));
          return (
            <div key={l.id} className={`flex gap-2 whitespace-nowrap ${diag ? 'bg-amber-500/10 text-amber-200' : ''}`}>
              <span className="w-16 shrink-0 text-right text-slate-500">{f.ms}</span>
              <span className="w-8 shrink-0 text-sky-400">{pinLabel(f.pin)}</span>
              <span className={`font-semibold ${diag ? 'text-amber-300' : f.event === 'STATE_CHANGED' ? 'text-fuchsia-300' : f.event === 'ERROR' ? 'text-rose-300' : 'text-uno-300'}`}>{f.event}</span>
              {f.from !== undefined && <span className="text-slate-400">{String(f.from)} →</span>}
              {f.state !== undefined && <span className="text-slate-200">{String(f.state)}</span>}
              {f.value !== undefined && <span className="text-orange-300">={f.value}</span>}
              {extras.map(([k, v]) => (
                <span key={k} className="text-slate-400">
                  {k}:{String(v)}
                </span>
              ))}
            </div>
          );
        })}
      </div>
      <div className="border-t border-slate-800 p-2">
        <div className="mb-2 flex flex-wrap gap-1">
          {quickCommands.map((q) => (
            <button key={q.label} className="chip cursor-pointer bg-slate-800 text-slate-300 hover:bg-slate-700 disabled:opacity-40" disabled={!canSend} onClick={() => send(q.line)} title={q.line}>
              {q.label}
            </button>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
            setInput('');
          }}
        >
          <input className="input font-mono text-xs" placeholder={`A   or   {"cmd":"PING"}`} value={input} onChange={(e) => setInput(e.target.value)} disabled={!canSend} aria-label="Command to send" />
          <button className="btn-primary" disabled={!canSend}>
            Send ↵
          </button>
        </form>
      </div>
    </div>
  );
}
