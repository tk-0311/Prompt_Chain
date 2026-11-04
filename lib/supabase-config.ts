type Environment = Record<string, string | undefined>;

// Both names are used by the existing apps and by Supabase's Vercel integration.
// This helper runs on the server; credentials are never returned by an API.
export function getSupabaseConfig(env: Environment = process.env) {
  const url = env.SUPABASE_URL?.trim() || env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = env.SUPABASE_PUBLISHABLE_KEY?.trim()
    || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

  if (!url || !key) {
    const missing = [
      !url && 'NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL)',
      !key && 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or SUPABASE_PUBLISHABLE_KEY)',
    ].filter(Boolean).join(', ');
    throw new Error(
      `Supabase is not configured. Missing: ${missing}. `
      + 'Add these variables in Vercel project Settings > Environment Variables '
      + 'for the deployment environment, then redeploy.',
    );
  }

  let parsed: URL;
  try { parsed = new URL(url); }
  catch { throw new Error('The Supabase URL must be an absolute HTTP or HTTPS project URL.'); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('The Supabase URL must be an HTTP or HTTPS project URL without credentials or query parameters.');
  }

  return { url: url.replace(/\/+$/, ''), key };
}
