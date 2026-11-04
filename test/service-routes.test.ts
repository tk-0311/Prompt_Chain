import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { serviceHeaders } from '../lib/service-signature';

test('production service routes verify app signatures, user sessions, surface access, quotas and credential preflight', async () => {
  const secret = 'ab'.repeat(32); const userId = crypto.randomUUID(); const modelId = crypto.randomUUID(); const chainId = crypto.randomUUID(); const stepId = crypto.randomUUID();
  let role = 'user'; let allowed = true; let authCalls = 0; let records = 0; let modelReads = 0;
  const chain = { id: chainId, revision: 1, name: 'Fixture captions', description: '', surface: 'humor_project', steps: [{ id: stepId, position: 0, title: 'Describe', prompt: 'Describe the image.', model_id: modelId, model: 'gemini-3.6-flash', include_image: true, output_type: 'text', enabled: true }] };
  const mock = createServer(async (request, response) => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}; const url = new URL(request.url!, 'http://localhost');
    let data: unknown = {};
    if (url.pathname === '/auth/v1/user') { authCalls++; if (request.headers.authorization === 'Bearer invalid') { response.statusCode = 401; data = { message: 'Invalid JWT' }; } else data = { id: userId, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }; }
    else if (url.pathname === '/rest/v1/profiles') data = { role, is_superadmin: role === 'admin' };
    else if (url.pathname === '/rest/v1/rpc/get_prompt_chain_for_surface') { if (body.p_surface === 'admin_panel' && role !== 'admin') { response.statusCode = 403; data = { code: '42501', message: 'Admin required' }; } else data = chain; }
    else if (url.pathname === '/rest/v1/rpc/claim_caption_attempt') data = allowed;
    else if (url.pathname === '/rest/v1/rpc/record_caption_chain_run') { records++; assert.equal(request.headers.authorization, 'Bearer fixture-user'); data = null; }
    else if (url.pathname === '/rest/v1/ai_models') { modelReads++; const model = { id: modelId, name: 'Gemini', provider: 'gemini', model_id: 'gemini-3.6-flash', api_base_url: null, has_api_key: false, encrypted_api_key: null }; data = url.searchParams.has('id') ? model : [model]; }
    else { response.statusCode = 404; data = { message: 'Unknown mock route' }; }
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(data));
  });
  mock.listen(0, '127.0.0.1'); await once(mock, 'listening'); const upstream = (mock.address() as { port: number }).port;
  const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening'); const port = (probe.address() as { port: number }).port; await new Promise<void>(resolve => probe.close(() => resolve()));
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], { env: { ...process.env, SUPABASE_URL: `http://127.0.0.1:${upstream}`, SUPABASE_PUBLISHABLE_KEY: 'fixture-key', AI_MODEL_ENCRYPTION_KEY: secret, GEMINI_API_KEY: '', OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '', XAI_API_KEY: '', GROK_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
  const body = { version: 1, surface: 'humor_project', chain_id: chainId, revision: 1, style: 'all', image: { mime_type: 'image/png', base64: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]).toString('base64') } };
  const send = (path: string, value: unknown, token = 'fixture-user') => { const raw = JSON.stringify(value); return fetch(base + path, { method: 'POST', headers: serviceHeaders(path, raw, token, secret), body: raw }); };
  try {
    let ready = false; for (let i = 0; i < 100; i++) { try { await fetch(base + '/api/v1/catalog'); ready = true; break; } catch { if (child.exitCode !== null) throw new Error(output); await new Promise(resolve => setTimeout(resolve, 50)); } } assert.ok(ready, output);
    const path = '/api/v1/captions';
    assert.equal((await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status, 401); assert.equal(authCalls, 0);
    assert.equal((await send(path, body, 'invalid')).status, 401); assert.equal(modelReads, 0);
    assert.equal((await send(path, { ...body, steps: [] })).status, 400); assert.equal(modelReads, 0);
    assert.equal((await send(path, { ...body, surface: 'admin_panel' })).status, 403);
    assert.equal((await send(path, { ...body, revision: 2 })).status, 409);
    allowed = false; assert.equal((await send(path, body)).status, 429); assert.equal(modelReads, 0); allowed = true;
    const missing = await send(path, body); const failure = await missing.json(); assert.equal(missing.status, 503); assert.equal(failure.failed_step.phase, 'credentials'); assert.equal(failure.failed_step.stepId, stepId); assert.equal(records, 1);
    assert.equal((await send('/api/v1/catalog', { version: 1 })).status, 403); role = 'admin';
    const response = await send('/api/v1/catalog', { version: 1 }); const catalog = await response.json(); assert.equal(response.status, 200); assert.equal(catalog.models[0].capabilities.image_input, true); assert.equal(catalog.models[0].configured, false); assert.doesNotMatch(JSON.stringify(catalog), /encrypted_api_key|fixture-user|ab{10}/);
  } finally {
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
    await new Promise<void>((resolve, reject) => mock.close(error => error ? reject(error) : resolve()));
  }
});
