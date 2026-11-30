import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Activity, ActivityScore, MyTriviaQuestion, TriviaAnswer, TriviaQuestion, EventLog, Group, Lesson, MemberScore, Module, NewEventLog, NewSubmission, Profile, RosterEntry, Submission } from '../../types/db';
import { sampleEmail, type ParsedGroup } from '../roster';
import type { DataStore, SignUpInput } from './types';

/**
 * SUPABASE MODE: Postgres + Auth + Realtime. Row Level Security in supabase/schema.sql
 * enforces RBAC server-side; this client never trusts its own role checks.
 */
export class SupabaseStore implements DataStore {
  readonly mode = 'supabase' as const;
  private sb: SupabaseClient;

  constructor(url: string, anonKey: string) {
    // PKCE puts the auth code in ?code= (query string). The implicit flow's #access_token would
    // collide with HashRouter's #/routes.
    this.sb = createClient(url, anonKey, {
      auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true },
      realtime: { params: { eventsPerSecond: 20 } },
    });
  }

  private async profileFor(userId: string, meta?: Record<string, unknown>): Promise<Profile | null> {
    const { data, error } = await this.sb.from('profiles').select('*').eq('id', userId).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return { ...(data as Profile), must_change_password: meta?.must_change_password === true };
  }

  async currentProfile() {
    const { data } = await this.sb.auth.getSession();
    const user = data.session?.user;
    return user ? this.profileFor(user.id, user.user_metadata) : null;
  }
  async signIn(email: string, password?: string) {
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password: password ?? '' });
    if (error) throw error;
    const p = await this.profileFor(data.user.id, data.user.user_metadata);
    if (!p) throw new Error('No profile row for this user (did the handle_new_user trigger run?)');
    return p;
  }
  async signUp(input: SignUpInput) {
    const { data, error } = await this.sb.auth.signUp({
      email: input.email,
      password: input.password,
      options: { data: { full_name: input.full_name, section: input.section }, emailRedirectTo: window.location.origin + window.location.pathname },
    });
    if (error) {
      if (/email rate limit/i.test(error.message))
        throw new Error('Sign-up is temporarily unavailable: the confirmation-email limit for this hour was reached. Try again in about an hour, or ask your instructor.');
      if (/already registered/i.test(error.message)) throw new Error('An account with this email already exists. Use Sign in (or Forgot password?).');
      throw error;
    }
    if (!data.session) throw new Error('Check your email to confirm the account, then sign in.');
    const p = await this.profileFor(data.user!.id);
    if (!p) throw new Error('Profile was not created');
    return p;
  }
  async signOut() {
    await this.sb.auth.signOut();
  }
  async currentEmail() {
    const { data } = await this.sb.auth.getUser();
    return data.user?.email ?? null;
  }
  async requestPasswordReset(email: string) {
    // ?reset=1 survives the redirect (GoTrue appends &code=...), and main.tsx routes it to #/reset-password.
    const redirectTo = `${window.location.origin}${window.location.pathname}?reset=1`;
    const { error } = await this.sb.auth.resetPasswordForEmail(email.trim(), { redirectTo });
    if (error) {
      if (/email rate limit/i.test(error.message))
        throw new Error('Email limit reached: the class email service has sent its maximum for this hour. Please try again in about an hour, or ask your instructor to reset your password.');
      if (/security purposes|seconds/i.test(error.message)) throw new Error(`Please wait a minute before requesting another link. (${error.message})`);
      throw new Error(error.message);
    }
  }
  async completePasswordReset(newPassword: string) {
    const { data } = await this.sb.auth.getSession();
    if (!data.session) throw new Error('This reset link has expired or was opened in a different browser. Request a new link and open it in the same browser.');
    const { error } = await this.sb.auth.updateUser({ password: newPassword, data: { must_change_password: false } });
    if (error) {
      if (/same/i.test(error.message)) throw new Error('The new password must be different from your old one.');
      throw new Error(error.message);
    }
  }
  async changePassword(currentPassword: string, newPassword: string) {
    const email = await this.currentEmail();
    if (!email) throw new Error('You are not signed in.');
    // Re-check the current password so an unattended, signed-in laptop can't be taken over.
    const check = await this.sb.auth.signInWithPassword({ email, password: currentPassword });
    if (check.error) throw new Error(/invalid/i.test(check.error.message) ? 'Current password is incorrect.' : check.error.message);
    // Clears the temporary-password flag in the same request (user_metadata is merged, not replaced).
    const { error } = await this.sb.auth.updateUser({ password: newPassword, data: { must_change_password: false } });
    if (error) {
      if (/same/i.test(error.message)) throw new Error('The new password must be different from the current one.');
      if (/weak|short|characters/i.test(error.message)) throw new Error(`Password rejected by Supabase: ${error.message}`);
      throw new Error(error.message);
    }
  }
  onAuthChange(cb: (p: Profile | null) => void) {
    const { data } = this.sb.auth.onAuthStateChange((_evt, session) => {
      if (!session) cb(null);
      else this.profileFor(session.user.id, session.user.user_metadata).then(cb, () => cb(null));
    });
    return () => data.subscription.unsubscribe();
  }

  private async rows<T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
    const { data, error } = await q;
    if (error) throw error;
    return data as T;
  }

  listProfiles() {
    return this.rows<Profile[]>(this.sb.from('profiles').select('*').order('full_name'));
  }
  async listTempPasswords() {
    const rows = await this.rows<{ student_id: string; password: string }[]>(this.sb.from('temp_passwords').select('student_id, password'));
    return new Map(rows.map((r) => [r.student_id, r.password]));
  }
  listGroups() {
    // RLS: instructors see all groups, students only their own.
    return this.rows<Group[]>(this.sb.from('groups').select('*').order('section').order('name'));
  }
  upsertGroup(g: Group) {
    if (!g.name.trim()) throw new Error('Group name is required.');
    const row = { name: g.name.trim(), section: g.section || null, ...(g.id ? { id: g.id } : {}) };
    return this.rows<Group>(this.sb.from('groups').upsert(row).select().single());
  }
  async deleteGroup(id: string) {
    await this.rows(this.sb.from('groups').delete().eq('id', id));
  }
  listRoster() {
    return this.rows<RosterEntry[]>(this.sb.from('roster_entries').select('*').order('position').order('created_at'));
  }
  async importRoster(section: string, groups: ParsedGroup[]) {
    const existing = await this.listGroups();
    const sec = section.trim() || null;
    const used = new Set((await this.listRoster()).map((r) => r.email).filter(Boolean) as string[]);
    let groupsCreated = 0;
    let entriesAdded = 0;
    for (const g of groups) {
      let group = existing.find((x) => x.name.trim().toLowerCase() === g.name.toLowerCase() && (x.section ?? null) === sec);
      if (!group) {
        group = await this.upsertGroup({ id: '', name: g.name, section: sec, created_at: '' });
        groupsCreated++;
      }
      if (g.members.length) {
        const hasRep = (await this.rows<RosterEntry[]>(this.sb.from('roster_entries').select('id').eq('group_id', group.id).eq('is_representative', true))).length > 0;
        await this.rows(
          this.sb.from('roster_entries').insert(
            g.members.map((m, i) => ({
              group_id: group!.id,
              last_name: m.last_name,
              given_names: m.given_names,
              note: m.note,
              position: i + 1,
              email: sampleEmail(m, used),
              is_representative: !hasRep && i === 0, // first listed member represents the group
            })),
          ),
        );
        entriesAdded += g.members.length;
      }
    }
    const studentsLinked = await this.linkRosterStudents();
    return { groupsCreated, entriesAdded, studentsLinked };
  }
  async linkRosterEntry(entryId: string, studentId: string | null) {
    const [entry] = await this.rows<RosterEntry[]>(this.sb.from('roster_entries').select('*').eq('id', entryId));
    if (!entry) throw new Error('Class-list entry not found.');
    if (studentId) {
      // a student can only be linked to one entry: release any previous one first
      await this.rows(this.sb.from('roster_entries').update({ student_id: null }).eq('student_id', studentId));
      await this.rows(this.sb.from('roster_entries').update({ student_id: studentId }).eq('id', entryId));
      await this.setStudentGroup(studentId, entry.group_id);
    } else {
      await this.rows(this.sb.from('roster_entries').update({ student_id: null }).eq('id', entryId));
    }
  }
  async deleteRosterEntry(entryId: string) {
    await this.rows(this.sb.from('roster_entries').delete().eq('id', entryId));
  }
  async setRosterEmail(entryId: string, email: string | null) {
    const value = email?.trim().toLowerCase() || null;
    const { error } = await this.sb.from('roster_entries').update({ email: value }).eq('id', entryId);
    if (error) throw new Error(/roster_entries_email_uidx|duplicate/i.test(error.message) ? `${value} is already used by another class-list name.` : error.message);
  }
  async setRepresentative(groupId: string, entryId: string | null) {
    await this.rows(this.sb.from('roster_entries').update({ is_representative: false }).eq('group_id', groupId).eq('is_representative', true));
    if (entryId) await this.rows(this.sb.from('roster_entries').update({ is_representative: true }).eq('id', entryId).eq('group_id', groupId));
  }
  async myRepresentative() {
    const { data, error } = await this.sb.rpc('my_group_representative');
    if (error) throw error;
    const rows = (data ?? []) as { display_name: string; student_id: string | null }[];
    return rows[0] ?? null;
  }
  async linkRosterStudents() {
    const { data, error } = await this.sb.rpc('link_roster_students');
    if (error) throw error;
    return Number(data) || 0;
  }
  async setStudentGroup(studentId: string, groupId: string | null) {
    await this.rows(this.sb.from('profiles').update({ group_id: groupId }).eq('id', studentId).select('id').single());
  }
  listModules() {
    return this.rows<Module[]>(this.sb.from('modules').select('*').order('order_index'));
  }
  listLessons() {
    return this.rows<Lesson[]>(this.sb.from('lessons').select('*').order('order_index'));
  }
  upsertModule(m: Module) {
    const { id, ...rest } = m;
    return this.rows<Module>(this.sb.from('modules').upsert(id ? m : rest).select().single());
  }
  async deleteModule(id: string) {
    await this.rows(this.sb.from('modules').delete().eq('id', id));
  }
  upsertLesson(l: Lesson) {
    const { id, ...rest } = l;
    return this.rows<Lesson>(this.sb.from('lessons').upsert(id ? l : rest).select().single());
  }
  async deleteLesson(id: string) {
    await this.rows(this.sb.from('lessons').delete().eq('id', id));
  }

  listSubmissions(filter?: { student_id?: string; lesson_id?: string; group_id?: string }) {
    let q = this.sb.from('submissions').select('*').order('submitted_at', { ascending: false });
    if (filter?.student_id) q = q.eq('student_id', filter.student_id);
    if (filter?.group_id) q = q.eq('group_id', filter.group_id);
    if (filter?.lesson_id) q = q.eq('lesson_id', filter.lesson_id);
    return this.rows<Submission[]>(q);
  }
  async createSubmission(s: NewSubmission) {
    // group_id is (re)set server-side from the submitter's profile by the guard trigger.
    const { data, error } = await this.sb.from('submissions').insert(s).select().single();
    if (error) {
      if (/not in a lab group/i.test(error.message)) throw new Error('You are not in a lab group yet. Ask your instructor to add you to one.');
      if (/representative/i.test(error.message)) throw new Error('Only your group representative can submit for the group.');
      throw error;
    }
    return data as Submission;
  }
  async listActivities() {
    const rows = await this.rows<Activity[]>(this.sb.from('activities').select('*').order('created_at'));
    return rows.map((a) => ({ ...a, max_score: Number(a.max_score), rank_step_pct: Number(a.rank_step_pct), rank_floor_pct: Number(a.rank_floor_pct) }));
  }
  async upsertActivity(a: { id?: string; title: string; max_score: number; rank_step_pct?: number; rank_floor_pct?: number }) {
    if (!a.title.trim()) throw new Error('Activity title is required.');
    if (!(a.max_score > 0)) throw new Error('Maximum score must be more than 0.');
    const row = {
      title: a.title.trim(),
      max_score: a.max_score,
      ...(a.rank_step_pct !== undefined ? { rank_step_pct: a.rank_step_pct } : {}),
      ...(a.rank_floor_pct !== undefined ? { rank_floor_pct: a.rank_floor_pct } : {}),
      ...(a.id ? { id: a.id } : {}),
    };
    const saved = await this.rows<Activity>(this.sb.from('activities').upsert(row).select().single());
    return { ...saved, max_score: Number(saved.max_score), rank_step_pct: Number(saved.rank_step_pct), rank_floor_pct: Number(saved.rank_floor_pct) };
  }
  async deleteActivity(id: string) {
    await this.rows(this.sb.from('activities').delete().eq('id', id));
  }
  async listActivityScores() {
    const rows = await this.rows<ActivityScore[]>(this.sb.from('activity_scores').select('*'));
    return rows.map((r) => ({ ...r, score: Number(r.score) }));
  }
  async setActivityScore(activityId: string, groupId: string, score: number | null, remarks: string | null) {
    const { error } = await this.sb.rpc('set_activity_score', { p_activity: activityId, p_group: groupId, p_score: score, p_remarks: remarks ?? '' });
    if (error) throw new Error(error.message);
  }
  async markActivityDone(activityId: string, groupId: string, done: boolean) {
    const { error } = await this.sb.rpc('mark_activity_done', { p_activity: activityId, p_group: groupId, p_done: done });
    if (error) throw new Error(error.message);
  }
  async listTriviaQuestions() {
    const rows = await this.rows<TriviaQuestion[]>(this.sb.from('trivia_questions').select('*').order('position').order('created_at'));
    return rows.map((q) => ({ ...q, points: Number(q.points) }));
  }
  async upsertTriviaQuestion(q: Omit<TriviaQuestion, 'id' | 'created_at'> & { id?: string }) {
    if (!q.question.trim()) throw new Error('Question text is required.');
    const choices = q.choices.map((c) => c.trim());
    if (choices.length < 2 || choices.some((c) => !c)) throw new Error('Fill in every choice.');
    if (q.correct_index < 0 || q.correct_index >= choices.length) throw new Error('Pick the correct answer.');
    const row = { activity_id: q.activity_id, position: q.position, question: q.question.trim(), choices, correct_index: q.correct_index, points: q.points, ...(q.id ? { id: q.id } : {}) };
    const saved = await this.rows<TriviaQuestion>(this.sb.from('trivia_questions').upsert(row).select().single());
    return { ...saved, points: Number(saved.points) };
  }
  async deleteTriviaQuestion(id: string) {
    await this.rows(this.sb.from('trivia_questions').delete().eq('id', id));
  }
  async setTriviaOpen(activityId: string, open: boolean) {
    await this.rows(this.sb.from('activities').update({ trivia_open: open }).eq('id', activityId));
  }
  async listTriviaAnswers() {
    const rows = await this.rows<TriviaAnswer[]>(this.sb.from('trivia_answers').select('*'));
    return rows.map((a) => ({ ...a, points: Number(a.points) }));
  }
  async deleteTriviaAnswer(questionId: string, groupId: string) {
    await this.rows(this.sb.from('trivia_answers').delete().eq('question_id', questionId).eq('group_id', groupId));
  }
  async triviaForMe(activityId: string) {
    const { data, error } = await this.sb.rpc('trivia_for_me', { p_activity: activityId });
    if (error) throw new Error(error.message);
    return ((data ?? []) as MyTriviaQuestion[]).map((q) => ({ ...q, points: Number(q.points) }));
  }
  async answerTrivia(questionId: string, choice: number) {
    const { data, error } = await this.sb.rpc('answer_trivia', { p_question: questionId, p_choice: choice });
    if (error) throw new Error(error.message);
    const r = (data as { correct: boolean; correct_index: number; points: number }[])[0];
    return { correct: r.correct, correct_index: r.correct_index, points: Number(r.points) };
  }

  listMemberScores(submissionId?: string) {
    let q = this.sb.from('member_scores').select('*');
    if (submissionId) q = q.eq('submission_id', submissionId);
    return this.rows<MemberScore[]>(q);
  }
  async setMemberScore(submissionId: string, studentId: string, score: number | null, note: string | null) {
    if (score === null) {
      await this.rows(this.sb.from('member_scores').delete().eq('submission_id', submissionId).eq('student_id', studentId));
      return;
    }
    await this.rows(
      this.sb
        .from('member_scores')
        .upsert({ submission_id: submissionId, student_id: studentId, score: Math.max(0, Math.min(100, Math.round(score))), note: note || null, updated_at: new Date().toISOString() })
        .select('submission_id')
        .single(),
    );
  }
  gradeSubmission(id: string, patch: { instructor_score: number | null; instructor_feedback: string; status: 'graded' | 'returned' }) {
    return this.rows<Submission>(
      this.sb.from('submissions').update({ ...patch, graded_at: new Date().toISOString() }).eq('id', id).select().single(),
    );
  }

  async insertEventLogs(rows: NewEventLog[]) {
    if (rows.length) await this.rows(this.sb.from('event_logs').insert(rows));
  }
  async listRecentEventLogs(limit: number) {
    const data = await this.rows<EventLog[]>(this.sb.from('event_logs').select('*').order('occurred_at', { ascending: false }).limit(limit));
    return data.reverse();
  }
  subscribeEventLogs(cb: (rows: EventLog[]) => void) {
    const ch = this.sb
      .channel(`event_logs_${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'event_logs' }, (p) => cb([p.new as EventLog]))
      .subscribe();
    return () => void this.sb.removeChannel(ch);
  }
  subscribeSubmissions(cb: () => void) {
    const ch = this.sb
      .channel(`submissions_${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'submissions' }, () => cb())
      .subscribe();
    return () => void this.sb.removeChannel(ch);
  }
}
