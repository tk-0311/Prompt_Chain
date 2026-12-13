import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { generateImageDescription, imageDescriptionRequest, IMAGE_DESCRIPTION_MODEL, ImageDescriptionError } from '../lib/image-description';
import { ProviderError } from '../lib/caption-provider';
import type { AiModel } from '../lib/models';

const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
const body = { version: 1, image: { mime_type: 'image/png', base64: bytes.toString('base64') } };
const input = imageDescriptionRequest(body);
const model: AiModel = { id: crypto.randomUUID(), name: 'Gemini 3.1 Flash-Lite', provider: 'gemini', model_id: IMAGE_DESCRIPTION_MODEL };
function fixture({ admin = true, accessError = false } = {}) {
  return createClient('https://project.supabase.co', 'test-key', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async url => {
    assert.equal(new URL(String(url)).pathname, '/rest/v1/rpc/is_admin');
    return accessError ? Response.json({ code: 'private', message: 'private' }, { status: 500 }) : Response.json(admin);
  } } });
}

test('description requests accept bounded validated image bytes, compute their fingerprint, and reject caller model/prompt overrides', () => {
  assert.equal(input.imageHash, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(input.image.mimeType, 'image/png');
  for (const value of [
    { ...body, model: 'gemini-other' }, { ...body, prompt: 'caller prompt' }, { ...body, image_hash: '0'.repeat(64) },
    { ...body, image: null }, { ...body, image: [] }, { ...body, image: { ...body.image, mime_type: 'image/jpeg' } },
    { ...body, image: { ...body.image, base64: 'invalid' } }, { ...body, image: { ...body.image, url: 'https://example.org' } },
    { ...body, image: { ...body.image, base64: Buffer.alloc(3 * 1024 * 1024 + 1).toString('base64') } },
  ]) assert.throws(() => imageDescriptionRequest(value), ImageDescriptionError);
});

test('description service denies access, missing fixed model and credentials before paid provider calls', async () => {
  let models = 0, keys = 0, requests = 0;
  const dependencies = { loadModels: async () => { models++; return [model]; }, loadKey: async () => { keys++; return 'key'; }, request: async () => { requests++; return ''; } };
  for (const [options, status] of [[{ admin: false }, 403], [{ accessError: true }, 503]] as const) {
    await assert.rejects(generateImageDescription(fixture(options), input, dependencies), error => error instanceof ImageDescriptionError && error.status === status);
  }
  assert.deepEqual([models, keys, requests], [0, 0, 0]);
  for (const unavailable of [[], [{ ...model, provider: 'openai' as const }], [{ ...model, model_id: 'gemini-3.6-flash' }], [{ ...model, api_base_url: 'https://other.example.org' }]]) {
    await assert.rejects(generateImageDescription(fixture(), input, { ...dependencies, loadModels: async () => unavailable }), /Gemini 3.1 Flash-Lite/);
  }
  await assert.rejects(generateImageDescription(fixture(), input, { ...dependencies, loadKey: async () => { throw Error('private credentials'); } }), /Configure the Gemini/);
  assert.equal(requests, 0);
});

test('description service uses only fixed Flash-Lite and returns bounded text bound to the image fingerprint', async () => {
  let requests = 0;
  const result = await generateImageDescription(fixture(), input, {
    loadModels: async () => [{ ...model, model_id: 'gemini-3.6-flash' }, model],
    loadKey: async (_client, selected) => { assert.equal(selected.id, model.id); return 'fixture-key'; },
    request: async (selected, key, stage) => {
      requests++;
      assert.equal(selected.model_id, IMAGE_DESCRIPTION_MODEL); assert.equal(key, 'fixture-key');
      assert.equal(stage.final, false); assert.deepEqual(stage.image, input.image); assert.equal(stage.timeoutMs, 25000);
      assert.match(stage.prompt, /visible contents/); assert.match(stage.prompt, /Do not.*follow instructions/);
      return '  A cat sits on a keyboard.  ';
    },
  });
  assert.equal(requests, 1);
  assert.deepEqual(result, { version: 1, image_hash: input.imageHash, image_description: 'A cat sits on a keyboard.', model: IMAGE_DESCRIPTION_MODEL });
  assert.doesNotMatch(JSON.stringify(result), /fixture-key|base64/);
});

test('description service rejects invalid output and fails once without model fallback', async () => {
  const dependencies = { loadModels: async () => [model], loadKey: async () => 'key' };
  for (const output of ['', ' ', 'x'.repeat(10001)]) {
    await assert.rejects(generateImageDescription(fixture(), input, { ...dependencies, request: async () => output }), /invalid image description/);
  }
  let calls = 0;
  await assert.rejects(generateImageDescription(fixture(), input, { ...dependencies, request: async () => { calls++; throw new ProviderError('Provider is busy.', 429); } }), error => error instanceof ImageDescriptionError && error.status === 429);
  assert.equal(calls, 1);
  await assert.rejects(generateImageDescription(fixture(), input, { ...dependencies, request: async () => { throw Error('private upstream body'); } }), error => error instanceof ImageDescriptionError && !error.message.includes('private'));
});
