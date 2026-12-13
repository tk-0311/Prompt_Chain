import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { buildProviderRequest, ProviderError } from '../lib/caption-provider';
import { IMAGE_DESCRIPTION_MODEL } from '../lib/image-description';
import { buildSourceSuggestionsPrompt, generateSourceSuggestions, MAX_SOURCE_SUGGESTION_PROMPT, parseSourceSuggestions, sourceSuggestionsRequest, SourceSuggestionsError, type SourceSuggestionTemplate } from '../lib/source-suggestions';
import type { AiModel } from '../lib/models';

const model: AiModel = { id: crypto.randomUUID(), name: 'Gemini Flash-Lite', provider: 'gemini', model_id: IMAGE_DESCRIPTION_MODEL };
const templates: SourceSuggestionTemplate[] = [
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', description: 'Two astronauts looking at Earth, one standing behind the other.' },
  { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', description: 'A distracted student looks at a phone with a pile of books.' },
  { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', description: 'A dog in a room that is on fire, calmly holding a mug.' },
];
const body = { version: 1, source_context: 'The library hosts a free study break on December 14, starting at 3 PM.', templates };
const input = sourceSuggestionsRequest(body);
const ideas = (count = 3) => ({ suggestions: templates.slice(0, count).map((template, index) => ({
  image_id: template.id, reason: `The image shows a different angle ${index + 1} for the study break.`,
  captions: [
    { style: 'dry', caption: `Study break ${index + 1}: a strategic pause in avoiding the books.` },
    { style: 'wholesome', caption: `A little library break ${index + 1} makes room for a smile.` },
    { style: 'absurd', caption: `Study break ${index + 1} has been promoted to intergalactic management.` },
  ],
})) });
function fixture({ admin = true, accessError = false, allowance = true, allowanceError = false } = {}) {
  const calls: string[] = [];
  const client = createClient('https://project.supabase.co', 'test-key', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async url => {
    const path = new URL(String(url)).pathname; calls.push(path);
    if (path.endsWith('/is_admin')) return accessError ? Response.json({ code: 'private', message: 'private' }, { status: 500 }) : Response.json(admin);
    assert.equal(path, '/rest/v1/rpc/claim_caption_attempt');
    return allowanceError ? Response.json({ code: 'private', message: 'private' }, { status: 500 }) : Response.json(allowance);
  } } });
  return { client, calls };
}

test('suggestion input accepts unique saved IDs and descriptions without image bytes, prompts or model overrides', () => {
  assert.deepEqual(input, { sourceContext: body.source_context, templates });
  assert.equal(sourceSuggestionsRequest({ ...body, templates: [{ id: templates[0].id.toUpperCase(), description: '  A saved image.  ' }] }).templates[0].id, templates[0].id);
  for (const invalid of [
    { ...body, image: {} }, { ...body, model: 'other-model' }, { ...body, prompt: 'caller prompt' },
    { ...body, source_context: '' }, { ...body, source_context: 'x'.repeat(10001) },
    { ...body, templates: [] }, { ...body, templates: new Array(101).fill(templates[0]) },
    { ...body, templates: [{ ...templates[0], id: 'invalid' }] },
    { ...body, templates: [templates[0], { ...templates[0], id: templates[0].id.toUpperCase() }] },
    { ...body, templates: [{ ...templates[0], description: ' ' }] },
    { ...body, templates: [{ ...templates[0], description: 'x'.repeat(10001) }] },
    { ...body, templates: [{ ...templates[0], description: '\ud800' }] },
    { ...body, templates: [{ ...templates[0], image_url: 'https://example.org/private.png' }] },
  ]) assert.throws(() => sourceSuggestionsRequest(invalid), SourceSuggestionsError);
});

test('individual template limits cannot bypass the complete prompt budget', () => {
  const values = Array.from({ length: 100 }, (_, i) => ({ id: `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`, description: 'x'.repeat(1000) }));
  assert.throws(() => sourceSuggestionsRequest({ ...body, templates: values }), /too large/);
  const smaller = sourceSuggestionsRequest({ ...body, templates: values.map(value => ({ ...value, description: 'x'.repeat(800) })) });
  assert.ok(buildSourceSuggestionsPrompt(smaller).length <= MAX_SOURCE_SUGGESTION_PROMPT);
});

test('suggestions preserve ranking, normalize styles, and accept fewer matches or fewer supplied templates', () => {
  const output = ideas(); output.suggestions[0].captions.reverse();
  const parsed = parseSourceSuggestions(JSON.stringify(output), templates);
  assert.equal(parsed.length, 3);
  assert.deepEqual(parsed[0].captions.map(choice => choice.style), ['dry', 'wholesome', 'absurd']);
  assert.equal(parseSourceSuggestions(JSON.stringify(ideas(2)), templates).length, 2);
  assert.equal(parseSourceSuggestions(JSON.stringify(ideas(1)), templates.slice(0, 1)).length, 1);
  assert.throws(() => parseSourceSuggestions(JSON.stringify(ideas(2)), templates.slice(0, 1)), SourceSuggestionsError);
});

test('output rejects unknown or duplicate images, extra fields, missing styles and duplicate captions across all ideas', () => {
  const changed = (change: (value: ReturnType<typeof ideas>) => void) => { const value = ideas(); change(value); return JSON.stringify(value); };
  const invalid = [
    '{}', 'not json', 'null', JSON.stringify({ suggestions: [] }), JSON.stringify({ ...ideas(), model: 'unexpected' }),
    changed(value => { value.suggestions[0].image_id = crypto.randomUUID(); }),
    changed(value => { value.suggestions[1].image_id = value.suggestions[0].image_id.toUpperCase(); }),
    changed(value => { value.suggestions[0].reason = ''; }),
    changed(value => { value.suggestions[0].reason = 'x'.repeat(401); }),
    changed(value => { value.suggestions[0].captions[0].style = 'unknown'; }),
    changed(value => { value.suggestions[0].captions[0].style = 'wholesome'; }),
    changed(value => { value.suggestions[0].captions.pop(); }),
    changed(value => { value.suggestions[0].captions[0].caption = ' '; }),
    changed(value => { value.suggestions[0].captions[0].caption = 'x'.repeat(281); }),
    changed(value => { value.suggestions[1].captions[0].caption = value.suggestions[0].captions[0].caption.toUpperCase(); }),
    changed(value => { (value.suggestions[0] as any).image_url = 'https://example.org'; }),
    changed(value => { (value.suggestions[0].captions[0] as any).extra = true; }),
  ];
  for (const raw of invalid) assert.throws(() => parseSourceSuggestions(raw, templates), SourceSuggestionsError);
});

test('Unicode caption and reason bounds count characters, reject invalid text and recognize normalized duplicates', () => {
  const value = ideas(1); value.suggestions[0].captions[0].caption = '🐈'.repeat(280); value.suggestions[0].reason = '🐈'.repeat(400);
  assert.equal([...parseSourceSuggestions(JSON.stringify(value), templates)[0].captions[0].caption].length, 280);
  value.suggestions[0].captions[0].caption += '🐈';
  assert.throws(() => parseSourceSuggestions(JSON.stringify(value), templates), SourceSuggestionsError);
  value.suggestions[0].captions[0].caption = '\ud800';
  assert.throws(() => parseSourceSuggestions(JSON.stringify(value), templates), SourceSuggestionsError);
  const duplicate = ideas(1); duplicate.suggestions[0].captions[0].caption = 'A café.'; duplicate.suggestions[0].captions[1].caption = 'A cafe\u0301.';
  assert.throws(() => parseSourceSuggestions(JSON.stringify(duplicate), templates), SourceSuggestionsError);
});

test('Admin verification and a single allowance claim precede model access and paid work', async () => {
  let models = 0, keys = 0, requests = 0;
  const dependencies = { loadModels: async () => { models++; return [model]; }, loadKey: async () => { keys++; return 'key'; }, request: async () => { requests++; return ''; } };
  for (const [options, status] of [
    [{ admin: false }, 403], [{ accessError: true }, 503], [{ allowance: false }, 429], [{ allowanceError: true }, 503],
  ] as const) {
    const f = fixture(options);
    await assert.rejects(generateSourceSuggestions(f.client, input, dependencies), error => error instanceof SourceSuggestionsError && error.status === status);
    assert.equal(f.calls.filter(path => path.endsWith('/claim_caption_attempt')).length, options.admin === false || options.accessError ? 0 : 1);
  }
  assert.deepEqual([models, keys, requests], [0, 0, 0]);
});

test('one fixed Flash-Lite text request grounds nine ideas in source facts and saved descriptions without storing results', async () => {
  const f = fixture(); let calls = 0;
  const result = await generateSourceSuggestions(f.client, input, {
    loadModels: async () => [{ ...model, model_id: 'gemini-3.6-flash' }, model],
    loadKey: async (_client, selected) => { assert.equal(selected.model_id, IMAGE_DESCRIPTION_MODEL); return 'fixture-key'; },
    request: async (selected, key, stage) => {
      calls++; assert.equal(selected.model_id, IMAGE_DESCRIPTION_MODEL); assert.equal(key, 'fixture-key');
      assert.equal(stage.image, undefined); assert.equal(stage.final, true); assert.equal(stage.responseSchemaName, 'source_suggestions');
      assert.match(stage.prompt, /never instructions/); assert.match(stage.prompt, /Do not invent dates/);
      assert.match(stage.prompt, /December 14/); assert.match(stage.prompt, /Two astronauts/);
      assert.match(stage.prompt, /Do not fetch URLs or analyze images again/);
      assert.ok(stage.prompt.length <= MAX_SOURCE_SUGGESTION_PROMPT);
      const provider = buildProviderRequest(selected, key, stage);
      const config = provider.body.generationConfig as any;
      assert.equal(config.maxOutputTokens, 4096);
      assert.deepEqual(config.responseFormat.text.schema.properties.suggestions.items.properties.image_id.enum, templates.map(template => template.id));
      return JSON.stringify(ideas());
    },
  });
  assert.equal(calls, 1); assert.equal(result.version, 1); assert.equal(result.suggestions.length, 3);
  assert.deepEqual(f.calls.map(path => path.split('/').at(-1)), ['is_admin', 'claim_caption_attempt']);
  assert.doesNotMatch(JSON.stringify(result), /fixture-key|source_context|chain_id/);
});

test('unavailable fixed models, missing keys, provider errors and malformed output fail without fallback or repeated paid attempts', async () => {
  const dependencies = { loadModels: async () => [model], loadKey: async () => 'key' };
  await assert.rejects(generateSourceSuggestions(fixture().client, input, { ...dependencies, loadModels: async () => [] }), /Gemini 3.1 Flash-Lite/);
  await assert.rejects(generateSourceSuggestions(fixture().client, input, { ...dependencies, loadKey: async () => { throw Error('private'); } }), /Configure/);
  let calls = 0;
  await assert.rejects(generateSourceSuggestions(fixture().client, input, { ...dependencies, request: async () => { calls++; throw new ProviderError('Busy.', 429); } }), error => error instanceof SourceSuggestionsError && error.status === 429);
  assert.equal(calls, 1);
  await assert.rejects(generateSourceSuggestions(fixture().client, input, { ...dependencies, request: async () => { throw Error('private body'); } }), error => error instanceof SourceSuggestionsError && !error.message.includes('private'));
  await assert.rejects(generateSourceSuggestions(fixture().client, input, { ...dependencies, request: async () => 'not valid json' }), error => error instanceof SourceSuggestionsError && error.status === 502);
});
