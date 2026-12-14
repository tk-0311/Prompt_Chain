import type { AiModel } from './models';

export type StepCost = {
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  estimatedCostUsd: number | null;
};

export type CostAttempt = { id: string; position: number; cost: StepCost | null };
type TokenUsage = Omit<StepCost, 'estimatedCostUsd'>;
type Rates = { input: number; cached: number; output: number };

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function tokens(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function optionalCount(value: unknown): number | null {
  return value === undefined ? 0 : tokens(value);
}

function addCounts(...counts: (number | null)[]): number | null {
  let total = 0;
  for (const count of counts) {
    if (count === null) return null;
    total += count;
  }
  return tokens(total);
}

function groqModel(model: AiModel): boolean {
  return model.provider === 'openai_compatible' &&
    model.api_base_url?.replace(/\/+$/, '') === 'https://api.groq.com/openai/v1' &&
    model.model_id === 'openai/gpt-oss-20b';
}

function readUsage(model: AiModel, body: Record<string, unknown>): TokenUsage {
  const usage = object(body.usage);
  if (model.provider === 'gemini') {
    const metadata = object(body.usageMetadata);
    const inputTokens = addCounts(tokens(metadata.promptTokenCount), optionalCount(metadata.toolUsePromptTokenCount));
    const reasoningTokens = optionalCount(metadata.thoughtsTokenCount);
    const total = tokens(metadata.totalTokenCount);
    const reportedOutput = addCounts(tokens(metadata.candidatesTokenCount), reasoningTokens);
    // The API may omit zero candidate tokens when generation stops early.
    const outputTokens = metadata.candidatesTokenCount === undefined && total !== null && inputTokens !== null
      ? tokens(total - inputTokens)
      : reportedOutput;
    return { inputTokens, cachedInputTokens: optionalCount(metadata.cachedContentTokenCount), outputTokens, reasoningTokens };
  }
  if (model.provider === 'anthropic') {
    const cachedInputTokens = optionalCount(usage.cache_read_input_tokens);
    const inputTokens = addCounts(tokens(usage.input_tokens), cachedInputTokens, optionalCount(usage.cache_creation_input_tokens));
    return { inputTokens, cachedInputTokens, outputTokens: tokens(usage.output_tokens), reasoningTokens: null };
  }
  if (model.provider === 'openai') {
    return {
      inputTokens: tokens(usage.input_tokens),
      cachedInputTokens: tokens(object(usage.input_tokens_details).cached_tokens),
      outputTokens: tokens(usage.output_tokens),
      reasoningTokens: tokens(object(usage.output_tokens_details).reasoning_tokens),
    };
  }
  const cached = object(usage.prompt_tokens_details).cached_tokens;
  return {
    inputTokens: tokens(usage.prompt_tokens),
    cachedInputTokens: groqModel(model) ? optionalCount(cached) : tokens(cached),
    outputTokens: tokens(usage.completion_tokens),
    reasoningTokens: tokens(object(usage.completion_tokens_details).reasoning_tokens),
  };
}

function standardRates(model: AiModel, body: Record<string, unknown>, requestedAt: Date): Rates | null {
  // Standard paid-tier USD per million tokens for the exact provider and model.
  // https://console.groq.com/docs/model/openai/gpt-oss-20b
  if (groqModel(model)) return { input: 0.17, cached: 0.09, output: 0.36 };
  if (model.provider !== 'gemini' || model.api_base_url) return null;
  const tier = object(body.usageMetadata).serviceTier;
  if (tier !== undefined && (typeof tier !== 'string' || !['standard', 'unspecified'].includes(tier.toLowerCase()))) return null;
  // Studio sends text and optional images, which share the standard input rate.
  // https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite
  if (model.model_id === 'gemini-3.1-flash-lite') return { input: 0.25, cached: 0.025, output: 1.50 };
  // https://aistudio.google.com/docs/pricing#gemini-3.6-flash
  if (model.model_id === 'gemini-3.6-flash') return requestedAt < new Date('2027-01-01T00:00:00Z')
    ? { input: 0.75, cached: 0.075, output: 3.75 }
    : { input: 1.50, cached: 0.15, output: 7.50 };
  return null;
}

export function providerStepCost(
  model: AiModel,
  body: unknown,
  outputType: 'text' | 'image',
  requestedAt = new Date(),
): StepCost | null {
  const response = object(body);
  const usage = readUsage(model, response);
  const { inputTokens, cachedInputTokens, outputTokens, reasoningTokens } = usage;
  if (inputTokens === null && outputTokens === null) return null;
  const rates = outputType === 'text' ? standardRates(model, response, requestedAt) : null;
  let estimatedCostUsd = null;
  if (rates && inputTokens !== null && cachedInputTokens !== null && outputTokens !== null &&
    cachedInputTokens <= inputTokens && (reasoningTokens === null || reasoningTokens <= outputTokens)) {
    const estimated = ((inputTokens - cachedInputTokens) * rates.input +
      cachedInputTokens * rates.cached + outputTokens * rates.output) / 1_000_000;
    estimatedCostUsd = Number(estimated.toFixed(12));
  }
  return { ...usage, estimatedCostUsd };
}
