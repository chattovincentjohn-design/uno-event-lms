import type { EventFrame, ExpectedEvents, StaticAudit, TraceCheck, TraceIssue, TraceReport } from '../types/db';
import { pinLabel } from './protocol';
import { auditSketch } from './staticAudit';

/** Frames emitted by the simulator itself (diagnostics), never by the student's sketch. */
export const isSimDiagnostic = (f: EventFrame) => f.event.startsWith('SIM_');

function transitionsOf(frames: EventFrame[]) {
  return frames
    .filter((f) => f.event === 'STATE_CHANGED' && typeof f.state === 'string')
    .map((f) => ({ from: String(f.from ?? '?'), to: String(f.state), ms: f.ms }));
}

function fmtRange(min?: number, max?: number) {
  if (min !== undefined && max !== undefined) return `${min}–${max} ms`;
  if (max !== undefined) return `≤ ${max} ms`;
  return `≥ ${min} ms`;
}

export function validateTrace(allFrames: EventFrame[], expected: ExpectedEvents): TraceReport {
  const issues: TraceIssue[] = [];
  const checks: TraceCheck[] = [];
  const diag = allFrames.filter(isSimDiagnostic);
  // Only the last boot segment counts (a reset mid-trace restarts millis()).
  let frames = allFrames.filter((f) => !isSimDiagnostic(f));
  let lastBoot = -1;
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].ms < frames[i - 1].ms) {
      issues.push({ kind: 'NON_MONOTONIC_MS', ms: frames[i].ms, message: `millis() went backwards (${frames[i - 1].ms} → ${frames[i].ms}): board reset mid-trace. Only the last boot segment is graded.` });
      lastBoot = i;
    }
  }
  if (lastBoot > 0) frames = frames.slice(lastBoot);

  for (const f of allFrames) {
    if (typeof f.event !== 'string' || typeof f.ms !== 'number')
      issues.push({ kind: 'MALFORMED_FRAME', ms: Number(f.ms) || 0, message: 'Frame missing "event" or "ms".' });
  }
  for (const d of diag) {
    if (d.event === 'SIM_INPUT_DURING_DELAY')
      issues.push({ kind: 'SIM_INPUT_DURING_DELAY', ms: d.ms, message: `Input on ${pinLabel(d.pin)} changed while the sketch was stuck in delay() (${d.value ?? '?'} ms into the block). A polled input would be missed.` });
    if (d.event === 'SIM_RX_LATENCY')
      issues.push({ kind: 'SERIAL_LATENCY', ms: d.ms, message: `A serial command waited ${d.value} ms in the 64-byte RX buffer before loop() read it.` });
  }

  const durationMs = frames.length ? frames[frames.length - 1].ms - frames[0].ms : 0;
  const transitions = transitionsOf(frames);
  const distinctEvents = [...new Set(frames.map((f) => f.event))];
  const distinctStates = [...new Set(transitions.flatMap((t) => [t.from, t.to]).filter((s) => s !== '?'))];

  checks.push({
    id: 'non_empty',
    label: 'Trace contains event frames',
    weight: 1,
    passed: frames.length >= 3,
    detail: `${frames.length} frames over ${(durationMs / 1000).toFixed(1)} s`,
  });

  // Required events
  for (const rule of expected.requiredEvents) {
    const min = rule.minCount ?? 1;
    const matching = frames.filter(
      (f) => f.event === rule.event && (rule.pin === undefined || f.pin === rule.pin) && (rule.state === undefined || f.state === rule.state),
    );
    const where = [rule.pin !== undefined ? `pin ${pinLabel(rule.pin)}` : '', rule.state ? `state ${rule.state}` : ''].filter(Boolean).join(', ');
    checks.push({
      id: `event:${rule.event}:${rule.pin ?? ''}:${rule.state ?? ''}`,
      label: `${rule.event}${where ? ` (${where})` : ''} × ≥${min}`,
      weight: 2,
      passed: matching.length >= min,
      detail: `found ${matching.length}${rule.description ? ` — ${rule.description}` : ''}`,
    });
  }

  // Required transitions
  for (const tr of expected.requiredTransitions) {
    const n = transitions.filter((t) => t.from === tr.from && t.to === tr.to).length;
    checks.push({ id: `transition:${tr.from}->${tr.to}`, label: `Transition ${tr.from} → ${tr.to}`, weight: 2, passed: n > 0, detail: n ? `observed ${n}×` : 'never observed' });
  }

  if (expected.minDistinctStates) {
    checks.push({
      id: 'distinct_states',
      label: `FSM visits ≥ ${expected.minDistinctStates} distinct states`,
      weight: 2,
      passed: distinctStates.length >= expected.minDistinctStates,
      detail: distinctStates.join(', ') || 'no STATE_CHANGED frames',
    });
  }
  if (expected.minDistinctEvents) {
    checks.push({
      id: 'distinct_events',
      label: `Telemetry uses ≥ ${expected.minDistinctEvents} distinct event names`,
      weight: 2,
      passed: distinctEvents.length >= expected.minDistinctEvents,
      detail: distinctEvents.join(', '),
    });
  }

  // Timing rules
  for (const rule of expected.timing) {
    if (rule.kind === 'state_duration') {
      const durations: number[] = [];
      for (let i = 0; i < transitions.length - 1; i++) {
        const enter = transitions[i];
        const leave = transitions[i + 1];
        if (enter.to === rule.state && leave.from === rule.state && (!rule.next || leave.to === rule.next)) durations.push(leave.ms - enter.ms);
      }
      const ok = durations.filter((d) => d >= rule.minMs && d <= rule.maxMs);
      const passed = durations.length > 0 && ok.length / durations.length >= 0.8;
      checks.push({ id: `timing:${rule.label}`, label: `${rule.label} (${fmtRange(rule.minMs, rule.maxMs)})`, weight: 3, passed, detail: durations.length ? `measured ${durations.map((d) => d + 'ms').join(', ')}` : 'state never completed' });
      durations.filter((d) => d < rule.minMs || d > rule.maxMs).forEach((d) =>
        issues.push({ kind: 'TIMING_DRIFT', ms: 0, message: `${rule.state} lasted ${d} ms (expected ${fmtRange(rule.minMs, rule.maxMs)}).` }),
      );
    } else if (rule.kind === 'event_period') {
      const ts = frames.filter((f) => f.event === rule.event && (rule.pin === undefined || f.pin === rule.pin)).map((f) => f.ms);
      const gaps = ts.slice(1).map((t, i) => t - ts[i]);
      const ok = gaps.filter((g) => g >= rule.minMs && g <= rule.maxMs);
      const passed = gaps.length > 0 && ok.length / gaps.length >= 0.8;
      const avg = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : 0;
      checks.push({ id: `timing:${rule.label}`, label: `${rule.label} (${fmtRange(rule.minMs, rule.maxMs)})`, weight: 3, passed, detail: gaps.length ? `${gaps.length} intervals, avg ${avg} ms, ${ok.length} in range` : 'need ≥ 2 events' });
    } else {
      let worst = -1;
      let count = 0;
      let failures = 0;
      frames.forEach((f, i) => {
        if (f.event !== rule.trigger) return;
        if (rule.triggerState !== undefined && f.state !== rule.triggerState) return;
        if (rule.triggerPin !== undefined && f.pin !== rule.triggerPin) return;
        const resp = frames
          .slice(i + 1)
          .find(
            (g) =>
              g.event === rule.response &&
              (rule.responseState === undefined || g.state === rule.responseState) &&
              (rule.responsePin === undefined || g.pin === rule.responsePin),
          );
        if (!resp) return;
        count++;
        const dt = resp.ms - f.ms;
        worst = Math.max(worst, dt);
        if (dt > rule.maxMs || (rule.minMs !== undefined && dt < rule.minMs)) {
          failures++;
          issues.push({
            kind: 'SLOW_RESPONSE',
            ms: f.ms,
            message:
              dt > rule.maxMs
                ? `${rule.response} came ${dt} ms after ${rule.trigger} (limit ${rule.maxMs} ms): something is blocking loop().`
                : `${rule.response} came only ${dt} ms after ${rule.trigger} (expected ≥ ${rule.minMs} ms).`,
          });
        }
      });
      checks.push({ id: `timing:${rule.label}`, label: `${rule.label} (${fmtRange(rule.minMs, rule.maxMs)})`, weight: 3, passed: count > 0 && failures === 0, detail: count ? `${count} responses, worst ${worst} ms` : `no ${rule.trigger} → ${rule.response} pair observed` });
    }
  }

  // Switch-bounce bursts: two accepted INPUT_EDGE events on the same pin within the debounce window
  const debounce = expected.debounceMs ?? 50;
  const lastEdge = new Map<number, number>();
  let bounceCount = 0;
  for (const f of frames) {
    if (!['INPUT_EDGE', 'PED_REQUEST', 'OBSTACLE_DETECTED', 'SOUND_TRIGGERED', 'COUNTER_CHANGED', 'BUTTON_PRESSED'].includes(f.event) || f.pin === undefined) continue;
    const prev = lastEdge.get(f.pin);
    if (prev !== undefined && f.ms - prev < debounce) {
      bounceCount++;
      issues.push({ kind: 'SWITCH_BOUNCE', ms: f.ms, message: `${f.event} on ${pinLabel(f.pin)} ${f.ms - prev} ms after the previous one: switch bounce is leaking through (add a ${debounce} ms guard).` });
    }
    lastEdge.set(f.pin, f.ms);
  }
  checks.push({ id: 'debounce', label: `No bounce bursts (< ${debounce} ms apart)`, weight: 2, passed: bounceCount === 0, detail: bounceCount ? `${bounceCount} burst edges` : 'clean edges' });

  for (const f of frames) {
    if (f.event === 'LOOP_STATS' && typeof f.value === 'number' && f.value < 1000)
      issues.push({ kind: 'LOOP_STARVATION', ms: f.ms, message: `loop() only ran ${f.value}×/s: a blocking call is starving the event loop.` });
  }
  const blockedDiag = issues.filter((i) => i.kind === 'SIM_INPUT_DURING_DELAY' || i.kind === 'SERIAL_LATENCY' || i.kind === 'LOOP_STARVATION').length;
  checks.push({ id: 'non_blocking', label: 'No blocking evidence (missed inputs / RX latency / starvation)', weight: 3, passed: blockedDiag === 0, detail: blockedDiag ? `${blockedDiag} blocking symptoms` : 'loop() stayed responsive' });

  const total = checks.reduce((s, c) => s + c.weight, 0);
  const got = checks.filter((c) => c.passed).reduce((s, c) => s + c.weight, 0);
  return {
    score: total ? Math.round((got / total) * 100) : 0,
    checks,
    issues,
    stats: { frames: frames.length, durationMs, distinctEvents, distinctStates, transitions: transitions.map((t) => `${t.from}→${t.to}`) },
  };
}

export interface FullValidation {
  audit: StaticAudit;
  trace: TraceReport;
  score: number;
}

export function validateSubmission(sketch: string, frames: EventFrame[], expected: ExpectedEvents): FullValidation {
  const audit = auditSketch(sketch, expected.staticRules);
  const trace = validateTrace(frames, expected);
  const w = expected.weights;
  const score = Math.round((audit.score * w.static + trace.score * w.trace) / (w.static + w.trace));
  return { audit, trace, score };
}
