import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Profile } from '../types/db';
import { store } from '../lib/store';

interface AuthCtx {
  profile: Profile | null;
  loading: boolean;
  setProfile: (p: Profile | null) => void;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    store
      .currentProfile()
      .then(setProfile)
      .catch(() => setProfile(null))
      .finally(() => setLoading(false));
    return store.onAuthChange(setProfile);
  }, []);
  return (
    <Ctx.Provider value={{ profile, loading, setProfile, signOut: () => store.signOut().then(() => setProfile(null)) }}>{children}</Ctx.Provider>
  );
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
