import 'server-only';
import { createClient } from './supabase';
import { isSuperadmin } from './domain';
import { attachTelemetryClient, observeTelemetryError, observeTelemetryJson } from './telemetry';
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export async function getIdentity() {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return { client, user: null, superadmin: false };
  attachTelemetryClient(client);
  const profile = await client.from('profiles').select('is_superadmin').eq('user_id', user.id).maybeSingle();
  if (profile.error) throw new HttpError(503, 'Could not verify superadmin access. Check database setup.');
  return { client, user, superadmin: isSuperadmin(profile.data) };
}
export async function requireSuperadmin() {
  const identity = await getIdentity();
  if (!identity.user) throw new HttpError(401, 'Sign in to continue.');
  if (!identity.superadmin) throw new HttpError(403, 'This tool requires superadmin access.');
  return { ...identity, user: identity.user };
}
export function checkOrigin(request: Request) {
  const expected = process.env.APP_URL ? new URL(process.env.APP_URL).origin : new URL(request.url).origin;
  if (request.headers.get('origin') !== expected || request.headers.get('sec-fetch-site') === 'cross-site') throw new HttpError(403, 'This request must come from the app.');
}
export function json(data: unknown, status = 200) { observeTelemetryJson(data); return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } }); }
export function errorResponse(error: unknown) {
  observeTelemetryError(error);
  if (error instanceof HttpError) return json({ error: error.message }, error.status);
  console.error('Prompt Studio request failed:', error instanceof Error ? error.message : 'Unknown error');
  return json({ error: 'The request could not be completed. Please try again.' }, 500);
}
export async function readJson(request: Request) {
  const text = await request.text();
  if (text.length > 300000) throw new HttpError(413, 'This chain is too large.');
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'Invalid request body.'); }
}
