import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWithModel } from '../lib/ai-provider';
import type { AiModel } from '../lib/models';
import { providerStepCost, type StepCost } from '../lib/run-cost';

const gemini: AiModel = { id: 'gemini', name: 'Gemini Flash-Lite', provider: 'gemini', model_id: 'gemini-3.1-flash-lite' };
const groq: AiModel = {
  id: 'groq', name: 'GPT-OSS 20B', provider: 'openai_compatible',
  model_id: 'openai/gpt-oss-20b', api_base_url: 'https://api.groq.com/openai/v1',
};

test('Gemini estimates discount cached input and include reasoning in output once', () => {
  const response = {
    usageMetadata: {
      promptTokenCount: 1200, toolUsePromptTokenCount: 100, cachedContentTokenCount: 400,
      candidatesTokenCount: 150, thoughtsTokenCount: 250, totalTokenCount: 1700,
    },
  };
  assert.deepEqual(providerStepCost(gemini, response, 'text'), {
    inputTokens: 1300, cachedInputTokens: 400, outputTokens: 400, reasoningTokens: 250, estimatedCostUsd: 0.000835,
  });
  assert.equal(providerStepCost(gemini, response, 'image')?.estimatedCostUsd, null);
  assert.equal(providerStepCost(gemini, { usageMetadata: { ...response.usageMetadata, serviceTier: 'flex' } }, 'text')?.estimatedCostUsd, null);
});

test('Gemini 3.6 estimates retain the standard price in effect when requested', () => {
  const model = { ...gemini, model_id: 'gemini-3.6-flash' };
  const response = { usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 1000 } };
  assert.equal(providerStepCost(model, response, 'text', new Date('2026-12-31T23:59:59Z'))?.estimatedCostUsd, 0.0045);
  assert.equal(providerStepCost(model, response, 'text', new Date('2027-01-01T00:00:00Z'))?.estimatedCostUsd, 0.009);
});

test('Groq estimates match the configured endpoint and do not double-count reasoning', () => {
  const response = {
    usage: {
      prompt_tokens: 1000, completion_tokens: 200,
      prompt_tokens_details: { cached_tokens: 500 }, completion_tokens_details: { reasoning_tokens: 150 },
    },
  };
  assert.deepEqual(providerStepCost(groq, response, 'text'), {
    inputTokens: 1000, cachedInputTokens: 500, outputTokens: 200, reasoningTokens: 150, estimatedCostUsd: 0.000202,
  });
  const otherEndpoint = { ...groq, api_base_url: 'https://example.com/openai/v1' };
  assert.equal(providerStepCost(otherEndpoint, response, 'text')?.estimatedCostUsd, null);
  assert.equal(providerStepCost(groq, { usage: { prompt_tokens: 22 } }, 'text')?.estimatedCostUsd, null);
  assert.equal(providerStepCost(groq, { usage: { prompt_tokens: '22', completion_tokens: -1 } }, 'text'), null);
  assert.equal(providerStepCost(groq, {}, 'text'), null);
});

test('other providers can report usage without verified list prices', () => {
  const anthropic = { ...gemini, provider: 'anthropic' as const, model_id: 'claude' };
  assert.deepEqual(providerStepCost(anthropic, {
    usage: { input_tokens: 20, cache_read_input_tokens: 55, cache_creation_input_tokens: 10, output_tokens: 40 },
  }, 'text'), { inputTokens: 85, cachedInputTokens: 55, outputTokens: 40, reasoningTokens: null, estimatedCostUsd: null });
  const openai = { ...gemini, provider: 'openai' as const, model_id: 'gpt' };
  assert.deepEqual(providerStepCost(openai, {
    usage: { input_tokens: 80, input_tokens_details: { cached_tokens: 50 }, output_tokens: 40, output_tokens_details: { reasoning_tokens: 30 } },
  }, 'text'), { inputTokens: 80, cachedInputTokens: 50, outputTokens: 40, reasoningTokens: 30, estimatedCostUsd: null });
});

test('a provider response can incur cost even when its output cannot be used', async () => {
  const observed: (StepCost | null)[] = [];
  const transport = (async () => Response.json({
    candidates: [{ finishReason: 'MAX_TOKENS' }],
    usageMetadata: { promptTokenCount: 400, thoughtsTokenCount: 150, totalTokenCount: 550 },
  })) as typeof fetch;
  await assert.rejects(
    generateWithModel(gemini, 'test-key', 'Analyze this', [], 'text', transport, cost => observed.push(cost)),
    /blocked or incomplete response/,
  );
  assert.deepEqual(observed.slice(), [{
    inputTokens: 400, cachedInputTokens: 0, outputTokens: 150, reasoningTokens: 150, estimatedCostUsd: 0.000325,
  }]);
  const rateLimited = (async () => Response.json({ usageMetadata: { promptTokenCount: 123 } }, { status: 429 })) as typeof fetch;
  await assert.rejects(
    generateWithModel(gemini, 'test-key', 'Analyze this', [], 'text', rateLimited, cost => observed.push(cost)),
    /quota or rate limit/,
  );
  assert.equal(observed.length, 1);
});
