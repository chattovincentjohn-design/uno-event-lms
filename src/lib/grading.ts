import type { Group, Lesson, MemberScore, Profile, Submission } from '../types/db';
import { toCsv } from './csv';

export const finalScore = (s: Submission) => s.instructor_score ?? s.validation_score;

/** Index of member overrides by `${submissionId}:${studentId}`. */
export const memberScoreIndex = (rows: MemberScore[]) => new Map(rows.map((m) => [`${m.submission_id}:${m.student_id}`, m]));

/** A student's score for a submission: their individual override if the instructor set one, else the group grade. */
export function scoreFor(s: Submission, studentId: string, overrides: Map<string, MemberScore>): number {
  return overrides.get(`${s.id}:${studentId}`)?.score ?? finalScore(s);
}

/** Who "owns" a submission for grading: its group, or the student for legacy individual work. */
export const ownerOf = (s: Pick<Submission, 'group_id' | 'student_id'>) => (s.group_id ? `g:${s.group_id}` : `u:${s.student_id}`);
/** The owner key a student's grades come from. */
export const ownerForStudent = (p: Pick<Profile, 'group_id' | 'id'>) => (p.group_id ? `g:${p.group_id}` : `u:${p.id}`);

/** Best final score per (owner, lesson). Key: `${owner}:${lessonId}`. */
export function bestByOwnerLesson(subs: Submission[]): Map<string, Submission> {
  const m = new Map<string, Submission>();
  for (const s of subs) {
    const k = `${ownerOf(s)}:${s.lesson_id}`;
    const cur = m.get(k);
    if (!cur || finalScore(s) > finalScore(cur)) m.set(k, s);
  }
  return m;
}

/** One row per student (class-record friendly); scores come from the student's group. */
export function gradesCsv(students: Profile[], lessons: Lesson[], subs: Submission[], groups: Group[], memberScores: MemberScore[] = []): string {
  const best = bestByOwnerLesson(subs);
  const overrides = memberScoreIndex(memberScores);
  const gname = new Map(groups.map((g) => [g.id, g.name]));
  const header = ['Student', 'Section', 'Group', ...lessons.map((l) => l.title), 'Completed', 'Average', 'Notes'];
  const rows = students.map((st) => {
    const owner = ownerForStudent(st);
    const scores = lessons.map((l) => best.get(`${owner}:${l.id}`));
    const done = scores.filter(Boolean) as Submission[];
    const avg = done.length ? Math.round(done.reduce((a, s) => a + scoreFor(s, st.id, overrides), 0) / lessons.length) : 0;
    const adjusted = done.filter((s) => overrides.has(`${s.id}:${st.id}`)).length;
    return [
      st.full_name,
      st.section ?? '',
      st.group_id ? (gname.get(st.group_id) ?? '') : '(no group)',
      ...scores.map((s) => (s ? scoreFor(s, st.id, overrides) : '')),
      `${done.length}/${lessons.length}`,
      avg,
      adjusted ? `${adjusted} individually adjusted` : '',
    ];
  });
  return toCsv([header, ...rows]);
}

export function submissionsCsv(profiles: Profile[], lessons: Lesson[], subs: Submission[], groups: Group[]): string {
  const person = new Map(profiles.map((s) => [s.id, s]));
  const lt = new Map(lessons.map((l) => [l.id, l.title]));
  const gname = new Map(groups.map((g) => [g.id, g.name]));
  const header = ['Submitted At', 'Group', 'Submitted By', 'Section', 'Lesson', 'Status', 'Auto Score', 'Static Score', 'Trace Score', 'Instructor Score', 'Final Score', 'Errors', 'Warnings', 'Trace Frames', 'Feedback'];
  return toCsv([
    header,
    ...subs.map((s) => [
      s.submitted_at,
      s.group_id ? (gname.get(s.group_id) ?? '(deleted group)') : '(individual)',
      person.get(s.student_id)?.full_name ?? s.student_id,
      person.get(s.student_id)?.section ?? '',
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
  /** number of groups (or ungrouped students) affected */
  teams: number;
  example: string;
}

/** Most common static findings + trace issues across each group's latest submission per lab. */
export function commonBugs(subs: Submission[]): BugStat[] {
  const latest = new Map<string, Submission>();
  for (const s of subs) {
    const k = `${ownerOf(s)}:${s.lesson_id}`;
    const cur = latest.get(k);
    if (!cur || s.submitted_at > cur.submitted_at) latest.set(k, s);
  }
  const agg = new Map<string, BugStat & { teamSet: Set<string> }>();
  const bump = (key: string, label: string, kind: 'static' | 'trace', team: string, example: string) => {
    const cur = agg.get(key) ?? { key, label, kind, occurrences: 0, teams: 0, example, teamSet: new Set<string>() };
    cur.occurrences++;
    cur.teamSet.add(team);
    agg.set(key, cur);
  };
  for (const s of latest.values()) {
    for (const f of s.static_audit_json.findings) if (f.severity !== 'info') bump(`static:${f.rule}`, f.rule, 'static', ownerOf(s), f.message);
    for (const i of s.trace_report_json.issues) bump(`trace:${i.kind}`, i.kind, 'trace', ownerOf(s), i.message);
  }
  return [...agg.values()]
    .map(({ teamSet, ...b }) => ({ ...b, teams: teamSet.size }))
    .sort((a, b) => b.teams - a.teams || b.occurrences - a.occurrences);
}
