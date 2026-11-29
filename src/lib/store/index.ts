import { LocalStore } from './localStore';
import { SupabaseStore } from './supabaseStore';
import type { DataStore } from './types';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const store: DataStore = url && key ? new SupabaseStore(url, key) : new LocalStore();
export type { DataStore } from './types';
