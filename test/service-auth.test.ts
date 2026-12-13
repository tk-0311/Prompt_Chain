import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { serviceHeaders, verifyServiceRequest } from '../lib/service-signature';
import { authenticatedClient } from '../lib/bearer-client';
import { captionRequest } from '../lib/caption-request';
const secret = 'ab'.repeat(32); const path = '/api/v1/captions'; const raw = '{"version":1,"surface":"humor_project"}'; const token = 'user-token'; const now = Date.now();
test('service signatures bind the exact body, user token, method, path and time', () => {
  const headers = serviceHeaders(path, raw, token, secret, now);
  const request = new Request(`https://studio.example.org${path}`, { method: 'POST', headers, body: raw });
  assert.equal(verifyServiceRequest(request, raw, secret, now), token);
  assert.equal(verifyServiceRequest(request, raw + ' ', secret, now), null);
  assert.equal(verifyServiceRequest(request, raw, 'cd'.repeat(32), now), null);
  assert.equal(verifyServiceRequest(request, raw, secret, now + 121000), null);
  assert.equal(verifyServiceRequest(new Request('https://studio.example.org/api/v1/catalog', { method: 'POST', headers }), raw, secret, now), null);
  assert.equal(verifyServiceRequest(new Request(request, { headers: { ...headers, Authorization: 'Bearer other-user' } }), raw, secret, now), null);
  assert.notEqual(serviceHeaders(path, raw, token, secret, now)['X-Prompt-Chain-Nonce'], headers['X-Prompt-Chain-Nonce']);
  assert.equal(verifyServiceRequest(new Request('https://studio.example.org'), raw, secret, now), null);
});
test('the installed Supabase SDK verifies the bearer token, then carries its identity into RLS', async () => {
  const seen: string[] = []; const id = crypto.randomUUID();
  const transport = (async (url, init) => {
    const request = new Request(url, init); seen.push(new URL(request.url).pathname); assert.equal(request.headers.get('authorization'), `Bearer ${token}`);
    return Response.json(request.url.includes('/auth/v1/user') ? { id, aud: 'authenticated', role: 'authenticated', email: 'fixture@example.org', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } : { surface: 'humor_project' });
  }) as typeof fetch;
  const { client, user } = await authenticatedClient('https://project.supabase.co', 'test-key', token, transport);
  assert.equal(user.id, id); await client.rpc('get_prompt_chain_for_surface', { p_surface: 'humor_project' });
  assert.deepEqual(seen, ['/auth/v1/user', '/rest/v1/rpc/get_prompt_chain_for_surface']);
  await assert.rejects(authenticatedClient('https://project.supabase.co', 'test-key', 'bad', (async () => Response.json({ message: 'Invalid token' }, { status: 401 })) as typeof fetch), /Sign in again/);
});
test('caption requests accept image bytes and a chain revision, never caller prompts or endpoints', () => {
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
  const input = { version: 1, surface: 'humor_project', chain_id: crypto.randomUUID(), revision: 1, style: 'all', image_hash: createHash('sha256').update(bytes).digest('hex'), image: { mime_type: 'image/png', base64: bytes.toString('base64') } };
  const parsed = captionRequest(input);
  assert.ok(parsed.image);
  assert.equal(parsed.image.mimeType, 'image/png');
  assert.equal(captionRequest({ ...input, image: undefined, cached_image_description: 'A cat on a desk.' }).cachedImageDescription, 'A cat on a desk.');
  assert.equal(captionRequest({ ...input, source_context: '  A campus event on Friday.  ' }).sourceContext, 'A campus event on Friday.');
  for (const context of ['', '  ', 12, 'x'.repeat(10001)]) assert.throws(() => captionRequest({ ...input, source_context: context }), /source context/);
  for (const changed of [{ ...input, steps: [] }, { ...input, prompt: 'Arbitrary prompt' }, { ...input, api_base_url: 'https://attacker.example.org' }, { ...input, image: { ...input.image, mime_type: 'image/jpeg' } }, { ...input, image: { mime_type: 'image/png', base64: 'not base64' } }, { ...input, image_hash: 'bad' }, { ...input, image_hash: '0'.repeat(64) }]) assert.throws(() => captionRequest(changed));
});
