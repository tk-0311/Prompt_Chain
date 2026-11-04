import { createClient } from '@/lib/supabase';
import { isSuperadmin } from '@/lib/domain';
import { checkOrigin, json, errorResponse, HttpError, readJson } from '@/lib/server';
export async function POST(request: Request) {
  try {
    checkOrigin(request); const body = await readJson(request);
    if (typeof body.email !== 'string' || typeof body.password !== 'string' || body.email.length > 320 || body.password.length > 1000) throw new HttpError(400, 'Enter your email and password.');
    const client = await createClient(); const { data, error } = await client.auth.signInWithPassword({ email: body.email, password: body.password });
    if (error || !data.user) throw new HttpError(401, 'The email or password is incorrect.');
    const profile = await client.from('profiles').select('is_superadmin').eq('user_id', data.user.id).maybeSingle();
    if (profile.error || !isSuperadmin(profile.data)) { await client.auth.signOut(); throw new HttpError(403, 'This account does not have superadmin access.'); }
    return json({ok:true});
  } catch(error) { return errorResponse(error); }
}
export async function DELETE(request: Request) {
  try { checkOrigin(request); const client = await createClient(); const {error} = await client.auth.signOut(); if(error) throw new HttpError(502,'Could not sign out.'); return json({ok:true}); }
  catch(error) { return errorResponse(error); }
}
