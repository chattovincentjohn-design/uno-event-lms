import type { Group, MemberScore, Profile, Submission } from '../types/db';
import { store } from './store';

export interface Team {
  me: Profile;
  group: Group | null;
  members: Profile[];
}

/** Loads the signed-in user's lab group and teammates. Reads the profile fresh, so a group the
 *  instructor assigned a moment ago shows up without signing out. */
export async function loadTeam(fallback: Profile): Promise<Team> {
  const me = (await store.currentProfile().catch(() => null)) ?? fallback;
  if (!me.group_id) return { me, group: null, members: [me] };
  const [groups, profiles] = await Promise.all([store.listGroups(), store.listProfiles()]);
  const group = groups.find((g) => g.id === me.group_id) ?? null;
  const members = profiles.filter((p) => p.group_id === me.group_id).sort((a, b) => a.full_name.localeCompare(b.full_name));
  return { me, group, members: members.length ? members : [me] };
}

/** A student's submissions = their group's submissions (plus legacy individual ones). */
export async function loadTeamSubmissions(team: Team, lessonId?: string): Promise<Submission[]> {
  if (!team.me.group_id) return store.listSubmissions({ student_id: team.me.id, lesson_id: lessonId });
  return store.listSubmissions({ group_id: team.me.group_id, lesson_id: lessonId });
}

/** The signed-in student's individual score adjustments, keyed by submission id. */
export async function loadMyScores(team: Team): Promise<Map<string, MemberScore>> {
  const rows = await store.listMemberScores().catch(() => [] as MemberScore[]);
  return new Map(rows.filter((m) => m.student_id === team.me.id).map((m) => [m.submission_id, m]));
}
