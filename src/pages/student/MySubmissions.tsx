import { useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useAsync } from '../../hooks/useAsync';
import { store } from '../../lib/store';
import { loadMyScores, loadTeam, loadTeamSubmissions } from '../../lib/team';
import SubmissionCard from '../../components/SubmissionCard';
import TeamCard from '../../components/TeamCard';
import { Empty } from '../../components/ui';

export default function MySubmissions() {
  const { profile } = useAuth();
  const [data, , reload] = useAsync(async () => {
    const team = await loadTeam(profile!);
    const [lessons, subs, mine] = await Promise.all([store.listLessons(), loadTeamSubmissions(team), loadMyScores(team)]);
    return { lessons, subs, team, mine };
  }, [profile?.id]);
  useEffect(() => store.subscribeSubmissions(reload), [reload]);
  if (!data) return <div className="text-slate-400">Loading…</div>;
  const title = new Map(data.lessons.map((l) => [l.id, l.title]));
  const people = new Map(data.team.members.map((m) => [m.id, m.full_name]));
  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-semibold text-slate-100">{data.team.group ? 'Group submissions' : 'My submissions'}</h1>
      <TeamCard team={data.team} />
      {data.subs.length ? (
        data.subs.map((s) => <SubmissionCard key={s.id} s={s} title={title.get(s.lesson_id)} submittedBy={people.get(s.student_id)} myScore={data.mine.get(s.id)} />)
      ) : (
        <Empty>Nothing submitted yet.</Empty>
      )}
    </div>
  );
}
