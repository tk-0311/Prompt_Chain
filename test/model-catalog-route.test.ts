import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createServerClient } from '@supabase/ssr';
import { decryptApiKey } from '../lib/api-key-crypto';
import type { AiModel } from '../lib/models';

test('production model catalog routes authorize requests and keep model keys out of responses', async () => {
  const encryptionKey = 'ab'.repeat(32);
  const apiKey = 'catalog-fixture-credential';
  const userId = crypto.randomUUID();
  const provider = {
    id: crypto.randomUUID(),
    name: 'Fixture provider',
    provider: 'openai_compatible' as const,
    api_base_url: 'https://api.groq.com/openai/v1',
    catalog_revision: 1,
  };
  let model: (AiModel & { provider_id: string; catalog_revision: number; encrypted_api_key: string }) | undefined;
  let superadmin = true;
  let providerExists = false;
  let nextError: string | undefined;
  let catalogReads = 0;
  const mutations: { body: Record<string, unknown>; authorization: string | undefined }[] = [];
  const telemetry: unknown[] = [];
  const unexpectedPaths: string[] = [];
  const mock = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const url = new URL(request.url!, 'http://localhost');
    let data: unknown;
    if (url.pathname === '/auth/v1/user') {
      data = { id: userId, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
    } else if (url.pathname === '/rest/v1/profiles') {
      data = { is_superadmin: superadmin };
    } else if (request.method === 'GET' && url.pathname === '/rest/v1/ai_model_providers') {
      catalogReads++;
      const results = providerExists ? [provider] : [];
      const filter = url.searchParams.get('id');
      data = filter ? results.find(row => filter === `eq.${row.id}`) ?? null : results;
    } else if (request.method === 'GET' && url.pathname === '/rest/v1/ai_models') {
      catalogReads++;
      const results = model ? [model] : [];
      const filter = url.searchParams.get('id');
      data = filter ? results.find(row => filter === `eq.${row.id}`) ?? null : results;
    } else if (url.pathname.startsWith('/rest/v1/rpc/record_app_telemetry_')) {
      telemetry.push(body);
      data = null;
    } else if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/prompt_studio_mutate_model_catalog') {
      mutations.push({ body, authorization: request.headers.authorization });
      if (nextError) {
        response.statusCode = 400;
        data = { code: nextError, message: 'Private database details' };
        nextError = undefined;
      } else {
        data = { id: body.p_id };
      }
    } else {
      unexpectedPaths.push(url.pathname);
      response.statusCode = 404;
      data = { message: 'Unexpected mock request' };
    }
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(data));
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  const upstream = `http://127.0.0.1:${(mock.address() as { port: number }).port}`;
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const origin = `http://127.0.0.1:${port}`;
  const path = origin + '/api/model-catalog';
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    env: { ...process.env, SUPABASE_URL: upstream, SUPABASE_PUBLISHABLE_KEY: 'fixture-key', APP_URL: origin, AI_MODEL_ENCRYPTION_KEY: encryptionKey },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });

  try {
    const anonymous = await (async () => {
      for (let attempt = 0; attempt < 100; attempt++) {
        try { return await fetch(path); }
        catch {
          if (child.exitCode !== null) break;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      }
      assert.fail(output || 'Prompt Studio did not start.');
    })();
    assert.equal(anonymous.status, 401);

    const jar = new Map<string, string>();
    const sessionClient = createServerClient(upstream, 'fixture-key', { cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: values => { for (const { name, value } of values) jar.set(name, value); },
    } });
    const jwt = [
      { alg: 'HS256', typ: 'JWT' },
      { sub: userId, aud: 'authenticated', role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 },
    ].map(part => Buffer.from(JSON.stringify(part)).toString('base64url')).concat(Buffer.from('fixture-signature').toString('base64url')).join('.');
    const session = await sessionClient.auth.setSession({ access_token: jwt, refresh_token: 'fixture-refresh' });
    assert.equal(session.error, null);
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    const read = () => fetch(path, { headers: { Cookie: cookie } });
    const write = (method: string, value: unknown, requestOrigin = origin) => fetch(path, {
      method,
      headers: { Cookie: cookie, Origin: requestOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    });

    const providerInput = {
      resource: 'provider',
      name: provider.name,
      provider: provider.provider,
      api_base_url: provider.api_base_url + '/',
    };
    superadmin = false;
    assert.equal((await read()).status, 403);
    assert.equal((await write('POST', providerInput)).status, 403);
    superadmin = true;
    assert.equal((await write('POST', providerInput, 'https://other.example.org')).status, 403);
    assert.equal(catalogReads, 0);
    assert.equal(mutations.length, 0);

    const created = await write('POST', providerInput);
    assert.equal(created.status, 201);
    provider.id = (await created.json()).id;
    assert.deepEqual(mutations[0].body, {
      p_resource: 'provider', p_action: 'create', p_id: provider.id, p_revision: null,
      p_values: { name: provider.name, provider: provider.provider, api_base_url: provider.api_base_url },
    });
    providerExists = true;

    const renamedProvider = { ...providerInput, id: provider.id, revision: provider.catalog_revision, name: 'Updated provider' };
    assert.equal((await write('PATCH', renamedProvider)).status, 200);
    assert.equal(mutations.at(-1)!.body.p_revision, provider.catalog_revision);
    provider.name = renamedProvider.name;
    provider.catalog_revision++;

    const modelInput = {
      resource: 'model',
      name: 'Fixture model',
      model_id: 'openai/gpt-oss-20b',
      provider_id: provider.id,
      api_key: apiKey,
    };
    assert.equal((await write('POST', { ...modelInput, api_key: undefined })).status, 400);
    assert.equal(mutations.length, 2);
    const saved = await write('POST', modelInput);
    assert.equal(saved.status, 201);
    assert.doesNotMatch(await saved.text(), /catalog-fixture-credential|encrypted_api_key/);
    const writeCall = mutations.at(-1)!;
    const modelValues = writeCall.body.p_values as Record<string, unknown>;
    assert.equal(writeCall.authorization, `Bearer ${jwt}`);
    assert.equal(modelValues.provider_id, provider.id);
    assert.equal(modelValues.provider_revision, provider.catalog_revision);
    assert.equal(typeof modelValues.encrypted_api_key, 'string');
    assert.doesNotMatch(JSON.stringify(writeCall.body), /catalog-fixture-credential/);
    model = {
      id: String(writeCall.body.p_id),
      name: modelInput.name,
      model_id: modelInput.model_id,
      provider: provider.provider,
      provider_id: provider.id,
      api_base_url: provider.api_base_url,
      catalog_revision: 1,
      has_api_key: true,
      encrypted_api_key: String(modelValues.encrypted_api_key),
    };
    assert.equal(decryptApiKey(model.encrypted_api_key, model, encryptionKey), apiKey);

    const listed = await read();
    assert.equal(listed.status, 200);
    assert.match(listed.headers.get('cache-control')!, /no-store/);
    const catalog = await listed.json();
    assert.deepEqual(catalog.providers, [provider]);
    assert.equal(catalog.models[0].id, model.id);
    assert.equal(catalog.models[0].provider_id, provider.id);
    assert.equal(catalog.models[0].has_api_key, true);
    assert.equal(catalog.models[0].configured, true);
    assert.doesNotMatch(JSON.stringify(catalog), /catalog-fixture-credential|encrypted_api_key|v1\.[A-Za-z0-9_-]+\./);

    nextError = '40001';
    const stale = await write('PATCH', {
      ...providerInput, id: provider.id, revision: provider.catalog_revision - 1,
    });
    assert.equal(stale.status, 409);
    assert.doesNotMatch(await stale.text(), /Private database details/);

    nextError = '23503';
    const inUse = await write('DELETE', { resource: 'provider', id: provider.id, revision: provider.catalog_revision });
    assert.equal(inUse.status, 409);
    assert.doesNotMatch(await inUse.text(), /Private database details/);

    const renamedModel = { ...modelInput, id: model.id, revision: model.catalog_revision, name: 'Updated model', api_key: undefined };
    assert.equal((await write('PATCH', renamedModel)).status, 200);
    assert.equal(mutations.at(-1)!.body.p_revision, model.catalog_revision);
    assert.deepEqual(mutations.at(-1)!.body.p_values, {
      name: renamedModel.name, model_id: model.model_id, provider_id: provider.id, provider_revision: provider.catalog_revision,
    });
    model.catalog_revision++;
    assert.equal((await write('DELETE', { resource: 'model', id: model.id, revision: model.catalog_revision })).status, 200);
    assert.equal((await write('DELETE', { resource: 'provider', id: provider.id, revision: provider.catalog_revision })).status, 200);
    assert.doesNotMatch(JSON.stringify(telemetry), /catalog-fixture-credential|encrypted_api_key|v1\.[A-Za-z0-9_-]+\./);
    assert.deepEqual(unexpectedPaths, []);
  } finally {
    child.kill('SIGTERM');
    if (child.exitCode === null) await once(child, 'exit');
    await new Promise<void>(resolve => mock.close(() => resolve()));
  }
});
