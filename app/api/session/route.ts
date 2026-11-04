import { createClient } from '@/lib/supabase';
import { checkOrigin, json, errorResponse, HttpError } from '@/lib/server';
export async function DELETE(request: Request) {
  try { checkOrigin(request); const client = await createClient(); const {error} = await client.auth.signOut(); if(error) throw new HttpError(502,'Could not sign out.'); return json({ok:true}); }
  catch(error) { return errorResponse(error); }
}
