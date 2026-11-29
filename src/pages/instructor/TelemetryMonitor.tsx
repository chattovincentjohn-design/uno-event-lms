import { useEffect, useMemo, useRef, useState } from 'react';
import { useAsync } from '../../hooks/useAsync';
import { store } from '../../lib/store';
import { pinLabel } from '../../lib/protocol';
import type { EventLog } from '../../types/db';
import { Empty, relTime } from '../../components/ui';

interface StudentLive {
  student_id: string;
  lesson_id: string;
  source: string;
  last: EventLog;
  state: string | null;
  count: number;
  recent: number[];
  errors: number;
  diag: number;
}

const ONLINE_MS = 15000;

export default function TelemetryMonitor() {
  const [meta] = useAsync(async () => {
    const [profiles, lessons, groups] = await Promise.all([store.listProfiles(), store.listLessons(), store.listGroups()]);
    return { profiles, lessons, groups };
  }, []);
  const [logs, setLogs] = useState<EventLog[]>([]);
  const [paused, setPaused] = useState(false);
  const [lessonFilter, setLessonFilter] = useState('ALL');
  const [, force] = useState(0);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    store.listRecentEventLogs(300).then(setLogs).catch(() => undefined);
    const unsub = store.subscribeEventLogs((rows) => {
      if (!pausedRef.current) setLogs((prev) => [...prev, ...rows].slice(-1500));
    });
    const t = setInterval(() => force((x) => x + 1), 2000);
    return () => {
      unsub();
      clearInterval(t);
    };
  }, []);

  const live = useMemo(() => {
    const m = new Map<string, StudentLive>();
    for (const l of logs) {
      if (lessonFilter !== 'ALL' && l.lesson_id !== lessonFilter) continue;
      const k = l.student_id;
      const cur = m.get(k) ?? { student_id: k, lesson_id: l.lesson_id, source: l.source, last: l, state: null, count: 0, recent: [], errors: 0, diag: 0 };
      cur.last = l;
      cur.lesson_id = l.lesson_id;
      cur.source = l.source;
      cur.count++;
      cur.recent.push(Date.parse(l.occurred_at));
      if (l.event_name === 'STATE_CHANGED') cur.state = String(l.payload_json.state);
      if (l.event_name === 'ERROR') cur.errors++;
      if (l.event_name.startsWith('SIM_')) cur.diag++;
      m.set(k, cur);
    }
    return [...m.values()].sort((a, b) => b.last.occurred_at.localeCompare(a.last.occurred_at));
  }, [logs, lessonFilter]);

  if (!meta) return <div className="text-slate-400">Loading…</div>;
  const name = new Map(meta.profiles.map((p) => [p.id, p]));
  const lt = new Map(meta.lessons.map((l) => [l.id, l.title]));
  const gname = new Map(meta.groups.map((g) => [g.id, g.name]));
  const groupOf = (studentId: string) => {
    const gid = name.get(studentId)?.group_id;
    return gid ? (gname.get(gid) ?? '') : 'no group';
  };
  const now = Date.now();
  const feed = logs.filter((l) => lessonFilter === 'ALL' || l.lesson_id === lessonFilter).slice(-60).reverse();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-2xl font-semibold text-slate-100">Live classroom telemetry</h1>
        <span className="flex items-center gap-1.5 text-sm text-emerald-300">
          <span className={`h-2 w-2 rounded-full ${paused ? 'bg-slate-500' : 'animate-pulse bg-emerald-400'}`} />
          {store.mode === 'local' ? 'BroadcastChannel (other tabs)' : 'Supabase Realtime'}
        </span>
        <select className="input w-auto" value={lessonFilter} onChange={(e) => setLessonFilter(e.target.value)} aria-label="Lesson filter">
          <option value="ALL">All labs</option>
          {meta.lessons.map((l) => (
            <option key={l.id} value={l.id}>
              {l.title}
            </option>
          ))}
        </select>
        <button className="btn-ghost" onClick={() => setPaused(!paused)}>
          {paused ? '▶ Resume' : '❚❚ Pause'}
        </button>
      </div>
      {live.length === 0 ? (
        <Empty>
          No telemetry yet. Ask students to open a lab's <b>Lab Workbench</b> (simulator or Web Serial).{' '}
          {store.mode === 'local' && 'In local demo mode, open another browser tab, sign in as a student and run the simulator.'}
        </Empty>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {live.map((s) => {
            const online = now - Date.parse(s.last.occurred_at) < ONLINE_MS;
            const rate = s.recent.filter((t) => now - t < 60000).length;
            return (
              <div key={s.student_id} className={`card p-3 ${online ? 'border-emerald-700/50' : ''}`}>
                <div className="flex items-center gap-2">
                  <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                  <span className="font-medium text-slate-100">{name.get(s.student_id)?.full_name ?? 'Unknown'}</span>
                  <span className="truncate text-xs text-slate-500">{groupOf(s.student_id)}</span>
                  <span className={`chip ml-auto ${s.source === 'web_serial' ? 'bg-sky-500/15 text-sky-300' : 'bg-violet-500/15 text-violet-300'}`}>{s.source === 'web_serial' ? 'Real Uno' : 'Simulator'}</span>
                </div>
                <div className="mt-1 truncate text-xs text-slate-400">{lt.get(s.lesson_id)}</div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded bg-slate-950/60 py-1">
                    <div className="text-[10px] text-slate-500">STATE</div>
                    <div className="truncate font-mono text-xs text-fuchsia-300">{s.state ?? '—'}</div>
                  </div>
                  <div className="rounded bg-slate-950/60 py-1">
                    <div className="text-[10px] text-slate-500">EVENTS/MIN</div>
                    <div className="font-mono text-xs text-slate-200">{rate}</div>
                  </div>
                  <div className="rounded bg-slate-950/60 py-1">
                    <div className="text-[10px] text-slate-500">FLAGS</div>
                    <div className={`font-mono text-xs ${s.errors + s.diag ? 'text-amber-300' : 'text-slate-500'}`}>{s.errors + s.diag}</div>
                  </div>
                </div>
                <div className="mt-2 truncate font-mono text-[11px] text-slate-400">
                  last: <span className="text-uno-300">{s.last.event_name}</span> {String(s.last.payload_json.state ?? '')} · {relTime(s.last.occurred_at)}
                </div>
                {s.diag > 0 && <div className="mt-1 text-[11px] text-amber-300">⚠ blocking symptoms observed ({s.diag} SIM diagnostics)</div>}
              </div>
            );
          })}
        </div>
      )}
      <div className="card p-3">
        <div className="mb-2 text-sm font-semibold text-slate-200">Event feed</div>
        <div className="scroll-thin max-h-96 overflow-auto font-mono text-[11.5px]">
          {feed.map((l) => (
            <div key={l.id} className="flex gap-3 border-t border-slate-800/50 py-0.5">
              <span className="w-20 shrink-0 text-slate-500">{new Date(l.occurred_at).toLocaleTimeString()}</span>
              <span className="w-36 shrink-0 truncate text-slate-300" title={groupOf(l.student_id)}>{name.get(l.student_id)?.full_name}</span>
              <span className="w-40 shrink-0 truncate text-slate-500">{groupOf(l.student_id)}</span>
              <span className="w-8 shrink-0 text-sky-400">{pinLabel(l.payload_json.pin)}</span>
              <span className={l.event_name.startsWith('SIM_') ? 'text-amber-300' : l.event_name === 'STATE_CHANGED' ? 'text-fuchsia-300' : 'text-uno-300'}>{l.event_name}</span>
              <span className="truncate text-slate-400">
                {l.payload_json.from ? `${l.payload_json.from} → ` : ''}
                {String(l.payload_json.state ?? '')} {l.payload_json.value !== undefined ? `=${l.payload_json.value}` : ''} @{l.payload_json.ms}ms
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
