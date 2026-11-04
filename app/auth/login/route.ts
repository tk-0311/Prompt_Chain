import { createClient } from '@/lib/supabase';
export async function GET(request: Request) {
  const origin = process.env.APP_URL ?? new URL(request.url).origin;
  try {
    const client = await createClient();
    const {data,error} = await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:new URL('/auth/callback',origin).toString()}});
    if(error || !data.url) return Response.redirect(new URL('/login?error=oauth',origin));
    return Response.redirect(data.url);
  } catch { return Response.redirect(new URL('/login?error=oauth',origin)); }
}
