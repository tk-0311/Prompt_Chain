import { createClient } from '@/lib/supabase';
import { isSuperadmin } from '@/lib/domain';
export async function GET(request: Request) {
  const url = new URL(request.url); const origin = process.env.APP_URL ?? url.origin;
  const code = url.searchParams.get('code');
  if(!code) return Response.redirect(new URL('/login?error=oauth',origin));
  try {
    const client = await createClient(); const result = await client.auth.exchangeCodeForSession(code);
    if(result.error) return Response.redirect(new URL('/login?error=oauth',origin));
    const {data:{user}} = await client.auth.getUser();
    const profile = user ? await client.from('profiles').select('is_superadmin').eq('user_id',user.id).maybeSingle() : null;
    if(profile?.error || !isSuperadmin(profile?.data)) { await client.auth.signOut(); return Response.redirect(new URL('/login?error=forbidden',origin)); }
    return Response.redirect(new URL('/',origin));
  } catch { return Response.redirect(new URL('/login?error=oauth',origin)); }
}
