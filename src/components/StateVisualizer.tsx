import { useMemo } from 'react';
import type { EventFrame, ExpectedEvents } from '../types/db';
import { pinLabel } from '../lib/protocol';

/** Maps an event name to the handler that a student's sketch should run for it. */
function handlerFor(event: string) {
  const name = event.toLowerCase().replace(/(^|_)(\w)/g, (_m, _u, c: string) => c.toUpperCase());
  return `on${name}()`;
}

export default function StateVisualizer({ frames, expected }: { frames: EventFrame[]; expected: ExpectedEvents }) {
  const real = useMemo(() => frames.filter((f) => !f.event.startsWith('SIM_')), [frames]);
  const transitions = useMemo(() => real.filter((f) => f.event === 'STATE_CHANGED'), [real]);
  const current = transitions.length ? String(transitions[transitions.length - 1].state) : null;
  const last = transitions[transitions.length - 1];

  const { states, edges } = useMemo(() => {
    const s: string[] = [];
    const add = (x: string) => !s.includes(x) && x !== '?' && s.push(x);
    expected.requiredTransitions.forEach((t) => (add(t.from), add(t.to)));
    const counts = new Map<string, number>();
    for (const t of transitions) {
      add(String(t.from ?? '?'));
      add(String(t.state));
      const k = `${t.from}->${t.state}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    expected.requiredTransitions.forEach((t) => !counts.has(`${t.from}->${t.to}`) && counts.set(`${t.from}->${t.to}`, 0));
    return { states: s, edges: [...counts.entries()].map(([k, n]) => ({ from: k.split('->')[0], to: k.split('->')[1], n })) };
  }, [transitions, expected]);

  const W = 460;
  const H = 260;
  const R = Math.min(W, H) / 2 - 42;
  const pos = new Map(states.map((s, i) => [s, { x: W / 2 + R * Math.cos((2 * Math.PI * i) / states.length - Math.PI / 2), y: H / 2 + R * Math.sin((2 * Math.PI * i) / states.length - Math.PI / 2) }]));
  const recent = real.slice(-14).reverse();

  return (
    <div className="grid gap-3 xl:grid-cols-[1fr_1fr]">
      <div className="card p-3">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-sm font-semibold text-slate-200">FSM state graph</span>
          <span className="text-xs text-slate-400">
            current: <span className="font-mono text-fuchsia-300">{current ?? '—'}</span>
          </span>
        </div>
        {states.length === 0 ? (
          <div className="grid h-48 place-items-center text-sm text-slate-500">No STATE_CHANGED frames yet (this lab may be stateless).</div>
        ) : (
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="State transition graph">
            <defs>
              <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M0 0 L10 5 L0 10 z" fill="#64748b" />
              </marker>
              <marker id="arrowHot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M0 0 L10 5 L0 10 z" fill="#e879f9" />
              </marker>
            </defs>
            {edges.map((e, i) => {
              const a = pos.get(e.from);
              const b = pos.get(e.to);
              if (!a || !b) return null;
              const hot = last && String(last.from) === e.from && String(last.state) === e.to;
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const len = Math.hypot(dx, dy) || 1;
              const nx = -dy / len;
              const ny = dx / len;
              const sx = a.x + (dx / len) * 30 + nx * 6;
              const sy = a.y + (dy / len) * 30 + ny * 6;
              const ex = b.x - (dx / len) * 32 + nx * 6;
              const ey = b.y - (dy / len) * 32 + ny * 6;
              const mx = (sx + ex) / 2 + nx * 16;
              const my = (sy + ey) / 2 + ny * 16;
              return (
                <g key={i}>
                  <path d={`M${sx} ${sy} Q${mx} ${my} ${ex} ${ey}`} fill="none" stroke={hot ? '#e879f9' : e.n ? '#64748b' : '#334155'} strokeDasharray={e.n ? undefined : '4 4'} strokeWidth={hot ? 2.5 : 1.5} markerEnd={`url(#${hot ? 'arrowHot' : 'arrow'})`} />
                  <text x={mx} y={my} fontSize={10} fill={e.n ? '#94a3b8' : '#f87171'} textAnchor="middle">
                    {e.n ? `×${e.n}` : 'missing'}
                  </text>
                </g>
              );
            })}
            {states.map((s) => {
              const p = pos.get(s)!;
              const active = s === current;
              return (
                <g key={s}>
                  <circle cx={p.x} cy={p.y} r={28} fill={active ? '#701a75' : '#0f172a'} stroke={active ? '#e879f9' : '#475569'} strokeWidth={active ? 3 : 1.5} />
                  <text x={p.x} y={p.y} fontSize={s.length > 9 ? 8 : 10} fill="#e2e8f0" textAnchor="middle" dominantBaseline="central" fontFamily="monospace">
                    {s}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
      <div className="card flex flex-col p-3">
        <div className="mb-2 text-sm font-semibold text-slate-200">Event → Handler → State</div>
        <div className="scroll-thin max-h-64 flex-1 overflow-auto font-mono text-[11.5px]">
          <table className="w-full">
            <thead className="sticky top-0 bg-slate-900 text-left text-slate-500">
              <tr>
                <th className="py-1 pr-2 font-normal">ms</th>
                <th className="pr-2 font-normal">event</th>
                <th className="pr-2 font-normal">handler</th>
                <th className="font-normal">state</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((f, i) => (
                <tr key={i} className={`border-t border-slate-800/60 ${f.event === 'STATE_CHANGED' ? 'bg-fuchsia-500/10' : ''}`}>
                  <td className="py-0.5 pr-2 text-slate-500">{f.ms}</td>
                  <td className="pr-2 text-uno-300">
                    {f.event} <span className="text-sky-400">{pinLabel(f.pin) !== '—' ? pinLabel(f.pin) : ''}</span>
                  </td>
                  <td className="pr-2 text-amber-200">{f.event === 'STATE_CHANGED' ? 'enterState()' : handlerFor(f.event)}</td>
                  <td className="text-slate-300">{f.event === 'STATE_CHANGED' ? `${f.from} → ${f.state}` : String(f.state ?? '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!recent.length && <div className="py-6 text-center text-slate-500">Waiting for frames…</div>}
        </div>
      </div>
    </div>
  );
}
