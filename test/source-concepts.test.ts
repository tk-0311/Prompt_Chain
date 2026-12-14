import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { generateSourceConcepts, parseSourceConcepts, sourceConceptRequest, sourceConceptSchema, SourceConceptError, SourceConceptStepError } from '../lib/source-concepts';
import { ChainFailure } from '../lib/chain-diagnostics';
import { ProviderError } from '../lib/caption-provider';
import type { AiModel } from '../lib/models';

const models: AiModel[] = [
  { id: crypto.randomUUID(), provider: 'gemini', model_id: 'gemini-3.1-flash-lite', name: 'First saved model' },
  { id: crypto.randomUUID(), provider: 'openai_compatible', model_id: 'openai/gpt-oss-20b', api_base_url: 'https://api.groq.com/openai/v1', name: 'Second saved model' },
  { id: crypto.randomUUID(), provider: 'openai', model_id: 'gpt-5-mini', name: 'Third saved model' },
];
const chain = { id: crypto.randomUUID(), revision: 4, name: 'News and Events text concepts', description: 'Saved three-stage prompts', steps: models.map((model, position) => ({
  id: crypto.randomUUID(), position, title: `Saved step ${position + 1}`,
  prompt: position === 0 ? 'SAVED_FIRST Read {{input}}.' : position === 1 ? 'SAVED_SECOND Refine {{step:1}} and {{previous}}.' : 'SAVED_FINAL Format {{step:2}}.',
  model_id: model.id, model: model.model_id, include_image: false, output_type: 'text', enabled: true,
})) };
const templates = [
  { id: crypto.randomUUID(), name: 'Astronauts', description: 'Two astronauts looking at Earth.', required_lines: 1 },
  { id: crypto.randomUUID(), name: 'Distracted student', description: 'A distracted student beside a pile of books.', required_lines: 1 },
  { id: crypto.randomUUID(), name: 'Calm dog', description: 'A dog calmly holding a mug.', required_lines: 1 },
];
const body = { version: 1, chain_id: chain.id, revision: chain.revision, source_context: JSON.stringify({ kind: 'event', title: 'Library study break', starts_at: '2026-12-14T15:00:00-05:00', body: 'The library hosts a free study break.' }), templates };
const input = sourceConceptRequest(body);
const concepts = () => ({ recommended_template_id: templates[0].id, options: templates.map((template, index) => ({ template_id: template.id, lines: [`Study break strategy number ${index + 1}.`], reasoning: `Its image supports a different angle ${index + 1}.` })) });
const alternatives = () => ({ recommended_template_id: templates[0].id, options: templates.map((template, index) => ({ template_id: template.id,
  caption_options: [0, 1, 2].map(number => `Study strategy ${index + 1}, choice ${number + 1}.`), reasoning: `Its image supports three different angles ${index + 1}.` })) });
function fixture({ admin = true, accessError = false, chainError = '', configured = chain as unknown } = {}) {
  const calls: string[] = [], histories: any[] = [];
  const client = createClient('https://project.supabase.co', 'test-key', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (url, init) => {
    const path = new URL(String(url)).pathname, name = path.split('/').at(-1)!; calls.push(name);
    const sent = JSON.parse(String(init?.body));
    if (name === 'is_admin') return accessError ? Response.json({ code: 'private' }, { status: 500 }) : Response.json(admin);
    if (name === 'admin_get_source_concept_chain') { assert.deepEqual(sent, { p_chain_id: input.chainId }); return chainError ? Response.json({ code: chainError }, { status: 400 }) : Response.json(configured); }
    assert.equal(name, 'record_caption_chain_run'); histories.push(sent); return Response.json(null);
  } } });
  return { client, calls, histories };
}
const dependencies = { loadModels: async () => models, loadKey: async (_client: unknown, model: AiModel) => `key-${model.id}` };

test('source concept input creates the declared below-image JSON and never accepts caller prompts or models', () => {
  assert.deepEqual(JSON.parse(input.startingInput), { source: JSON.parse(body.source_context), templates, caption_layout: { mode: 'below_image', required_lines: 1, caption_options_per_image: 1 } });
  assert.equal(input.captionOptionsPerImage, 1);
  assert.equal(input.templates[0].required_lines, 1);
  for (const invalid of [
    { ...body, steps: [] }, { ...body, model: 'override' }, { ...body, prompt: 'override' }, { ...body, version: 2 },
    { ...body, chain_id: 'invalid' }, { ...body, revision: 0 }, { ...body, revision: '4' },
    { ...body, source_context: 'not JSON' }, { ...body, source_context: '[]' }, { ...body, source_context: 'null' },
    { ...body, source_context: '{"kind":"other"}' }, { ...body, source_context: '{"kind":["article"]}' },
    { ...body, templates: [] }, { ...body, templates: Array(101).fill(templates[0]) },
    { ...body, templates: [templates[0], templates[0]] },
    { ...body, templates: [{ ...templates[0], required_lines: 2 }] }, { ...body, templates: [{ ...templates[0], required_lines: true }] },
    { ...body, templates: [{ ...templates[0], name: 'x'.repeat(101) }] },
    { ...body, templates: [{ ...templates[0], description: 'x'.repeat(10001) }] },
    { ...body, templates: [{ ...templates[0], image_url: 'https://example.org' }] },
  ]) assert.throws(() => sourceConceptRequest(invalid), SourceConceptError);
  const article = sourceConceptRequest({ ...body, source_context: '{"kind":"article","title":"A campus story"}' });
  assert.equal(article.source.kind, 'article');
});

test('caption alternatives are explicitly requested separately from the one-field caption layout', () => {
  const multiple = sourceConceptRequest({ ...body, caption_options_per_image: 3 });
  assert.equal(multiple.captionOptionsPerImage, 3);
  assert.deepEqual(JSON.parse(multiple.startingInput).caption_layout, { mode: 'below_image', required_lines: 1, caption_options_per_image: 3 });
  assert.equal(sourceConceptRequest({ ...body, caption_options_per_image: 1 }).captionOptionsPerImage, 1);
  for (const value of [0, 2, 4, null, true, '3', [], {}]) assert.throws(() => sourceConceptRequest({ ...body, caption_options_per_image: value }), SourceConceptError);
  const schema = sourceConceptSchema(input.templates, false, 3).properties.options.items;
  assert.deepEqual(schema.required, ['template_id', 'caption_options', 'reasoning']);
  assert.deepEqual(schema.properties.caption_options, { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string' } });
  assert.equal(Object.hasOwn(schema.properties, 'lines'), false);
});

test('fresh compatibility-first requests transport bounded optional recent-use counts', () => {
  const recentTemplates = [{ ...templates[0], recent_use_count: 2147483647 }, { ...templates[1], recent_use_count: 0 }, templates[2]];
  const compatible = sourceConceptRequest({ ...body, image_selection: 'compatibility_first', templates: recentTemplates });
  assert.equal(compatible.imageSelection, 'compatibility_first');
  assert.equal(JSON.parse(compatible.startingInput).image_selection, 'compatibility_first');
  assert.deepEqual(JSON.parse(compatible.startingInput).templates, recentTemplates);
  assert.throws(() => sourceConceptRequest({ ...body, templates: recentTemplates }), SourceConceptError);
  for (const recent_use_count of [-1, 1.5, 2147483648, null, '0', undefined]) {
    assert.throws(() => sourceConceptRequest({ ...body, image_selection: 'compatibility_first', templates: [{ ...templates[0], recent_use_count }] }), SourceConceptError);
  }
  for (const image_selection of [true, 'latest_first', null, undefined]) {
    assert.throws(() => sourceConceptRequest({ ...body, image_selection }), SourceConceptError);
  }
  const caption = { template_id: templates[0].id, caption: 'Existing caption.' };
  const fixed = { ...body, caption_metadata: true, caption_options_per_image: 3, templates: [templates[0]] };
  for (const options of [{ existing_captions: [caption] }, { seed_captions: [caption] }]) {
    assert.doesNotThrow(() => sourceConceptRequest({ ...fixed, ...options }));
    assert.throws(() => sourceConceptRequest({ ...fixed, ...options, image_selection: 'compatibility_first' }), SourceConceptError);
  }
});

test('the complete starting JSON is capped at 32,000 characters even when individual fields fit', () => {
  assert.throws(() => sourceConceptRequest({ ...body, source_context: JSON.stringify({ kind: 'article', body: 'x'.repeat(9000) }), templates: templates.map(template => ({ ...template, description: 'x'.repeat(9000) })) }), /32,000/);
});

test('final concepts require one short line, allowlisted distinct IDs and the first recommendation', () => {
  const parsed = parseSourceConcepts(JSON.stringify(concepts()), input.templates);
  assert.equal(parsed.options.length, 3); assert.equal(parsed.recommended_template_id, parsed.options[0].template_id);
  const invalid = (mutate: (value: ReturnType<typeof concepts>) => void) => { const value = concepts(); mutate(value); assert.throws(() => parseSourceConcepts(JSON.stringify(value), input.templates)); };
  invalid(value => { value.options[0].template_id = crypto.randomUUID(); });
  invalid(value => { value.recommended_template_id = templates[1].id; });
  invalid(value => { value.options[1].template_id = templates[0].id; });
  invalid(value => { value.options[0].lines = ['one', 'two']; });
  invalid(value => { value.options[0].lines = ['one two three four five six seven eight']; });
  invalid(value => { value.options[0].lines = ['one\ntwo']; });
  invalid(value => { value.options[0].lines = ['x'.repeat(281)]; });
  invalid(value => { value.options[0].reasoning = 'x'.repeat(401); });
  invalid(value => { value.options[0].lines = ['A café']; value.options[1].lines = ['A  cafe\u0301']; });
  invalid(value => { (value.options[0] as any).caption = 'extra'; });
  invalid(value => { value.options = []; });
  const unicode = concepts(); unicode.options = [unicode.options[0]]; unicode.options[0].lines = ['🐈'.repeat(280)]; unicode.options[0].reasoning = '🐈'.repeat(400);
  assert.equal([...parseSourceConcepts(JSON.stringify(unicode), input.templates).options[0].lines[0]].length, 280);
});

test('each image keeps three distinct caption choices, with no repeated image or combined overlay-line interpretation', () => {
  const parsed = parseSourceConcepts(JSON.stringify(alternatives()), input.templates, 3);
  assert.equal(parsed.options.length, 3); assert.equal(parsed.options[0].caption_options.length, 3);
  assert.equal(new Set(parsed.options.flatMap(option => option.caption_options)).size, 9);
  assert.equal(Object.hasOwn(parsed.options[0], 'lines'), false);
  const one = alternatives(); one.options = [one.options[0]];
  assert.equal(parseSourceConcepts(JSON.stringify(one), input.templates.slice(0, 1), 3).options[0].caption_options.length, 3);
  const invalid = (mutate: (value: ReturnType<typeof alternatives>) => void) => {
    const value = alternatives(); mutate(value);
    assert.throws(() => parseSourceConcepts(JSON.stringify(value), input.templates, 3));
  };
  invalid(value => { value.options[0].caption_options.pop(); });
  invalid(value => { value.options[0].caption_options.push('An unwanted fourth alternative'); });
  invalid(value => { value.options[0].caption_options[1] = value.options[0].caption_options[0]; });
  invalid(value => { value.options[1].caption_options[0] = value.options[0].caption_options[0].toUpperCase(); });
  invalid(value => { value.options[0].caption_options[0] = 'A café'; value.options[1].caption_options[1] = 'A  cafe\u0301'; });
  invalid(value => { value.options[0].caption_options[1] = 'one two three four five six seven eight'; });
  invalid(value => { value.options[0].caption_options[2] = 'line\nbreak'; });
  invalid(value => { value.options[0].caption_options[2] = 'x'.repeat(281); });
  invalid(value => { value.options[1].template_id = value.options[0].template_id; });
  invalid(value => { (value.options[0] as any).lines = ['Not an alternative list']; });
  assert.throws(() => parseSourceConcepts(JSON.stringify(concepts()), input.templates, 3));
  assert.throws(() => parseSourceConcepts(JSON.stringify(alternatives()), input.templates));
});

test('access, unavailable or stale chains and incompatible text settings stop before model keys or execution', async () => {
  let loaded = 0;
  for (const [options, status] of [
    [{ admin: false }, 403], [{ accessError: true }, 503], [{ chainError: '42501' }, 403], [{ chainError: 'PGRST202' }, 503],
    [{ configured: null }, 503], [{ configured: { ...chain, revision: 5 } }, 409],
    [{ configured: { ...chain, steps: chain.steps.map((step, index) => index ? step : { ...step, include_image: true }) } }, 503],
    [{ configured: { ...chain, steps: chain.steps.map((step, index) => index ? step : { ...step, output_type: 'image' }) } }, 503],
  ] as const) {
    const f = fixture(options);
    await assert.rejects(generateSourceConcepts(f.client, input, { ...dependencies, loadModels: async () => { loaded++; return models; } }), error => error instanceof SourceConceptError && error.status === status);
    assert.equal(f.calls.includes('claim_caption_attempt'), false); assert.equal(f.histories.length, 0);
  }
  assert.equal(loaded, 0);
});

test('registered models and all credentials are preflighted before paid execution', async () => {
  const missing = fixture();
  await assert.rejects(generateSourceConcepts(missing.client, input, { ...dependencies, loadModels: async () => models.slice(0, 2) }), error => error instanceof ChainFailure && error.context.phase === 'chain_configuration');
  assert.equal(missing.calls.includes('claim_caption_attempt'), false);
  const keyFailure = fixture();
  await assert.rejects(generateSourceConcepts(keyFailure.client, input, { ...dependencies, loadKey: async (_client, model) => { if (model.id === models[2].id) throw Error('private key detail'); return 'key'; } }), error => error instanceof ChainFailure && error.context.phase === 'credentials' && !error.message.includes('private'));
  assert.equal(keyFailure.calls.includes('claim_caption_attempt'), false);
  assert.equal(missing.histories.length, 0); assert.equal(keyFailure.histories.length, 0);
});

test('three saved prompts run with their registered models and history without an unrelated ten-caption-set gate', async () => {
  const f = fixture(), requested: string[] = [], loaded: string[] = [];
  const result = await generateSourceConcepts(f.client, input, {
    ...dependencies, loadKey: async (_client, model) => { loaded.push(model.id); return `key-${model.id}`; },
    request: async (model, key, stage) => {
      const index = requested.length; requested.push(model.id);
      assert.equal(key, `key-${model.id}`); assert.deepEqual(loaded, models.map(item => item.id));
      assert.equal(stage.image, undefined); assert.equal(f.calls.includes('claim_caption_attempt'), false);
      assert.match(stage.prompt, new RegExp(['SAVED_FIRST', 'SAVED_SECOND', 'SAVED_FINAL'][index]));
      assert.match(stage.prompt, /"caption_layout":\{"mode":"below_image","required_lines":1,"caption_options_per_image":1\}/);
      assert.doesNotMatch(stage.prompt, /\{\{(?:input|previous|step:\d+)\}\}/);
      if (index === 0) { assert.match(stage.prompt, /Library study break/); return '{"tension":"FIRST_SAVED_OUTPUT"}'; }
      assert.match(stage.prompt, index === 1 ? /FIRST_SAVED_OUTPUT/ : /SECOND_SAVED_OUTPUT/);
      if (index === 1) return '{"angle":"SECOND_SAVED_OUTPUT"}';
      assert.equal(stage.final, true); assert.equal(stage.responseSchemaName, 'source_concepts');
      assert.deepEqual((stage.responseSchema as any).properties.options.items.properties.lines, { type: 'array', minItems: 1, maxItems: 1, items: { type: 'string' } });
      return JSON.stringify(concepts());
    },
  });
  assert.deepEqual(requested, models.map(model => model.id)); assert.equal(result.model, models[2].model_id); assert.equal(result.chain_id, chain.id); assert.equal(result.chain_revision, 4);
  assert.deepEqual(f.calls, ['is_admin', 'admin_get_source_concept_chain', 'record_caption_chain_run']);
  assert.equal(f.histories.length, 1); assert.equal(f.histories[0].p_surface, 'admin_panel'); assert.equal(f.histories[0].p_status, 'completed');
  assert.deepEqual(f.histories[0].p_steps.map((step: any) => step.status), ['completed', 'completed', 'completed']);
  assert.doesNotMatch(JSON.stringify(result), /key-|FIRST_SAVED_OUTPUT|SECOND_SAVED_OUTPUT/);
});

test('the three saved stages produce three caption alternatives per image only when the caller requests them', async () => {
  const f = fixture(), multiple = sourceConceptRequest({ ...body, caption_options_per_image: 3 });
  let calls = 0;
  const result = await generateSourceConcepts(f.client, multiple, { ...dependencies, request: async (_model, _key, stage) => {
    calls++;
    assert.match(stage.prompt, /"caption_options_per_image":3/);
    assert.equal(stage.image, undefined);
    if (!stage.final) return '{"brief":"Useful source facts and image angles"}';
    assert.match(stage.prompt, /exactly three different complete caption alternatives/);
    assert.match(stage.prompt, /choices, not separate overlay lines/);
    assert.match(stage.prompt, /do not collapse the set into one winner/);
    const schema = stage.responseSchema as any;
    assert.equal(schema.properties.options.maxItems, 3);
    assert.equal(schema.properties.options.items.properties.caption_options.minItems, 3);
    assert.equal(schema.properties.options.items.properties.caption_options.maxItems, 3);
    return JSON.stringify(alternatives());
  } });
  assert.equal(calls, 3); assert.equal(result.options.length, 3);
  assert.ok(result.options.every(option => 'caption_options' in option && option.caption_options.length === 3));
  assert.equal(f.histories[0].p_status, 'completed'); assert.equal(f.calls.includes('claim_caption_attempt'), false);
});

test('compatibility-first structures the shortlist and allows the final step to keep only its strongest match', async () => {
  const f = fixture();
  const compatible = sourceConceptRequest({ ...body, image_selection: 'compatibility_first', caption_options_per_image: 3,
    templates: templates.map((template, index) => ({ ...template, recent_use_count: index })) });
  const available = alternatives().options;
  let calls = 0;
  const result = await generateSourceConcepts(f.client, compatible, { ...dependencies, request: async (_model, _key, stage) => {
    assert.match(stage.prompt, /Library study break/);
    assert.match(stage.prompt, /A distracted student beside a pile of books/);
    assert.match(stage.prompt, /"recent_use_count":1/);
    if (++calls === 1) {
      assert.equal(stage.final, false);
      assert.equal(stage.responseSchema, undefined);
      return '{"fact":"The library hosts a free study break."}';
    }
    assert.equal(stage.final, true);
    assert.equal(stage.responseSchemaName, 'source_concepts');
    assert.match(stage.prompt, /recent_use_count only to prefer a less-used image between similarly strong matches/);
    assert.match(stage.prompt, /overrides any instructions above to fill three image slots/);
    const schema = stage.responseSchema as ReturnType<typeof sourceConceptSchema>;
    assert.deepEqual(schema.properties.recommended_template_id, { type: 'string' });
    assert.equal(schema.properties.options.minItems, 0);
    assert.deepEqual(schema.properties.options.items.properties.caption_options, { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string' } });
    if (calls === 2) {
      assert.deepEqual(schema.properties.options.items.properties.template_id.enum, templates.map(template => template.id));
      return JSON.stringify({ recommended_template_id: available[1].template_id, options: available.slice(1) });
    }
    assert.deepEqual(schema.properties.options.items.properties.template_id.enum, templates.slice(1).map(template => template.id));
    assert.match(stage.prompt, /You may drop weak candidates/);
    return JSON.stringify({ recommended_template_id: available[1].template_id, options: [available[1]] });
  } });
  assert.equal(calls, 3);
  assert.deepEqual(result.options, [available[1]]);
});

test('compatibility-first rejects invalid shortlists and stops the final stage from adding an original but unshortlisted image', async () => {
  const compatible = sourceConceptRequest({ ...body, image_selection: 'compatibility_first' });
  const valid = concepts().options;
  for (const failure of [2, 3]) {
    const f = fixture();
    let calls = 0;
    await assert.rejects(generateSourceConcepts(f.client, compatible, { ...dependencies, request: async () => {
      if (++calls === 1) return '{"brief":"Source facts"}';
      if (calls === failure) {
        const invalid = calls === 2 ? { ...valid[1], template_id: crypto.randomUUID() } : valid[0];
        return JSON.stringify({ recommended_template_id: invalid.template_id, options: [invalid] });
      }
      return JSON.stringify({ recommended_template_id: valid[1].template_id, options: [valid[1]] });
    } }), error => error instanceof ChainFailure && error.context.phase === 'output_validation' && error.context.stepIndex === failure);
    assert.equal(calls, failure);
  }
});

test('compatibility-first no-match at either selection stage surfaces a safe 422 without any extra model call', async () => {
  const compatible = sourceConceptRequest({ ...body, image_selection: 'compatibility_first' });
  const candidate = concepts().options[1];
  for (const failure of [2, 3]) {
    for (const response of [{ recommended_template_id: 'no_match', options: [] }, { error: 'no_compatible_templates' }]) {
      const f = fixture();
      let calls = 0;
      await assert.rejects(generateSourceConcepts(f.client, compatible, { ...dependencies, request: async () => {
        if (++calls === 1) return '{"brief":"Source facts"}';
        if (calls === failure) return JSON.stringify(response);
        return JSON.stringify({ recommended_template_id: candidate.template_id, options: [candidate] });
      } }), error => error instanceof SourceConceptStepError && error.httpStatus === 422 && error.context.stepIndex === failure
        && error.message.startsWith('No suitable saved image matched this source.'));
      assert.equal(calls, failure);
      assert.equal(f.histories[0].p_status, 'failed');
      assert.equal(f.histories[0].p_steps[failure - 1].response, JSON.stringify(response));
    }
  }
});

test('a single-step compatibility-first chain chooses from the original catalog', async () => {
  const f = fixture({ configured: { ...chain, steps: chain.steps.slice(0, 1) } });
  const candidate = concepts().options[2];
  let calls = 0;
  const result = await generateSourceConcepts(f.client, sourceConceptRequest({ ...body, image_selection: 'compatibility_first' }), {
    ...dependencies, request: async (_model, _key, stage) => {
      calls++;
      assert.match(stage.prompt, /Review the supplied templates/);
      assert.doesNotMatch(stage.prompt, /Use only these shortlisted IDs/);
      return JSON.stringify({ recommended_template_id: candidate.template_id, options: [candidate] });
    },
  });
  assert.equal(calls, 1);
  assert.deepEqual(result.options, [candidate]);
});

test('disabled vision steps neither run nor require model credentials and active history keeps original positions', async () => {
  const disabled = { ...chain.steps[0], id: crypto.randomUUID(), model_id: crypto.randomUUID(), position: 0, enabled: false, include_image: true, prompt: 'Disabled {{step:99}}' };
  const configured = { ...chain, steps: [disabled, ...chain.steps.map((step, index) => ({ ...step, position: index + 1 }))] };
  const f = fixture({ configured }); let calls = 0;
  await generateSourceConcepts(f.client, input, { ...dependencies, request: async (_model, _key, stage) => { calls++; return stage.final ? JSON.stringify(concepts()) : 'Useful intermediate text.'; } });
  assert.equal(calls, 3); assert.deepEqual(f.histories[0].p_steps.map((step: any) => step.position), [2, 3, 4]);
});

test('an earlier JSON error is captured, marked failed and returned as422 without running later steps', async () => {
  const f = fixture(); let calls = 0;
  await assert.rejects(generateSourceConcepts(f.client, input, { ...dependencies, request: async () => { calls++; return '{"error":"No supported source tension"}'; } }), error => error instanceof SourceConceptStepError && error.httpStatus === 422 && error.context.stepIndex === 1);
  assert.equal(calls, 1); assert.equal(f.histories[0].p_status, 'failed'); assert.equal(f.histories[0].p_failure_phase, 'output_validation');
  assert.deepEqual(f.histories[0].p_steps.map((step: any) => step.status), ['failed', 'not_run', 'not_run']);
  assert.match(f.histories[0].p_steps[0].response, /No supported source tension/);
});

test('oversized intermediates and provider failures stop at the exact saved step without model fallback', async () => {
  for (const mode of ['large', 'provider'] as const) {
    const f = fixture(); let calls = 0;
    await assert.rejects(generateSourceConcepts(f.client, input, { ...dependencies, request: async () => { calls++; if (mode === 'provider') throw new ProviderError('Unavailable.', 503); return 'x'.repeat(16001); } }), error => error instanceof ChainFailure && error.context.stepIndex === 1);
    assert.equal(calls, 1); assert.equal(f.histories[0].p_status, 'failed');
  }
});

test('invalid final concepts retain all model responses while marking the final step failed', async () => {
  const f = fixture(); let calls = 0;
  await assert.rejects(generateSourceConcepts(f.client, input, { ...dependencies, request: async (_model, _key, stage) => { calls++; return stage.final ? '{"options":[]}' : 'Saved intermediate.'; } }), error => error instanceof ChainFailure && error.context.stepIndex === 3 && error.context.phase === 'output_validation');
  assert.equal(calls, 3); assert.deepEqual(f.histories[0].p_steps.map((step: any) => step.status), ['completed', 'completed', 'failed']);
  assert.equal(f.histories[0].p_steps[2].response, '{"options":[]}');
});

test('the 235-second deadline prevents later model calls', async () => {
  const f = fixture(); let elapsed = 0, calls = 0;
  await assert.rejects(generateSourceConcepts(f.client, input, { ...dependencies, now: () => elapsed, request: async () => { calls++; elapsed += 235001; return 'First output.'; } }), error => error instanceof ChainFailure && error.context.stepIndex === 2 && /time budget/.test(error.message));
  assert.equal(calls, 1); assert.equal(f.histories[0].p_status, 'failed');
});

test('failed source steps preserve measured elapsed time while retaining the history compatibility bound', async () => {
  const f = fixture(); let clock = 500;
  await assert.rejects(generateSourceConcepts(f.client, input, { ...dependencies, now: () => clock,
    request: async () => { clock += 150321; throw new ProviderError('Safe provider failure.', 503); } }), error => {
    assert.ok(error instanceof ChainFailure);
    assert.equal(error.context.stepDurationMs, 150321);
    assert.equal(error.context.stepIndex, 1);
    assert.equal(error.status, 503);
    return true;
  });
  assert.equal(f.histories[0].p_steps[0].durationMs, 120000, 'the existing response-history contract remains compatible');
});

test('prompt expansion is bounded before any paid call and again between saved steps', async () => {
  const largeInput = sourceConceptRequest({ ...body, source_context: JSON.stringify({ kind: 'article', body: 'x'.repeat(9000) }), templates: [{ ...templates[0], description: 'x'.repeat(9000) }] });
  const oversizedFirst = fixture({ configured: { ...chain, steps: chain.steps.map((step, index) => index ? step : { ...step, prompt: '{{input}}'.repeat(6) }) } });
  await assert.rejects(generateSourceConcepts(oversizedFirst.client, largeInput, dependencies), /100,000/);
  assert.equal(oversizedFirst.calls.includes('claim_caption_attempt'), false);
  const later = fixture({ configured: { ...chain, steps: chain.steps.map((step, index) => index !== 1 ? step : { ...step, prompt: '{{previous}}'.repeat(7) }) } });
  let calls = 0;
  await assert.rejects(generateSourceConcepts(later.client, input, { ...dependencies, request: async () => { calls++; return 'x'.repeat(16000); } }), /100,000/);
  assert.equal(calls, 1); assert.equal(later.histories[0].p_steps[1].status, 'failed');
});
