import { useMemo, useState } from 'react';
import type { EventFrame } from '../types/db';

const PALETTE = ['#2bbfc4', '#e879f9', '#fbbf24', '#60a5fa', '#34d399', '#fb7185', '#a78bfa', '#f97316', '#94a3b8'];

/** Swim-lane plot of millis() timestamps per event + inter-event interval stats for one event. */
export default function TimingPlot({ frames }: { frames: EventFrame[] }) {
  const [windowMs, setWindowMs] = useState(15000);
  const [focus, setFocus] = useState<string | null>(null);
  const data = useMemo(() => {
    if (!frames.length) return null;
    const end = frames[frames.length - 1].ms;
    const start = Math.max(0, end - windowMs);
    const vis = frames.filter((f) => f.ms >= start);
    const names = [...new Set(frames.map((f) => f.event))].slice(0, 12);
    return { start, end: Math.max(end, start + 1), vis, names };
  }, [frames, windowMs]);

  const stats = useMemo(() => {
    const ev = focus ?? data?.names.find((n) => n !== 'BOOT');
    if (!ev) return null;
    const ts = frames.filter((f) => f.event === ev).map((f) => f.ms);
    const gaps = ts.slice(1).map((t, i) => t - ts[i]);
    if (!gaps.length) return { ev, gaps, min: 0, max: 0, avg: 0, jitter: 0 };
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const jitter = Math.sqrt(gaps.reduce((a, g) => a + (g - avg) ** 2, 0) / gaps.length);
    return { ev, gaps, min: Math.min(...gaps), max: Math.max(...gaps), avg, jitter };
  }, [frames, focus, data]);

  if (!data) return <div className="card grid h-40 place-items-center text-sm text-slate-500">millis() timeline appears when frames arrive.</div>;
  const W = 900;
  const lane = 20;
  const left = 150;
  const H = data.names.length * lane + 26;
  const x = (ms: number) => left + ((ms - data.start) / (data.end - data.start)) * (W - left - 10);
  const ticks = 6;

  return (
    <div className="card p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-slate-200">millis() timeline</span>
        <select className="input ml-auto w-auto py-0.5 text-xs" value={windowMs} onChange={(e) => setWindowMs(Number(e.target.value))} aria-label="Time window">
          {[5000, 15000, 30000, 60000].map((w) => (
            <option key={w} value={w}>
              last {w / 1000} s
            </option>
          ))}
        </select>
      </div>
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[640px]" role="img" aria-label="Event timeline">
          {Array.from({ length: ticks + 1 }, (_, i) => {
            const ms = data.start + ((data.end - data.start) * i) / ticks;
            return (
              <g key={i}>
                <line x1={x(ms)} x2={x(ms)} y1={0} y2={H - 18} stroke="#1e293b" />
                <text x={x(ms)} y={H - 4} fontSize={10} fill="#64748b" textAnchor="middle">
                  {Math.round(ms)}
                </text>
              </g>
            );
          })}
          {data.names.map((n, i) => (
            <g key={n} onClick={() => setFocus(n)} className="cursor-pointer">
              <rect x={0} y={i * lane} width={W} height={lane} fill={n === stats?.ev ? '#0f766e22' : i % 2 ? '#0f172a55' : 'transparent'} />
              <text x={6} y={i * lane + 14} fontSize={10.5} fill={n.startsWith('SIM_') ? '#fbbf24' : '#cbd5e1'} fontFamily="monospace">
                {n.length > 22 ? n.slice(0, 21) + '…' : n}
              </text>
            </g>
          ))}
          {data.vis.map((f, i) => {
            const li = data.names.indexOf(f.event);
            if (li < 0) return null;
            return <circle key={i} cx={x(f.ms)} cy={li * lane + lane / 2} r={f.event === 'STATE_CHANGED' ? 4.5 : 3.2} fill={f.event.startsWith('SIM_') ? '#fbbf24' : PALETTE[li % PALETTE.length]} opacity={0.9}><title>{`${f.event} @ ${f.ms} ms ${f.state ?? ''}`}</title></circle>;
          })}
        </svg>
      </div>
      {stats && (
        <div className="mt-2 flex flex-wrap gap-4 rounded-md bg-slate-950/60 px-3 py-2 font-mono text-xs text-slate-300">
          <span>
            Δt for <span className="text-uno-300">{stats.ev}</span> (click a lane):
          </span>
          {stats.gaps.length ? (
            <>
              <span>n={stats.gaps.length}</span>
              <span>min={stats.min} ms</span>
              <span>avg={stats.avg.toFixed(1)} ms</span>
              <span>max={stats.max} ms</span>
              <span>jitter σ={stats.jitter.toFixed(1)} ms</span>
            </>
          ) : (
            <span className="text-slate-500">needs ≥ 2 occurrences</span>
          )}
        </div>
      )}
    </div>
  );
}
