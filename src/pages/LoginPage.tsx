import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useAsync } from '../hooks/useAsync';
import { store } from '../lib/store';
import type { Profile } from '../types/db';

export default function LoginPage() {
  const { setProfile } = useAuth();
  const nav = useNavigate();
  const [profiles] = useAsync(() => (store.mode === 'local' ? store.listProfiles() : Promise.resolve([] as Profile[])), []);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [section, setSection] = useState('');
  const [mode, setMode] = useState<'signin' | 'signup' | 'forgot'>('signin');
  const [resetSent, setResetSent] = useState(false);
  const [resetSentAt, setResetSentAt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const done = (p: Profile) => {
    setProfile(p);
    nav(p.role === 'instructor' ? '/instructor' : '/student');
  };
  const run = async (fn: () => Promise<Profile>) => {
    setBusy(true);
    setError(null);
    try {
      done(await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-3xl">
        <div className="mb-6 flex items-center gap-3">
          <img src="/uno.svg" className="h-10 w-10" alt="" />
          <div>
            <h1 className="text-2xl font-semibold text-slate-100">Arduino Uno Event-Driven LMS</h1>
            <p className="text-sm text-slate-400">Event-Driven Programming · Basic Starter Kit for Arduino Uno (CH340) · ATmega328P @ 16 MHz</p>
          </div>
        </div>

        {store.mode === 'local' ? (
          <div className="card p-5">
            <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
              <b>Local demo mode.</b> No Supabase keys are configured, so everything is stored in this browser. Open a second tab as the instructor to watch student
              telemetry arrive live. Pick a demo account:
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {profiles?.map((p) => (
                <button key={p.id} disabled={busy} onClick={() => run(() => store.signIn(p.id))} className="card flex items-center justify-between px-4 py-3 text-left hover:border-uno-500">
                  <span>
                    <span className="block font-medium text-slate-100">{p.full_name}</span>
                    <span className="text-xs text-slate-400">{p.section ?? 'All sections'}</span>
                  </span>
                  <span className={`chip ${p.role === 'instructor' ? 'bg-uno-500/20 text-uno-300' : 'bg-slate-800 text-slate-300'}`}>{p.role}</span>
                </button>
              ))}
            </div>
            <form
              className="mt-5 grid gap-2 border-t border-slate-800 pt-4 sm:grid-cols-[1fr_10rem_auto]"
              onSubmit={(e) => {
                e.preventDefault();
                if (fullName.trim()) run(() => store.signUp({ email: '', password: '', full_name: fullName.trim(), section: section.trim() }));
              }}
            >
              <input className="input" placeholder="New student full name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
              <input className="input" placeholder="Section (e.g. BSIT 3A)" value={section} onChange={(e) => setSection(e.target.value)} />
              <button className="btn-primary" disabled={busy || !fullName.trim()}>
                Join as student
              </button>
            </form>
          </div>
        ) : (
          <form
            className="card grid gap-3 p-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (mode === 'forgot') {
                setBusy(true);
                setError(null);
                store
                  .requestPasswordReset(email)
                  .then(() => {
                    setResetSent(true);
                    setResetSentAt(new Date().toLocaleTimeString());
                  })
                  .catch((err: Error) => setError(err.message))
                  .finally(() => setBusy(false));
                return;
              }
              run(() => (mode === 'signin' ? store.signIn(email, password) : store.signUp({ email, password, full_name: fullName, section })));
            }}
          >
            {mode === 'forgot' ? (
              <div>
                <h2 className="font-semibold text-slate-100">Reset your password</h2>
                <p className="mt-1 text-sm text-slate-400">Enter your school email. We'll send a link to set a new password. Open it in this same browser.</p>
              </div>
            ) : (
            <div className="flex gap-2">
              <button type="button" className={mode === 'signin' ? 'btn-primary' : 'btn-ghost'} onClick={() => setMode('signin')}>
                Sign in
              </button>
              <button type="button" className={mode === 'signup' ? 'btn-primary' : 'btn-ghost'} onClick={() => setMode('signup')}>
                Create student account
              </button>
            </div>
            )}
            {mode === 'signup' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="label">Full name</label>
                  <input className="input" required value={fullName} onChange={(e) => setFullName(e.target.value)} />
                </div>
                <div>
                  <label className="label">Section</label>
                  <input className="input" value={section} onChange={(e) => setSection(e.target.value)} placeholder="BSIT 3A" />
                </div>
              </div>
            )}
            <div>
              <label className="label">School email</label>
              <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            {mode !== 'forgot' && (
              <div>
                <div className="flex items-baseline justify-between">
                  <label className="label">Password</label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      className="text-xs text-uno-300 hover:text-uno-50 hover:underline"
                      onClick={() => {
                        setMode('forgot');
                        setResetSent(false);
                        setError(null);
                      }}
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input className="input" type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
            )}
            {mode === 'forgot' && resetSent ? (
              <div className="rounded-lg border border-uno-500/50 bg-uno-500/10 p-3 text-sm text-uno-300">
                ✉ If an account exists for <b>{email}</b>, a reset link is on its way. Check your inbox (and spam), then open the link in this browser.
                <span className="mt-1 block text-xs text-slate-400">Sent {resetSentAt}. Only the newest link works.</span>
                <button type="button" className="mt-2 text-xs text-uno-300 underline hover:text-uno-50" onClick={() => setResetSent(false)}>
                  Didn't get it? Send another link
                </button>
              </div>
            ) : (
              <button className="btn-primary" disabled={busy}>
                {mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : busy ? 'Sending…' : 'Send reset link'}
              </button>
            )}
            {mode === 'forgot' && (
              <button
                type="button"
                className="text-sm text-slate-400 hover:text-slate-200"
                onClick={() => {
                  setMode('signin');
                  setError(null);
                }}
              >
                ← Back to sign in
              </button>
            )}
            <p className="text-xs text-slate-500">New accounts are students unless the email is on the instructor allowlist (<code>public.instructor_emails</code>).</p>
          </form>
        )}
        {error &&
          (/check your email/i.test(error) ? (
            <div className="mt-3 rounded-lg border border-uno-500/50 bg-uno-500/10 p-3 text-sm text-uno-300">
              ✉ Account created. Check your email and click the confirmation link, then come back and <b>Sign in</b>.
            </div>
          ) : (
            <div className="mt-3 rounded-lg border border-rose-700/50 bg-rose-950/50 p-3 text-sm text-rose-200">{error}</div>
          ))}
      </div>
    </div>
  );
}
