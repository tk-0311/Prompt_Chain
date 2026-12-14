import { validateModelInput, type AiModel, type ModelCatalog } from './models';
import { ProviderError, requestCaptionStage } from './caption-provider';
import { buildCaptionStagePrompt, type CaptionPromptChain } from './prompt-chain';
import { parseCaptionOptions } from './caption-generation';
import { parseAllCaptionOptions, type GenerationStyle } from './caption-choices';
import { stepFailure } from './chain-diagnostics';
import type { ResponseObserver } from './chain-responses';
import { IMAGE_DESCRIPTION_PROMPT } from './image-description';

export async function runCaptionChain(
  catalog: ModelCatalog, chain: CaptionPromptChain, style: GenerationStyle,
  image: { mimeType: string; base64: string } | undefined, loadKey: (model: AiModel) => Promise<string>,
  onAttempt: (model: string, status?: number) => void,
  request = requestCaptionStage,
  onResponse?: ResponseObserver,
  cachedImageDescription?: string,
  sourceContext?: string,
): Promise<{ captions: string[]; model: string; imageDescription: string | null }> {
  chain = { ...chain, steps: chain.steps.filter(step => step.enabled !== false) };
  const deadline = Date.now() + 235000;
  if (!chain.steps.length || !chain.steps[0].include_image) throw stepFailure(chain, 0, 'chain_configuration', 'The first active prompt link must receive the photo.');
  if ((!image && !cachedImageDescription) || (cachedImageDescription !== undefined && (!cachedImageDescription.trim() || cachedImageDescription.length > 10000))) {
    throw stepFailure(chain, 0, 'chain_configuration', 'A source image or a valid saved image description is required.');
  }
  if (sourceContext !== undefined && (typeof sourceContext !== 'string' || !sourceContext.trim() || sourceContext.length > 10000)) {
    throw stepFailure(chain, 0, 'chain_configuration', 'Keep source context between 1 and 10,000 characters.');
  }
  sourceContext = sourceContext?.trim();
  const cachedDescription = cachedImageDescription?.trim();
  const skipFirstStep = Boolean(cachedDescription && chain.steps.length > 1);
  const models = chain.steps.map((step, index) => {
    const model = catalog.models.find(item => item.id === step.model_id);
    if (!model) throw stepFailure(chain, index, 'chain_configuration', 'A prompt link’s model is unavailable. Choose a registered model for every link in Prompt Studio.');
    try { validateModelInput(model, step.include_image && !cachedDescription, step.output_type); } catch (error) { throw stepFailure(chain, index, 'chain_configuration', error instanceof Error ? error.message : 'Check model input support.', model); }
    return model;
  });
  // Check all credentials before spending provider credits on the first link.
  const firstExecutedIndex = skipFirstStep ? 1 : 0;
  const executedModels = models.slice(firstExecutedIndex);
  const keys = new Map(await Promise.all([...new Map(executedModels.map(model => [model.id, model])).values()]
    .map(async model => {
      const startedAt = Date.now();
      try { return [model.id, await loadKey(model)] as const; }
      catch { throw stepFailure(chain, firstExecutedIndex + executedModels.findIndex(item => item.id === model.id), 'credentials', 'Could not load this link’s API key. Check its saved key and server configuration.', model, undefined, startedAt); }
    })));
  let previous = cachedDescription ?? '';
  const outputs: string[] = cachedDescription ? [cachedDescription] : [];
  let imageDescription = cachedDescription ?? null;
  if (skipFirstStep) {
    onResponse?.(0, cachedDescription!, 0);
    onResponse?.reuseImageDescription?.(0);
  }

  if (!cachedDescription && chain.steps.length === 1) {
    const model = models[0];
    const startedAt = Date.now();
    const prompt = IMAGE_DESCRIPTION_PROMPT;
    onAttempt(model.model_id);
    try {
      imageDescription = await request(model, keys.get(model.id)!, { timeoutMs: deadline - Date.now(), prompt, image, final: false, onCost: onResponse?.startCostAttempt?.(0) });
      onAttempt(model.model_id, 200);
      if (!imageDescription.trim() || imageDescription.length > 10000) throw new Error('The image description was too long or empty.');
    } catch (error) {
      const status = error instanceof ProviderError ? error.status : undefined;
      onAttempt(model.model_id, status);
      throw stepFailure(chain, 0, error instanceof ProviderError ? error.phase : 'output_validation',
        error instanceof ProviderError ? error.message : 'The model returned an unusable image description.', model, status, startedAt);
    }
  }

  let lastStartedAt = Date.now();
  for (let index = firstExecutedIndex; index < chain.steps.length; index += 1) {
    const model = models[index];
    const remaining = deadline - Date.now();
    if (remaining < 1000) throw stepFailure(chain, index, 'provider_request', 'The chain exceeded its time budget. Use fewer or faster steps.', model);
    // The reusable first output describes only the image. Article/event context
    // belongs to writing stages, including when that first output is cached.
    const writingContext = index > 0 || chain.steps.length === 1 ? sourceContext : undefined;
    const stage = { timeoutMs: remaining, prompt: buildCaptionStagePrompt(chain, style, index, previous, outputs,
      chain.steps.length === 1 ? imageDescription ?? undefined : undefined, writingContext),
      image: !cachedDescription && !(chain.steps.length === 1 && imageDescription) && chain.steps[index].include_image ? image : undefined,
      final: index === chain.steps.length - 1, allStyles: style === 'all' };
    onAttempt(model.model_id);
    lastStartedAt = Date.now();
    try {
      previous = await request(model, keys.get(model.id)!, { ...stage, onCost: onResponse?.startCostAttempt?.(index) });
      onAttempt(model.model_id, 200);
    }
    catch (error) {
      const status = error instanceof ProviderError ? error.status : undefined;
      onAttempt(model.model_id, status);
      throw stepFailure(chain, index, error instanceof ProviderError ? error.phase : 'provider_request',
        error instanceof ProviderError ? error.message : 'The provider request failed. Please try again.', model, status, lastStartedAt);
    }
    outputs.push(previous);
    onResponse?.(index, previous, Date.now() - lastStartedAt);
    if (!stage.final && previous.length > 100000) throw stepFailure(chain, index, 'output_validation', 'A prompt step returned unusable content. Please try again.', model, 200, lastStartedAt);
    if (!stage.final && index === 0) {
      if (previous.length > 10000) throw stepFailure(chain, index, 'output_validation', 'The image description is too long to save. Please try again.', model, 200, lastStartedAt);
      imageDescription = previous;
    }
  }
  let captions: string[];
  try { captions = style === 'all' ? parseAllCaptionOptions(previous) : parseCaptionOptions(previous); }
  catch { throw stepFailure(chain, models.length - 1, 'output_validation', 'The model returned unusable captions. Please try again.', models[models.length - 1], 200, lastStartedAt); }
  return { captions, model: models[models.length - 1].model_id, imageDescription };
}
