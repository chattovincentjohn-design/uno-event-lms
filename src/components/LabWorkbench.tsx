import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EventFrame, EventSource, Lesson, Profile } from '../types/db';
import { useEventStream } from '../hooks/useEventStream';
import { useSimulator } from '../hooks/useSimulator';
import { FIRMWARE_SPECS, type FirmwareSpec } from '../lib/simulator/specs';
import { auditSketch } from '../lib/staticAudit';
import { validateSubmission, type FullValidation } from '../lib/traceValidator';
import { downloadText } from '../lib/csv';
import { store } from '../lib/store';
import { canSubmit, type Team } from '../lib/team';
import KitBoard from './KitBoard';
import SerialMonitor from './SerialMonitor';
import StateVisualizer from './StateVisualizer';
import TimingPlot from './TimingPlot';
import ValidationReport from './ValidationReport';
import WebSerialPanel, { type SerialHandle } from './WebSerialPanel';

interface SimHandle {
  send: (l: string) => void;
}

function SimulatorPane({ spec, onLine, onSys, onHandle, onScenarioStart }: { spec: FirmwareSpec; onLine: (l: string) => void; onSys: (l: string) => void; onHandle: (h: SimHandle) => void; onScenarioStart: () => void }) {
  const sim = useSimulator(spec, onLine);
  useEffect(() => {
    onHandle({ send: sim.send });
  }, [sim.send, onHandle]);
  return (
    <div className="card space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-slate-200">Kit Simulator: {spec.title}</span>
        <button
          className="btn-primary ml-auto"
          onClick={() => {
            onScenarioStart();
            sim.reset();
            onSys(`[sim] running scripted test scenario (${(spec.scenarioDurationMs / 1000).toFixed(0)} s of virtual time)`);
            sim.runScenario();
          }}
          title="Reset the Uno, clear the trace and replay the lab's scripted inputs"
        >
          ▶ Run test scenario
        </button>
      </div>
      <p className="text-xs text-slate-500">
        The simulator runs this lab's <b>reference event-driven firmware</b> (or the original <b>blocking kit sketch</b>) on a virtual ATmega328P with a 1 ms clock and real
        INT0/INT1 edge semantics. Your own sketch runs on the real Uno via Web Serial.
      </p>
      {sim.scenarioNote && <div className="rounded-md bg-uno-500/10 px-3 py-1.5 text-xs text-uno-300">Scenario: {sim.scenarioNote}</div>}
      <KitBoard spec={spec} sim={sim} />
    </div>
  );
}

export default function LabWorkbench({ lesson, profile, team, onSubmitted }: { lesson: Lesson; profile: Profile; team?: Team | null; onSubmitted: () => void }) {
  const spec = FIRMWARE_SPECS[lesson.simulator_firmware];
  const isStudent = profile.role === 'student';
  const [source, setSource] = useState<EventSource>('simulator');
  const stream = useEventStream({ lessonId: lesson.id, studentId: isStudent ? profile.id : null, source });
  const simHandle = useRef<SimHandle | null>(null);
  const [serial, setSerial] = useState<SerialHandle | null>(null);
  const draftKey = `uno-lms:draft:${profile.id}:${lesson.id}`;
  const [sketch, setSketch] = useState<string>(() => {
    try {
      return localStorage.getItem(draftKey) ?? lesson.starter_sketch;
    } catch {
      return lesson.starter_sketch;
    }
  });
  const [result, setResult] = useState<FullValidation | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(draftKey, sketch);
      } catch {
        /* storage full: draft just isn't persisted */
      }
    }, 400);
    return () => clearTimeout(t);
  }, [sketch, draftKey]);

  const liveAudit = useMemo(() => auditSketch(sketch, lesson.expected_events_json.staticRules), [sketch, lesson]);

  const onSimHandle = useCallback((h: SimHandle) => (simHandle.current = h), []);
  const onSerialHandle = useCallback((h: SerialHandle) => setSerial(h), []);
  const send = (line: string) => {
    stream.push(line, 'tx');
    if (source === 'simulator') simHandle.current?.send(line);
    else serial?.send(line).catch((e) => stream.push(`[serial] write failed: ${(e as Error).message}`, 'sys'));
  };
  const canSend = source === 'simulator' || !!serial?.connected;

  const switchSource = (s: EventSource) => {
    setSource(s);
    stream.clear();
    setResult(null);
  };

  const validate = (frames: EventFrame[] = stream.trace) => {
    const v = validateSubmission(sketch, frames, lesson.expected_events_json);
    setResult(v);
    return v;
  };

  const submit = async () => {
    const v = validate();
    if (!stream.trace.length && !confirm('Your event trace is empty. Submit the sketch anyway?')) return;
    setSubmitting(true);
    try {
      await store.createSubmission({
        lesson_id: lesson.id,
        student_id: profile.id,
        group_id: team?.group?.id ?? null,
        sketch_code: sketch,
        event_trace_json: stream.trace,
        static_audit_json: v.audit,
        trace_report_json: v.trace,
        validation_score: v.score,
        status: 'auto_graded',
        submitted_at: new Date().toISOString(),
      });
      setNotice(`Submitted ✔ for ${team?.group?.name ?? 'your group'} · auto score ${v.score}. Your whole group can see it, and your instructor can now review it.`);
      onSubmitted();
    } catch (e) {
      setNotice(`Submit failed: ${(e as Error).message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const jumpTo = (line: number) => {
    const ta = editor.current;
    if (!ta) return;
    const lines = sketch.split('\n');
    const start = lines.slice(0, line - 1).reduce((a, l) => a + l.length + 1, 0);
    ta.focus();
    ta.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
    ta.scrollTop = Math.max(0, (line - 5) * 18);
  };

  const errs = liveAudit.findings.filter((f) => f.severity === 'error').length;
  const warns = liveAudit.findings.filter((f) => f.severity === 'warning').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-slate-700 p-0.5">
          {(['simulator', 'web_serial'] as EventSource[]).map((s) => (
            <button key={s} className={`rounded-md px-3 py-1 text-sm ${source === s ? 'bg-uno-500 text-white' : 'text-slate-300 hover:bg-slate-800'}`} onClick={() => switchSource(s)}>
              {s === 'simulator' ? '🧪 Kit Simulator' : '🔌 Web Serial (real Uno)'}
            </button>
          ))}
        </div>
        <label className="ml-2 flex items-center gap-1.5 text-sm text-slate-300">
          <input type="checkbox" checked={stream.recording} onChange={(e) => stream.setRecording(e.target.checked)} className="accent-rose-400" />
          <span className={stream.recording ? 'text-rose-300' : ''}>● Record trace</span>
        </label>
        <span className="chip bg-slate-800 text-slate-300">{stream.trace.length} frames recorded</span>
        <button className="btn-ghost px-2 py-1 text-xs" onClick={stream.clearTrace}>
          Clear trace
        </button>
        <button className="btn-ghost px-2 py-1 text-xs" onClick={() => downloadText(`trace_${lesson.simulator_firmware}.json`, JSON.stringify(stream.trace, null, 1), 'application/json')} disabled={!stream.trace.length}>
          ⬇ trace.json
        </button>
        {isStudent && (
          <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-400" title="Stream your events to the instructor's live telemetry monitor">
            <input type="checkbox" checked={stream.telemetryOn} onChange={(e) => stream.setTelemetryOn(e.target.checked)} className="accent-uno-400" /> Share live telemetry with instructor
          </label>
        )}
      </div>

      <div className="grid gap-4 2xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        {source === 'simulator' ? (
          <SimulatorPane key={lesson.id} spec={spec} onLine={stream.push} onSys={(l) => stream.push(l, 'sys')} onHandle={onSimHandle} onScenarioStart={() => (stream.clear(), setResult(null))} />
        ) : (
          <WebSerialPanel onLine={stream.push} onSys={(l) => stream.push(l, 'sys')} onHandle={onSerialHandle} />
        )}
        <div className="h-[34rem]">
          <SerialMonitor lines={stream.lines} onSend={send} quickCommands={spec.quickCommands} canSend={canSend} onClear={stream.clear} />
        </div>
      </div>

      <StateVisualizer frames={stream.trace.length ? stream.trace : (stream.lines.flatMap((l) => (l.parsed.kind === 'frame' ? [l.parsed.frame] : [])) as EventFrame[])} expected={lesson.expected_events_json} />
      <TimingPlot frames={stream.trace} />

      <div className="card space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-slate-200">Your sketch (.ino)</span>
          <span className={`chip ${errs ? 'bg-rose-500/15 text-rose-300' : 'bg-emerald-500/15 text-emerald-300'}`}>
            live audit: {errs} errors · {warns} warnings
          </span>
          <div className="ml-auto flex flex-wrap gap-2">
            <button className="btn-ghost" onClick={() => confirm('Replace your sketch with the starter template?') && setSketch(lesson.starter_sketch)}>
              Load starter
            </button>
            <button className="btn-ghost" onClick={() => fileInput.current?.click()}>
              ⬆ Upload .ino
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".ino,.cpp,.h,.txt"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setSketch(await f.text());
                e.target.value = '';
              }}
            />
            <button className="btn-ghost" onClick={() => downloadText(`${lesson.simulator_firmware}.ino`, sketch, 'text/plain')}>
              ⬇ Download
            </button>
          </div>
        </div>
        <textarea
          ref={editor}
          value={sketch}
          onChange={(e) => setSketch(e.target.value)}
          spellCheck={false}
          className="scroll-thin h-80 w-full resize-y rounded-lg border border-slate-700 bg-[#0b1220] p-3 font-mono text-[12.5px] leading-[18px] text-slate-200 focus:border-uno-400 focus:outline-none"
          aria-label="Sketch source code"
          onKeyDown={(e) => {
            if (e.key === 'Tab') {
              e.preventDefault();
              const t = e.currentTarget;
              const s = t.selectionStart;
              setSketch(sketch.slice(0, s) + '  ' + sketch.slice(t.selectionEnd));
              requestAnimationFrame(() => t.setSelectionRange(s + 2, s + 2));
            }
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-ghost" onClick={() => validate()}>
            ✓ Validate sketch + trace
          </button>
          {isStudent && (
            <button
              className="btn-primary"
              onClick={submit}
              disabled={submitting || !team || !canSubmit(team)}
              title={
                !team?.group
                  ? 'You must be in a lab group to submit'
                  : !canSubmit(team)
                    ? `Only your representative (${team.representative?.display_name}) can submit for the group`
                    : `Submits for ${team.group.name}`
              }
            >
              {submitting
                ? 'Submitting…'
                : !team?.group
                  ? 'Submit (join a group first)'
                  : !canSubmit(team)
                    ? `Submit (representative only: ${team.representative?.display_name.split(',')[0]})`
                    : `Submit for ${team.group.name}`}
            </button>
          )}
          <span className="text-xs text-slate-500">
            Flash this sketch on your Uno, capture its trace over Web Serial (or use the simulator's reference firmware), then submit both.
          </span>
        </div>
        {notice && <div className="rounded-md bg-uno-500/10 p-2 text-sm text-uno-300">{notice}</div>}
        {result && <ValidationReport audit={result.audit} trace={result.trace} score={result.score} onJumpLine={jumpTo} />}
      </div>
    </div>
  );
}
