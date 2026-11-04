import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modelCapabilities, prepareSteps, resolveStepModel, validateModelInput, publicModel, compatibleBaseUrl, type AiModel } from '../lib/models';
import { buildProviderRequest, generateWithModel, parseProviderText, isPublicAddress } from '../lib/ai-provider';
import { encryptApiKey, decryptApiKey } from '../lib/api-key-crypto';
import { buildPrompt, parseChain, type Step, type Output } from '../lib/domain';

const gemini: AiModel = { id: crypto.randomUUID(), name: 'Gemini Flash', provider: 'gemini', model_id: 'gemini-3.6-flash', api_base_url: null };
const groq: AiModel = { id: crypto.randomUUID(), name: 'Groq GPT OSS', provider: 'openai_compatible', model_id: 'openai/gpt-oss-20b', api_base_url: 'https://api.groq.com/openai/v1', has_api_key: true };
const step = (model: AiModel, extra: Partial<Step> = {}): Step => ({ id: crypto.randomUUID(), title: 'Test step', prompt: 'Write something funny.', model_id: model.id, model: model.model_id, include_image: false, output_type: 'text', ...extra });

test('capabilities match exact model and endpoint identities; unknown does not mean text-only', () => {
  for (const id of ['gemini-3.6-flash', 'gemini-3.1-flash-lite']) {
    const capabilities = modelCapabilities({ ...gemini, model_id: id });
    assert.equal(capabilities.image_input, true); assert.equal(capabilities.image_output, false); assert.ok(capabilities.source);
  }
  assert.equal(modelCapabilities(groq).image_input, false);
  assert.equal(modelCapabilities({ ...groq, api_base_url: 'https://other.example.org/v1' }).image_input, null);
  assert.equal(modelCapabilities({ ...gemini, model_id: 'gemini-future' }).image_input, null);
  assert.equal(modelCapabilities({ ...gemini, provider: 'openai_compatible' }).image_input, null);
});
test('mixed-provider snapshots carry stable catalog IDs and validate image flow', () => {
  const source = [step(gemini, { include_image: true }), step(groq)];
  const prepared = prepareSteps(source, [gemini, groq]);
  assert.deepEqual(prepared.map(item => item.provider), ['gemini', 'openai_compatible']);
  assert.equal(prepared[1].model, 'openai/gpt-oss-20b'); assert.equal(prepared[1].api_base_url, groq.api_base_url);
  assert.throws(() => prepareSteps([step(groq, { include_image: true })], [groq]), /text only/);
  assert.throws(() => prepareSteps([step(gemini, { output_type: 'image' })], [gemini]), /image-generation/);
  assert.throws(() => validateModelInput(groq, true, 'text'), /text only/);
  assert.throws(() => validateModelInput({ ...gemini, model_id: 'gemini-unknown' }, true, 'text'), /unverified/);
});
test('saved model identity cannot silently change providers or custom endpoints', () => {
  const snapshot = prepareSteps([step(groq)], [groq])[0];
  assert.throws(() => resolveStepModel(snapshot, [{ ...groq, api_base_url: 'https://different.example.org/v1' }]), /changed/);
  assert.throws(() => resolveStepModel(snapshot, [{ ...groq, model_id: 'different-model' }]), /changed/);
  assert.throws(() => resolveStepModel(snapshot, []), /registered/);
  assert.equal(resolveStepModel({ ...step(gemini), model_id: undefined }, [gemini]).id, gemini.id);
  assert.throws(() => resolveStepModel({ ...step(groq), model_id: undefined }, [groq]), /registered/);
});
test('client input cannot inject a provider, endpoint or URL; catalog responses exclude ciphertext', () => {
  const payload = { name: 'Mixed', steps: [{ ...step(groq), provider: 'grok', api_base_url: 'https://attacker.example.org', encrypted_api_key: 'secret' }] };
  const parsed = parseChain(payload).steps[0];
  assert.equal(parsed.provider, undefined); assert.equal(parsed.api_base_url, undefined);
  assert.equal(prepareSteps([parsed], [groq])[0].api_base_url, groq.api_base_url);
  assert.throws(() => parseChain({ ...payload, steps: [{ ...step(groq), model: 'https://attacker.example.org' }] }), /registered/);
  const safe = publicModel({ ...groq, encrypted_api_key: 'ciphertext', api_key: 'secret' } as AiModel);
  assert.equal(JSON.stringify(safe).includes('secret'), false); assert.equal(JSON.stringify(safe).includes('ciphertext'), false);
});
test('stored keys use the shared AES-GCM format and are bound to catalog identity', () => {
  const secret = 'ab'.repeat(32); const cipher = encryptApiKey('test-key-never-log', groq, secret);
  assert.equal(decryptApiKey(cipher, groq, secret), 'test-key-never-log');
  for (const changed of [{ ...groq, id: crypto.randomUUID() }, { ...groq, model_id: 'other' }, { ...groq, api_base_url: 'https://different.example.org' }, { ...groq, provider: 'grok' as const }]) assert.throws(() => decryptApiKey(cipher, changed, secret), /same AI_MODEL_ENCRYPTION_KEY/);
  assert.throws(() => decryptApiKey(cipher, groq, 'cd'.repeat(32)), /same AI_MODEL_ENCRYPTION_KEY/);
});
test('text-only models are rejected before any provider transport receives an image', async () => {
  let calls = 0;
  const transport = (async () => { calls++; return Response.json({}); }) as typeof fetch;
  await assert.rejects(generateWithModel(groq, 'test', 'Describe', [{ mimeType: 'image/png', base64: 'AA==' }], 'text', transport), /text only/);
  assert.equal(calls, 0);
});
test('Gemini image description flows as ordinary text into a Groq request', async () => {
  const image = { mimeType: 'image/png', base64: 'sample' };
  const transport = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)); assert.equal(body.contents[0].parts[1].inlineData.data, image.base64);
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'A cat on a laptop.' }] } }] });
  }) as typeof fetch;
  const result = await generateWithModel(gemini, 'test', 'Describe the image', [image], 'text', transport);
  const outputs: Output[] = [{ position: 0, title: 'Describe', model: gemini.model_id, text: result.text, media: [], duration_ms: 1 }];
  const request = buildProviderRequest(groq, 'test', buildPrompt(step(groq, { prompt: 'Make a joke: {{previous}}' }), '', outputs), []);
  assert.equal(request.url, 'https://api.groq.com/openai/v1/chat/completions');
  const content = (request.body.messages as { content: string }[])[0].content;
  assert.equal(typeof content, 'string'); assert.match(content, /A cat on a laptop/);
  assert.equal(parseProviderText(groq.provider, { choices: [{ finish_reason: 'stop', message: { content: 'He is the new keyboard manager.', reasoning: 'private' } }] }), 'He is the new keyboard manager.');
});
test('provider outputs exclude reasoning, reject refusal and reject truncated output', () => {
  assert.equal(parseProviderText('openai', { status: 'completed', output: [{ type: 'reasoning', content: [{ text: 'private' }] }, { type: 'message', content: [{ type: 'output_text', text: 'Visible result' }] }] }), 'Visible result');
  assert.equal(parseProviderText('anthropic', { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'private' }, { type: 'text', text: 'Visible result' }] }), 'Visible result');
  assert.throws(() => parseProviderText('openai_compatible', { choices: [{ finish_reason: 'length', message: { content: 'Partial' } }] }), /incomplete/);
  assert.throws(() => parseProviderText('openai_compatible', { choices: [{ finish_reason: 'stop', message: { content: 'No', refusal: 'blocked' } }] }), /blocked/);
});
test('custom providers require public HTTPS and public resolved addresses', () => {
  for (const base of ['http://api.groq.com/v1', 'https://127.0.0.1/v1', 'https://api.local/v1', 'https://user:password@api.groq.com/v1', 'https://api.groq.com:8443/v1', 'https://api.groq.com/v1?key=secret']) assert.throws(() => compatibleBaseUrl(base));
  for (const address of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '::1', '::ffff:127.0.0.1', 'fc00::1', '2001:db8::1']) assert.equal(isPublicAddress(address), false);
  assert.equal(isPublicAddress('8.8.8.8'), true);
});
