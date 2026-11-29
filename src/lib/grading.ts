import type { Lesson, Profile, Submission } from '../types/db';
import { toCsv } from './csv';

export const finalScore = (s: Submission) => s.instructor_score ?? s.validation_score;

/** Best final score per (student, lesson). */
export function bestByStudentLesson(subs: Submission[]): Map<string, Submission> {
  const m = new Map<string, Submission>();
  for (const s of subs) {
    const k = `${s.student_id}:${s.lesson_id}`;
    const cur = m.get(k);
    if (!cur || finalScore(s) > finalScore(cur)) m.set(k, s);
  }
  return m;
}

export function gradesCsv(students: Profile[], lessons: Lesson[], subs: Submission[]): string {
  const best = bestByStudentLesson(subs);
  const header = ['Student', 'Section', ...lessons.map((l) => l.title), 'Completed', 'Average'];
  const rows = students.map((st) => {
    const scores = lessons.map((l) => best.get(`${st.id}:${l.id}`));
    const done = scores.filter(Boolean) as Submission[];
    const avg = done.length ? Math.round(done.reduce((a, s) => a + finalScore(s), 0) / lessons.length) : 0;
    return [st.full_name, st.section ?? '', ...scores.map((s) => (s ? finalScore(s) : '')), `${done.length}/${lessons.length}`, avg];
  });
  return toCsv([header, ...rows]);
}

export function submissionsCsv(students: Profile[], lessons: Lesson[], subs: Submission[]): string {
  const name = new Map(students.map((s) => [s.id, s]));
  const lt = new Map(lessons.map((l) => [l.id, l.title]));
  const header = ['Submitted At', 'Student', 'Section', 'Lesson', 'Status', 'Auto Score', 'Static Score', 'Trace Score', 'Instructor Score', 'Final Score', 'Errors', 'Warnings', 'Trace Frames', 'Feedback'];
  return toCsv([
    header,
    ...subs.map((s) => [
      s.submitted_at,
      name.get(s.student_id)?.full_name ?? s.student_id,
      name.get(s.student_id)?.section ?? '',
      lt.get(s.lesson_id) ?? s.lesson_id,
      s.status,
      s.validation_score,
      s.static_audit_json.score,
      s.trace_report_json.score,
      s.instructor_score ?? '',
      finalScore(s),
      s.static_audit_json.findings.filter((f) => f.severity === 'error').length,
      s.static_audit_json.findings.filter((f) => f.severity === 'warning').length,
      s.event_trace_json.length,
      s.instructor_feedback ?? '',
    ]),
  ]);
}

export interface BugStat {
  key: string;
  label: string;
  kind: 'static' | 'trace';
  occurrences: number;
  students: number;
  example: string;
}

/** Aggregates the most common static findings + trace issues across each student's latest submission per lesson. */
export function commonBugs(subs: Submission[]): BugStat[] {
  const latest = new Map<string, Submission>();
  for (const s of subs) {
    const k = `${s.student_id}:${s.lesson_id}`;
    const cur = latest.get(k);
    if (!cur || s.submitted_at > cur.submitted_at) latest.set(k, s);
  }
  const agg = new Map<string, BugStat & { studentSet: Set<string> }>();
  const bump = (key: string, label: string, kind: 'static' | 'trace', student: string, example: string) => {
    const cur = agg.get(key) ?? { key, label, kind, occurrences: 0, students: 0, example, studentSet: new Set<string>() };
    cur.occurrences++;
    cur.studentSet.add(student);
    agg.set(key, cur);
  };
  for (const s of latest.values()) {
    for (const f of s.static_audit_json.findings) if (f.severity !== 'info') bump(`static:${f.rule}`, f.rule, 'static', s.student_id, f.message);
    for (const i of s.trace_report_json.issues) bump(`trace:${i.kind}`, i.kind, 'trace', s.student_id, i.message);
  }
  return [...agg.values()]
    .map(({ studentSet, ...b }) => ({ ...b, students: studentSet.size }))
    .sort((a, b) => b.students - a.students || b.occurrences - a.occurrences);
}
