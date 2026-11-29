import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { store } from '../lib/store';

const MIN_LENGTH = 8;

/** Landing page for the password-reset email link (/?reset=1&code=... → #/reset-password). */
export default function ResetPasswordPage() {
  const nav = useNavigate();
  const { setProfile } = useAuth();
  const [email, setEmail] = useState<string | null | undefined>(undefined);
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // supabase-js exchanges the ?code= for a session asynchronously; wait up to ~6 s for it.
  useEffect(() => {
    let alive = true;
    let tries = 0;
    const check = async () => {
      const e = await store.currentEmail().catch(() => null);
      if (!alive) return;
      if (e || tries++ >= 12) setEmail(e);
      else setTimeout(check, 500);
    };
    check();
    return () => {
      alive = false;
    };
  }, []);

  const problems = [
    next && next.length < MIN_LENGTH ? `At least ${MIN_LENGTH} characters.` : null,
    confirm && next !== confirm ? 'The two passwords do not match.' : null,
  ].filter(Boolean) as string[];
  const canSubmit = next.length >= MIN_LENGTH && next === confirm && !busy;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await store.completePasswordReset(next);
      window.history.replaceState(null, '', window.location.pathname + '#/'); // drop ?reset=1&code=...
      const p = await store.currentProfile();
      setProfile(p);
      nav(p?.role === 'instructor' ? '/instructor' : '/student', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-md">
        <div className="mb-5 flex items-center gap-3">
          <img src="/uno.svg" className="h-9 w-9" alt="" />
          <h1 className="text-xl font-semibold text-slate-100">Set a new password</h1>
        </div>
        {email === undefined ? (
          <div className="card p-5 text-sm text-slate-400">Checking your reset link…</div>
        ) : email === null ? (
          <div className="card space-y-3 p-5 text-sm">
            <div className="rounded-lg border border-rose-700/50 bg-rose-950/50 p-3 text-rose-200">
              This reset link is invalid or has expired, or it was opened in a different browser than the one you requested it from.
            </div>
            <button
              className="btn-primary w-full"
              onClick={() => {
                window.history.replaceState(null, '', window.location.pathname + '#/login');
                nav('/login', { replace: true });
              }}
            >
              Back to sign in → request a new link
            </button>
          </div>
        ) : (
          <form className="card space-y-3 p-5" onSubmit={submit}>
            <p className="text-sm text-slate-400">
              Account: <span className="text-slate-100">{email}</span>
            </p>
            <div>
              <label className="label" htmlFor="rp-new">New password</label>
              <input id="rp-new" className="input" type={show ? 'text' : 'password'} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={MIN_LENGTH} />
            </div>
            <div>
              <label className="label" htmlFor="rp-confirm">Confirm new password</label>
              <input id="rp-confirm" className="input" type={show ? 'text' : 'password'} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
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
              {busy ? 'Saving…' : 'Save new password and sign in'}
            </button>
            {error && <div className="rounded-md border border-rose-700/50 bg-rose-950/50 p-2 text-sm text-rose-200">{error}</div>}
          </form>
        )}
      </div>
    </div>
  );
}
