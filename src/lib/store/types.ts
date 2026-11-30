import type { Activity, ActivityScore, MyTriviaQuestion, TriviaAnswer, TriviaQuestion, EventLog, Group, Lesson, MemberScore, Module, NewEventLog, NewSubmission, Profile, RosterEntry, Submission } from '../../types/db';
import type { ParsedGroup } from '../roster';

export interface SignUpInput {
  email: string;
  password: string;
  full_name: string;
  section: string;
}

export interface DataStore {
  readonly mode: 'local' | 'supabase';
  // ---- auth ----
  currentProfile(): Promise<Profile | null>;
  /** local mode: sign in as a seeded demo profile id. supabase mode: email + password. */
  signIn(idOrEmail: string, password?: string): Promise<Profile>;
  signUp(input: SignUpInput): Promise<Profile>;
  signOut(): Promise<void>;
  /** Email of the signed-in account (null in local demo mode, which has no email/password). */
  currentEmail(): Promise<string | null>;
  /** Verifies the current password, then sets a new one. Throws a user-readable Error. */
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  /** Emails a password-reset link that returns to #/reset-password. */
  requestPasswordReset(email: string): Promise<void>;
  /** Sets a new password for the session created by the reset link. */
  completePasswordReset(newPassword: string): Promise<void>;
  onAuthChange(cb: (p: Profile | null) => void): () => void;
  // ---- people & groups ----
  listProfiles(): Promise<Profile[]>;
  /** Instructors see every group; students see only their own. */
  listGroups(): Promise<Group[]>;
  upsertGroup(g: Group): Promise<Group>;
  /** Members become unassigned; the group's submissions are kept. */
  deleteGroup(id: string): Promise<void>;
  /** Instructor only: move a student into a group (or null = unassigned). */
  setStudentGroup(studentId: string, groupId: string | null): Promise<void>;
  /** Instructor only: the class list (expected members) of every group. */
  listRoster(): Promise<RosterEntry[]>;
  /** Instructor only: creates missing groups (by name within the section) and adds their class-list entries.
   *  Then links students who already signed up. Returns how many students were placed. */
  importRoster(section: string, groups: ParsedGroup[]): Promise<{ groupsCreated: number; entriesAdded: number; studentsLinked: number }>;
  /** Instructor only: link a class-list entry to a student account (puts the student in the entry's group), or unlink (null). */
  linkRosterEntry(entryId: string, studentId: string | null): Promise<void>;
  deleteRosterEntry(entryId: string): Promise<void>;
  /** Instructor only: edit a class-list entry's email (lower-cased; null clears it). */
  setRosterEmail(entryId: string, email: string | null): Promise<void>;
  /** Instructor only: make this class-list entry its group's representative (null = clear the group's representative). */
  setRepresentative(groupId: string, entryId: string | null): Promise<void>;
  /** Any signed-in member: the representative of their own group, if one is set. */
  myRepresentative(): Promise<{ display_name: string; student_id: string | null } | null>;
  /** Instructor only: re-run automatic matching for students without a group. Returns how many were placed. */
  linkRosterStudents(): Promise<number>;
  /** Instructor only: temporary passwords still in use (student id → password). Gone once a student sets their own. */
  listTempPasswords(): Promise<Map<string, string>>;
  // ---- curriculum ----
  listModules(): Promise<Module[]>;
  listLessons(): Promise<Lesson[]>;
  upsertModule(m: Module): Promise<Module>;
  deleteModule(id: string): Promise<void>;
  upsertLesson(l: Lesson): Promise<Lesson>;
  deleteLesson(id: string): Promise<void>;
  // ---- submissions ----
  listSubmissions(filter?: { student_id?: string; lesson_id?: string; group_id?: string }): Promise<Submission[]>;
  createSubmission(s: NewSubmission): Promise<Submission>;
  gradeSubmission(id: string, patch: { instructor_score: number | null; instructor_feedback: string; status: 'graded' | 'returned' }): Promise<Submission>;
  /** Instructors see all member scores; students only their own. Optionally limit to one submission. */
  listMemberScores(submissionId?: string): Promise<MemberScore[]>;
  /** Instructor only. score = null removes the member's override (they get the group grade again). */
  setMemberScore(submissionId: string, studentId: string, score: number | null, note: string | null): Promise<void>;
  // ---- class activities (simple group grading) ----
  listActivities(): Promise<Activity[]>;
  /** Instructor only. Creates (no id) or updates an activity. */
  upsertActivity(a: { id?: string; title: string; max_score: number; rank_step_pct?: number; rank_floor_pct?: number }): Promise<Activity>;
  deleteActivity(id: string): Promise<void>;
  /** Instructors see every group's scores; students only their own group's. */
  listActivityScores(): Promise<ActivityScore[]>;
  /** Instructor only. A typed score is kept as typed; null clears it (a finished group goes back to its rank score). */
  setActivityScore(activityId: string, groupId: string, score: number | null, remarks: string | null): Promise<void>;
  /** Instructor only: record that a group finished now (ranked by time within its section), or undo it. */
  markActivityDone(activityId: string, groupId: string, done: boolean): Promise<void>;
  // ---- activity trivia (bonus points for groups) ----
  /** Instructor only: every question with its answer key. */
  listTriviaQuestions(): Promise<TriviaQuestion[]>;
  /** Instructor only: create (no id) or edit a question. */
  upsertTriviaQuestion(q: Omit<TriviaQuestion, 'id' | 'created_at'> & { id?: string }): Promise<TriviaQuestion>;
  deleteTriviaQuestion(id: string): Promise<void>;
  /** Instructor only: let students answer this activity's trivia (or close it). */
  setTriviaOpen(activityId: string, open: boolean): Promise<void>;
  /** Instructors see every group's answers; students only their own group's. */
  listTriviaAnswers(): Promise<TriviaAnswer[]>;
  /** Instructor only: remove a group's answer so they can answer again. */
  deleteTriviaAnswer(questionId: string, groupId: string): Promise<void>;
  /** Student: the questions of one activity for their group (answer key only after answering). */
  triviaForMe(activityId: string): Promise<MyTriviaQuestion[]>;
  /** Student (representative): answer once. Returns whether it was right and the right choice. */
  answerTrivia(questionId: string, choice: number): Promise<{ correct: boolean; correct_index: number; points: number }>;
  // ---- telemetry ----
  insertEventLogs(rows: NewEventLog[]): Promise<void>;
  listRecentEventLogs(limit: number): Promise<EventLog[]>;
  subscribeEventLogs(cb: (rows: EventLog[]) => void): () => void;
  subscribeSubmissions(cb: () => void): () => void;
  /** local mode only: wipe and reseed */
  resetDemo?(): Promise<void>;
}
