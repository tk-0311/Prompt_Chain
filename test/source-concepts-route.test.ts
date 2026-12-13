import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { serviceHeaders } from '../lib/service-signature';
import { encryptApiKey } from '../lib/api-key-crypto';

test('production source-concept route verifies signatures, Admin access, saved revisions and credential preflight', async () => {
  const secret = 'ab'.repeat(32), userId = crypto.randomUUID(), modelId = crypto.randomUUID(), chainId = crypto.randomUUID();
  let admin = true, credentialsReady = false, authReads = 0, modelReads = 0, keywordReads = 0, keywordUnavailable = false;
  const metrics: Record<string, unknown>[] = [], unexpectedBusinessWrites: string[] = [];
  const chain = { id: chainId, revision: 2, name: 'Saved concepts', description: '', steps: [
    { id: crypto.randomUUID(), position: 0, title: 'Source angle', prompt: 'Find the tension in {{input}}.', model_id: modelId, model: 'gemini-3.1-flash-lite', include_image: false, output_type: 'text', enabled: true },
    { id: crypto.randomUUID(), position: 1, title: 'Concept options', prompt: 'Write concepts from {{previous}}.', model_id: modelId, model: 'gemini-3.1-flash-lite', include_image: false, output_type: 'text', enabled: true },
  ] };
  const upstream = createServer(async (request, response) => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const url = new URL(request.url!, 'http://localhost'); let data: unknown;
    if (url.pathname === '/auth/v1/user') {
      authReads++;
      if (request.headers.authorization === 'Bearer invalid') { response.statusCode = 401; data = { message: 'Invalid JWT' }; }
      else data = { id: userId, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
    } else if (url.pathname === '/rest/v1/rpc/is_admin') data = admin;
    else if (url.pathname === '/rest/v1/rpc/admin_get_source_concept_chain') { assert.equal(body.p_chain_id, chainId); data = chain; }
    else if (url.pathname === '/rest/v1/rpc/admin_list_meme_keywords') {
      keywordReads++;
      if (keywordUnavailable) { response.statusCode = 400; data = { code: '42501', message: 'Private catalog denial.' }; }
      else data = { keywords: [] };
    }
    else if (url.pathname === '/rest/v1/ai_models') {
      modelReads++;
      const metadata = { id: modelId, name: 'Saved model', provider: 'gemini' as const, model_id: 'gemini-3.1-flash-lite', api_base_url: null };
      const model = { ...metadata, has_api_key: credentialsReady, encrypted_api_key: credentialsReady ? encryptApiKey('test-provider-key', metadata, secret) : null };
      data = url.searchParams.has('id') ? model : [model];
    } else if (url.pathname === '/rest/v1/rpc/record_app_telemetry_v4') {
      assert.equal(request.method, 'POST');
      assert.equal(request.headers.authorization, 'Bearer fixture-user', 'telemetry uses only the already verified calling identity');
      assert.deepEqual(Object.keys(body).sort(), ['p_activity', 'p_chain_context', 'p_duration_ms', 'p_error_category', 'p_http_status', 'p_method', 'p_model', 'p_provider_status', 'p_route', 'p_success', 'p_surface']);
      assert.equal(body.p_route, 'studio.service.source-concepts');
      assert.equal(body.p_method, 'POST');
      assert.equal(body.p_surface, 'prompt_studio');
      assert.equal(body.p_activity, 'ai');
      assert.ok(Number.isInteger(body.p_duration_ms) && body.p_duration_ms >= 0 && body.p_duration_ms <= 3600000);
      assert.doesNotMatch(JSON.stringify(body), /test-provider-key|fixture-user|Private catalog denial|A campus story|A student beside books/);
      assert.equal(JSON.stringify(body).includes(userId), false, 'metrics never contain the caller ID');
      metrics.push(body); data = null;
    } else {
      if (request.method !== 'GET') unexpectedBusinessWrites.push(url.pathname);
      assert.fail(`Unexpected mock business write or route: ${url.pathname}`);
    }
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(data));
  });
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const upstreamPort = (upstream.address() as { port: number }).port;
  const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const port = (probe.address() as { port: number }).port; await new Promise<void>(resolve => probe.close(() => resolve()));
  const base = `http://127.0.0.1:${port}`, path = '/api/v1/source-concepts';
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    env: { ...process.env, APP_URL: base, SUPABASE_URL: `http://127.0.0.1:${upstreamPort}`, SUPABASE_PUBLISHABLE_KEY: 'fixture-key', AI_MODEL_ENCRYPTION_KEY: secret, GEMINI_API_KEY: '', OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '', XAI_API_KEY: '', GROK_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
  const body = { version: 1, chain_id: chainId, revision: 2, source_context: '{"kind":"article","title":"A campus story"}', templates: [{ id: crypto.randomUUID(), name: 'Saved template', description: 'A student beside books.', required_lines: 1 }] };
  const send = (value: unknown, token = 'fixture-user') => { const raw = JSON.stringify(value); return fetch(base + path, { method: 'POST', headers: serviceHeaders(path, raw, token, secret), body: raw }); };
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try { await fetch(base + path); ready = true; break; }
      catch { if (child.exitCode !== null) throw Error(output); await new Promise(resolve => setTimeout(resolve, 50)); }
    }
    assert.ok(ready, output);
    assert.equal((await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status, 401);
    assert.equal(authReads, 0);
    assert.equal(metrics.length, 0, 'invalid service signatures are not attributed to an authenticated application request');
    assert.equal((await send(body, 'invalid')).status, 401); assert.equal(modelReads, 0);
    assert.equal(metrics.length, 0, 'failed JWT verification cannot write authenticated telemetry');
    admin = false; assert.equal((await send(body)).status, 403); admin = true;
    assert.equal((await send({ ...body, prompt: 'override' })).status, 400);
    assert.equal((await send({ ...body, caption_options_per_image: 2 })).status, 400);
    assert.equal((await send({ ...body, caption_metadata: false })).status, 400);
    assert.equal((await send({ ...body, keyword_catalog: [] })).status, 400);
    assert.equal((await send({ ...body, revision: 3 })).status, 409);
    assert.equal(modelReads, 0);
    const beforePreflight = metrics.length;
    const missing = await send(body), failure = await missing.json();
    assert.equal(missing.status, 503); assert.equal(failure.failed_step.phase, 'credentials');
    assert.doesNotMatch(JSON.stringify(failure), /test-provider-key|fixture-user|ab{10}/);
    assert.equal(metrics.length, beforePreflight + 1, 'one handled request failure creates exactly one metric');
    const preflightMetric = metrics.at(-1)!;
    assert.equal(preflightMetric.p_http_status, 503);
    assert.equal(preflightMetric.p_success, false);
    assert.equal(preflightMetric.p_error_category, 'chain_credentials_error');
    assert.equal(preflightMetric.p_model, 'gemini-3.1-flash-lite');
    assert.equal(preflightMetric.p_provider_status, null, 'credential preflight never attempted a provider request');
    const context = preflightMetric.p_chain_context as Record<string, unknown>;
    assert.equal(context.surface, 'prompt_studio');
    assert.equal(context.phase, 'credentials');
    assert.equal(context.stepIndex, 1);
    assert.equal(context.stepCount, 2);
    const multiple = await send({ ...body, caption_options_per_image: 3 });
    assert.equal(multiple.status, 503); assert.equal((await multiple.json()).failed_step.phase, 'credentials');
    assert.equal(keywordReads, 0, 'legacy modes never read the keyword catalog');
    const metadata = await send({ ...body, caption_options_per_image: 3, caption_metadata: true });
    assert.equal(metadata.status, 503); assert.equal((await metadata.json()).failed_step.phase, 'credentials');
    assert.equal(keywordReads, 1, 'metadata requests read the authenticated canonical catalog');
    const classify = await send({ ...body, caption_metadata: true, existing_captions: [{ template_id: body.templates[0].id, caption: 'This human caption can contain more than seven words without being changed.' }] });
    assert.equal(classify.status, 503); assert.equal((await classify.json()).failed_step.phase, 'credentials');
    assert.equal(keywordReads, 2);
    keywordUnavailable = true;
    const beforeCatalogDenial = modelReads, denied = await send({ ...body, caption_metadata: true });
    assert.equal(denied.status, 403); assert.equal(modelReads, beforeCatalogDenial);
    assert.doesNotMatch(JSON.stringify(await denied.json()), /Private catalog denial/);
    keywordUnavailable = false;
    // A configured provider key must never let this isolated route test reach
    // a real provider. An incompatible saved step rejects before key loading.
    chain.steps[0].include_image = true; credentialsReady = true;
    const beforeInvalid = modelReads, incompatible = await send(body);
    assert.equal(incompatible.status, 503); assert.equal(modelReads, beforeInvalid);
    assert.match((await incompatible.json()).error, /text steps/);
    assert.deepEqual(unexpectedBusinessWrites, [], 'measuring failures never writes drafts, history, source state or publications');
  } finally {
    child.kill('SIGTERM'); if (child.exitCode === null) await once(child, 'exit');
    await new Promise<void>(resolve => upstream.close(() => resolve()));
  }
});
