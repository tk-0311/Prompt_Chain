import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { serviceHeaders } from '../lib/service-signature';
import { createServerClient } from '@supabase/ssr';
import { encryptApiKey } from '../lib/api-key-crypto';
import { createHash } from 'node:crypto';

test('production service routes verify app signatures, user sessions, surface access, quotas and credential preflight', async () => {
  const secret = 'ab'.repeat(32); const userId = crypto.randomUUID(); const modelId = crypto.randomUUID(); const chainId = crypto.randomUUID(); const stepId = crypto.randomUUID();
  let role = 'user'; let allowed = true; let authCalls = 0; let records = 0; let modelReads = 0;
  let studioAccess: boolean | null = null; let credentialsReady = false; let assignmentWrites = 0;
  const alternativeId = crypto.randomUUID(); const alternativeStepId = crypto.randomUUID();
  const textChainId = crypto.randomUUID(); const imageChainId = crypto.randomUUID();
  let runMutationError:string|null=null;
  let runCostColumnAvailable = false, legacyRunReads = 0;
  let nativeRunInserts = 0; let appResponseReads = 0;
  let metricsReads = 0;
  let failMetricsPage = false;
  let publicationError: string | null = null; let publicationCalls = 0;
  let draftWrites = 0; let draftMutationError: string | null = null;
  const deletedDrafts = new Set<string>(); const savedPhotoId = crypto.randomUUID();
  let savedMediaReads = 0; let savedImageSigns = 0; let missingSavedImages = false;
  const nativeRuns = new Map<string, Record<string, unknown>>();
  const appResponseSummary = { id: crypto.randomUUID(), surface: 'admin_panel', status: 'completed', step_count: 1, duration_ms: 42, failure_phase: null, created_at: '2026-11-04T12:00:00Z' };
  const cost = { inputTokens: 1000, cachedInputTokens: 0, outputTokens: 100, reasoningTokens: 50, estimatedCostUsd: 0.001125 };
  const appResponse = { ...appResponseSummary, steps: [{ index: 1, position: 1, title: 'Captions', model: 'gemini-3.6-flash', modelName: 'Gemini', provider: 'gemini', includeImage: true, status: 'completed', response: 'Visible fixture caption response.', durationMs: 42, costAttempts: [cost] }] };
  const recent = new Date(Date.now() - 86_400_000).toISOString().replace('Z', '123+00:00');
  const metricRuns = [
    { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', surface: 'admin_panel', created_at: recent, status: 'completed', duration_ms: 40, step_count: 1, status_0: 'completed', cost_0: [cost] },
    { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', surface: 'humor_project', created_at: recent, status: 'completed', duration_ms: 42, step_count: 1, status_0: 'completed', cost_0: [cost] },
    { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', surface: 'humor_project', created_at: recent, status: 'failed', duration_ms: 58, step_count: 1, status_0: 'failed', cost_0: null },
    { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', surface: 'humor_project', created_at: new Date(Date.now() - 90 * 86_400_000).toISOString(), status: 'completed', duration_ms: 200, step_count: 1, status_0: 'completed', cost_0: null },
  ];
  const publishedMedia = Array.from({ length: 25 }, (_, index) => ({
    id: crypto.randomUUID(), prompt: 'Caption chain: Describe → Captions', caption: `Published fixture caption ${index + 1}.`,
    style: 'dry', model: 'gemini-3.6-flash', created_at: new Date(Date.UTC(2026, 10, 5, 10, 0, 60 - index)).toISOString(),
    image_path: `${userId}/published-${index}.png`, user_id: userId,
  }));
  const draftMedia = Array.from({ length: 25 }, (_, index) => ({
    id: crypto.randomUUID(), prompt: 'Caption chain: Describe → Captions',
    captions: [`Draft ${index + 1}: a keyboard manager.`, `Draft ${index + 1}: on a paws break.`, `Draft ${index + 1}: nine lives, one deadline.`],
    style: 'dry', model: 'gemini-3.6-flash', created_at: new Date(Date.UTC(2026, 10, 5, 11, 0, 60 - index)).toISOString(),
    image_path: `${userId}/draft-${index}.png`, published_generation_id: null, selected_index: null, user_id: userId, edit_revision: 1,
  }));
  const assignments = ['admin_panel', 'humor_project'].map(surface => ({ surface, chain_id: chainId, updated_at: '2026-11-04T23:37:32.123456+00:00' }));
  const chain = { id: chainId, revision: 1, name: 'Fixture captions', description: '', surface: 'humor_project', steps: [{ id: stepId, position: 0, title: 'Describe', prompt: 'Describe the image.', model_id: modelId, model: 'gemini-3.6-flash', include_image: true, output_type: 'text', enabled: true }] };
  const textChain = { id: textChainId, revision: 1, name: 'Prompt only', description: '', prompt_chain_steps: [{ ...chain.steps[0], include_image: false, prompt: 'Write five funny cat captions.' }] };
  const imageChain = { id: imageChainId, revision: 1, name: 'Image required', description: '', prompt_chain_steps: chain.steps };
  const mock = createServer(async (request, response) => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}; const url = new URL(request.url!, 'http://localhost');
    let data: unknown = {};
    if (url.pathname === '/auth/v1/user') { authCalls++; if (request.headers.authorization === 'Bearer invalid') { response.statusCode = 401; data = { message: 'Invalid JWT' }; } else data = { id: userId, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }; }
    else if (url.pathname === '/rest/v1/profiles') data = { role, is_superadmin: studioAccess ?? role === 'admin' };
    else if (url.pathname === '/rest/v1/rpc/studio_publish_caption_draft') {
      publicationCalls++; assert.equal(body.p_draft_id,draftMedia[0].id); assert.equal(body.p_choice_index,0); assert.equal(body.p_expected_revision,1);
      if(publicationError){response.statusCode=400;data={code:publicationError,message:'Private publication failure'};}else data=publishedMedia[0].id;
    }
    else if (url.pathname === '/rest/v1/rpc/get_saved_image') data = { id: savedPhotoId, bucket: 'caption-images', name: `${userId}/draft-0.png`, size: 12, mime: 'image/png', updatedAt: '2026-11-05T12:00:00Z', owned: true };
    else if (url.pathname.startsWith('/storage/v1/object/caption-images/')) {
      response.setHeader('Content-Type','image/png'); response.end(Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0])); return;
    }
    else if (url.pathname === '/rest/v1/rpc/save_caption_draft') {
      draftWrites++; Object.assign(draftMedia[0],{captions:body.p_captions,prompt:body.p_prompt,model:body.p_model,style:body.p_style,image_path:body.p_image_path}); data=draftMedia[0].id;
    }
    else if (['/rest/v1/rpc/studio_update_caption_draft','/rest/v1/rpc/studio_delete_caption_draft'].includes(url.pathname)) {
      draftWrites++; const row=draftMedia.find(row=>row.id===body.p_draft_id&&!deletedDrafts.has(row.id));
      const issue=draftMutationError ?? (row&&row.edit_revision!==body.p_expected_revision?'40001':null);
      if(issue) {response.statusCode=400;data={code:issue,message:'Private database failure must never reach the caller.'};}
      else if(url.pathname.endsWith('studio_update_caption_draft')) {
        if(row)Object.assign(row,{captions:body.p_captions,prompt:body.p_prompt,model:body.p_model,style:body.p_style,image_path:body.p_image_path??row.image_path,edit_revision:row.edit_revision+1}); data=row?.id??null;
      } else {data=!!row;if(row)deletedDrafts.add(row.id);}
    }
    else if (url.pathname === '/rest/v1/prompt_chain_assignments') data = assignments;
    else if (url.pathname === '/rest/v1/prompt_chains') {
      const id = url.searchParams.get('id');
      data = id === `eq.${alternativeId}` ? { id: alternativeId, revision: 2, name: 'Alternate captions', description: '', prompt_chain_steps: [{ ...chain.steps[0], id: alternativeStepId }] }
        : id === `eq.${textChainId}` ? textChain : id === `eq.${imageChainId}` ? imageChain : null;
    }
    else if (url.pathname === '/rest/v1/rpc/update_prompt_chain_run' || url.pathname === '/rest/v1/rpc/delete_prompt_chain_run') {
      const row=nativeRuns.get(body.p_id);const code=runMutationError??(row&&row.edit_revision!==body.p_revision?'40001':null);
      if(code){response.statusCode=400;data={code,message:'Private run error'};}
      else if(url.pathname.endsWith('update_prompt_chain_run')){if(row){Object.assign(row,{display_name:body.p_name,input_text:body.p_input,notes:body.p_notes,edit_revision:Number(row.edit_revision)+1});data=body.p_id;}else data=null;}
      else {data=nativeRuns.delete(body.p_id);}
    }
    else if (url.pathname === '/rest/v1/prompt_chain_runs') {
      if (request.method === 'POST') {
        nativeRunInserts++;
        assert.equal(body.created_by, userId);
        nativeRuns.set(body.id, { ...body, display_name:null,notes:'',edit_revision:1,status: 'queued', next_step: 0, error: null, created_at: new Date().toISOString(), prompt_chain_run_steps: [] });
        data = null;
      } else if (!runCostColumnAvailable && url.searchParams.get('select')?.includes('cost_attempt')) {
        response.statusCode = 400; data = { code: '42703', message: 'column prompt_chain_run_steps.cost_attempt does not exist' };
      } else {
        if (!runCostColumnAvailable) legacyRunReads++;
        const id = url.searchParams.get('id');
        const rows = id ? [nativeRuns.get(id.slice(3))].filter(Boolean) : [...nativeRuns.values()];
        data = request.headers.accept?.includes('vnd.pgrst.object') ? rows[0] ?? null : rows;
      }
    }
    else if (url.pathname === '/rest/v1/ai_caption_chain_runs') {
      appResponseReads++;
      const columns = url.searchParams.get('select')?.split(',') ?? [];
      const id = url.searchParams.get('id');
      if (columns.includes('cost_0:steps->0->costAttempts')) {
        metricsReads++;
        assert.equal(request.method, 'GET');
        assert.ok(!columns.includes('steps') && !columns.includes('user_id'));
        assert.ok(columns.includes('status_19:steps->19->>status'));
        assert.equal(url.searchParams.get('order'), 'created_at.desc,id.desc');
        const surface = url.searchParams.get('surface');
        const dates = url.searchParams.getAll('created_at');
        assert.ok(dates.some(filter => filter.startsWith('lte.')));
        const from = dates.find(filter => filter.startsWith('gte.'))?.slice(4);
        let rows = metricRuns.filter(run => (!surface || surface === `eq.${run.surface}`) && (!from || Date.parse(run.created_at) >= Date.parse(from)));
        const cursor = url.searchParams.get('or');
        if (cursor) {
          const index = rows.findIndex(run => cursor === `(created_at.lt.${run.created_at},and(created_at.eq.${run.created_at},id.lt.${run.id}))`);
          assert.ok(index >= 0, 'use the exact timestamp and ID as the pagination cursor');
          rows = rows.slice(index + 1);
          if (failMetricsPage) {
            response.statusCode = 500;
            response.setHeader('Content-Type', 'application/json');
            response.end(JSON.stringify({ code: 'XX000', message: 'private database problem' }));
            return;
          }
        }
        data = rows.slice(0, 1); // Exercise a Data API row cap below the requested page size.
      } else if (id) {
        assert.equal(url.searchParams.get('select')?.split(',').includes('steps'), true);
        data = id === `eq.${appResponse.id}` ? appResponse : null;
      } else {
        assert.equal(url.searchParams.get('select')?.split(',').includes('steps'), false, 'list queries must not load private response bodies');
        const surface = url.searchParams.get('surface');
        data = surface && surface !== `eq.${appResponse.surface}` ? [] : [appResponseSummary];
      }
    }
    else if (url.pathname === '/rest/v1/prompt_chain_published_media') {data=[{published:publishedMedia[0]}];}
    else if (url.pathname === '/rest/v1/prompt_chain_caption_media') {
      assert.equal(url.searchParams.get('chain_id'), `eq.${chainId}`);
      data = [{draft:draftMedia[3]}];
    }
    else if (url.pathname === '/rest/v1/ai_generations' || url.pathname === '/rest/v1/caption_drafts') {
      savedMediaReads++;
      const rows = url.pathname.endsWith('/ai_generations') ? publishedMedia : draftMedia;
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? rows.length);
      const columns = url.searchParams.get('select')?.split(',') ?? [];
      if (url.pathname.endsWith('/ai_generations') && columns.some(column => ['prompt', 'model', 'user_id', '*'].includes(column))) {
        response.statusCode = 403; data = { code: '42501', message: 'Private generation columns are not selectable' };
      } else if (url.searchParams.has('id')) data = rows.find(row => `eq.${row.id}` === url.searchParams.get('id') && !deletedDrafts.has(row.id)) ?? null;
      else data = rows.filter(row => !deletedDrafts.has(row.id)).slice(offset, offset + limit);
    }
    else if (url.pathname.startsWith('/storage/v1/object/sign/caption-images/')) {
      savedImageSigns++;
      assert.equal(body.expiresIn, 3600);
      if (missingSavedImages) { response.statusCode = 404; data = { statusCode: '404', error: 'not_found', message: 'Object not found' }; }
      else data = { signedURL: `${url.pathname.slice('/storage/v1'.length)}?token=fixture-signed-image` };
    }
    else if (url.pathname === '/rest/v1/rpc/assign_prompt_chain') {
      const current = assignments.find(item => item.surface === body.p_surface)!;
      if (current.chain_id !== body.p_expected_chain_id || current.updated_at !== body.p_expected_updated_at) { response.statusCode = 409; data = { code: '40001', message: 'Changed' }; }
      else { assignmentWrites++; current.chain_id = body.p_chain_id; current.updated_at = '2026-11-04T23:37:32.123457+00:00'; data = current; }
    }
    else if (url.pathname === '/rest/v1/rpc/get_prompt_chain_for_surface') { if (body.p_surface === 'admin_panel' && role !== 'admin') { response.statusCode = 403; data = { code: '42501', message: 'Admin required' }; } else data = chain; }
    else if (url.pathname === '/rest/v1/rpc/is_admin') data = role === 'admin';
    else if (url.pathname === '/rest/v1/rpc/admin_get_source_chain') { assert.equal(body.p_chain_id, chainId); data = chain; }
    else if (url.pathname === '/rest/v1/rpc/claim_caption_attempt') data = allowed;
    else if (url.pathname === '/rest/v1/rpc/record_caption_chain_run') { records++; assert.equal(request.headers.authorization, 'Bearer fixture-user'); data = null; }
    else if (url.pathname === '/rest/v1/ai_models') { modelReads++; const metadata = { id: modelId, name: 'Gemini', provider: 'gemini' as const, model_id: 'gemini-3.6-flash', api_base_url: null }; const model = { ...metadata, has_api_key: credentialsReady, encrypted_api_key: credentialsReady ? encryptApiKey('fixture-provider-key', metadata, secret) : null }; data = url.searchParams.has('id') ? model : [model]; }
    else { response.statusCode = 404; data = { message: 'Unknown mock route' }; }
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(data));
  });
  mock.listen(0, '127.0.0.1'); await once(mock, 'listening'); const upstream = (mock.address() as { port: number }).port;
  const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening'); const port = (probe.address() as { port: number }).port; await new Promise<void>(resolve => probe.close(() => resolve()));
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], { env: { ...process.env, SUPABASE_URL: `http://127.0.0.1:${upstream}`, SUPABASE_PUBLISHABLE_KEY: 'fixture-key', APP_URL: base, AI_MODEL_ENCRYPTION_KEY: secret, GEMINI_API_KEY: '', OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '', XAI_API_KEY: '', GROK_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
  const imageBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
  const body = { version: 1, surface: 'humor_project', chain_id: chainId, revision: 1, style: 'all', image_hash: createHash('sha256').update(imageBytes).digest('hex'), image: { mime_type: 'image/png', base64: imageBytes.toString('base64') } };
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
    const sourcePath = '/api/v1/source-captions';
    const sourceBody = { version: 1, image_hash: body.image_hash, chain_id: chainId, revision: 1, style: 'all', image: body.image, source_context: 'A free library study break on Friday.' };
    assert.equal((await fetch(base + sourcePath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sourceBody) })).status, 401);
    assert.equal((await send(sourcePath, sourceBody, 'invalid')).status, 401);
    const readsBeforeSource = modelReads;
    role = 'user'; assert.equal((await send(sourcePath, sourceBody)).status, 403); role = 'admin';
    assert.equal((await send(sourcePath, { ...sourceBody, prompt: 'override saved prompt' })).status, 400);
    assert.equal((await send(sourcePath, { ...sourceBody, revision: 2 })).status, 409);
    allowed = false; assert.equal((await send(sourcePath, sourceBody)).status, 429); allowed = true;
    assert.equal(modelReads, readsBeforeSource, 'source access, input, revision and allowance checks precede model access');
    const sourceMissing = await send(sourcePath, sourceBody); const sourceFailure = await sourceMissing.json();
    assert.equal(sourceMissing.status, 503); assert.equal(sourceFailure.failed_step.phase, 'credentials');
    assert.equal(records, 2);
    const descriptionPath = '/api/v1/image-description';
    const descriptionBody = { version: 1, image: body.image };
    assert.equal((await fetch(base + descriptionPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(descriptionBody) })).status, 401);
    assert.equal((await send(descriptionPath, descriptionBody, 'invalid')).status, 401);
    role = 'user'; assert.equal((await send(descriptionPath, descriptionBody)).status, 403); role = 'admin';
    assert.equal((await send(descriptionPath, { ...descriptionBody, model: 'override' })).status, 400);
    const descriptionMissing = await send(descriptionPath, descriptionBody);
    assert.equal(descriptionMissing.status, 503);
    assert.match((await descriptionMissing.json()).error, /Gemini 3.1 Flash-Lite/);
    const suggestionsPath = '/api/v1/source-suggestions';
    const suggestionsBody = { version: 1, source_context: 'A free campus study break on Friday.', templates: [{ id: savedPhotoId, description: 'Two astronauts looking at Earth.' }] };
    assert.equal((await fetch(base + suggestionsPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(suggestionsBody) })).status, 401);
    assert.equal((await send(suggestionsPath, suggestionsBody, 'invalid')).status, 401);
    const readsBeforeSuggestions = modelReads;
    role = 'user'; assert.equal((await send(suggestionsPath, suggestionsBody)).status, 403); role = 'admin';
    assert.equal((await send(suggestionsPath, { ...suggestionsBody, prompt: 'override' })).status, 400);
    allowed = false; assert.equal((await send(suggestionsPath, suggestionsBody)).status, 429); allowed = true;
    assert.equal(modelReads, readsBeforeSuggestions, 'suggestion input/access/quota checks precede model access');
    const suggestionsMissing = await send(suggestionsPath, suggestionsBody);
    assert.equal(suggestionsMissing.status, 503);
    assert.match((await suggestionsMissing.json()).error, /Gemini 3.1 Flash-Lite/);
    // Interactive management remains cookie-authenticated and superadmin-only.
    assert.equal((await fetch(base + '/api/assignments')).status, 401);
    const jar = new Map<string, string>();
    const sessionClient = createServerClient(`http://127.0.0.1:${upstream}`, 'fixture-key', { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: values => { for (const value of values) jar.set(value.name, value.value); } } });
    const jwt = [Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'), Buffer.from(JSON.stringify({ sub: userId, aud: 'authenticated', role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url'), Buffer.from('fixture-signature').toString('base64url')].join('.');
    const session = await sessionClient.auth.setSession({ access_token: jwt, refresh_token: 'fixture-refresh' }); assert.equal(session.error, null);
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    studioAccess = false; assert.equal((await fetch(base + '/api/assignments', { headers: { Cookie: cookie } })).status, 403); studioAccess = true;
    const listed = await fetch(base + '/api/assignments', { headers: { Cookie: cookie } }); assert.equal(listed.status, 200); assert.match(listed.headers.get('cache-control')!, /no-store/); assert.equal((await listed.json()).assignments.length, 2);
    const selection = { surface: 'admin_panel', chain_id: alternativeId, chain_revision: 2, expected_chain_id: chainId, expected_updated_at: assignments[0].updated_at };
    const choose = (value: unknown, origin = base) => fetch(base + '/api/assignments', { method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
    assert.equal((await choose(selection, 'https://other.example.org')).status, 403); assert.equal(assignmentWrites, 0);
    assert.equal((await choose({ ...selection, surface: 'other-app' })).status, 400);
    assert.equal((await choose({ ...selection, chain_revision: 1 })).status, 409); assert.equal(assignmentWrites, 0);
    assert.equal((await choose(selection)).status, 503); assert.equal(assignmentWrites, 0, 'credentials checked before assignment'); credentialsReady = true;
    const chosen = await choose(selection); assert.equal(chosen.status, 200); assert.equal((await chosen.json()).assignment.chain_id, alternativeId); assert.equal(assignmentWrites, 1); assert.equal(assignments[1].chain_id, chainId);
    assert.equal((await choose(selection)).status, 409); assert.equal(assignmentWrites, 1, 'stale selection must not overwrite the assignment');

    // Native runs use the same cookie/flag/origin boundary, without invoking an AI provider.
    const startNative = (id: string, options: { signedIn?: boolean; origin?: string; image?: boolean; text?: string } = {}) => {
      const form = new FormData(); form.set('chain_id', id); form.set('input_text', options.text ?? '');
      if (options.image) form.set('image', new Blob([Buffer.from(body.image.base64, 'base64')], { type: 'image/png' }), 'source.png');
      return fetch(base + '/api/runs', { method: 'POST', headers: { Origin: options.origin ?? base, ...(options.signedIn === false ? {} : { Cookie: cookie }) }, body: form });
    };
    const readsBeforeNative = modelReads;
    assert.equal((await startNative(textChainId, { signedIn: false })).status, 401);
    studioAccess = false; assert.equal((await startNative(textChainId)).status, 403); studioAccess = true;
    assert.equal((await startNative(textChainId, { origin: 'https://other.example.org' })).status, 403);
    assert.equal(nativeRunInserts, 0); assert.equal(modelReads, readsBeforeNative, 'unauthorized requests must not read model credentials');

    const missingSource = await startNative(imageChainId, { text: 'Describe a cat' });
    assert.equal(missingSource.status, 400); assert.match((await missingSource.json()).error, /Add a source image/);
    const unusedSource = await startNative(textChainId, { image: true });
    assert.equal(unusedSource.status, 400); assert.match((await unusedSource.json()).error, /does not use a source image/);
    assert.equal(nativeRunInserts, 0); assert.equal(modelReads, readsBeforeNative, 'input problems must be reported before credential checks or creating runs');

    const promptOnly = await startNative(textChainId);
    const startedRun = await promptOnly.json();
    assert.equal(promptOnly.status, 201); assert.equal(nativeRunInserts, 1);
    assert.equal(startedRun.run.chain_id, textChainId); assert.equal(startedRun.run.input_text, '');
    assert.deepEqual(startedRun.run.input_media, []); assert.equal(startedRun.run.status, 'queued');
    assert.equal(startedRun.run.steps[0].prompt, 'Write five funny cat captions.');
    assert.deepEqual(startedRun.run.prompt_chain_run_steps, []);
    assert.doesNotMatch(JSON.stringify(startedRun), /fixture-provider-key|encrypted_api_key/);

    const runPath=`/api/runs/${startedRun.run.id}`;
    const legacyList = await fetch(base + '/api/runs', { headers: { Cookie: cookie } });
    assert.equal(legacyList.status, 200);
    assert.equal((await legacyList.json()).runs[0].id, startedRun.run.id);
    assert.equal(legacyRunReads, 2, 'run creation and listing both read without costs on older databases');
    runCostColumnAvailable = true;
    const editRun={revision:1,name:'My saved run',input:'New input',notes:'Saved notes'};
    const mutateRun=(method:string,value:unknown,signedIn=true,origin=base)=>fetch(base+runPath,{method,headers:{Origin:origin,'Content-Type':'application/json',...(signedIn?{Cookie:cookie}:{})},body:JSON.stringify(value)});
    assert.equal((await mutateRun('PUT',editRun,false)).status,401);
    studioAccess=false;assert.equal((await mutateRun('DELETE',{revision:1})).status,403);studioAccess=true;
    assert.equal((await mutateRun('PUT',editRun,true,'https://other.example')).status,403);
    assert.equal((await mutateRun('PUT',{...editRun,steps:[]})).status,400);
    assert.equal((await mutateRun('DELETE',{revision:'1'})).status,400);
    const changed=await mutateRun('PUT',editRun);assert.equal(changed.status,200);assert.equal((await changed.json()).run.display_name,'My saved run');
    assert.equal((await mutateRun('PUT',editRun)).status,409);
    const costAttempt = { id: crypto.randomUUID(), position: 0, cost };
    Object.assign(nativeRuns.get(startedRun.run.id)!, {
      next_step: 1, status: 'completed',
      prompt_chain_run_steps: [{ position: 0, title: 'Captions', model: 'gemini-3.6-flash', text: 'Fixture response', media: [], duration_ms: 42, cost_attempt: costAttempt }],
    });
    const savedRun = await fetch(base + runPath, { headers: { Cookie: cookie } });
    assert.equal(savedRun.status, 200);
    assert.deepEqual((await savedRun.json()).run.prompt_chain_run_steps[0].cost_attempt, costAttempt);
    runMutationError='55P03';assert.equal((await mutateRun('DELETE',{revision:2})).status,409);runMutationError=null;
    assert.equal((await mutateRun('DELETE',{revision:2})).status,200);
    assert.equal((await fetch(base+runPath,{headers:{Cookie:cookie}})).status,404);

    // Shared caption-media generation/publishing still requires both the flag and same origin.
    const generateMedia=(signedIn=true)=>{const form=new FormData();form.set('chain_id',textChainId);return fetch(base+'/api/media/generate',{method:'POST',headers:{Origin:base,...(signedIn?{Cookie:cookie}:{})},body:form});};
    assert.equal((await generateMedia(false)).status,401);
    studioAccess=false;assert.equal((await generateMedia()).status,403);studioAccess=true;
    assert.equal((await generateMedia()).status,400,'a caption-media request requires a photo before calling providers');
    const publishMedia=(value:unknown,signedIn=true,origin=base)=>fetch(base+'/api/media/publish',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(signedIn?{Cookie:cookie}:{})},body:JSON.stringify(value)});
    const publication={draftId:draftMedia[0].id,index:0,revision:1};
    assert.equal((await publishMedia(publication,false)).status,401);
    studioAccess=false;assert.equal((await publishMedia(publication)).status,403);studioAccess=true;
    assert.equal((await publishMedia(publication,true,'https://other.example.org')).status,403);
    for(const invalid of [null,[],{draftId:'bad',index:0},{...publication,index:9}]) assert.equal((await publishMedia(invalid)).status,400);
    for(const invalid of [{draftId:publication.draftId,index:0},{...publication,revision:'1'},{...publication,revision:0},{...publication,user_id:userId},{...publication,index:1.5}]) assert.equal((await publishMedia(invalid)).status,400);
    assert.equal(publicationCalls,0,'unauthorized or malformed requests must never reach the publishing RPC');
    for(const [code,status] of [['40001',409],['P0002',404],['22023',400],['42501',403]] as const){publicationError=code;const failure=await publishMedia(publication);assert.equal(failure.status,status);assert.doesNotMatch(JSON.stringify(await failure.json()),/Private publication/);}
    publicationError=null;
    role='user';studioAccess=true; // Flag-only superadmins can publish through Studio.
    const publishedResponse=await publishMedia(publication);assert.equal(publishedResponse.status,200);const publicationResult=await publishedResponse.json();assert.equal(publicationResult.id,publishedMedia[0].id);assert.equal(publicationResult.destination,'humor_project_personal');assert.equal(publicationResult.url,`http://localhost:3000/captions/${publishedMedia[0].id}`);
    assert.equal((await fetch(base+'/api/saved-images')).status,401);
    studioAccess=false;assert.equal((await fetch(base+'/api/saved-images',{headers:{Cookie:cookie}})).status,403);studioAccess=true;
    const responseDetailPath = `/api/responses/${appResponse.id}`;
    for (const responsePath of ['/api/responses', responseDetailPath, '/api/responses/metrics']) {
      assert.equal((await fetch(base + responsePath)).status, 401);
      studioAccess = false; assert.equal((await fetch(base + responsePath, { headers: { Cookie: cookie } })).status, 403); studioAccess = true;
    }
    assert.equal(appResponseReads, 0, 'app responses must not be read before checking the superadmin flag');
    const responseList = await fetch(base + '/api/responses?offset=0&surface=admin_panel', { headers: { Cookie: cookie } });
    assert.equal(responseList.status, 200); assert.match(responseList.headers.get('cache-control')!, /private, no-store/);
    const summaries = await responseList.json(); assert.deepEqual(summaries, { runs: [appResponseSummary], hasMore: false });
    assert.doesNotMatch(JSON.stringify(summaries), /Visible fixture caption response|"steps"|costAttempts/);
    const responseDetail = await fetch(base + responseDetailPath, { headers: { Cookie: cookie } });
    assert.equal(responseDetail.status, 200); assert.match(responseDetail.headers.get('cache-control')!, /private, no-store/);
    assert.deepEqual((await responseDetail.json()).run.steps, appResponse.steps);
    assert.equal((await fetch(base + `/api/responses/${crypto.randomUUID()}`, { headers: { Cookie: cookie } })).status, 404);
    const metricsPath = base + '/api/responses/metrics';
    const metricsOptions = { headers: { Cookie: cookie } };
    assert.equal((await fetch(metricsPath + '?range=unknown', metricsOptions)).status, 400);
    assert.equal(metricsReads, 0, 'reject invalid ranges before reading history');
    const metricsResponse = await fetch(metricsPath + '?surface=humor_project&range=7d', metricsOptions);
    assert.equal(metricsResponse.status, 200);
    assert.match(metricsResponse.headers.get('cache-control')!, /private, no-store/);
    const { metrics } = await metricsResponse.json();
    assert.equal(metricsReads, 3, 'include every page of the range');
    assert.equal(metrics.total.runCount, 2);
    assert.equal(metrics.total.completedCount, 1);
    assert.equal(metrics.total.durationMs, 100);
    assert.deepEqual(metrics.total.totalTokens, { value: 1100, completeRuns: 1 });
    assert.deepEqual(metrics.total.estimatedUsd, { value: cost.estimatedCostUsd, completeRuns: 1 });
    assert.equal(metrics.bySurface.admin_panel.runCount, 0);
    const allTime = await fetch(metricsPath + '?range=all', metricsOptions);
    assert.equal(allTime.status, 200);
    assert.equal((await allTime.json()).metrics.total.durationMs, 340);
    failMetricsPage = true;
    const interruptedMetrics = await fetch(metricsPath + '?range=7d', metricsOptions);
    failMetricsPage = false;
    assert.equal(interruptedMetrics.status, 503);
    assert.doesNotMatch(JSON.stringify(await interruptedMetrics.json()), /private database problem|durationMs/);

    // Saved source photos/captions are separate from text-only response snapshots.
    assert.equal((await fetch(base + '/api/media')).status, 401);
    studioAccess = false; assert.equal((await fetch(base + '/api/media?kind=drafts', { headers: { Cookie: cookie } })).status, 403); studioAccess = true;
    assert.equal(savedMediaReads, 0); assert.equal(savedImageSigns, 0, 'private images must not be signed before checking the superadmin flag');
    for (const query of ['kind=other', 'offset=-1', 'offset=1.5', 'kind=drafts&kind=published']) {
      assert.equal((await fetch(base + `/api/media?${query}`, { headers: { Cookie: cookie } })).status, 400);
    }
    assert.equal(savedMediaReads, 0); assert.equal(savedImageSigns, 0, 'invalid filters must fail before reading private media');

    const publishedPage = await fetch(base + '/api/media?kind=published&offset=0', { headers: { Cookie: cookie } });
    assert.equal(publishedPage.status, 200); assert.match(publishedPage.headers.get('cache-control')!, /private, no-store/);
    const published = await publishedPage.json();
    assert.equal(published.items.length, 12); assert.equal(published.hasMore, true);
    assert.equal(published.items[0].caption, publishedMedia[0].caption);
    assert.equal(published.items[0].prompt, ''); assert.equal(published.items[0].model, '');
    assert.match(published.items[0].image_url, /fixture-signed-image/); assert.equal(published.items[0].image_unavailable, false);
    assert.equal('image_path' in published.items[0], false); assert.equal('user_id' in published.items[0], false);
    const lastPublished = await fetch(base + '/api/media?kind=published&offset=24', { headers: { Cookie: cookie } });
    const publishedTail = await lastPublished.json(); assert.equal(lastPublished.status, 200);
    assert.equal(publishedTail.items.length, 1); assert.equal(publishedTail.hasMore, false); assert.equal(publishedTail.items[0].caption, publishedMedia[24].caption);

    const draftPage = await fetch(base + '/api/media?kind=drafts&offset=0', { headers: { Cookie: cookie } });
    assert.equal(draftPage.status, 200); assert.match(draftPage.headers.get('cache-control')!, /private, no-store/);
    const drafts = await draftPage.json();
    assert.equal(drafts.items.length, 12); assert.equal(drafts.hasMore, true);
    assert.deepEqual(drafts.items[0].captions, draftMedia[0].captions); assert.equal(drafts.items[0].caption, null);
    assert.match(drafts.items[0].image_url, /fixture-signed-image/);
    assert.equal('image_path' in drafts.items[0], false); assert.equal('user_id' in drafts.items[0], false);
    const lastDrafts = await fetch(base + '/api/media?kind=drafts&offset=24', { headers: { Cookie: cookie } });
    const draftTail = await lastDrafts.json(); assert.equal(lastDrafts.status, 200);
    assert.equal(draftTail.items.length, 1); assert.equal(draftTail.hasMore, false); assert.deepEqual(draftTail.items[0].captions, draftMedia[24].captions);

    const filteredMedia = await fetch(base + `/api/media?kind=drafts&chain=${chainId}`, {headers:{Cookie:cookie}});
    assert.equal(filteredMedia.status,200);
    const filteredBody=await filteredMedia.json();
    assert.equal(filteredBody.items.length,1);assert.equal(filteredBody.items[0].id,draftMedia[3].id);
    assert.equal(filteredBody.hasMore,false);

    const publishedChain=await fetch(base+`/api/media?kind=published&chain=${chainId}`,{headers:{Cookie:cookie}});assert.equal(publishedChain.status,200);assert.equal((await publishedChain.json()).items[0].id,publishedMedia[0].id);
    missingSavedImages = true;
    for (const kind of ['published', 'drafts']) {
      const unavailablePage = await fetch(base + `/api/media?kind=${kind}&offset=24`, { headers: { Cookie: cookie } });
      assert.equal(unavailablePage.status, 200);
      const unavailable = await unavailablePage.json(); const item = unavailable.items[0];
      assert.equal(item.image_url, null); assert.equal(item.image_unavailable, true);
      if (kind === 'published') assert.equal(item.caption, publishedMedia[24].caption);
      else assert.deepEqual(item.captions, draftMedia[24].captions);
    }
    assert.ok(savedImageSigns > 0);

    // Draft CRUD is guarded by the flag, independent of the legacy admin role.
    role='user';studioAccess=true;missingSavedImages=false;
    const readsBeforeDrafts=modelReads;
    const draftPath=`/api/drafts/${draftMedia[0].id}`;
    const draftForm=(revision?:number)=>{const value=new FormData();value.set('captions',JSON.stringify([' One. ','Two.','Three.']));value.set('style','dry');value.set('prompt',' Draft description. ');value.set('model',' Manual ');if(revision!==undefined)value.set('revision',String(revision));return value;};
    const writeDraft=(path:string,method:string,value:FormData|unknown,signedIn=true,origin=base)=>fetch(base+path,{method,headers:{Origin:origin,...(signedIn?{Cookie:cookie}:{}),...(value instanceof FormData?{}:{'Content-Type':'application/json'})},body:value instanceof FormData?value:JSON.stringify(value)});
    assert.equal((await fetch(base+draftPath)).status,401);
    assert.equal((await writeDraft('/api/drafts','POST',draftForm(),false)).status,401);
    for(const method of ['PUT','DELETE']) assert.equal((await writeDraft(draftPath,method,method==='PUT'?draftForm(1):{revision:1},false)).status,401);
    studioAccess=false;
    assert.equal((await fetch(base+draftPath,{headers:{Cookie:cookie}})).status,403);
    assert.equal((await writeDraft('/api/drafts','POST',draftForm())).status,403);
    for(const method of ['PUT','DELETE']) assert.equal((await writeDraft(draftPath,method,method==='PUT'?draftForm(1):{revision:1})).status,403);
    studioAccess=true;
    assert.equal((await writeDraft('/api/drafts','POST',draftForm(),true,'https://other.example')).status,403);
    for(const method of ['PUT','DELETE']) assert.equal((await writeDraft(draftPath,method,method==='PUT'?draftForm(1):{revision:1},true,'https://other.example')).status,403);
    assert.equal(draftWrites,0);
    const unknown=formWithProtectedField();
    function formWithProtectedField(){const value=draftForm();value.set('user_id',crypto.randomUUID());return value;}
    assert.equal((await writeDraft('/api/drafts','POST',unknown)).status,400);
    assert.equal((await writeDraft('/api/drafts','POST',draftForm())).status,400,'creation requires a photo');
    const malformed=draftForm();malformed.set('captions','{');assert.equal((await writeDraft('/api/drafts','POST',malformed)).status,400);
    assert.equal((await writeDraft(draftPath,'PUT',draftForm())).status,400,'editing requires a revision');
    for(const invalid of [null,[],{}, {revision:'1'}, {revision:0}, {revision:1,user_id:userId}]) assert.equal((await writeDraft(draftPath,'DELETE',invalid)).status,400);
    const create=draftForm();create.set('savedImageId',savedPhotoId);
    const created=await writeDraft('/api/drafts','POST',create);assert.equal(created.status,201,JSON.stringify(await created.clone().json()));
    const createdItem=(await created.json()).item;assert.equal(createdItem.id,draftMedia[0].id);assert.equal(createdItem.revision,1);assert.deepEqual(createdItem.captions,['One.','Two.','Three.']);
    assert.equal(createdItem.prompt,'Draft description.');assert.equal('image_path' in createdItem,false);
    const repeat=draftForm();repeat.set('savedImageId',savedPhotoId);
    assert.equal((await (await writeDraft('/api/drafts','POST',repeat)).json()).item.id,createdItem.id);
    const detail=await fetch(base+draftPath,{headers:{Cookie:cookie}});assert.equal(detail.status,200);assert.equal((await detail.json()).item.revision,1);
    assert.equal((await fetch(base+'/api/drafts/not-an-id',{headers:{Cookie:cookie}})).status,400);
    assert.equal((await fetch(base+`/api/drafts/${crypto.randomUUID()}`,{headers:{Cookie:cookie}})).status,404);
    const edit=draftForm(1);edit.set('captions',JSON.stringify(['Changed.','Two.','Three.']));
    const updated=await writeDraft(draftPath,'PUT',edit);assert.equal(updated.status,200);
    const updatedItem=(await updated.json()).item;assert.equal(updatedItem.revision,2);assert.equal(updatedItem.captions[0],'Changed.');assert.equal(draftMedia[0].image_path,`${userId}/draft-0.png`);
    const writesAfterEdit=draftWrites;
    assert.equal((await writeDraft(draftPath,'PUT',draftForm(1))).status,409);assert.equal(draftWrites,writesAfterEdit,'stale edits stop before mutation');
    for(const code of ['40001','23505']) {draftMutationError=code;const failure=await writeDraft(draftPath,'PUT',draftForm(2));assert.equal(failure.status,409);assert.doesNotMatch(JSON.stringify(await failure.json()),/Private database/);}
    draftMutationError=null;
    assert.equal((await writeDraft(draftPath,'DELETE',{revision:1})).status,409);
    const removed=await writeDraft(draftPath,'DELETE',{revision:2});assert.equal(removed.status,200);assert.deepEqual(await removed.json(),{deleted:true});
    assert.equal((await fetch(base+draftPath,{headers:{Cookie:cookie}})).status,404);
    assert.equal((await writeDraft(draftPath,'DELETE',{revision:2})).status,404);
    assert.equal(modelReads,readsBeforeDrafts,'manual CRUD must not call the model catalog or a provider');

  } finally {
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
    await new Promise<void>((resolve, reject) => mock.close(error => error ? reject(error) : resolve()));
  }
});
