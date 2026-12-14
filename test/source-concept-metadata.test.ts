import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { generateSourceConcepts, parseSourceConceptMetadata, sourceConceptMetadataSchema, sourceConceptRequest, SourceConceptError } from '../lib/source-concepts';
import { ChainFailure } from '../lib/chain-diagnostics';

const ids = Array.from({ length: 10 }, () => crypto.randomUUID());
const templates = [0, 1, 2].map(index => ({ id: ids[index], name: `Image ${index}`, description: `A saved visual dilemma ${index}.`, required_lines: 1 as const }));
const keywords = [3, 4].map(index => ({ id: ids[index], name: `Topic ${index}`, description: `A precise topic definition ${index}.` }));
const chain = { id: ids[5], revision: 2, name: 'Saved source chain', description: '', steps: [0, 1, 2].map(position => ({
  id: crypto.randomUUID(), position, title: `Saved step ${position}`, model_id: ids[6], model: 'gemini-3.1-flash-lite',
  prompt: `Saved prompt ${position}. {{input}} Earlier: {{previous}}`, enabled: true, include_image: false, output_type: 'text',
})) };
const model = { id: ids[6], provider: 'gemini' as const, model_id: 'gemini-3.1-flash-lite', name: 'Saved model' };
const body = { version: 1, chain_id: chain.id, revision: chain.revision, source_context: JSON.stringify({ kind: 'article', title: 'Campus budget', body: 'The library announced additional study hours.' }), templates, caption_metadata: true, caption_options_per_image: 3 };
const concepts = () => ({ recommended_template_id: templates[0].id, options: templates.map((template, image) => ({
  template_id: template.id, reasoning: `The source and image ${image} fit.`, caption_options: [0, 1, 2].map(index => ({
    caption: `Study dilemma ${image}, alternative ${index}.`, style: ['dry', 'wholesome', 'absurd'][index], keyword_ids: index ? [] : [keywords[0].id],
  })),
})) });
function fixture(catalog: unknown = { keywords: [...keywords.map(row => ({ ...row, active: true })), { id: ids[7], name: 'Inactive', description: 'An inactive topic.', active: false }] }, catalogError = '') {
  const calls: string[] = [], history: any[] = [];
  const client = createClient('https://fixture.supabase.co', 'fixture-key', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (url, init) => {
    const name = new URL(String(url)).pathname.split('/').at(-1)!; calls.push(name);
    if (name === 'is_admin') return Response.json(true);
    if (name === 'admin_get_source_concept_chain') return Response.json(chain);
    if (name === 'admin_list_meme_keywords') return catalogError ? Response.json({ code: catalogError, message: 'Private catalog failure.' }, { status: 400 }) : Response.json(catalog);
    assert.equal(name, 'record_caption_chain_run'); history.push(JSON.parse(String(init?.body))); return Response.json(null);
  } } });
  return { client, calls, history };
}
const dependencies = { loadModels: async () => [model], loadKey: async () => 'fixture-provider-key' };

test('metadata input permits only an explicit mode and exact bounded existing image-caption pairs', () => {
  const input = sourceConceptRequest(body);
  assert.equal(input.captionMetadata, true); assert.deepEqual(input.keywordCatalog, []);
  assert.equal(JSON.parse(input.startingInput).caption_metadata, true);
  assert.equal(sourceConceptRequest({ ...body, existing_captions: [{ template_id: templates[0].id, caption: 'A human caption can have more than seven words here.' }] }).existingCaptions?.[0].caption, 'A human caption can have more than seven words here.');
  for (const value of [false, 'true', 1, null]) assert.throws(() => sourceConceptRequest({ ...body, caption_metadata: value }), SourceConceptError);
  for (const value of [[], Array(10).fill({ template_id: templates[0].id, caption: 'Copy' }), [{ template_id: ids[9], caption: 'Copy' }], [{ template_id: templates[0].id, caption: 'line\nbreak' }], [{ template_id: templates[0].id, caption: 'x'.repeat(281) }], [{ template_id: templates[0].id, caption: 'A' }, { template_id: templates[1].id, caption: 'Ａ' }]]) {
    assert.throws(() => sourceConceptRequest({ ...body, existing_captions: value }), SourceConceptError);
  }
  const { caption_metadata: _unused, ...legacy } = body;
  assert.throws(() => sourceConceptRequest({ ...legacy, existing_captions: [{ template_id: templates[0].id, caption: 'Fixed caption' }] }), SourceConceptError);
  assert.throws(() => sourceConceptRequest({ ...body, keyword_catalog: keywords }), SourceConceptError);
});

test('every caption has its own supported style and zero to four allowlisted keyword IDs', () => {
  const parsed = parseSourceConceptMetadata(JSON.stringify(concepts()), templates, keywords, 3);
  assert.deepEqual(parsed.options[0].caption_options.map(option => option.style), ['dry', 'wholesome', 'absurd']);
  assert.deepEqual(parsed.options[0].caption_options[0].keyword_ids, [keywords[0].id]);
  const invalid = (mutate: (value: ReturnType<typeof concepts>) => void) => { const value = concepts(); mutate(value); assert.throws(() => parseSourceConceptMetadata(JSON.stringify(value), templates, keywords, 3)); };
  invalid(value => { value.options[0].caption_options[0].style = 'sarcastic'; });
  invalid(value => { (value.options[0].caption_options[0] as any).style = ['dry']; });
  invalid(value => { value.options[0].caption_options[0].keyword_ids = [ids[7]]; });
  invalid(value => { value.options[0].caption_options[0].keyword_ids = [keywords[0].id, keywords[0].id.toUpperCase()]; });
  invalid(value => { value.options[0].caption_options[0].keyword_ids = Array(5).fill(keywords[0].id); });
  invalid(value => { value.options[0].caption_options[0].caption = 'one two three four five six seven eight'; });
  invalid(value => { value.options[0].caption_options[0].caption = '\uFDFA \uFDFA'; });
  invalid(value => { value.options[0].caption_options[0].caption = 'First\u2028second'; });
  invalid(value => { value.options[1].caption_options[1].caption = value.options[0].caption_options[0].caption.toUpperCase(); });
  invalid(value => { value.options[0].caption_options.pop(); });
  invalid(value => { (value.options[0].caption_options[0] as any).keyword_names = ['invented']; });
  const empty = concepts(); empty.options.forEach(option => option.caption_options.forEach(caption => { caption.keyword_ids = []; }));
  assert.doesNotThrow(() => parseSourceConceptMetadata(JSON.stringify(empty), templates, [], 3));
  assert.throws(() => parseSourceConceptMetadata(JSON.stringify(concepts()), templates, [], 3));
  const schema = sourceConceptMetadataSchema(templates, [], false, 3);
  assert.equal(schema.properties.options.items.properties.caption_options.items.properties.keyword_ids.maxItems, 0);
});

test('classifying existing captions preserves exact text, image identities and per-image order without a seven-word limit', () => {
  const existing = [{ template_id: templates[1].id, caption: 'A human caption with more than seven words stays exactly as written.' }, { template_id: templates[0].id, caption: 'Another human caption.' }, { template_id: templates[1].id, caption: 'A third exact caption.' }];
  const result = { recommended_template_id: templates[1].id, options: [
    { template_id: templates[1].id, reasoning: 'First supplied image.', caption_options: [existing[0], existing[2]].map(value => ({ caption: value.caption, style: 'dry', keyword_ids: [] })) },
    { template_id: templates[0].id, reasoning: 'Second supplied image.', caption_options: [{ caption: existing[1].caption, style: 'wholesome', keyword_ids: [keywords[1].id] }] },
  ] };
  assert.deepEqual(parseSourceConceptMetadata(JSON.stringify(result), templates, keywords, 3, existing).options.map(option => option.caption_options.map(copy => copy.caption)), [[existing[0].caption, existing[2].caption], [existing[1].caption]]);
  const changed = structuredClone(result); changed.options[0].caption_options[0].caption += '!';
  assert.throws(() => parseSourceConceptMetadata(JSON.stringify(changed), templates, keywords, 3, existing));
  const reordered = structuredClone(result); reordered.options[0].caption_options.reverse();
  assert.throws(() => parseSourceConceptMetadata(JSON.stringify(reordered), templates, keywords, 3, existing));
  const images = structuredClone(result); images.options.reverse(); images.recommended_template_id = images.options[0].template_id;
  assert.throws(() => parseSourceConceptMetadata(JSON.stringify(images), templates, keywords, 3, existing));
});

test('saved chain execution reads the canonical active catalog before AI and persists metadata-shaped response history', async () => {
  const f = fixture(); let calls = 0;
  const result = await generateSourceConcepts(f.client, sourceConceptRequest(body), { ...dependencies, request: async (_model, _key, stage) => {
    calls++; assert.ok(f.calls.includes('admin_list_meme_keywords')); assert.equal(stage.image, undefined);
    assert.match(stage.prompt, /"keyword_catalog":\[/); assert.match(stage.prompt, /"caption_metadata":true/);
    assert.doesNotMatch(stage.prompt, /An inactive topic|usage_count|updated_at/);
    if (!stage.final) return '{"brief":"Saved source facts"}';
    assert.match(stage.prompt, /Do not force a rotation/); assert.match(stage.prompt, /classify each caption separately/);
    assert.deepEqual((stage.responseSchema as any).properties.options.items.properties.caption_options.items.properties.style.enum, ['dry', 'wholesome', 'absurd']);
    return JSON.stringify(concepts());
  } });
  assert.equal(calls, 3); assert.deepEqual(f.calls, ['is_admin', 'admin_get_source_concept_chain', 'admin_list_meme_keywords', 'record_caption_chain_run']);
  assert.equal(f.history[0].p_status, 'completed'); assert.equal(result.model, model.model_id);
  assert.ok('caption_options' in result.options[0] && typeof result.options[0].caption_options[0] === 'object');
});

test('compatibility-first still validates three caption metadata alternatives at both image selection stages', async () => {
  const candidate = concepts().options[1];
  for (const invalidShortlist of [false, true]) {
    const f = fixture();
    let calls = 0;
    const execution = generateSourceConcepts(f.client, sourceConceptRequest({ ...body, image_selection: 'compatibility_first' }), {
      ...dependencies, request: async (_model, _key, stage) => {
        if (++calls === 1) { assert.equal(stage.final, false); return '{"brief":"Saved source facts"}'; }
        assert.equal(stage.final, true);
        const schema = stage.responseSchema as ReturnType<typeof sourceConceptMetadataSchema>;
        assert.equal(schema.properties.options.minItems, 0);
        assert.deepEqual(schema.properties.options.items.properties.caption_options.items.properties.style.enum, ['dry', 'wholesome', 'absurd']);
        assert.deepEqual(schema.properties.options.items.properties.caption_options.items.properties.keyword_ids.items.enum, keywords.map(keyword => keyword.id));
        assert.deepEqual(schema.properties.options.items.properties.template_id.enum, calls === 2 ? templates.map(template => template.id) : [candidate.template_id]);
        const option = invalidShortlist ? { ...candidate, caption_options: candidate.caption_options.slice(0, 2) } : candidate;
        return JSON.stringify({ recommended_template_id: candidate.template_id, options: [option] });
      },
    });
    if (invalidShortlist) {
      await assert.rejects(execution, error => error instanceof ChainFailure && error.context.stepIndex === 2);
      assert.equal(calls, 2);
    } else {
      assert.deepEqual((await execution).options, [candidate]);
      assert.equal(calls, 3);
    }
  }
});

test('the same saved chain classifies existing human captions without generating replacement copy', async () => {
  const existing = [{ template_id: templates[0].id, caption: 'These are more than seven human words and must stay exactly unchanged.' }];
  const fixed = { recommended_template_id: templates[0].id, options: [{ template_id: templates[0].id, reasoning: 'The first saved image.', caption_options: [{ caption: existing[0].caption, style: 'dry', keyword_ids: [keywords[0].id] }] }] };
  const f = fixture(); let calls = 0;
  const result = await generateSourceConcepts(f.client, sourceConceptRequest({ ...body, existing_captions: existing }), { ...dependencies, request: async (_model, _key, stage) => {
    calls++;
    assert.match(stage.prompt, /"task":"classify_existing_captions"/);
    assert.match(stage.prompt, /Do not choose new images/);
    assert.match(stage.prompt, /Human wording may exceed seven words/);
    return stage.final ? JSON.stringify(fixed) : '{"brief":"The unchanged source facts"}';
  } });
  assert.equal(calls, 3); assert.equal(f.history[0].p_status, 'completed');
  assert.ok('caption_options' in result.options[0]);
  assert.deepEqual((result.options[0] as any).caption_options[0], fixed.options[0].caption_options[0]);
});

test('catalog errors, malformed or oversized data stop before model credentials and paid work', async () => {
  for (const [catalog, code, expected] of [[null, '42501', 403], [null, 'PGRST202', 503], [null, '', 502], [{ keywords: [{ ...keywords[0], active: true }, { ...keywords[0], active: false }] }, '', 502], [{ keywords: Array(501).fill({ ...keywords[0], active: true }) }, '', 502]] as const) {
    const f = fixture(catalog, code); let loaded = 0;
    await assert.rejects(generateSourceConcepts(f.client, sourceConceptRequest(body), { ...dependencies, loadModels: async () => { loaded++; return [model]; } }), error => error instanceof SourceConceptError && error.status === expected);
    assert.equal(loaded, 0); assert.equal(f.history.length, 0);
  }
  const f = fixture({ keywords: Array.from({ length: 30 }, (_, index) => ({ id: crypto.randomUUID(), name: `Topic ${index}`, description: 'x'.repeat(1800), active: true })) });
  await assert.rejects(generateSourceConcepts(f.client, sourceConceptRequest(body), dependencies), /32,000/);
  assert.equal(f.history.length, 0);
});

test('an empty catalog still classifies styles, and invalid final metadata fails without discarding response history', async () => {
  const f = fixture({ keywords: [] });
  const empty = concepts(); empty.options.forEach(option => option.caption_options.forEach(caption => { caption.keyword_ids = []; }));
  await generateSourceConcepts(f.client, sourceConceptRequest(body), { ...dependencies, request: async (_model, _key, stage) => stage.final ? JSON.stringify(empty) : '{"brief":"facts"}' });
  assert.equal(f.history[0].p_status, 'completed');
  const invalid = fixture();
  await assert.rejects(generateSourceConcepts(invalid.client, sourceConceptRequest(body), { ...dependencies, request: async (_model, _key, stage) => stage.final ? JSON.stringify({ ...concepts(), options: [] }) : '{"brief":"facts"}' }), error => error instanceof ChainFailure && error.context.phase === 'output_validation');
  assert.equal(invalid.history[0].p_status, 'failed'); assert.match(invalid.history[0].p_steps[2].response, /"options":\[\]/);
});

test('expanding saved captions pins images and human copy while adding exactly three choices per image', async () => {
  const seeds = [
    { template_id: templates[1].id, caption: 'An existing human caption with more than seven words must remain unchanged.' },
    { template_id: templates[0].id, caption: 'Existing second image.' },
    { template_id: templates[1].id, caption: 'Another existing option.' },
  ];
  const selected = [templates[1], templates[0]];
  const input = sourceConceptRequest({ ...body, templates: selected, seed_captions: seeds });
  assert.equal(JSON.parse(input.startingInput).task, 'expand_caption_choices');
  assert.deepEqual(input.seedCaptions, seeds); assert.equal(input.existingCaptions, undefined);
  const result = { recommended_template_id: selected[0].id, options: selected.map((template, index) => ({
    template_id: template.id, reasoning: 'Keep this saved image.', caption_options: [
      ...seeds.filter(seed => seed.template_id === template.id).map(seed => ({ caption: seed.caption, style: 'dry', keyword_ids: [] })),
      ...Array.from({ length: 3 - seeds.filter(seed => seed.template_id === template.id).length }, (_, choice) => ({ caption: `New angle ${index} alternative ${choice}.`, style: 'absurd', keyword_ids: [keywords[0].id] })),
    ],
  })) };
  assert.doesNotThrow(() => parseSourceConceptMetadata(JSON.stringify(result), selected, keywords, 3, undefined, seeds));
  const invalid = (mutate: (value: typeof result) => void) => { const value = structuredClone(result); mutate(value); assert.throws(() => parseSourceConceptMetadata(JSON.stringify(value), selected, keywords, 3, undefined, seeds)); };
  invalid(value => { value.options[0].caption_options[0].caption += '!'; });
  invalid(value => { value.options[0].caption_options.reverse(); });
  invalid(value => { value.options[0].caption_options.pop(); });
  invalid(value => { value.options[1].caption_options[2].caption = 'one two three four five six seven eight'; });
  invalid(value => { value.options.reverse(); value.recommended_template_id = value.options[0].template_id; });
  invalid(value => { value.options[1].template_id = templates[2].id; });
  for (const bad of [
    { templates, seed_captions: seeds },
    { templates: selected, seed_captions: seeds, existing_captions: seeds },
    { templates: selected, seed_captions: seeds, caption_options_per_image: 1 },
    { templates: selected, seed_captions: seeds, caption_metadata: undefined },
    { templates: [selected[0]], seed_captions: [seeds[0], seeds[2], { template_id: selected[0].id, caption: 'Already complete.' }] },
  ]) assert.throws(() => sourceConceptRequest({ ...body, ...bad }), SourceConceptError);
  const f = fixture();
  const generated = await generateSourceConcepts(f.client, input, { ...dependencies, request: async (_model, _key, stage) => {
    assert.match(stage.prompt, /"task":"expand_caption_choices"/);
    assert.match(stage.prompt, /Never replace a seed/);
    return stage.final ? JSON.stringify(result) : '{"brief":"Unchanged source facts"}';
  } });
  assert.equal(generated.options.length, 2); assert.equal(f.history[0].p_status, 'completed');
});
