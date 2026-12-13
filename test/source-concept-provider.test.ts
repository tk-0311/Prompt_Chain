import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildProviderRequest, requestCaptionStage } from '../lib/caption-provider';
import { parseSourceConceptMetadata, sourceConceptMetadataSchema, sourceConceptSchema } from '../lib/source-concepts';

const model = { id: crypto.randomUUID(), name: 'Flash Lite', provider: 'gemini' as const, model_id: 'gemini-3.1-flash-lite' };
const templates = Array.from({ length: 100 }, (_, index) => ({
  id: crypto.randomUUID(), name: `Image ${index}`, description: `Saved image ${index}`, required_lines: 1 as const,
}));
const keywords = Array.from({ length: 10 }, (_, index) => ({ id: crypto.randomUUID(), name: `Topic ${index}`, description: `Definition ${index}` }));
const output = () => ({ recommended_template_id: templates[0].id, options: templates.slice(0, 3).map((template, image) => ({
  template_id: template.id, reasoning: `Source and image ${image} fit.`, caption_options: [0, 1, 2].map(index => ({
    caption: `Image ${image} joke ${index}`, style: ['dry', 'wholesome', 'absurd'][index], keyword_ids: [keywords[index].id],
  })),
})) });
const stage = (schema: Record<string, unknown>) => ({ prompt: 'Use only supplied image and keyword IDs. Return three captions per image.',
  final: true, responseSchemaName: 'source_concepts', responseSchema: schema });

test('Gemini source requests keep the nested caption contract without multiplying UUID choices and array bounds', async () => {
  const schema = sourceConceptMetadataSchema(templates, keywords, false, 3);
  const before = JSON.stringify(schema);
  const result = output();
  let requests = 0;
  const transport: typeof fetch = async (url, init) => {
    requests++;
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent');
    const body = JSON.parse(String(init?.body));
    const sent = body.generationConfig.responseFormat.text.schema;
    assert.doesNotMatch(JSON.stringify(sent), /minItems|maxItems/);
    assert.ok(JSON.stringify(sent).length < before.length / 2);
    for (const id of [...templates, ...keywords].map(value => value.id)) assert.ok(!JSON.stringify(sent).includes(id));
    assert.deepEqual(sent.properties.options.items.properties.caption_options.items.required, ['caption', 'style', 'keyword_ids']);
    assert.deepEqual(sent.properties.options.items.properties.caption_options.items.properties.style.enum, ['dry', 'wholesome', 'absurd']);
    assert.equal(sent.additionalProperties, false);
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(result) }] } }] });
  };
  const text = await requestCaptionStage(model, 'mock-key', stage(schema), transport);
  const parsed = parseSourceConceptMetadata(text, templates, keywords, 3);
  assert.equal(requests, 1);
  assert.deepEqual(parsed.options.map(option => option.caption_options.length), [3, 3, 3]);
  assert.equal(JSON.stringify(schema), before, 'provider adaptation must not weaken the shared source schema');

  const tooFew = output(); tooFew.options[0].caption_options.pop();
  assert.throws(() => parseSourceConceptMetadata(JSON.stringify(tooFew), templates, keywords, 3));
  const wrongImage = output(); wrongImage.options[0].template_id = crypto.randomUUID();
  assert.throws(() => parseSourceConceptMetadata(JSON.stringify(wrongImage), templates, keywords, 3));
  const wrongKeyword = output(); wrongKeyword.options[0].caption_options[0].keyword_ids = [crypto.randomUUID()];
  assert.throws(() => parseSourceConceptMetadata(JSON.stringify(wrongKeyword), templates, keywords, 3));
});

test('compaction covers all source concept shapes and leaves other providers and caption requests unchanged', () => {
  const existing = [{ template_id: templates[0].id, caption: 'Keep this human caption exactly as it was written.' }];
  for (const schema of [sourceConceptSchema(templates, false, 3), sourceConceptMetadataSchema(templates, keywords, false, 3, existing)]) {
    const before = JSON.stringify(schema);
    const source = buildProviderRequest(model, 'mock-key', stage(schema));
    assert.doesNotMatch(JSON.stringify(source.body), /minItems|maxItems/);
    assert.ok(!JSON.stringify(source.body).includes(templates[0].id));
    const unrelated = buildProviderRequest(model, 'mock-key', { ...stage(schema), responseSchemaName: 'caption_options' });
    const unrelatedConfig = unrelated.body.generationConfig as { responseFormat: { text: { schema: unknown } } };
    assert.equal(JSON.stringify(unrelatedConfig.responseFormat.text.schema), before);
    const openai = buildProviderRequest({ ...model, provider: 'openai' }, 'mock-key', stage(schema));
    const openaiText = openai.body.text as { format: { schema: unknown } };
    assert.equal(JSON.stringify(openaiText.format.schema), before);
    assert.equal(JSON.stringify(schema), before);
  }
});
