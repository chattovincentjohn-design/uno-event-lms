import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAsync } from '../../hooks/useAsync';
import { store } from '../../lib/store';
import type { ExpectedEvents, FirmwareId, Lesson, Module } from '../../types/db';
import { FIRMWARE_SPECS, runScenarioHeadless } from '../../lib/simulator/specs';
import { parseLine } from '../../lib/protocol';
import { validateSubmission } from '../../lib/traceValidator';
import { Modal } from '../../components/ui';
import { SEED } from '../../data/sketches';

const emptyExpected: ExpectedEvents = {
  requiredEvents: [{ event: 'BOOT' }],
  requiredTransitions: [],
  timing: [],
  staticRules: { forbidDelay: true, forbidInfiniteLoop: true, requireMillis: true, requireSerialJson: true },
  weights: { static: 40, trace: 60 },
  debounceMs: 50,
};

function testRubric(l: Lesson, expected: ExpectedEvents) {
  const spec = FIRMWARE_SPECS[l.simulator_firmware];
  const frames = (blocking: boolean) => runScenarioHeadless(spec, blocking).map(parseLine).flatMap((p) => (p.kind === 'frame' ? [p.frame] : []));
  const good = validateSubmission(l.event_driven_sketch, frames(false), expected);
  const bad = spec.createBlocking ? validateSubmission(l.blocking_reference_sketch, frames(true), expected) : null;
  return { good: good.score, goodFailed: good.trace.checks.filter((c) => !c.passed).map((c) => c.label), bad: bad?.score ?? null };
}

function LessonEditor({ lesson, modules, onClose, onSaved }: { lesson: Lesson; modules: Module[]; onClose: () => void; onSaved: () => void }) {
  const [l, setL] = useState<Lesson>(lesson);
  const [json, setJson] = useState(JSON.stringify(lesson.expected_events_json, null, 2));
  const [err, setErr] = useState<string | null>(null);
  const [test, setTest] = useState<ReturnType<typeof testRubric> | null>(null);
  const [sketchTab, setSketchTab] = useState<'blocking_reference_sketch' | 'event_driven_sketch' | 'starter_sketch'>('starter_sketch');
  const parseExpected = (): ExpectedEvents | null => {
    try {
      const v = JSON.parse(json) as ExpectedEvents;
      if (!Array.isArray(v.requiredEvents) || !Array.isArray(v.requiredTransitions) || !Array.isArray(v.timing) || !v.staticRules || !v.weights) throw new Error('needs requiredEvents[], requiredTransitions[], timing[], staticRules{}, weights{}');
      setErr(null);
      return v;
    } catch (e) {
      setErr(`expected_events_json: ${(e as Error).message}`);
      return null;
    }
  };
  const save = async () => {
    const ex = parseExpected();
    if (!ex) return;
    try {
      await store.upsertLesson({ ...l, expected_events_json: ex });
      onSaved();
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const set = <K extends keyof Lesson>(k: K, v: Lesson[K]) => setL({ ...l, [k]: v });

  return (
    <Modal open onClose={onClose} title={l.id ? `Edit: ${lesson.title}` : 'New lesson'} wide>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-3">
          <div>
            <label className="label">Title</label>
            <input className="input" value={l.title} onChange={(e) => set('title', e.target.value)} />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className="label">Module</label>
              <select className="input" value={l.module_id} onChange={(e) => set('module_id', e.target.value)}>
                {modules.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Order</label>
              <input className="input" type="number" value={l.order_index} onChange={(e) => set('order_index', Number(e.target.value))} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label">Simulator firmware</label>
              <select className="input" value={l.simulator_firmware} onChange={(e) => set('simulator_firmware', e.target.value as FirmwareId)}>
                {Object.values(FIRMWARE_SPECS).map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Kit project refs</label>
              <input className="input" value={l.kit_project_refs.join(', ')} onChange={(e) => set('kit_project_refs', e.target.value.split(',').map((s) => s.trim()).filter(Boolean))} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" checked={l.solution_visible} onChange={(e) => set('solution_visible', e.target.checked)} className="accent-uno-400" /> Release the event-driven reference sketch to students
          </label>
          <div>
            <label className="label">Objectives (one per line)</label>
            <textarea className="input h-28" value={l.objectives.join('\n')} onChange={(e) => set('objectives', e.target.value.split('\n').filter((x) => x.trim()))} />
          </div>
          <div>
            <label className="label">Uno pinout notes (Markdown)</label>
            <textarea className="input h-28 font-mono text-xs" value={l.uno_pinout_notes} onChange={(e) => set('uno_pinout_notes', e.target.value)} />
          </div>
          <div>
            <label className="label">Concept notes (Markdown)</label>
            <textarea className="input h-28 font-mono text-xs" value={l.concept_notes} onChange={(e) => set('concept_notes', e.target.value)} />
          </div>
        </div>
        <div className="space-y-3">
          <div>
            <div className="mb-1 flex gap-1">
              {(['blocking_reference_sketch', 'event_driven_sketch', 'starter_sketch'] as const).map((k) => (
                <button key={k} className={`chip cursor-pointer ${sketchTab === k ? 'bg-uno-500/25 text-uno-300' : 'bg-slate-800 text-slate-400'}`} onClick={() => setSketchTab(k)}>
                  {k.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
            <textarea className="input h-64 font-mono text-[11.5px]" spellCheck={false} value={l[sketchTab]} onChange={(e) => set(sketchTab, e.target.value)} />
          </div>
          <div>
            <label className="label">Expected events rubric (expected_events_json)</label>
            <textarea className="input h-64 font-mono text-[11.5px]" spellCheck={false} value={json} onChange={(e) => setJson(e.target.value)} onBlur={parseExpected} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              className="btn-ghost"
              onClick={() => {
                const ex = parseExpected();
                if (ex) setTest(testRubric(l, ex));
              }}
              title="Run the lab's simulator scenario with the reference firmware and the blocking kit firmware, then grade both"
            >
              🧪 Test rubric against reference
            </button>
            {test && (
              <span className="text-xs text-slate-300">
                reference refactor: <b className={test.good >= 90 ? 'text-emerald-300' : 'text-rose-300'}>{test.good}</b>
                {test.bad !== null && (
                  <>
                    {' '}
                    · blocking kit sketch: <b className="text-amber-300">{test.bad}</b>
                  </>
                )}
                {test.goodFailed.length > 0 && <span className="block text-rose-300">reference fails: {test.goodFailed.join('; ')}</span>}
              </span>
            )}
          </div>
        </div>
      </div>
      {err && <div className="mt-3 rounded bg-rose-950/60 p-2 text-sm text-rose-200">{err}</div>}
      <div className="mt-4 flex justify-end gap-2 border-t border-slate-800 pt-3">
        <button className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="btn-primary" onClick={save}>
          Save lesson
        </button>
      </div>
    </Modal>
  );
}

function ModuleEditor({ mod, onClose, onSaved }: { mod: Module; onClose: () => void; onSaved: () => void }) {
  const [m, setM] = useState(mod);
  return (
    <Modal open onClose={onClose} title={m.id ? 'Edit module' : 'New module'}>
      <div className="space-y-3">
        <div>
          <label className="label">Title</label>
          <input className="input" value={m.title} onChange={(e) => setM({ ...m, title: e.target.value })} />
        </div>
        <div>
          <label className="label">Description</label>
          <textarea className="input h-24" value={m.description} onChange={(e) => setM({ ...m, description: e.target.value })} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="label">Order</label>
            <input className="input" type="number" value={m.order_index} onChange={(e) => setM({ ...m, order_index: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label">Topic tag</label>
            <input className="input" value={m.topic_tag} onChange={(e) => setM({ ...m, topic_tag: e.target.value })} />
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={!m.title.trim()} onClick={() => store.upsertModule(m).then(onSaved).then(onClose)}>
            Save module
          </button>
        </div>
      </div>
    </Modal>
  );
}

export default function CurriculumManager() {
  const [data, , reload] = useAsync(async () => {
    const [modules, lessons] = await Promise.all([store.listModules(), store.listLessons()]);
    return { modules, lessons };
  }, []);
  const [editLesson, setEditLesson] = useState<Lesson | null>(null);
  const [editModule, setEditModule] = useState<Module | null>(null);
  const [syncing, setSyncing] = useState(false);
  if (!data) return <div className="text-slate-400">Loading…</div>;

  const newLesson = (module_id: string): Lesson => {
    const template = data.lessons[0];
    return {
      id: '',
      module_id,
      title: 'New lab',
      kit_project_refs: [],
      objectives: [],
      uno_pinout_notes: '',
      concept_notes: '',
      blocking_reference_sketch: template?.blocking_reference_sketch ?? '',
      event_driven_sketch: template?.event_driven_sketch ?? '',
      starter_sketch: template?.starter_sketch ?? '',
      expected_events_json: emptyExpected,
      simulator_firmware: 'lab1a_serial',
      solution_visible: false,
      order_index: data.lessons.filter((l) => l.module_id === module_id).length + 1,
    };
  };

  const seededIds = new Set(SEED.lessons.map((l) => l.id));
  const missingSeed = SEED.lessons.filter((l) => !data.lessons.some((x) => x.id === l.id)).length;

  /** Upserts the bundled seed curriculum (modules + lessons built from /firmware) into the store.
   *  Keeps each existing lesson's "solution released" setting; never touches submissions. */
  const syncSeed = async () => {
    const msg = missingSeed
      ? `Load ${missingSeed} missing seed lesson(s) and refresh the 5 seed modules from the bundled firmware?`
      : 'Overwrite the 8 seed lessons (sketches, notes, rubrics) with the versions bundled in this app build? Lessons you created yourself and all submissions are kept.';
    if (!confirm(msg)) return;
    setSyncing(true);
    try {
      for (const m of SEED.modules) await store.upsertModule(m);
      for (const l of SEED.lessons) {
        const existing = data.lessons.find((x) => x.id === l.id);
        await store.upsertLesson({ ...l, solution_visible: existing?.solution_visible ?? l.solution_visible });
      }
      reload();
    } catch (e) {
      alert(`Sync failed: ${(e as Error).message}`);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-4">
      {missingSeed > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
          {missingSeed} of the {seededIds.size} seed lessons are not in the database yet.{' '}
          <button className="btn-primary ml-2 px-2 py-1 text-xs" disabled={syncing} onClick={syncSeed}>
            {syncing ? 'Loading…' : 'Load seed curriculum'}
          </button>
        </div>
      )}
      <div className="flex items-center gap-2">
        <h1 className="mr-auto text-2xl font-semibold text-slate-100">Curriculum</h1>
        <button className="btn-ghost" disabled={syncing} onClick={syncSeed} title="Re-sync the 5 modules / 8 labs from the firmware bundled in this build">
          {syncing ? 'Syncing…' : '⟳ Sync seed curriculum'}
        </button>
        <button className="btn-primary" onClick={() => setEditModule({ id: '', title: '', description: '', order_index: data.modules.length + 1, topic_tag: '' })}>
          + Module
        </button>
      </div>
      {data.modules.map((m) => (
        <section key={m.id} className="card p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="chip bg-uno-500/20 text-uno-300">#{m.order_index}</span>
            <h2 className="font-semibold text-slate-100">{m.title}</h2>
            <span className="chip bg-slate-800 text-slate-400">{m.topic_tag}</span>
            <div className="ml-auto flex gap-2">
              <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setEditModule(m)}>
                Edit
              </button>
              <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setEditLesson(newLesson(m.id))}>
                + Lesson
              </button>
              <button className="btn-danger px-2 py-1 text-xs" onClick={() => confirm(`Delete module "${m.title}", its lessons and their submissions?`) && store.deleteModule(m.id).then(reload)}>
                Delete
              </button>
            </div>
          </div>
          <div className="space-y-2">
            {data.lessons
              .filter((l) => l.module_id === m.id)
              .map((l) => (
                <div key={l.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2">
                  <span className="text-sm text-slate-200">{l.title}</span>
                  <span className="chip bg-slate-800 font-mono text-slate-400">{l.simulator_firmware}</span>
                  <span className="chip bg-slate-800 text-slate-400">{l.expected_events_json.requiredEvents.length} required events</span>
                  <label className="ml-auto flex items-center gap-1 text-xs text-slate-400">
                    <input type="checkbox" checked={l.solution_visible} onChange={(e) => store.upsertLesson({ ...l, solution_visible: e.target.checked }).then(reload)} className="accent-uno-400" /> solution released
                  </label>
                  <Link className="btn-ghost px-2 py-1 text-xs" to={`/lesson/${l.id}`}>
                    Open
                  </Link>
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setEditLesson(l)}>
                    Edit
                  </button>
                  <button className="btn-danger px-2 py-1 text-xs" onClick={() => confirm(`Delete "${l.title}" and its submissions?`) && store.deleteLesson(l.id).then(reload)}>
                    Delete
                  </button>
                </div>
              ))}
          </div>
        </section>
      ))}
      {editLesson && <LessonEditor lesson={editLesson} modules={data.modules} onClose={() => setEditLesson(null)} onSaved={reload} />}
      {editModule && <ModuleEditor mod={editModule} onClose={() => setEditModule(null)} onSaved={reload} />}
    </div>
  );
}
