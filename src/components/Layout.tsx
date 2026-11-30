import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { store } from '../lib/store';

export default function Layout() {
  const { profile, signOut } = useAuth();
  const nav = useNavigate();
  const links =
    profile?.role === 'instructor'
      ? [
          ['/instructor', 'Dashboard'],
          ['/instructor/groups', 'Groups'],
          ['/instructor/activity', 'Class Activity'],
          ['/instructor/submissions', 'Submissions'],
          ['/instructor/telemetry', 'Live Telemetry'],
          ['/instructor/curriculum', 'Curriculum'],
          ['/setup', 'Setup & CH340'],
        ]
      : [
          ['/student', 'Modules'],
          ['/student/submissions', 'Group Submissions'],
          ['/setup', 'Setup & CH340'],
        ];
  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2.5">
          <NavLink to="/" className="flex items-center gap-2 font-semibold text-slate-100">
            <img src="/uno.svg" alt="" className="h-6 w-6" />
            <span>Uno Event LMS</span>
          </NavLink>
          <nav className="flex flex-wrap gap-1">
            {links.map(([to, label]) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/instructor' || to === '/student'}
                className={({ isActive }) => `rounded-md px-2.5 py-1 text-sm ${isActive ? 'bg-slate-800 text-uno-300' : 'text-slate-400 hover:text-slate-100'}`}
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span
              className={`chip ${store.mode === 'local' ? 'bg-amber-500/15 text-amber-300' : 'bg-emerald-500/15 text-emerald-300'}`}
              title={store.mode === 'local' ? 'No Supabase env vars: data lives in this browser (localStorage + BroadcastChannel realtime).' : 'Connected to Supabase'}
            >
              {store.mode === 'local' ? 'Local demo mode' : 'Supabase'}
            </span>
            {profile && (
              <>
                <NavLink to="/account" className="rounded-md px-2 py-1 text-slate-300 hover:bg-slate-800" title="Account & password">
                  {profile.full_name} <span className="text-slate-500">· {profile.role}{profile.section ? ` · ${profile.section}` : ''}</span>
                </NavLink>
                <button className="btn-ghost" onClick={() => signOut().then(() => nav('/login'))}>
                  Sign out
                </button>
              </>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-5">
        <Outlet />
      </main>
    </div>
  );
}
