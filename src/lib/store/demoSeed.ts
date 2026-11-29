import type { Lesson, Profile, Submission } from '../../types/db';
import { parseLine } from '../protocol';
import { FIRMWARE_SPECS, runScenarioHeadless } from '../simulator/specs';
import { validateSubmission } from '../traceValidator';

export const DEMO_INSTRUCTOR_ID = '33333333-0000-4000-8000-000000000001';

export function demoProfiles(): Profile[] {
  const t = new Date(Date.now() - 30 * 86400000).toISOString();
  const students: [string, string][] = [
    ['Andrea Dela Cruz', 'BSIT 3A'],
    ['Miguel Santos', 'BSIT 3A'],
    ['Bea Villanueva', 'BSIT 3A'],
    ['Carlo Reyes', 'BSCS 3B'],
    ['Joanna Lim', 'BSCS 3B'],
    ['Paolo Garcia', 'BSCS 3B'],
  ];
  return [
    { id: DEMO_INSTRUCTOR_ID, full_name: 'Demo Instructor', role: 'instructor', section: null, created_at: t },
    ...students.map(([full_name, section], i) => ({
      id: `44444444-0000-4000-8000-00000000000${i + 1}`,
      full_name,
      role: 'student' as const,
      section,
      created_at: t,
    })),
  ];
}

type Variant = 'good' | 'buggy' | 'blocking';

/** Introduces two classic student bugs: a missing volatile and a "small" delay(). */
function buggyVersion(src: string): string {
  let out = src.replace(/volatile bool /, 'bool ');
  out = out.replace(/void loop\(\) \{\n/, 'void loop() {\n  delay(20);  // "just to slow it down a bit"\n');
  return out;
}

/** Deterministic demo submissions produced by actually running the simulator + validator. */
export function demoSubmissions(lessons: Lesson[], students: Profile[]): Submission[] {
  // matrix[studentIndex] = variant per lesson order (undefined = not submitted)
  const matrix: (Variant | undefined)[][] = [
    ['good', 'good', 'good', 'good', 'good', 'buggy', 'good', undefined],
    ['good', 'buggy', 'good', 'blocking', 'good', undefined, undefined, undefined],
    ['blocking', 'good', 'buggy', 'good', undefined, undefined, undefined, undefined],
    ['good', 'good', 'good', 'good', 'good', 'good', 'good', 'good'],
    ['buggy', 'blocking', 'good', undefined, undefined, undefined, undefined, undefined],
    ['good', 'good', undefined, undefined, undefined, undefined, undefined, undefined],
  ];
  const traceCache = new Map<string, ReturnType<typeof parseFrames>>();
  const parseFrames = (lines: string[]) => lines.map(parseLine).flatMap((p) => (p.kind === 'frame' ? [p.frame] : []));
  const ordered = [...lessons].sort((a, b) => a.module_id.localeCompare(b.module_id) || a.order_index - b.order_index);
  const subs: Submission[] = [];
  let n = 0;
  students.forEach((stu, si) => {
    ordered.forEach((lesson, li) => {
      const variant = matrix[si]?.[li];
      if (!variant) return;
      const spec = FIRMWARE_SPECS[lesson.simulator_firmware];
      const blocking = variant === 'blocking' && !!spec.createBlocking;
      const key = `${lesson.simulator_firmware}:${blocking}`;
      if (!traceCache.has(key)) traceCache.set(key, parseFrames(runScenarioHeadless(spec, blocking)));
      const frames = traceCache.get(key)!;
      const sketch = variant === 'good' ? lesson.event_driven_sketch : variant === 'buggy' ? buggyVersion(lesson.event_driven_sketch) : lesson.blocking_reference_sketch;
      const v = validateSubmission(sketch, frames, lesson.expected_events_json);
      const graded = (si + li) % 3 === 0;
      const submittedAt = new Date(Date.now() - (20 - li * 2) * 86400000 + si * 3600000).toISOString();
      subs.push({
        id: `55555555-0000-4000-8000-${String(++n).padStart(12, '0')}`,
        lesson_id: lesson.id,
        student_id: stu.id,
        sketch_code: sketch,
        event_trace_json: frames,
        static_audit_json: v.audit,
        trace_report_json: v.trace,
        validation_score: v.score,
        instructor_score: graded ? Math.min(100, v.score + (variant === 'good' ? 0 : 5)) : null,
        instructor_feedback: graded
          ? variant === 'good'
            ? 'Clean event loop and tidy handlers. Nice use of snprintf_P.'
            : variant === 'buggy'
              ? 'Your ISR flag is not volatile, and delay(20) still starves loop(). Fix both and resubmit.'
              : 'This is still the blocking kit structure. Replace every delay() with a millis() timer state.'
          : null,
        status: graded ? (variant === 'good' ? 'graded' : 'returned') : 'auto_graded',
        submitted_at: submittedAt,
        graded_at: graded ? new Date(Date.parse(submittedAt) + 86400000).toISOString() : null,
      });
    });
  });
  return subs;
}
