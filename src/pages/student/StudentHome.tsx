import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useAsync } from '../../hooks/useAsync';
import { store } from '../../lib/store';
import { bestByOwnerLesson, finalScore, ownerForStudent } from '../../lib/grading';
import { loadMyScores, loadTeam, loadTeamSubmissions } from '../../lib/team';
import TeamCard from '../../components/TeamCard';
import MyActivityScores from '../../components/MyActivityScores';
import TriviaCard from '../../components/TriviaCard';
import { useState } from 'react';
import { KIT_PROJECT_TITLES } from '../../data/curriculum';
import { ScoreBadge, StatusPill } from '../../components/ui';

export default function StudentHome() {
  const { profile } = useAuth();
  const [refresh, setRefresh] = useState(0);
  const [data] = useAsync(async () => {
    const team = await loadTeam(profile!);
    const [modules, lessons, subs, mine] = await Promise.all([store.listModules(), store.listLessons(), loadTeamSubmissions(team), loadMyScores(team)]);
    return { modules, lessons, subs, team, mine };
  }, [profile?.id]);
  if (!data) return <div className="text-slate-400">Loading curriculum…</div>;
  const best = bestByOwnerLesson(data.subs);
  const owner = ownerForStudent(data.team.me);
  const done = data.lessons.filter((l) => best.has(`${owner}:${l.id}`)).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-100">Event-Driven Programming on the Arduino Uno</h1>
          <p className="text-sm text-slate-400">Refactor the 17 Starter Kit projects from blocking delay() code into responsive event loops, ISRs and FSMs.</p>
        </div>
        <div className="flex flex-wrap gap-3">
        <TeamCard team={data.team} />
        <div className="card min-w-60 px-4 py-3">
          <div className="text-xs text-slate-400">{data.team.group ? 'Group progress' : 'Your progress'}</div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-800">
            <div className="h-full bg-uno-400" style={{ width: `${(done / Math.max(1, data.lessons.length)) * 100}%` }} />
          </div>
          <div className="mt-1 text-sm text-slate-200">
            {done} / {data.lessons.length} labs submitted
          </div>
        </div>
        </div>
      </div>

      <TriviaCard team={data.team} onAnswered={() => setRefresh((n) => n + 1)} />
      <MyActivityScores group={data.team.group} refresh={refresh} />

      {data.modules.map((m, mi) => {
        const ls = data.lessons.filter((l) => l.module_id === m.id).sort((a, b) => a.order_index - b.order_index);
        return (
          <section key={m.id} className="card p-4">
            <div className="mb-3 flex flex-wrap items-baseline gap-2">
              <span className="chip bg-uno-500/20 text-uno-300">Module {mi + 1}</span>
              <h2 className="text-lg font-semibold text-slate-100">{m.title}</h2>
              <span className="chip bg-slate-800 text-slate-400">#{m.topic_tag}</span>
            </div>
            <p className="mb-3 text-sm text-slate-400">{m.description}</p>
            <div className="grid gap-3 md:grid-cols-2">
              {ls.map((l) => {
                const b = best.get(`${owner}:${l.id}`);
                const attempts = data.subs.filter((s) => s.lesson_id === l.id).length;
                return (
                  <Link key={l.id} to={`/lesson/${l.id}`} className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 transition hover:border-uno-500">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-slate-100">{l.title}</span>
                      <ScoreBadge score={b ? (data.mine.get(b.id)?.score ?? finalScore(b)) : null} title={b && data.mine.has(b.id) ? 'Your individually adjusted score' : 'Group score'} />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {l.kit_project_refs.map((r) => (
                        <span key={r} className="chip bg-slate-800 text-slate-400">
                          {KIT_PROJECT_TITLES[r]?.split(' · ')[0] ?? r}
                        </span>
                      ))}
                    </div>
                    <div className="mt-2 flex items-center gap-2 text-xs text-slate-500">
                      {b ? <StatusPill status={b.status} /> : <span>Not started</span>}
                      {attempts > 0 && <span>{attempts} attempt(s)</span>}
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
