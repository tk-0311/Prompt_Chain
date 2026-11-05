import type { Step } from './domain';
import { prepareSteps, type CatalogModel } from './models';

// Starting text is optional: a saved prompt can contain the complete task.
// Source images are explicit so that uploads are never silently ignored.
export function runInputProblem(steps: Step[], hasImage: boolean): string {
  const active = steps.filter(step => step.enabled !== false);
  if (!active.length) return 'Enable at least one step before running this chain.';
  const imageStep = active.find(step => step.include_image);
  if (imageStep && !hasImage) return `Add a source image for “${imageStep.title || 'Untitled step'}”, or turn off “Include the original source image” for that step.`;
  if (hasImage && !imageStep) return 'This chain does not use a source image. Enable “Include the original source image” on an enabled image-capable step, or remove the uploaded image.';
  return '';
}

export function runModelProblem(steps: Step[], models: CatalogModel[]): string {
  const active = steps.filter(step => step.enabled !== false);
  if (!active.length) return 'Enable at least one step before running this chain.';
  try {
    const prepared = prepareSteps(active, models);
    for (const step of prepared) {
      const model = models.find(item => item.id === step.model_id);
      if (!model?.configured) return model?.configuration_error || 'Select a configured model for each step.';
    }
    return '';
  } catch (error) {
    return error instanceof Error && error.message ? error.message : 'Check model settings.';
  }
}
