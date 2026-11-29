import { useEffect, useState } from 'react';
import type { Group, MemberScore, Profile, Submission } from '../types/db';
import { store } from '../lib/store';
import { finalScore } from '../lib/grading';

/** Instructor-only: optional per-member score that replaces the group grade for one student. */
export default function MemberAdjustments({ sub, group, onChanged }: { sub: Submission; group: Group; onChanged: () => void }) {
  const [members, setMembers] = useState<Profile[] | null>(null);
  const [scores, setScores] = useState<Map<string, MemberScore>>(new Map());
  const [draft, setDraft] = useState<Record<string, { score: string; note: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);

  useEffect(() => {
    let alive = true;
    Promise.all([store.listProfiles(), store.listMemberScores(sub.id)]).then(
      ([profiles, ms]) => {
        if (!alive) return;
        // Current members, plus anyone who already has an adjustment (e.g. moved to another group since).
        const adjusted = new Set(ms.map((m) => m.student_id));
        const list = profiles.filter((p) => p.role === 'student' && (p.group_id === group.id || adjusted.has(p.id))).sort((a, b) => a.full_name.localeCompare(b.full_name));
        setMembers(list);
        setScores(new Map(ms.map((m) => [m.student_id, m])));
        setDraft(Object.fromEntries(list.map((p) => [p.id, { score: ms.find((m) => m.student_id === p.id)?.score.toString() ?? '', note: ms.find((m) => m.student_id === p.id)?.note ?? '' }])));
      },
      (e) => alive && setError((e as Error).message),
    );
    return () => {
      alive = false;
    };
  }, [sub.id, group.id, n]);

  const groupScore = finalScore(sub);
  const save = async (studentId: string, clear = false) => {
    const d = draft[studentId];
    const raw = clear ? '' : d.score.trim();
    const value = raw === '' ? null : Number(raw);
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 100)) {
      setError('Score must be a number from 0 to 100 (leave empty to use the group grade).');
      return;
    }
    setBusy(studentId);
    setError(null);
    try {
      await store.setMemberScore(sub.id, studentId, value, clear ? null : d.note.trim() || null);
      setN((x) => x + 1);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
      <div className="mb-2 flex flex-wrap items-baseline gap-2">
        <h4 className="text-sm font-semibold text-slate-200">Individual adjustments</h4>
        <span className="text-xs text-slate-500">
          Optional. Leave empty and every member gets the group grade ({groupScore}). A score here replaces it for that member only; each student sees only their own.
        </span>
      </div>
      {error && <div className="mb-2 rounded bg-rose-950/60 p-2 text-xs text-rose-200">{error}</div>}
      {!members ? (
        <div className="text-xs text-slate-500">Loading members…</div>
      ) : members.length === 0 ? (
        <div className="text-xs text-slate-500">This group has no members right now.</div>
      ) : (
        <div className="space-y-1.5">
          {members.map((m) => {
            const cur = scores.get(m.id);
            const d = draft[m.id] ?? { score: '', note: '' };
            const dirty = d.score !== (cur?.score.toString() ?? '') || d.note !== (cur?.note ?? '');
            return (
              <div key={m.id} className="grid items-center gap-2 sm:grid-cols-[12rem_6rem_1fr_auto]">
                <div className="text-sm text-slate-200">
                  {m.full_name}
                  {m.id === sub.student_id && <span className="ml-1 text-[11px] text-slate-500">(submitted)</span>}
                  {m.group_id !== group.id && <span className="ml-1 text-[11px] text-amber-300">(moved groups)</span>}
                  <div className={`text-[11px] ${cur ? 'text-amber-300' : 'text-slate-500'}`}>{cur ? `adjusted: ${cur.score}` : `group grade: ${groupScore}`}</div>
                </div>
                <input
                  className="input py-1"
                  type="number"
                  min={0}
                  max={100}
                  placeholder={String(groupScore)}
                  value={d.score}
                  onChange={(e) => setDraft({ ...draft, [m.id]: { ...d, score: e.target.value } })}
                  aria-label={`Individual score for ${m.full_name}`}
                />
                <input
                  className="input py-1"
                  placeholder="Note to this student (optional), e.g. absent during the lab"
                  value={d.note}
                  onChange={(e) => setDraft({ ...draft, [m.id]: { ...d, note: e.target.value } })}
                  aria-label={`Note for ${m.full_name}`}
                />
                <div className="flex gap-1">
                  <button className="btn-primary px-2 py-1 text-xs" disabled={!dirty || busy === m.id} onClick={() => save(m.id)}>
                    Save
                  </button>
                  {cur && (
                    <button className="btn-ghost px-2 py-1 text-xs" disabled={busy === m.id} onClick={() => save(m.id, true)} title="Remove the adjustment; the member gets the group grade again">
                      Clear
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
