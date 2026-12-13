import 'server-only';
import { authenticatedClient } from './bearer-client';
import { getSupabaseConfig } from './supabase-config';
import { verifyServiceRequest } from './service-signature';
import { HttpError } from './server';
import { attachTelemetryClient } from './telemetry';

export async function serviceIdentity(request: Request) {
  const limit = 4.2 * 1024 * 1024;
  if (Number(request.headers.get('content-length')) > limit) throw new HttpError(413, 'The request exceeds the image size limit.');
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new HttpError(415, 'Use a JSON request.');
  const reader = request.body?.getReader(); if (!reader) throw new HttpError(400, 'Missing request body.');
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > limit) { await reader.cancel(); throw new HttpError(413, 'The request exceeds the image size limit.'); } chunks.push(value); }
  const raw = Buffer.concat(chunks).toString('utf8');
  let token: string | null;
  try { token = verifyServiceRequest(request, raw); } catch { throw new HttpError(503, 'Prompt Studio’s shared application key is not configured.'); }
  if (!token) throw new HttpError(401, 'The calling application could not be verified.');
  const { url, key } = getSupabaseConfig();
  let identity;
  try { identity = await authenticatedClient(url, key, token); }
  catch { throw new HttpError(401, 'Sign in again before generating captions.'); }
  attachTelemetryClient(identity.client);
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid request body.'); }
  if (!body || Array.isArray(body) || body.version !== 1) throw new HttpError(400, 'Unsupported Prompt Studio API version.');
  return { ...identity, body };
}
