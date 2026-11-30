import { recomputeRanks } from '../ranking';
import type { Activity, ActivityScore, MyTriviaQuestion, TriviaAnswer, TriviaQuestion, EventLog, Group, Lesson, MemberScore, Module, NewEventLog, NewSubmission, Profile, RosterEntry, Submission } from '../../types/db';
import { findMatches, sampleEmail, type ParsedGroup } from '../roster';
import { SEED } from '../../data/sketches';
import { demoGroups, demoProfiles, demoSubmissions } from './demoSeed';
import type { DataStore, SignUpInput } from './types';

/**
 * LOCAL DEMO MODE: the whole LMS runs in the browser with no backend.
 *  - persistence: localStorage
 *  - "realtime": BroadcastChannel, so an instructor tab sees student telemetry from other tabs live
 */
const KEY = 'uno-event-lms:v2'; // v2: lab groups
// Per-tab session (sessionStorage) so one browser can run an instructor tab and a student tab side by side.
const SESSION_KEY = 'uno-event-lms:session';
const session = {
  get: () => {
    try {
      return sessionStorage.getItem(SESSION_KEY);
    } catch {
      return null;
    }
  },
  set: (v: string | null) => {
    try {
      if (v) sessionStorage.setItem(SESSION_KEY, v);
      else sessionStorage.removeItem(SESSION_KEY);
    } catch {
      /* storage blocked */
    }
  },
};
const MAX_LOGS = 4000;

interface DB {
  profiles: Profile[];
  groups: Group[];
  member_scores: MemberScore[];
  activities: Activity[];
  activity_scores: ActivityScore[];
  trivia_questions: TriviaQuestion[];
  trivia_answers: TriviaAnswer[];
  roster: RosterEntry[];
  modules: Module[];
  lessons: Lesson[];
  submissions: Submission[];
  event_logs: EventLog[];
}

type Msg = { type: 'event_logs'; rows: EventLog[] } | { type: 'submissions' } | { type: 'curriculum' };

const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => ((Math.random() * 16) | 0).toString(16));

function seed(): DB {
  const profiles = demoProfiles();
  const groups = demoGroups();
  return {
    profiles,
    groups,
    member_scores: [],
    activities: [],
    activity_scores: [],
    trivia_questions: [],
    trivia_answers: [],
    roster: [],
    modules: SEED.modules,
    lessons: SEED.lessons,
    submissions: demoSubmissions(SEED.lessons, profiles, groups),
    event_logs: [],
  };
}

export class LocalStore implements DataStore {
  readonly mode = 'local' as const;
  private db: DB;
  private channel: BroadcastChannel | null = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('uno-event-lms') : null;
  private logSubs = new Set<(rows: EventLog[]) => void>();
  private subSubs = new Set<() => void>();
  private authSubs = new Set<(p: Profile | null) => void>();

  constructor() {
    this.db = this.load();
    this.channel?.addEventListener('message', (e: MessageEvent<Msg>) => {
      if (e.data.type === 'event_logs') {
        this.db.event_logs = [...this.db.event_logs, ...e.data.rows].slice(-MAX_LOGS);
        this.logSubs.forEach((cb) => cb(e.data.type === 'event_logs' ? e.data.rows : []));
      } else {
        this.db = this.load();
        if (e.data.type === 'submissions') this.subSubs.forEach((cb) => cb());
      }
    });
  }

  private load(): DB {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as DB;
        if (parsed.lessons?.length && Array.isArray(parsed.groups)) return { ...parsed, member_scores: parsed.member_scores ?? [], trivia_questions: parsed.trivia_questions ?? [], trivia_answers: parsed.trivia_answers ?? [], activities: (parsed.activities ?? []).map((a) => ({ ...a, rank_step_pct: a.rank_step_pct ?? 2, rank_floor_pct: a.rank_floor_pct ?? 75, trivia_open: a.trivia_open ?? false })), activity_scores: (parsed.activity_scores ?? []).map((x) => ({ ...x, finished_at: x.finished_at ?? null, rank: x.rank ?? null, manual: x.manual ?? true })), roster: (parsed.roster ?? []).map((r, i) => ({ ...r, email: r.email ?? null, position: r.position ?? i, is_representative: r.is_representative ?? false })) };
      }
    } catch {
      /* corrupted or unavailable storage -> reseed */
    }
    const fresh = seed();
    this.persist(fresh);
    return fresh;
  }

  private persist(db: DB = this.db) {
    try {
      localStorage.setItem(KEY, JSON.stringify(db));
    } catch {
      // quota exceeded: drop telemetry history first, it is the bulk of the data
      db.event_logs = db.event_logs.slice(-500);
      try {
        localStorage.setItem(KEY, JSON.stringify(db));
      } catch {
        /* storage unavailable (private mode): keep working in memory */
      }
    }
  }

  private broadcast(msg: Msg) {
    this.channel?.postMessage(msg);
  }

  async currentProfile() {
    const id = session.get();
    return this.db.profiles.find((p) => p.id === id) ?? null;
  }
  /** Local demo accounts have no email, so placement is by name only. */
  async signIn(id: string) {
    const p = this.db.profiles.find((x) => x.id === id);
    if (!p) throw new Error('Unknown demo user');
    session.set(p.id);
    this.authSubs.forEach((cb) => cb(p));
    return p;
  }
  async signUp(input: SignUpInput) {
    const p: Profile = { id: uid(), full_name: input.full_name, section: input.section || null, role: 'student', group_id: null, created_at: new Date().toISOString() };
    this.db.profiles.push(p);
    this.claimRoster(p.id);
    this.persist();
    return this.signIn(p.id);
  }
  async currentEmail() {
    return null;
  }
  async changePassword(): Promise<void> {
    throw new Error('Local demo accounts have no password. Connect Supabase to use real accounts.');
  }
  async requestPasswordReset(): Promise<void> {
    throw new Error('Local demo accounts have no password to reset.');
  }
  async completePasswordReset(): Promise<void> {
    throw new Error('Local demo accounts have no password to reset.');
  }
  async signOut() {
    session.set(null);
    this.authSubs.forEach((cb) => cb(null));
  }
  onAuthChange(cb: (p: Profile | null) => void) {
    this.authSubs.add(cb);
    return () => this.authSubs.delete(cb);
  }

  async listProfiles() {
    return [...this.db.profiles];
  }
  private me() {
    const id = session.get();
    return this.db.profiles.find((p) => p.id === id) ?? null;
  }
  async listTempPasswords() {
    // Demo accounts have no passwords.
    return new Map<string, string>();
  }
  async listGroups() {
    const me = this.me();
    const all = [...this.db.groups].sort((a, b) => (a.section ?? '').localeCompare(b.section ?? '') || a.name.localeCompare(b.name, undefined, { numeric: true }));
    return me?.role === 'instructor' ? all : all.filter((g) => g.id === me?.group_id);
  }
  async upsertGroup(g: Group) {
    if (!g.name.trim()) throw new Error('Group name is required.');
    const next = { ...g, id: g.id || uid(), created_at: g.created_at || new Date().toISOString() };
    this.db.groups = [...this.db.groups.filter((x) => x.id !== next.id), next];
    this.persist();
    this.broadcast({ type: 'curriculum' });
    return next;
  }
  async deleteGroup(id: string) {
    this.db.groups = this.db.groups.filter((g) => g.id !== id);
    this.db.roster = this.db.roster.filter((r) => r.group_id !== id);
    this.db.activity_scores = this.db.activity_scores.filter((x) => x.group_id !== id);
    this.db.profiles = this.db.profiles.map((p) => (p.group_id === id ? { ...p, group_id: null } : p));
    this.db.submissions = this.db.submissions.map((s) => (s.group_id === id ? { ...s, group_id: null } : s));
    this.persist();
    this.broadcast({ type: 'curriculum' });
  }
  /** Same rule as the SQL trigger: place the student when exactly one unclaimed entry matches. */
  private claimRoster(studentId: string): boolean {
    const p = this.db.profiles.find((x) => x.id === studentId);
    if (!p || p.role !== 'student' || p.group_id) return false;
    const m = findMatches(this.db.roster, p.full_name);
    if (m.length !== 1) return false;
    m[0].student_id = p.id;
    p.group_id = m[0].group_id;
    return true;
  }
  private requireInstructor() {
    if (this.me()?.role !== 'instructor') throw new Error('Only instructors can manage class lists.');
  }
  async listRoster() {
    this.requireInstructor();
    return [...this.db.roster].sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
  }
  async importRoster(section: string, groups: ParsedGroup[]) {
    this.requireInstructor();
    const sec = section.trim() || null;
    let groupsCreated = 0;
    let entriesAdded = 0;
    for (const g of groups) {
      let group = this.db.groups.find((x) => x.name.trim().toLowerCase() === g.name.toLowerCase() && (x.section ?? null) === sec);
      if (!group) {
        group = { id: uid(), name: g.name, section: sec, created_at: new Date().toISOString() };
        this.db.groups.push(group);
        groupsCreated++;
      }
      const gid = group.id;
      const hasRep = this.db.roster.some((r) => r.group_id === gid && r.is_representative);
      const used = new Set(this.db.roster.map((r) => r.email).filter(Boolean) as string[]);
      g.members.forEach((m, i) => {
        this.db.roster.push({
          id: uid(),
          group_id: gid,
          last_name: m.last_name,
          given_names: m.given_names,
          note: m.note,
          student_id: null,
          email: sampleEmail(m, used),
          position: i + 1,
          is_representative: !hasRep && i === 0,
          created_at: new Date().toISOString(),
        });
        entriesAdded++;
      });
    }
    const studentsLinked = this.db.profiles.filter((p) => this.claimRoster(p.id)).length;
    this.persist();
    this.broadcast({ type: 'curriculum' });
    return { groupsCreated, entriesAdded, studentsLinked };
  }
  async linkRosterEntry(entryId: string, studentId: string | null) {
    this.requireInstructor();
    const entry = this.db.roster.find((r) => r.id === entryId);
    if (!entry) throw new Error('Class-list entry not found.');
    if (studentId) {
      this.db.roster.forEach((r) => r.student_id === studentId && (r.student_id = null));
      entry.student_id = studentId;
      this.db.profiles = this.db.profiles.map((p) => (p.id === studentId ? { ...p, group_id: entry.group_id } : p));
    } else entry.student_id = null;
    this.persist();
    this.broadcast({ type: 'curriculum' });
  }
  async deleteRosterEntry(entryId: string) {
    this.requireInstructor();
    this.db.roster = this.db.roster.filter((r) => r.id !== entryId);
    this.persist();
    this.broadcast({ type: 'curriculum' });
  }
  async setRosterEmail(entryId: string, email: string | null) {
    this.requireInstructor();
    const value = email?.trim().toLowerCase() || null;
    if (value && this.db.roster.some((r) => r.id !== entryId && r.email === value)) throw new Error(`${value} is already used by another class-list name.`);
    this.db.roster = this.db.roster.map((r) => (r.id === entryId ? { ...r, email: value } : r));
    this.persist();
    this.broadcast({ type: 'curriculum' });
  }
  async setRepresentative(groupId: string, entryId: string | null) {
    this.requireInstructor();
    this.db.roster = this.db.roster.map((r) => (r.group_id === groupId ? { ...r, is_representative: r.id === entryId } : r));
    this.persist();
    this.broadcast({ type: 'curriculum' });
  }
  async myRepresentative() {
    const me = this.me();
    const r = this.db.roster.find((x) => x.group_id === me?.group_id && x.is_representative);
    return r ? { display_name: r.given_names ? `${r.last_name}, ${r.given_names}` : r.last_name, student_id: r.student_id } : null;
  }
  async linkRosterStudents() {
    this.requireInstructor();
    const n = this.db.profiles.filter((p) => this.claimRoster(p.id)).length;
    this.persist();
    this.broadcast({ type: 'curriculum' });
    return n;
  }
  async setStudentGroup(studentId: string, groupId: string | null) {
    this.db.profiles = this.db.profiles.map((p) => (p.id === studentId ? { ...p, group_id: groupId } : p));
    this.persist();
    this.broadcast({ type: 'curriculum' });
  }
  async listModules() {
    return [...this.db.modules].sort((a, b) => a.order_index - b.order_index);
  }
  async listLessons() {
    return [...this.db.lessons].sort((a, b) => a.order_index - b.order_index);
  }
  async upsertModule(m: Module) {
    const next = { ...m, id: m.id || uid() };
    this.db.modules = [...this.db.modules.filter((x) => x.id !== next.id), next];
    this.persist();
    this.broadcast({ type: 'curriculum' });
    return next;
  }
  async deleteModule(id: string) {
    this.db.modules = this.db.modules.filter((m) => m.id !== id);
    const lessonIds = new Set(this.db.lessons.filter((l) => l.module_id === id).map((l) => l.id));
    this.db.lessons = this.db.lessons.filter((l) => l.module_id !== id);
    this.db.submissions = this.db.submissions.filter((s) => !lessonIds.has(s.lesson_id));
    this.persist();
    this.broadcast({ type: 'curriculum' });
  }
  async upsertLesson(l: Lesson) {
    const next = { ...l, id: l.id || uid() };
    this.db.lessons = [...this.db.lessons.filter((x) => x.id !== next.id), next];
    this.persist();
    this.broadcast({ type: 'curriculum' });
    return next;
  }
  async deleteLesson(id: string) {
    this.db.lessons = this.db.lessons.filter((l) => l.id !== id);
    this.db.submissions = this.db.submissions.filter((s) => s.lesson_id !== id);
    const live = new Set(this.db.submissions.map((s) => s.id));
    this.db.member_scores = this.db.member_scores.filter((m) => live.has(m.submission_id));
    this.persist();
    this.broadcast({ type: 'curriculum' });
  }

  async listSubmissions(filter?: { student_id?: string; lesson_id?: string; group_id?: string }) {
    return this.db.submissions
      .filter(
        (s) =>
          (!filter?.student_id || s.student_id === filter.student_id) &&
          (!filter?.group_id || s.group_id === filter.group_id) &&
          (!filter?.lesson_id || s.lesson_id === filter.lesson_id),
      )
      .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));
  }
  async createSubmission(s: NewSubmission) {
    // Mirror the server rule: a student submits for the group they belong to.
    const author = this.db.profiles.find((p) => p.id === s.student_id);
    if (author?.role === 'student' && !author.group_id) throw new Error('You are not in a lab group yet. Ask your instructor to add you to one.');
    const rep = this.db.roster.find((r) => r.group_id === author?.group_id && r.is_representative);
    if (author?.role === 'student' && rep && rep.student_id !== author.id) throw new Error('Only your group representative can submit for the group.');
    const row: Submission = { ...s, group_id: author?.role === 'student' ? author.group_id : s.group_id, id: uid(), instructor_score: null, instructor_feedback: null, graded_at: null };
    this.db.submissions.push(row);
    this.persist();
    this.subSubs.forEach((cb) => cb());
    this.broadcast({ type: 'submissions' });
    return row;
  }
  async listActivities() {
    return [...this.db.activities].sort((a, b) => a.created_at.localeCompare(b.created_at));
  }
  async upsertActivity(a: { id?: string; title: string; max_score: number; rank_step_pct?: number; rank_floor_pct?: number }) {
    this.requireInstructor();
    if (!a.title.trim()) throw new Error('Activity title is required.');
    if (!(a.max_score > 0)) throw new Error('Maximum score must be more than 0.');
    const prev = this.db.activities.find((x) => x.id === a.id);
    const next: Activity = {
      id: a.id || uid(),
      title: a.title.trim(),
      max_score: a.max_score,
      rank_step_pct: a.rank_step_pct ?? prev?.rank_step_pct ?? 2,
      rank_floor_pct: a.rank_floor_pct ?? prev?.rank_floor_pct ?? 75,
      trivia_open: prev?.trivia_open ?? false,
      created_at: prev?.created_at ?? new Date().toISOString(),
    };
    this.db.activities = [...this.db.activities.filter((x) => x.id !== next.id), next];
    this.rerank(next.id);
    this.persist();
    this.broadcast({ type: 'submissions' });
    return next;
  }
  async deleteActivity(id: string) {
    this.requireInstructor();
    this.db.activities = this.db.activities.filter((x) => x.id !== id);
    this.db.activity_scores = this.db.activity_scores.filter((x) => x.activity_id !== id);
    this.db.trivia_questions = this.db.trivia_questions.filter((x) => x.activity_id !== id);
    this.db.trivia_answers = this.db.trivia_answers.filter((x) => x.activity_id !== id);
    this.persist();
    this.broadcast({ type: 'submissions' });
  }
  async listActivityScores() {
    const me = this.me();
    return this.db.activity_scores.filter((x) => me?.role === 'instructor' || x.group_id === me?.group_id);
  }
  private rerank(activityId: string) {
    const act = this.db.activities.find((a) => a.id === activityId);
    if (!act) return;
    const sec = new Map(this.db.groups.map((g) => [g.id, g.section ?? '']));
    this.db.activity_scores = recomputeRanks(this.db.activity_scores, act, (gid) => sec.get(gid) ?? '');
  }
  async setActivityScore(activityId: string, groupId: string, score: number | null, remarks: string | null) {
    this.requireInstructor();
    const act = this.db.activities.find((a) => a.id === activityId);
    if (score !== null && act && (score < 0 || score > act.max_score)) throw new Error('Score must be between 0 and the activity maximum.');
    const prev = this.db.activity_scores.find((x) => x.activity_id === activityId && x.group_id === groupId);
    const rest = this.db.activity_scores.filter((x) => x !== prev);
    const now = new Date().toISOString();
    if (score === null) {
      this.db.activity_scores = prev?.finished_at ? [...rest, { ...prev, manual: false, remarks: remarks || null }] : rest;
    } else {
      const manual = prev ? prev.manual || prev.score !== score : true;
      this.db.activity_scores = [
        ...rest,
        { activity_id: activityId, group_id: groupId, score, remarks: remarks || null, finished_at: prev?.finished_at ?? null, rank: prev?.rank ?? null, manual, updated_at: now },
      ];
    }
    this.rerank(activityId);
    this.persist();
    this.broadcast({ type: 'submissions' });
  }
  async listTriviaQuestions() {
    this.requireInstructor();
    return [...this.db.trivia_questions].sort((a, b) => a.position - b.position);
  }
  async upsertTriviaQuestion(q: Omit<TriviaQuestion, 'id' | 'created_at'> & { id?: string }) {
    this.requireInstructor();
    if (!q.question.trim()) throw new Error('Question text is required.');
    const choices = q.choices.map((c) => c.trim());
    if (choices.length < 2 || choices.some((c) => !c)) throw new Error('Fill in every choice.');
    if (q.correct_index < 0 || q.correct_index >= choices.length) throw new Error('Pick the correct answer.');
    const prev = this.db.trivia_questions.find((x) => x.id === q.id);
    const next: TriviaQuestion = { ...q, id: q.id || uid(), question: q.question.trim(), choices, created_at: prev?.created_at ?? new Date().toISOString() };
    this.db.trivia_questions = [...this.db.trivia_questions.filter((x) => x.id !== next.id), next];
    this.persist();
    this.broadcast({ type: 'submissions' });
    return next;
  }
  async deleteTriviaQuestion(id: string) {
    this.requireInstructor();
    this.db.trivia_questions = this.db.trivia_questions.filter((x) => x.id !== id);
    this.db.trivia_answers = this.db.trivia_answers.filter((x) => x.question_id !== id);
    this.persist();
    this.broadcast({ type: 'submissions' });
  }
  async setTriviaOpen(activityId: string, open: boolean) {
    this.requireInstructor();
    this.db.activities = this.db.activities.map((a) => (a.id === activityId ? { ...a, trivia_open: open } : a));
    this.persist();
    this.broadcast({ type: 'submissions' });
  }
  async listTriviaAnswers() {
    const me = this.me();
    return this.db.trivia_answers.filter((a) => me?.role === 'instructor' || a.group_id === me?.group_id);
  }
  async deleteTriviaAnswer(questionId: string, groupId: string) {
    this.requireInstructor();
    this.db.trivia_answers = this.db.trivia_answers.filter((a) => !(a.question_id === questionId && a.group_id === groupId));
    this.persist();
    this.broadcast({ type: 'submissions' });
  }
  async triviaForMe(activityId: string): Promise<MyTriviaQuestion[]> {
    const me = this.me();
    const act = this.db.activities.find((a) => a.id === activityId);
    if (!me?.group_id || !act) return [];
    return this.db.trivia_questions
      .filter((q) => q.activity_id === activityId)
      .sort((a, b) => a.position - b.position)
      .map((q) => {
        const ans = this.db.trivia_answers.find((a) => a.question_id === q.id && a.group_id === me.group_id);
        return { question_id: q.id, position: q.position, question: q.question, choices: q.choices, points: q.points, my_choice: ans?.choice ?? null, correct: ans?.correct ?? null, correct_index: ans ? q.correct_index : null, is_open: act.trivia_open };
      })
      .filter((q) => act.trivia_open || q.my_choice !== null);
  }
  async answerTrivia(questionId: string, choice: number) {
    const me = this.me();
    if (!me?.group_id) throw new Error('You are not in a lab group yet.');
    const q = this.db.trivia_questions.find((x) => x.id === questionId);
    if (!q) throw new Error('Question not found.');
    if (!this.db.activities.find((a) => a.id === q.activity_id)?.trivia_open) throw new Error('This trivia is closed.');
    const rep = this.db.roster.find((r) => r.group_id === me.group_id && r.is_representative);
    if (rep && rep.student_id !== me.id) throw new Error('Only your group representative can answer.');
    if (choice < 0 || choice >= q.choices.length) throw new Error('Pick one of the choices.');
    if (this.db.trivia_answers.some((a) => a.question_id === questionId && a.group_id === me.group_id)) throw new Error('Your group already answered this question.');
    const correct = choice === q.correct_index;
    const points = correct ? q.points : 0;
    this.db.trivia_answers.push({ question_id: questionId, group_id: me.group_id, activity_id: q.activity_id, choice, correct, points, answered_by: me.id, answered_at: new Date().toISOString() });
    this.persist();
    this.broadcast({ type: 'submissions' });
    return { correct, correct_index: q.correct_index, points };
  }
  async markActivityDone(activityId: string, groupId: string, done: boolean) {
    this.requireInstructor();
    const prev = this.db.activity_scores.find((x) => x.activity_id === activityId && x.group_id === groupId);
    const rest = this.db.activity_scores.filter((x) => x !== prev);
    const now = new Date().toISOString();
    if (done) {
      this.db.activity_scores = [
        ...rest,
        { activity_id: activityId, group_id: groupId, score: prev?.score ?? 0, remarks: prev?.remarks ?? null, finished_at: prev?.finished_at ?? now, rank: null, manual: false, updated_at: now },
      ];
    } else {
      this.db.activity_scores = prev?.manual ? [...rest, { ...prev, finished_at: null, rank: null }] : rest;
    }
    this.rerank(activityId);
    this.persist();
    this.broadcast({ type: 'submissions' });
  }

  async listMemberScores(submissionId?: string) {
    const me = this.me();
    return this.db.member_scores.filter((m) => (!submissionId || m.submission_id === submissionId) && (me?.role === 'instructor' || m.student_id === me?.id));
  }
  async setMemberScore(submissionId: string, studentId: string, score: number | null, note: string | null) {
    if (this.me()?.role !== 'instructor') throw new Error('Only instructors can adjust member scores.');
    this.db.member_scores = this.db.member_scores.filter((m) => !(m.submission_id === submissionId && m.student_id === studentId));
    if (score !== null)
      this.db.member_scores.push({ submission_id: submissionId, student_id: studentId, score: Math.max(0, Math.min(100, Math.round(score))), note: note || null, updated_at: new Date().toISOString() });
    this.persist();
    this.subSubs.forEach((cb) => cb());
    this.broadcast({ type: 'submissions' });
  }
  async gradeSubmission(id: string, patch: { instructor_score: number | null; instructor_feedback: string; status: 'graded' | 'returned' }) {
    const s = this.db.submissions.find((x) => x.id === id);
    if (!s) throw new Error('Submission not found');
    Object.assign(s, patch, { graded_at: new Date().toISOString() });
    this.persist();
    this.subSubs.forEach((cb) => cb());
    this.broadcast({ type: 'submissions' });
    return { ...s };
  }

  async insertEventLogs(rows: NewEventLog[]) {
    if (!rows.length) return;
    const full = rows.map((r) => ({ ...r, id: uid() }));
    this.db.event_logs = [...this.db.event_logs, ...full].slice(-MAX_LOGS);
    this.persist();
    this.logSubs.forEach((cb) => cb(full));
    this.broadcast({ type: 'event_logs', rows: full });
  }
  async listRecentEventLogs(limit: number) {
    return this.db.event_logs.slice(-limit);
  }
  subscribeEventLogs(cb: (rows: EventLog[]) => void) {
    this.logSubs.add(cb);
    return () => this.logSubs.delete(cb);
  }
  subscribeSubmissions(cb: () => void) {
    this.subSubs.add(cb);
    return () => this.subSubs.delete(cb);
  }
  async resetDemo() {
    this.db = seed();
    this.persist();
    this.broadcast({ type: 'submissions' });
  }
}
