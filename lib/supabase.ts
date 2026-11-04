import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { getSupabaseConfig } from './supabase-config';
export async function createClient() {
  const { url, key } = getSupabaseConfig();
  const jar = await cookies();
  return createServerClient(url, key, { auth: { flowType: 'pkce' }, cookies: {
    getAll: () => jar.getAll(), setAll(values) {
      try { values.forEach(({ name, value, options }) => jar.set(name, value, options)); }
      catch { /* Proxy refreshes cookies before Server Components render. */ }
    },
  } });
}
