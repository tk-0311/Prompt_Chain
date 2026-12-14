import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { withChainResponseHistory, type ChainResponseStep } from '../lib/chain-responses';
import { runCaptionChain } from '../lib/caption-chain-runner';
import { ProviderError, requestCaptionStage } from '../lib/caption-provider';
import type { ModelCatalog } from '../lib/models';
import type { CaptionPromptChain } from '../lib/prompt-chain';

const id = '11111111-1111-4111-8111-111111111111';
const privateModel = { id, name: 'Vision writer', provider: 'gemini' as const, model_id: 'gemini-3.6-flash', encrypted_api_key: 'private-ciphertext' };
const catalog: ModelCatalog = { models: [privateModel] };
const chain: CaptionPromptChain = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', revision: 1, name: 'Test', description: '', steps: [
  { id: '33333333-3333-4333-8333-333333333333', model: 'gemini-3.6-flash', output_type: 'text', title: 'Observe', prompt: 'Private prompt', model_id: id, include_image: true },
  { id: '44444444-4444-4444-8444-444444444444', model: 'gemini-3.6-flash', output_type: 'text', title: 'Write', prompt: 'Another private prompt', model_id: id, include_image: false, position: 2 },
] };
const image = { mimeType: 'image/png', base64: 'private-image-bytes' };
const final = '{"captions":["First","Second","Third"]}';
type Snapshot = { p_surface: string; p_status: string; p_failure_phase: string | null; p_steps: ChainResponseStep[] };
function fixture(mode?: 'unavailable' | 'legacy') {
  const records: Snapshot[] = [];
  const client = createClient('https://project.supabase.co', 'test-key', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input, init) => {
    assert.equal(new URL(String(input)).pathname, '/rest/v1/rpc/record_caption_chain_run');
    const record: Snapshot = JSON.parse(String(init?.body));
    records.push(record);
    if (mode === 'unavailable') return Response.json({ code: 'XX000', message: 'Unavailable' }, { status: 500 });
    if (mode === 'legacy' && record.p_steps.some(step => Object.hasOwn(step, 'costAttempts'))) {
      return Response.json({ code: '22023', message: 'Invalid chain step response' }, { status: 400 });
    }
    return Response.json(null);
  } } });
  return { client, records };
}

test('captures each visible response in order without adding history or secrets to the generation result', async () => {
  const { client, records } = fixture();
  const result = await withChainResponseHistory(client, catalog, chain, 'humor_project', capture =>
    runCaptionChain(catalog, chain, 'dry', image, async () => 'private-provider-key', () => {}, async (_model, _key, stage) => stage.final ? final : 'Visible image description.', capture));
  assert.deepEqual(Object.keys(result).sort(), ['captions', 'imageDescription', 'model']);
  assert.equal(records.length, 1);
  assert.equal(records[0].p_surface, 'humor_project');
  assert.equal(records[0].p_status, 'completed');
  assert.equal(records[0].p_failure_phase, null);
  assert.deepEqual(records[0].p_steps.map(step => step.response), ['Visible image description.', final]);
  assert.deepEqual(records[0].p_steps.map(step => step.position), [1, 3]);
  assert.doesNotMatch(JSON.stringify(records), /private-provider-key|private-ciphertext|private-image-bytes|Private prompt|Another private prompt/);
});

test('failed runs retain earlier outputs and identify the failed link without storing raw provider errors', async () => {
  const { client, records } = fixture();
  await assert.rejects(withChainResponseHistory(client, catalog, chain, 'admin_panel', capture =>
    runCaptionChain(catalog, chain, 'dry', image, async () => 'key', () => {}, async (_model, _key, stage) => {
      if (!stage.final) return 'First output survives.';
      throw new ProviderError('private-provider-error', 429);
    }, capture)), /private-provider-error/);
  assert.equal(records[0].p_status, 'failed');
  assert.equal(records[0].p_failure_phase, 'provider_response');
  assert.equal(records[0].p_steps[0].response, 'First output survives.');
  assert.equal(records[0].p_steps[0].status, 'completed');
  assert.equal(records[0].p_steps[1].response, null);
  assert.equal(records[0].p_steps[1].status, 'failed');
  assert.doesNotMatch(JSON.stringify(records), /private-provider-error/);
});

test('invalid model output remains inspectable and unexecuted links remain explicitly marked', async () => {
  const { client, records } = fixture();
  await assert.rejects(withChainResponseHistory(client, catalog, chain, 'admin_panel', capture =>
    runCaptionChain(catalog, chain, 'dry', image, async () => 'key', () => {}, async () => 'x'.repeat(100001), capture)), /unusable content/);
  assert.equal(records[0].p_failure_phase, 'output_validation');
  assert.equal(records[0].p_steps[0].response?.length, 100000);
  assert.equal(records[0].p_steps[0].status, 'failed');
  assert.equal(records[0].p_steps[1].status, 'not_run');
  assert.equal(records[0].p_steps[1].response, null);

  const second = fixture();
  await assert.rejects(withChainResponseHistory(second.client, catalog, chain, 'humor_project', capture =>
    runCaptionChain(catalog, chain, 'dry', image, async () => 'key', () => {}, async (_model, _key, stage) => stage.final ? 'invalid final JSON' : 'Description', capture)), /unusable captions/);
  assert.equal(second.records[0].p_steps[1].response, 'invalid final JSON');
  assert.equal(second.records[0].p_steps[1].status, 'failed');
});

test('history storage failures never replace a successful generation or the original generation failure', async () => {
  const { client } = fixture('unavailable');
  const expected = { captions: ['First', 'Second', 'Third'], model: 'gemini-3.6-flash' };
  assert.equal(await withChainResponseHistory(client, catalog, chain, 'admin_panel', async () => expected), expected);
  const original = new Error('Original failure');
  await assert.rejects(withChainResponseHistory(client, catalog, chain, 'admin_panel', async () => { throw original; }), error => error === original);
});

test('credential failures record no model text and mark the failing link', async () => {
  const { client, records } = fixture();
  await assert.rejects(withChainResponseHistory(client, catalog, chain, 'admin_panel', capture =>
    runCaptionChain(catalog, chain, 'dry', image, async () => { throw new Error('private-key-error'); }, () => {}, async () => final, capture)), /API key/);
  assert.equal(records[0].p_failure_phase, 'credentials');
  assert.equal(records[0].p_steps[0].status, 'failed');
  assert.ok(records[0].p_steps.every(step => step.response === null));
  assert.doesNotMatch(JSON.stringify(records), /private-key-error/);
});

const providerUsage = { promptTokenCount: 400, cachedContentTokenCount: 100, candidatesTokenCount: 30, thoughtsTokenCount: 20, totalTokenCount: 450 };
const requestWithUsage: typeof requestCaptionStage = (model, key, stage) => requestCaptionStage(model, key, stage,
  async () => Response.json({
    usageMetadata: providerUsage,
    candidates: [{ finishReason: stage.final ? 'MAX_TOKENS' : 'STOP', content: { parts: [{ text: 'Visible image description.' }] } }],
  }));

test('records both provider attempts for a one-step chain even when final output validation fails', async () => {
  const { client, records } = fixture();
  const singleStep = { ...chain, steps: chain.steps.slice(0, 1) };
  await assert.rejects(withChainResponseHistory(client, catalog, singleStep, 'humor_project', capture =>
    runCaptionChain(catalog, singleStep, 'dry', image, async () => 'key', () => {}, requestWithUsage, capture)), /could not finish/);
  const attempts = records[0].p_steps[0].costAttempts;
  assert.equal(records[0].p_failure_phase, 'output_validation');
  assert.equal(records[0].p_steps[0].status, 'failed');
  assert.equal(attempts?.length, 2);
  for (const attempt of attempts ?? []) {
    assert.equal(attempt?.inputTokens, 400);
    assert.equal(attempt.cachedInputTokens, 100);
    assert.equal(attempt.outputTokens, 50);
    assert.equal(attempt.reasoningTokens, 20);
    assert.ok(attempt.estimatedCostUsd && attempt.estimatedCostUsd > 0);
  }
});

test('records a reused image description without assigning provider costs to it', async () => {
  const { client, records } = fixture();
  const result = await withChainResponseHistory(client, catalog, chain, 'humor_project', capture =>
    runCaptionChain(catalog, chain, 'dry', undefined, async () => 'key', () => {}, async (_model, _key, stage) => {
      assert.ok(stage.final);
      return final;
    }, capture, 'Saved image description'));
  assert.equal(result.imageDescription, 'Saved image description');
  assert.deepEqual(records[0].p_steps.map(step => step.costAttempts), [[], [null]]);
});

test('Studio caption results can immediately display the same costs saved in their history', async () => {
  const { client, records } = fixture();
  const result = await withChainResponseHistory(client, catalog, chain, 'prompt_studio', async (capture, readCostAttempts) => {
    const caption = await runCaptionChain(catalog, chain, 'dry', undefined, async () => 'key', () => {}, (model, key, stage) =>
      requestCaptionStage(model, key, stage, async () => Response.json({
        usageMetadata: providerUsage,
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: final }] } }],
      })), capture, 'Saved image description');
    return { ...caption, costAttempts: readCostAttempts() };
  });
  assert.deepEqual(result.costAttempts, records[0].p_steps.map(step => step.costAttempts));
  assert.deepEqual(result.costAttempts[0], []);
  assert.ok(result.costAttempts[1][0]?.estimatedCostUsd);
});

test('falls back to saving existing responses on the legacy RPC', async () => {
  const { client, records } = fixture('legacy');
  const result = await withChainResponseHistory(client, catalog, chain, 'humor_project', capture =>
    runCaptionChain(catalog, chain, 'dry', image, async () => 'key', () => {}, async (_model, _key, stage) => stage.final ? final : 'Description', capture));
  assert.deepEqual(result.captions, ['First', 'Second', 'Third']);
  assert.equal(records.length, 2);
  assert.deepEqual(records[0].p_steps.map(step => step.costAttempts), [[null], [null]]);
  assert.ok(records[1].p_steps.every(step => !Object.hasOwn(step, 'costAttempts')));
  assert.deepEqual(records[1].p_steps.map(step => step.response), ['Description', final]);
});
