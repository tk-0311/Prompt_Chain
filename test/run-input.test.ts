import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Step } from '../lib/domain';
import { runInputProblem, runModelProblem } from '../lib/run-input';
import { modelCapabilities, type AiModel, type CatalogModel } from '../lib/models';

const step = (extra: Partial<Step> = {}): Step => ({
  id: crypto.randomUUID(), title: 'Write captions', prompt: 'Write five funny cat captions.',
  model: 'gemini-3.6-flash', include_image: false, output_type: 'text', enabled: true, ...extra,
});

test('a complete saved prompt can run without starting text or an image', () => {
  assert.equal(runInputProblem([step()], false), '');
});

test('any enabled step requesting the original image requires an upload', () => {
  const steps = [step(), step({ title: 'Describe this image', include_image: true })];
  assert.match(runInputProblem(steps, false), /Add a source image for “Describe this image”/);
  assert.equal(runInputProblem(steps, true), '');
});

test('uploaded images cannot be silently ignored by every enabled step', () => {
  const problem = runInputProblem([step()], true);
  assert.match(problem, /does not use a source image/);
  assert.match(problem, /remove the uploaded image/);
});

test('disabled image steps neither require nor consume an uploaded image', () => {
  const steps = [step({ enabled: false, include_image: true }), step()];
  assert.equal(runInputProblem(steps, false), '');
  assert.match(runInputProblem(steps, true), /does not use a source image/);
});

test('chains with no enabled steps cannot start an empty run', () => {
  assert.match(runInputProblem([], false), /Enable at least one step/);
  assert.match(runInputProblem([step({ enabled: false })], true), /Enable at least one step/);
});

test('legacy steps without an enabled field still require and consume source images', () => {
  const steps = [step({ enabled: undefined, include_image: true })];
  assert.match(runInputProblem(steps, false), /Add a source image/);
  assert.equal(runInputProblem(steps, true), '');
});

const catalogModel = (model: AiModel): CatalogModel => ({ ...model, configured: true, capabilities: modelCapabilities(model) });
const gemini = catalogModel({ id: '11111111-1111-4111-8111-111111111111', name: 'Gemini vision', provider: 'gemini', model_id: 'gemini-3.6-flash', api_base_url: null });
const groq = catalogModel({ id: '22222222-2222-4222-8222-222222222222', name: 'Groq writer', provider: 'openai_compatible', model_id: 'openai/gpt-oss-20b', api_base_url: 'https://api.groq.com/openai/v1' });

test('a configured model is ready to run a prompt-only chain without mutating the saved steps', () => {
  const steps = [step({ model_id: groq.id, model: groq.model_id })];
  const saved = structuredClone(steps);
  assert.equal(runModelProblem(steps, [groq]), '');
  assert.deepEqual(steps, saved);
  assert.equal(runModelProblem([step({ enabled: undefined })], [gemini]), '', 'legacy enabled defaults remain runnable');
});

test('disabled steps with missing models or incompatible settings do not prevent running active steps', () => {
  const steps = [step({ enabled: false, model_id: '33333333-3333-4333-8333-333333333333', model: 'removed-model', include_image: true, output_type: 'image' }), step()];
  assert.equal(runModelProblem(steps, [gemini]), '');
  assert.equal(runModelProblem([step({ enabled: false, model_id: groq.id, model: groq.model_id }), step()], [gemini, { ...groq, configured: false, configuration_error: 'Unused key is missing.' }]), '');
});

test('readiness requires an enabled step and an available model for each active step', () => {
  assert.match(runModelProblem([], [gemini]), /enable at least one step/i);
  assert.match(runModelProblem([step({ enabled: false })], [gemini]), /enable at least one step/i);
  assert.match(runModelProblem([step({ title: 'Removed model step', model_id: '33333333-3333-4333-8333-333333333333' })], [gemini]), /registered model.*Removed model step/i);
});

test('active unconfigured models preserve the catalog error and otherwise provide a useful fallback', () => {
  const pending = { ...gemini, configured: false, configuration_error: 'The shared encryption key is missing.' };
  assert.equal(runModelProblem([step()], [pending]), pending.configuration_error);
  for (const configuration_error of [undefined, '']) {
    assert.equal(runModelProblem([step()], [{ ...pending, configuration_error }]), 'Select a configured model for each step.');
  }
});

test('readiness prevents image input to a text-only model and unverified image output', () => {
  assert.match(runModelProblem([step({ model_id: groq.id, model: groq.model_id, include_image: true })], [groq]), /Groq writer accepts text only/i);
  assert.match(runModelProblem([step({ output_type: 'image' })], [gemini]), /does not have verified image-generation support/i);
  assert.equal(runModelProblem([step({ include_image: true }), step({ model_id: groq.id, model: groq.model_id })], [gemini, groq]), '');
});

test('changed model identities cannot be resumed as if their original provider configuration still applied', () => {
  const saved = step({ model_id: groq.id, model: groq.model_id, provider: groq.provider, api_base_url: groq.api_base_url });
  assert.match(runModelProblem([saved], [{ ...groq, api_base_url: 'https://new-provider.invalid/v1' }]), /model.*has changed.*new run/i);
});
