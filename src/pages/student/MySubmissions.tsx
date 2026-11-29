import { useAuth } from '../../context/AuthContext';
import { useAsync } from '../../hooks/useAsync';
import { store } from '../../lib/store';
import SubmissionCard from '../../components/SubmissionCard';
import { Empty } from '../../components/ui';
import { useEffect } from 'react';

export default function MySubmissions() {
  const { profile } = useAuth();
  const [data, , reload] = useAsync(async () => {
    const [lessons, subs] = await Promise.all([store.listLessons(), store.listSubmissions({ student_id: profile!.id })]);
    return { lessons, subs };
  }, [profile?.id]);
  useEffect(() => store.subscribeSubmissions(reload), [reload]);
  if (!data) return <div className="text-slate-400">Loading…</div>;
  const title = new Map(data.lessons.map((l) => [l.id, l.title]));
  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-semibold text-slate-100">My submissions</h1>
      {data.subs.length ? data.subs.map((s) => <SubmissionCard key={s.id} s={s} title={title.get(s.lesson_id)} />) : <Empty>Nothing submitted yet.</Empty>}
    </div>
  );
}
