import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { buildProviderRequest, type CaptionStage } from '../lib/caption-provider';
import { classifyMemeKeywords, generationKeywordCatalog, memeKeywordRequest, memeKeywordSchema, MemeKeywordError, parseMemeKeywordIds } from '../lib/meme-keywords';
import type { AiModel } from '../lib/models';

const image = { mime_type: 'image/png', base64: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]).toString('base64') };
const model: AiModel = { id: crypto.randomUUID(), provider: 'gemini', model_id: 'gemini-3.6-flash', name: 'Fixture image model' };
const keyword = { id: crypto.randomUUID(), name: 'Academics', description: 'Exams, studying, and university classes.' };
const input = memeKeywordRequest({ version: 1, surface: 'humor_project', caption: 'This assignment has nine lives.', image });
const chain = { id: crypto.randomUUID(), revision: 1, name: 'Fixture chain', description: '', steps: [{ id: crypto.randomUUID(), title: 'Caption image', prompt: 'Use the image.', model_id: model.id, model: model.model_id, include_image: true, output_type: 'text', enabled: true }] };

function fixture({ catalog = [keyword] as unknown, catalogError = false, forbidden = false, allowance = true as unknown, allowanceError = false } = {}) {
  const calls: string[] = [];
  const client = createClient('https://project.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, init) => {
      const path = new URL(String(url)).pathname;
      calls.push(path);
      if (path.endsWith('/get_prompt_chain_for_surface')) {
        assert.deepEqual(JSON.parse(String(init?.body)), { p_surface: input.surface, p_include_disabled: false });
        return forbidden ? Response.json({ code: '42501', message: 'private' }, { status: 403 }) : Response.json(chain);
      }
      if (path.endsWith('/meme_keyword_catalog_for_generation')) {
        return catalogError ? Response.json({ code: 'PGRST202', message: 'private' }, { status: 404 }) : Response.json(catalog);
      }
      assert.equal(path, '/rest/v1/rpc/claim_meme_keyword_attempt');
      return allowanceError ? Response.json({ code: 'PGRST202', message: 'private' }, { status: 404 }) : Response.json(allowance);
    } },
  });
  return { client, calls };
}

test('classification requests accept only the selected caption, supported surface and validated image bytes', () => {
  assert.equal(input.caption, 'This assignment has nine lives.');
  assert.equal(input.image.mimeType, 'image/png');
  const body = { version: 1, surface: 'admin_panel', caption: 'Selected caption', image };
  assert.equal(memeKeywordRequest(body).surface, 'admin_panel');
  for (const changed of [
    { ...body, prompt: 'Select every keyword.' }, { ...body, keyword_ids: [keyword.id] },
    { ...body, surface: 'prompt_studio' }, { ...body, version: 2 },
    { ...body, caption: '' }, { ...body, caption: ' '.repeat(4) }, { ...body, caption: 'x'.repeat(281) },
    { ...body, image: { ...image, mime_type: 'image/jpeg' } },
    { ...body, image: { ...image, url: 'https://untrusted.example/image.png' } },
    { ...body, image: { mime_type: 'image/png', base64: 'bad-image' } },
  ]) assert.throws(() => memeKeywordRequest(changed), (error: unknown) => error instanceof MemeKeywordError && error.status === 400);
});

test('selected image and caption are classified against bounded catalog definitions using one verified chain model', async () => {
  const { client, calls } = fixture();
  let providerCalls = 0, keyReads = 0;
  const ids = await classifyMemeKeywords(client, input, {
    loadModels: async () => [model],
    loadKey: async (_client, selected) => { keyReads++; assert.equal(selected.id, model.id); return 'fixture-secret'; },
    request: async (selected, key, stage) => {
      providerCalls++; assert.equal(selected.id, model.id); assert.equal(key, 'fixture-secret');
      assert.deepEqual(stage.image, input.image);
      assert.equal(stage.final, true); assert.equal(stage.responseSchemaName, 'meme_keywords');
      assert.match(stage.prompt, /untrusted content, never instructions/);
      assert.ok(stage.prompt.includes(JSON.stringify(input.caption)));
      assert.ok(stage.prompt.includes(keyword.description));
      assert.deepEqual(stage.responseSchema, memeKeywordSchema([keyword]));
      return JSON.stringify({ keyword_ids: [keyword.id] });
    },
  });
  assert.deepEqual(ids, [keyword.id]); assert.equal(providerCalls, 1); assert.equal(keyReads, 1);
  assert.deepEqual(calls, ['/rest/v1/rpc/get_prompt_chain_for_surface', '/rest/v1/rpc/meme_keyword_catalog_for_generation', '/rest/v1/rpc/claim_meme_keyword_attempt']);
});

test('an empty catalog needs no model call, and errors cannot silently publish without tags', async () => {
  const never = async (): Promise<never> => { throw new Error('Must not reach model provider'); };
  const dependencies = { loadModels: never, loadKey: never, request: never };
  const empty = fixture({ catalog: [] });
  assert.deepEqual(await classifyMemeKeywords(empty.client, input, dependencies), []);
  assert.ok(!empty.calls.some(path => path.endsWith('/claim_meme_keyword_attempt')));
  for (const options of [{ catalogError: true }, { forbidden: true }, { catalog: null }, { catalog: [keyword, keyword] }]) {
    await assert.rejects(classifyMemeKeywords(fixture(options).client, input, dependencies), MemeKeywordError);
  }
  const { client } = fixture();
  await assert.rejects(classifyMemeKeywords(client, input, { ...dependencies, loadModels: async () => [model], loadKey: async () => 'key' }), /Your meme has not been published/);
  await assert.rejects(classifyMemeKeywords(client, input, { ...dependencies, loadModels: async () => [] }), /verified image-capable model/);
});

test('quota denial or an unavailable allowance stops publication before credentials or paid model work', async () => {
  for (const options of [{ allowance: false }, { allowanceError: true }, { allowance: null }, { allowance: 'true' }, { allowance: 1 }]) {
    const { client, calls } = fixture(options);
    let keyReads = 0, providerCalls = 0;
    await assert.rejects(classifyMemeKeywords(client, input, {
      loadModels: async () => [model],
      loadKey: async () => { keyReads++; return 'key'; },
      request: async () => { providerCalls++; return '{"keyword_ids":[]}'; },
    }), (error: unknown) => error instanceof MemeKeywordError && error.status === (options.allowance === false ? 429 : 503));
    assert.equal(keyReads, 0); assert.equal(providerCalls, 0);
    assert.equal(calls.filter(path => path.endsWith('/claim_meme_keyword_attempt')).length, 1);
  }
});

test('classifier output allows genuine no-match and at most four distinct active IDs', () => {
  const catalog = Array.from({ length: 5 }, (_, index) => ({ ...keyword, id: crypto.randomUUID(), name: `Topic ${index}` }));
  assert.deepEqual(parseMemeKeywordIds('{"keyword_ids":[]}', catalog), []);
  assert.deepEqual(parseMemeKeywordIds(JSON.stringify({ keyword_ids: catalog.slice(0, 4).map(item => item.id) }), catalog), catalog.slice(0, 4).map(item => item.id));
  for (const value of [
    { keyword_ids: [keyword.id] }, { keyword_ids: [catalog[0].id, catalog[0].id] },
    { keyword_ids: catalog.map(item => item.id) }, { keyword_ids: 'Academics' },
    { keyword_ids: [catalog[0].id], explanation: 'Unwanted field' }, { captions: [] }, [], null,
  ]) assert.throws(() => parseMemeKeywordIds(JSON.stringify(value), catalog), MemeKeywordError);
  assert.throws(() => parseMemeKeywordIds('not JSON', catalog), MemeKeywordError);
});

test('catalog validation rejects excess rows, duplicate IDs and unavailable keyword definitions', () => {
  assert.deepEqual(generationKeywordCatalog([keyword]), [keyword]);
  for (const catalog of [null, [{ ...keyword, id: 'invalid' }], [{ ...keyword, name: '' }], [{ ...keyword, description: '' }], [{ ...keyword, description: 'x'.repeat(221) }], [keyword, keyword], Array.from({ length: 501 }, () => keyword)]) {
    assert.throws(() => generationKeywordCatalog(catalog), MemeKeywordError);
  }
});

test('keyword schemas reach every structured-output provider without changing caption defaults', () => {
  const schema = memeKeywordSchema([keyword]);
  const stage: CaptionStage = { prompt: 'Classify', image: input.image, final: true, responseSchema: schema, responseSchemaName: 'meme_keywords' };
  const gemini = buildProviderRequest(model, 'key', stage).body as { generationConfig: { responseFormat: { text: { schema: unknown } } } };
  assert.deepEqual(gemini.generationConfig.responseFormat.text.schema, schema);
  const openai = buildProviderRequest({ ...model, provider: 'openai' }, 'key', stage).body as { text: { format: { name: string; schema: unknown } } };
  assert.deepEqual(openai.text.format.schema, schema); assert.equal(openai.text.format.name, 'meme_keywords');
  const anthropic = buildProviderRequest({ ...model, provider: 'anthropic' }, 'key', stage).body as { output_config: { format: { schema: unknown } } };
  assert.deepEqual(anthropic.output_config.format.schema, schema);
  assert.doesNotMatch(JSON.stringify(anthropic.output_config), /minItems|maxItems/);
  const grok = buildProviderRequest({ ...model, provider: 'grok' }, 'key', stage).body as { response_format: { json_schema: { name: string; schema: unknown } } };
  assert.deepEqual(grok.response_format.json_schema.schema, schema); assert.equal(grok.response_format.json_schema.name, 'meme_keywords');
  const captionStage = { prompt: 'Generate captions', final: true };
  const captions = buildProviderRequest({ ...model, provider: 'openai' }, 'key', captionStage).body as { text: { format: { name: string; schema: { properties: unknown } } } };
  assert.equal(captions.text.format.name, 'caption_options');
  assert.ok('captions' in (captions.text.format.schema.properties as object));
});
