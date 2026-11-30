import { useState } from 'react';
import { store } from '../lib/store';
import { Empty } from './ui';
import type { Activity, Group, TriviaAnswer, TriviaQuestion } from '../types/db';

const L = (i: number) => String.fromCharCode(65 + i);
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));

interface Draft {
  id?: string;
  question: string;
  choices: string[];
  correct_index: number;
  points: string;
}

/** Instructor: open/close an activity's trivia, edit its questions and see each group's answers. */
export default function TriviaManager({
  activity,
  groups,
  questions,
  answers,
  showSection,
  reload,
}: {
  activity: Activity;
  groups: Group[];
  questions: TriviaQuestion[];
  answers: TriviaAnswer[];
  showSection: boolean;
  reload: () => void;
}) {
  const [editing, setEditing] = useState<Draft | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const qs = questions.filter((q) => q.activity_id === activity.id).sort((a, b) => a.position - b.position);
  const answerOf = (qid: string, gid: string) => answers.find((a) => a.question_id === qid && a.group_id === gid);
  const maxBonus = qs.reduce((t, q) => t + q.points, 0);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      reload();
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!editing) return;
    const ok = await run(() =>
      store.upsertTriviaQuestion({
        id: editing.id,
        activity_id: activity.id,
        position: editing.id ? (qs.find((q) => q.id === editing.id)?.position ?? qs.length + 1) : qs.length + 1,
        question: editing.question,
        choices: editing.choices,
        correct_index: editing.correct_index,
        points: Number(editing.points) || 0,
      }),
    );
    if (ok) setEditing(null);
  };

  const editor = editing && (
    <div className="space-y-2 rounded-lg border border-uno-500/50 bg-slate-950/60 p-3">
      <textarea className="input min-h-16" placeholder="Question" value={editing.question} onChange={(e) => setEditing({ ...editing, question: e.target.value })} />
      {editing.choices.map((c, i) => (
        <label key={i} className="flex items-center gap-2 text-sm">
          <input type="radio" name="correct" className="accent-emerald-400" checked={editing.correct_index === i} onChange={() => setEditing({ ...editing, correct_index: i })} title="Correct answer" />
          <span className="w-4 text-slate-400">{L(i)}</span>
          <input
            className="input py-1"
            value={c}
            placeholder={`Choice ${L(i)}`}
            onChange={(e) => setEditing({ ...editing, choices: editing.choices.map((x, j) => (j === i ? e.target.value : x)) })}
          />
        </label>
      ))}
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-400">
        <span>Select the correct answer with the circle. Points:</span>
        <input className="input w-16 py-1" type="number" min="0" step="any" value={editing.points} onChange={(e) => setEditing({ ...editing, points: e.target.value })} />
        <div className="ml-auto flex gap-2">
          <button className="btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
          <button className="btn-primary" disabled={busy} onClick={save}>Save question</button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center gap-3 p-4">
        <div>
          <div className="font-semibold text-slate-100">{activity.title} trivia</div>
          <div className="text-sm text-slate-400">
            {qs.length} questions · up to +{fmt(maxBonus)} bonus points per group, added on top of the activity score. Only the group representative answers, once per question.
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className={`chip ${activity.trivia_open ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}>{activity.trivia_open ? '● Open: students can answer' : 'Closed'}</span>
          <button
            className={activity.trivia_open ? 'btn-ghost' : 'btn-primary'}
            disabled={busy || !qs.length}
            onClick={() => run(() => store.setTriviaOpen(activity.id, !activity.trivia_open))}
          >
            {activity.trivia_open ? 'Close trivia' : 'Open trivia'}
          </button>
        </div>
        {err && <div className="w-full text-sm text-rose-300">{err}</div>}
      </div>

      {/* results */}
      {qs.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2">Group</th>
                {qs.map((q, i) => (
                  <th key={q.id} className="px-2 py-2 text-center" title={q.question}>
                    Q{i + 1}
                  </th>
                ))}
                <th className="px-4 py-2 text-right">Correct</th>
                <th className="px-4 py-2 text-right">Bonus</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const mine = qs.map((q) => answerOf(q.id, g.id));
                const right = mine.filter((a) => a?.correct).length;
                const pts = mine.reduce((t, a) => t + (a?.points ?? 0), 0);
                return (
                  <tr key={g.id} className="border-t border-slate-800">
                    <td className="whitespace-nowrap px-4 py-1.5 text-slate-200">
                      {g.name}
                      {showSection && <span className="text-xs text-slate-500"> · {g.section}</span>}
                    </td>
                    {mine.map((a, i) => (
                      <td key={qs[i].id} className="px-2 py-1.5 text-center">
                        {!a ? (
                          <span className="text-slate-600">·</span>
                        ) : (
                          <button
                            className={a.correct ? 'text-emerald-400' : 'text-rose-400'}
                            title={`Answered ${L(a.choice)}${a.correct ? ' (correct)' : ` (correct: ${L(qs[i].correct_index)})`}. Click to clear this answer so the group can answer again.`}
                            onClick={() => window.confirm(`Clear ${g.name}'s answer to Q${i + 1}? They can answer again.`) && run(() => store.deleteTriviaAnswer(qs[i].id, g.id))}
                          >
                            {a.correct ? '✓' : '✗'} {L(a.choice)}
                          </button>
                        )}
                      </td>
                    ))}
                    <td className="px-4 py-1.5 text-right tabular-nums text-slate-300">
                      {mine.some(Boolean) ? `${right} / ${qs.length}` : <span className="text-slate-600">—</span>}
                    </td>
                    <td className="px-4 py-1.5 text-right font-semibold tabular-nums text-emerald-300">{pts ? `+${fmt(pts)}` : <span className="font-normal text-slate-600">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* questions */}
      <div className="space-y-2">
        {!qs.length && !editing && <Empty>No trivia questions for this activity yet.</Empty>}
        {qs.map((q, i) =>
          editing?.id === q.id ? (
            <div key={q.id}>{editor}</div>
          ) : (
            <div key={q.id} className="card p-3">
              <div className="flex items-start gap-2">
                <span className="chip bg-uno-500/20 text-uno-300">Q{i + 1}</span>
                <div className="flex-1 text-slate-100">{q.question}</div>
                <span className="text-xs text-slate-500">{fmt(q.points)} pts</span>
                <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => setEditing({ id: q.id, question: q.question, choices: [...q.choices], correct_index: q.correct_index, points: fmt(q.points) })}>
                  Edit
                </button>
                <button
                  className="btn-ghost px-2 py-0.5 text-xs text-rose-300"
                  onClick={() => window.confirm(`Delete Q${i + 1}? Answers to it are removed too.`) && run(() => store.deleteTriviaQuestion(q.id))}
                >
                  Delete
                </button>
              </div>
              <div className="mt-2 grid gap-1 pl-10 text-sm sm:grid-cols-2">
                {q.choices.map((c, j) => (
                  <div key={j} className={j === q.correct_index ? 'text-emerald-300' : 'text-slate-400'}>
                    {L(j)}. {c} {j === q.correct_index && '✓'}
                  </div>
                ))}
              </div>
            </div>
          ),
        )}
        {editing && !editing.id && editor}
        {!editing && (
          <button className="btn-ghost" onClick={() => setEditing({ question: '', choices: ['', '', '', ''], correct_index: 0, points: '2' })}>
            + Add question
          </button>
        )}
      </div>
    </div>
  );
}
