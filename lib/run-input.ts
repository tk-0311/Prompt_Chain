import type { Step } from './domain';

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
