import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captionChainProblem, parseAssignment } from '../lib/assignments';
import type { Chain, Step } from '../lib/domain';
import { modelCapabilities, type CatalogModel } from '../lib/models';

const gemini: CatalogModel = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Gemini 3.6 Flash',
  provider: 'gemini',
  model_id: 'gemini-3.6-flash',
  api_base_url: null,
  configured: true,
  capabilities: modelCapabilities({ id: '', name: '', provider: 'gemini', model_id: 'gemini-3.6-flash', api_base_url: null }),
};
const groq: CatalogModel = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Groq GPT-OSS 20B',
  provider: 'openai_compatible',
  model_id: 'openai/gpt-oss-20b',
  api_base_url: 'https://api.groq.com/openai/v1',
  configured: true,
  capabilities: modelCapabilities({ id: '', name: '', provider: 'openai_compatible', model_id: 'openai/gpt-oss-20b', api_base_url: 'https://api.groq.com/openai/v1' }),
};
const catalog = [gemini, groq];
const step = (position: number, model: CatalogModel, values: Partial<Step> = {}): Chain['prompt_chain_steps'][number] => ({
  id: `00000000-0000-4000-8000-${String(position + 1).padStart(12, '0')}`,
  position,
  title: position === 0 ? 'Describe the photo' : 'Write captions',
  prompt: position === 0 ? 'Describe the source image.' : 'Write five funny captions based on {{step:1}}.',
  model_id: model.id,
  model: model.model_id,
  include_image: position === 0,
  output_type: 'text',
  ...values,
});
const chain = (steps = [step(0, gemini), step(1, groq)]): Chain => ({
  id: '33333333-3333-4333-8333-333333333333',
  name: 'Photo to funny captions',
  description: 'Describe a photo and write short captions.',
  revision: 7,
  created_at: '2026-11-04T20:00:00.000000+00:00',
  updated_at: '2026-11-04T20:11:42.123456+00:00',
  prompt_chain_steps: steps,
});
const assignment = () => ({
  surface: 'admin_panel',
  chain_id: chain().id,
  expected_chain_id: '44444444-4444-4444-8444-444444444444',
  expected_updated_at: '2026-11-04T20:11:42.123456+00:00',
  chain_revision: 7,
});

test('a configured Gemini image step followed by Groq text captions is assignable in saved position order', () => {
  const saved = chain();
  saved.prompt_chain_steps.reverse();
  const original = structuredClone(saved);
  assert.equal(captionChainProblem(saved, catalog), '');
  assert.deepEqual(saved, original, 'eligibility checks must not reorder the saved input');
});

test('the first active step must include the source photo even when an earlier disabled step includes it', () => {
  assert.match(captionChainProblem(chain([
    step(0, gemini, { enabled: false }),
    step(1, groq, { prompt: 'Write captions.', include_image: false }),
  ]), catalog), /first active step.*source image/i);
  assert.match(captionChainProblem(chain([step(0, gemini, { include_image: false })]), catalog), /first active step.*source image/i);
});

test('every active step must return text, including a later step', () => {
  for (const position of [0, 1]) {
    const saved = chain();
    saved.prompt_chain_steps[position].output_type = 'image';
    assert.match(captionChainProblem(saved, catalog), /text output.*every active step/i);
  }
});

test('disabled incompatible steps do not affect image flow, output requirements or credential readiness', () => {
  const disabledModel = { ...groq, configured: false, configuration_error: 'Disabled model has no credentials.' };
  const saved = chain([
    step(0, groq, { enabled: false, include_image: true, output_type: 'image', prompt: 'Unused image generation.' }),
    step(1, gemini, { include_image: true, prompt: 'Describe the photo.' }),
  ]);
  assert.equal(captionChainProblem(saved, [gemini, disabledModel]), '');
});

test('an entirely disabled chain cannot be assigned', () => {
  const saved = chain();
  for (const item of saved.prompt_chain_steps) item.enabled = false;
  assert.match(captionChainProblem(saved, catalog), /enable at least one step/i);
});

test('a known text-only Groq model cannot receive the original image at any active step', () => {
  assert.match(captionChainProblem(chain([step(0, groq)]), catalog), /text only/i);
  assert.match(captionChainProblem(chain([step(0, gemini), step(1, groq, { include_image: true })]), catalog), /text only/i);
});

test('assignment eligibility rejects a missing catalog model or missing stable model reference', () => {
  assert.match(captionChainProblem(chain(), [gemini]), /registered model/i);
  assert.match(captionChainProblem(chain([step(0, gemini, { model_id: null })]), catalog), /registered models/i);
});

test('caption prompts can refer only to earlier active steps', () => {
  const saved = chain([step(0, gemini), step(1, groq, { prompt: 'Use {{step:2}} to write captions.' })]);
  assert.match(captionChainProblem(saved, catalog), /save valid prompts/i);
});

test('unconfigured active models report their readiness error or a useful credential fallback', () => {
  assert.equal(captionChainProblem(chain(), [gemini, { ...groq, configured: false, configuration_error: 'Shared encryption key is missing.' }]), 'Shared encryption key is missing.');
  assert.match(captionChainProblem(chain(), [{ ...gemini, configured: false }, groq]), /Gemini 3\.6 Flash.*credentials/i);
});

test('assignment requests accept both supported apps and preserve the exact optimistic timestamp', () => {
  for (const surface of ['admin_panel', 'humor_project']) {
    const request = { ...assignment(), surface };
    assert.deepEqual(parseAssignment(request), request);
    assert.equal(parseAssignment(request).expected_updated_at, '2026-11-04T20:11:42.123456+00:00');
  }
});

test('assignment requests reject malformed bodies and invalid identity or timestamp fields', () => {
  for (const value of [null, undefined, [], 'admin_panel', 42, {},
    { ...assignment(), chain_id: 'not-a-uuid' },
    { ...assignment(), expected_chain_id: null },
    { ...assignment(), expected_updated_at: 'yesterday' },
    { ...assignment(), expected_updated_at: '2026-11-04Tnot-a-time' },
  ]) assert.throws(() => parseAssignment(value), Error, `must reject ${JSON.stringify(value)}`);
});

test('assignment requests reject unsupported surfaces and nonpositive or noninteger revisions', () => {
  for (const surface of ['caption_app', '', null, ['admin_panel'], {}]) {
    assert.throws(() => parseAssignment({ ...assignment(), surface }), Error, `must reject surface ${JSON.stringify(surface)}`);
  }
  for (const chain_revision of [0, -1, 1.5, '7', null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => parseAssignment({ ...assignment(), chain_revision }), Error, `must reject revision ${String(chain_revision)}`);
  }
});
