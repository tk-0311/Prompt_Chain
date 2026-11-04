import { createClient } from '@supabase/supabase-js';
export async function authenticatedClient(url: string, key: string, token: string, transport: typeof fetch = fetch) {
  // accessToken clients intentionally disable supabase.auth. Verify with a
  // separate stateless Auth client, then carry the verified token into RLS calls.
  const verifier = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: transport } });
  const { data: { user }, error } = await verifier.auth.getUser(token);
  if (error || !user) throw new Error('Sign in again before generating captions.');
  const client = createClient(url, key, { accessToken: async () => token, auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: transport } });
  return { client, user };
}
