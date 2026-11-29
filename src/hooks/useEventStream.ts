import { useCallback, useEffect, useRef, useState } from 'react';
import type { EventFrame, EventSource, NewEventLog } from '../types/db';
import { parseLine, type ParsedLine } from '../lib/protocol';
import { store } from '../lib/store';

export interface StreamLine {
  id: number;
  dir: 'rx' | 'tx' | 'sys';
  text: string;
  parsed: ParsedLine;
  hostTime: number;
}

const MAX_LINES = 800;
const MAX_TRACE = 6000;
const TELEMETRY_FLUSH_MS = 1000;
const TELEMETRY_MAX_PER_FLUSH = 40;

/**
 * One stream of lines from either the Web Serial bridge or the simulator.
 * Lines are queued in a ref and flushed to React once per animation frame, so a 115200-baud
 * burst does not trigger hundreds of renders. Valid frames are also (a) appended to the
 * recorded trace and (b) batched into event_logs for the instructor's live telemetry monitor.
 */
export function useEventStream(opts: { lessonId: string; studentId: string | null; source: EventSource }) {
  const [lines, setLines] = useState<StreamLine[]>([]);
  const [trace, setTrace] = useState<EventFrame[]>([]);
  const [recording, setRecording] = useState(true);
  const [telemetryOn, setTelemetryOn] = useState(true);
  const queue = useRef<StreamLine[]>([]);
  const traceQueue = useRef<EventFrame[]>([]);
  const telemetry = useRef<NewEventLog[]>([]);
  const raf = useRef<number | null>(null);
  const nextId = useRef(1);
  const recordingRef = useRef(recording);
  recordingRef.current = recording;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const telemetryRef = useRef(telemetryOn);
  telemetryRef.current = telemetryOn;

  const flush = useCallback(() => {
    raf.current = null;
    const q = queue.current;
    queue.current = [];
    if (q.length) setLines((prev) => (prev.length + q.length > MAX_LINES ? [...prev, ...q].slice(-MAX_LINES) : [...prev, ...q]));
    const t = traceQueue.current;
    traceQueue.current = [];
    if (t.length) setTrace((prev) => [...prev, ...t].slice(-MAX_TRACE));
  }, []);

  const schedule = useCallback(() => {
    if (raf.current === null) raf.current = requestAnimationFrame(flush);
  }, [flush]);

  const push = useCallback(
    (text: string, dir: StreamLine['dir'] = 'rx') => {
      const parsed = dir === 'rx' ? parseLine(text) : ({ kind: 'raw', text, raw: text } as ParsedLine);
      queue.current.push({ id: nextId.current++, dir, text, parsed, hostTime: performance.now() });
      if (dir === 'rx' && parsed.kind === 'frame') {
        if (recordingRef.current) traceQueue.current.push(parsed.frame);
        const o = optsRef.current;
        if (o.studentId && telemetryRef.current)
          telemetry.current.push({
            student_id: o.studentId,
            lesson_id: o.lessonId,
            source: o.source,
            event_name: parsed.frame.event,
            payload_json: parsed.frame,
            occurred_at: new Date().toISOString(),
          });
      }
      schedule();
    },
    [schedule],
  );

  // Telemetry uploader: newest frames win when the Uno is chattier than the rate limit.
  useEffect(() => {
    const t = setInterval(() => {
      if (!telemetry.current.length) return;
      const batch = telemetry.current.slice(-TELEMETRY_MAX_PER_FLUSH);
      telemetry.current = [];
      store.insertEventLogs(batch).catch((e) => console.warn('telemetry upload failed', e));
    }, TELEMETRY_FLUSH_MS);
    return () => clearInterval(t);
  }, []);

  useEffect(() => () => {
    if (raf.current !== null) cancelAnimationFrame(raf.current);
  }, []);

  const clear = useCallback(() => {
    queue.current = [];
    traceQueue.current = [];
    setLines([]);
    setTrace([]);
  }, []);
  const clearTrace = useCallback(() => setTrace([]), []);

  return { lines, trace, setTrace, recording, setRecording, telemetryOn, setTelemetryOn, push, clear, clearTrace };
}
