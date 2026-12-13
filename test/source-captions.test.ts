import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { generateSourceCaptions, sourceCaptionRequest, SourceCaptionError } from '../lib/source-captions';
import type { AiModel } from '../lib/models';

const image = { mime_type: 'image/png', base64: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]).toString('base64') };
const model: AiModel = { id: crypto.randomUUID(), name: 'Vision', provider: 'gemini', model_id: 'gemini-3.6-flash' };
const chain = { id: crypto.randomUUID(), revision: 3, name: 'Source memes', description: '', steps: [
  { id: crypto.randomUUID(), title: 'Describe image', prompt: 'Describe the visible image.', model_id: model.id, model: model.model_id, include_image: true, output_type: 'text' },
  { id: crypto.randomUUID(), title: 'Write source captions', prompt: 'Write captions from the source and image.', model_id: model.id, model: model.model_id, include_image: false, output_type: 'text' },
] };
const imageHash = createHash('sha256').update(Buffer.from(image.base64, 'base64')).digest('hex');
const body = { version: 1, image_hash: imageHash, chain_id: chain.id, revision: 3, style: 'all', image, source_context: 'Library study break on December 14, free entry.' };
const input = sourceCaptionRequest(body);

function fixture({ admin = true, accessError = false, chainError = false, configured = chain as unknown, allowance = true as unknown, allowanceError = false } = {}) {
  const calls: string[] = [];
  const client = createClient('https://project.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, init) => {
      const path = new URL(String(url)).pathname;
      calls.push(path);
      if (path.endsWith('/is_admin')) return accessError ? Response.json({ code: 'private', message: 'private' }, { status: 500 }) : Response.json(admin);
      if (path.endsWith('/admin_get_source_chain')) {
        assert.deepEqual(JSON.parse(String(init?.body)), { p_chain_id: chain.id });
        return chainError ? Response.json({ code: '42501', message: 'private' }, { status: 403 }) : Response.json(configured);
      }
      if (path.endsWith('/claim_caption_attempt')) return allowanceError ? Response.json({ code: 'private', message: 'private' }, { status: 500 }) : Response.json(allowance);
      assert.equal(path, '/rest/v1/rpc/record_caption_chain_run');
      assert.equal(JSON.parse(String(init?.body)).p_surface, 'admin_panel');
      return Response.json(null);
    } },
  });
  return { client, calls };
}

test('source requests accept only a saved chain revision, all styles, bounded source context and image bytes', () => {
  assert.equal(input.sourceContext, body.source_context);
  assert.equal(input.image?.mimeType, 'image/png');
  for (const invalid of [
    { ...body, prompt: 'replace prompt' }, { ...body, api_base_url: 'https://example.org' }, { ...body, steps: [] },
    { ...body, chain_id: 'invalid' }, { ...body, revision: 0 }, { ...body, revision: '3' }, { ...body, style: 'dry' },
    { ...body, source_context: '' }, { ...body, source_context: ' ' }, { ...body, source_context: 'x'.repeat(10001) },
    { ...body, image: { ...image, mime_type: 'image/jpeg' } }, { ...body, image: { ...image, url: 'https://example.org' } },
    { ...body, image: { mime_type: 'image/png', base64: 'invalid' } }, { ...body, cached_image_description: 'Caller description' }, { ...body, image_hash: '0'.repeat(64) },
    { ...body, image: undefined, image_hash: 'bad', cached_image_description: 'Saved description' },
  ]) assert.throws(() => sourceCaptionRequest(invalid), SourceCaptionError);
});

test('source generation denies nonadmins, inaccessible or stale chains and exhausted quotas before model access', async () => {
  let models = 0; let keys = 0; let requests = 0;
  const dependencies = { loadModels: async () => { models++; return [model]; }, loadKey: async () => { keys++; return 'key'; }, request: async () => { requests++; return ''; } };
  for (const [options, status] of [
    [{ admin: false }, 403], [{ accessError: true }, 503], [{ chainError: true }, 403],
    [{ configured: null }, 503], [{ configured: { ...chain, revision: 4 } }, 409],
    [{ allowance: false }, 429], [{ allowance: null }, 429], [{ allowanceError: true }, 503],
  ] as const) {
    const { client, calls } = fixture(options);
    await assert.rejects(generateSourceCaptions(client, input, dependencies), error => error instanceof SourceCaptionError && error.status === status);
    assert.ok(!calls.some(path => path.endsWith('/record_caption_chain_run')));
    if (options.admin === false) assert.equal(calls.length, 1);
  }
  assert.deepEqual([models, keys, requests], [0, 0, 0]);
});

test('source captions use the selected dedicated chain, isolate visual analysis and return nine choices without publishing', async () => {
  const { client, calls } = fixture();
  let requests = 0;
  const captions = { dry: ['Dry one', 'Dry two', 'Dry three'], wholesome: ['Warm one', 'Warm two', 'Warm three'], absurd: ['Odd one', 'Odd two', 'Odd three'] };
  const result = await generateSourceCaptions(client, input, {
    loadModels: async () => [model], loadKey: async () => 'fixture-key', request: async (_model, _key, stage) => {
      requests++;
      if (!stage.final) { assert.doesNotMatch(stage.prompt, /December 14/); return 'A student carrying books.'; }
      assert.match(stage.prompt, /December 14/);
      return JSON.stringify({ captions });
    },
  });
  assert.equal(requests, 2);
  assert.equal(result.captions.length, 9);
  assert.equal(result.chain_id, chain.id);
  assert.equal(result.chain_revision, 3);
  assert.equal(result.image_description, 'A student carrying books.');
  assert.deepEqual(calls.map(path => path.split('/').at(-1)), ['is_admin', 'admin_get_source_chain', 'claim_caption_attempt', 'record_caption_chain_run']);
  assert.doesNotMatch(JSON.stringify(result), /fixture-key|source_context/);
});


test('source cache hits skip image analysis and retain fresh source facts in caption writing', async () => {
  const cached = sourceCaptionRequest({ ...body, image: undefined, cached_image_description: 'A student carrying books.' });
  assert.equal(cached.imageHash, imageHash);
  assert.equal(cached.image, undefined);
  const { client } = fixture();
  let requests = 0;
  const result = await generateSourceCaptions(client, cached, {
    loadModels: async () => [model], loadKey: async () => 'fixture-key', request: async (_model, _key, stage) => {
      requests++;
      assert.equal(stage.image, undefined);
      assert.match(stage.prompt, /A student carrying books/);
      assert.match(stage.prompt, /December 14/);
      return JSON.stringify({ captions: { dry: ['Dry one', 'Dry two', 'Dry three'], wholesome: ['Warm one', 'Warm two', 'Warm three'], absurd: ['Odd one', 'Odd two', 'Odd three'] } });
    },
  });
  assert.equal(requests, 1);
  assert.equal(result.image_description, 'A student carrying books.');
});
