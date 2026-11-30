import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useAsync } from '../hooks/useAsync';
import { store } from '../lib/store';

const MIN_LENGTH = 8;

function strength(pw: string): { label: string; color: string; pct: number } {
  let s = 0;
  if (pw.length >= MIN_LENGTH) s++;
  if (pw.length >= 12) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  const levels = [
    { label: 'Too weak', color: 'bg-rose-500' },
    { label: 'Weak', color: 'bg-rose-400' },
    { label: 'Fair', color: 'bg-amber-400' },
    { label: 'Good', color: 'bg-lime-400' },
    { label: 'Strong', color: 'bg-emerald-400' },
    { label: 'Very strong', color: 'bg-emerald-400' },
  ];
  return { ...levels[s], pct: (s / 5) * 100 };
}

export default function AccountPage() {
  const { profile } = useAuth();
  const [email] = useAsync(() => store.currentEmail(), []);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const problems = [
    next && next.length < MIN_LENGTH ? `At least ${MIN_LENGTH} characters.` : null,
    next && current && next === current ? 'Must differ from your current password.' : null,
    confirm && next !== confirm ? 'The two new passwords do not match.' : null,
  ].filter(Boolean) as string[];
  const canSubmit = !!current && next.length >= MIN_LENGTH && next === confirm && next !== current && !busy;
  const st = strength(next);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await store.changePassword(current, next);
      setDone(true);
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold text-slate-100">Account</h1>

      {profile?.must_change_password && !done && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
          <b>Welcome!</b> You signed in with the temporary password from your instructor. Choose your own password below to continue. Enter the temporary password as your <i>current password</i>.
        </div>
      )}

      <div className="card grid grid-cols-[8rem_1fr] gap-y-2 p-4 text-sm">
        <span className="text-slate-400">Name</span>
        <span className="text-slate-100">{profile?.full_name}</span>
        <span className="text-slate-400">Email</span>
        <span className="text-slate-100">{store.mode === 'local' ? '— (demo account)' : (email ?? '…')}</span>
        <span className="text-slate-400">Role</span>
        <span className="text-slate-100 capitalize">{profile?.role}</span>
        <span className="text-slate-400">Section</span>
        <span className="text-slate-100">{profile?.section ?? '—'}</span>
      </div>

      <form className="card space-y-3 p-4" onSubmit={submit}>
        <h2 className="font-semibold text-slate-100">Change password</h2>
        {store.mode === 'local' ? (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
            Local demo accounts have no password. Password changes are available once the app is connected to Supabase.
          </div>
        ) : (
          <>
            <div>
              <label className="label" htmlFor="pw-current">Current password</label>
              <input id="pw-current" className="input" type={show ? 'text' : 'password'} autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
            </div>
            <div>
              <label className="label" htmlFor="pw-new">New password</label>
              <input id="pw-new" className="input" type={show ? 'text' : 'password'} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={MIN_LENGTH} />
              {next && (
                <div className="mt-1.5 flex items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                    <div className={`h-full ${st.color}`} style={{ width: `${st.pct}%` }} />
                  </div>
                  <span className="w-20 text-right text-xs text-slate-400">{st.label}</span>
                </div>
              )}
            </div>
            <div>
              <label className="label" htmlFor="pw-confirm">Confirm new password</label>
              <input id="pw-confirm" className="input" type={show ? 'text' : 'password'} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
            </div>
            <label className="flex items-center gap-1.5 text-sm text-slate-300">
              <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} className="accent-uno-400" /> Show passwords
            </label>
            {problems.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-amber-300">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
            <button className="btn-primary w-full" disabled={!canSubmit}>
              {busy ? 'Updating…' : 'Update password'}
            </button>
            {done && <div className="rounded-md bg-emerald-500/10 p-2 text-sm text-emerald-300">✔ Password updated. Use the new password next time you sign in.{profile?.role === 'student' ? ' You can now open your labs from Home.' : ''}</div>}
            {error && <div className="rounded-md border border-rose-700/50 bg-rose-950/50 p-2 text-sm text-rose-200">{error}</div>}
          </>
        )}
      </form>
    </div>
  );
}
