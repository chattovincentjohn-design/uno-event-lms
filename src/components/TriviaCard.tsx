import { useState } from 'react';
import { useAsync } from '../hooks/useAsync';
import { store } from '../lib/store';
import { canSubmit, type Team } from '../lib/team';
import type { Activity, MyTriviaQuestion } from '../types/db';

const L = (i: number) => String.fromCharCode(65 + i);
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));

/** Student home: open trivia for the group. The representative answers once per question; points go to the whole group. */
export default function TriviaCard({ team, onAnswered }: { team: Team; onAnswered?: () => void }) {
  const [data, error, reload] = useAsync(async () => {
    if (!team.group) return [];
    const [activities, answers] = await Promise.all([store.listActivities(), store.listTriviaAnswers()]);
    const answeredIn = new Set(answers.map((a) => a.activity_id));
    const shown = activities.filter((a) => a.trivia_open || answeredIn.has(a.id));
    const sets = await Promise.all(shown.map(async (a) => ({ activity: a, questions: await store.triviaForMe(a.id) })));
    return sets.filter((s) => s.questions.length);
  }, [team.group?.id]);

  if (!team.group || error || !data || !data.length) return null;
  const mayAnswer = canSubmit(team);

  return (
    <section className="card p-4">
      <div className="mb-1 flex flex-wrap items-baseline gap-2">
        <h2 className="text-lg font-semibold text-slate-100">🧠 Trivia</h2>
        <span className="text-sm text-slate-400">Each correct answer adds bonus points to your group's activity score. One try per question.</span>
      </div>
      {!mayAnswer && team.representative && (
        <p className="mb-2 text-sm text-amber-300/90">Only your representative, {team.representative.display_name}, can answer. Discuss the answers together.</p>
      )}
      <div className="space-y-4">
        {data.map(({ activity, questions }) => (
          <TriviaSet
            key={activity.id}
            activity={activity}
            questions={questions}
            mayAnswer={mayAnswer}
            onAnswered={() => {
              reload();
              onAnswered?.();
            }}
          />
        ))}
      </div>
    </section>
  );
}

function TriviaSet({ activity, questions, mayAnswer, onAnswered }: { activity: Activity; questions: MyTriviaQuestion[]; mayAnswer: boolean; onAnswered: () => void }) {
  const [pick, setPick] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const answered = questions.filter((q) => q.my_choice !== null);
  const earned = answered.reduce((t, q) => t + (q.correct ? q.points : 0), 0);
  const possible = questions.reduce((t, q) => t + q.points, 0);

  const submit = async (q: MyTriviaQuestion) => {
    const choice = pick[q.question_id];
    if (choice === undefined) return;
    if (!window.confirm(`Submit answer ${L(choice)}? Your group gets only one try.`)) return;
    setBusy(q.question_id);
    setErr(null);
    try {
      await store.answerTrivia(q.question_id, choice);
      onAnswered();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="font-medium text-slate-100">{activity.title}</span>
        <span className={`chip ${activity.trivia_open ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}>{activity.trivia_open ? 'open' : 'closed'}</span>
        <span className="ml-auto text-sm text-slate-300">
          {answered.length}/{questions.length} answered · <b className="text-emerald-300">+{fmt(earned)}</b>
          <span className="text-slate-500"> of {fmt(possible)} bonus</span>
        </span>
      </div>
      {err && <div className="mb-2 text-sm text-rose-300">{err}</div>}
      <ol className="space-y-3">
        {questions.map((q, i) => {
          const done = q.my_choice !== null;
          const open = q.is_open && !done && mayAnswer;
          return (
            <li key={q.question_id}>
              <div className="text-sm text-slate-100">
                <span className="text-slate-500">Q{i + 1}.</span> {q.question} <span className="text-xs text-slate-500">({fmt(q.points)} pts)</span>
              </div>
              <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                {q.choices.map((c, j) => {
                  const isPick = done ? q.my_choice === j : pick[q.question_id] === j;
                  const isRight = done && q.correct_index === j;
                  const cls = done
                    ? isRight
                      ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-200'
                      : isPick
                        ? 'border-rose-500/60 bg-rose-500/10 text-rose-200'
                        : 'border-slate-800 text-slate-500'
                    : isPick
                      ? 'border-uno-400 bg-uno-500/15 text-slate-100'
                      : 'border-slate-800 text-slate-300 hover:border-slate-600';
                  return (
                    <button
                      key={j}
                      type="button"
                      disabled={!open}
                      onClick={() => setPick((p) => ({ ...p, [q.question_id]: j }))}
                      className={`rounded-md border px-2.5 py-1.5 text-left text-sm transition disabled:cursor-default ${cls}`}
                    >
                      <b className="mr-1.5">{L(j)}</b>
                      {c}
                      {isRight && ' ✓'}
                      {done && isPick && !isRight && ' ✗'}
                    </button>
                  );
                })}
              </div>
              <div className="mt-1 text-xs">
                {done ? (
                  q.correct ? (
                    <span className="text-emerald-400">Correct! +{fmt(q.points)} for your group</span>
                  ) : (
                    <span className="text-rose-300">Not quite. The answer is {L(q.correct_index!)}.</span>
                  )
                ) : open ? (
                  <button className="btn-primary px-3 py-1 text-xs" disabled={pick[q.question_id] === undefined || busy === q.question_id} onClick={() => submit(q)}>
                    {busy === q.question_id ? 'Submitting…' : 'Submit answer'}
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
