import type { EventLog, Group, Lesson, MemberScore, Module, NewEventLog, NewSubmission, Profile, Submission } from '../../types/db';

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
  // ---- telemetry ----
  insertEventLogs(rows: NewEventLog[]): Promise<void>;
  listRecentEventLogs(limit: number): Promise<EventLog[]>;
  subscribeEventLogs(cb: (rows: EventLog[]) => void): () => void;
  subscribeSubmissions(cb: () => void): () => void;
  /** local mode only: wipe and reseed */
  resetDemo?(): Promise<void>;
}
