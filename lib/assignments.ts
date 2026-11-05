import { uuidPattern, type Chain } from './domain';
import { parseCaptionPromptChain } from './chain-contract';
import { prepareSteps, type AiModel } from './models';

export type Surface = 'admin_panel' | 'humor_project';
export type Assignment = { surface: Surface; chain_id: string; updated_at: string };
type ReadyModel = AiModel & { configured?: boolean; configuration_error?: string };
export function parseAssignment(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Choose an application and a saved prompt chain.');
  const body = value as Record<string, unknown>;
  if (typeof body.surface !== 'string' || !['admin_panel', 'humor_project'].includes(body.surface) || typeof body.chain_id !== 'string' || !uuidPattern.test(body.chain_id) || typeof body.expected_chain_id !== 'string' || !uuidPattern.test(body.expected_chain_id) || typeof body.expected_updated_at !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(body.expected_updated_at) || !Number.isFinite(Date.parse(body.expected_updated_at)) || !Number.isInteger(body.chain_revision) || Number(body.chain_revision) < 1) throw new Error('Refresh the application assignments, then choose a saved chain.');
  return { surface: body.surface as Surface, chain_id: body.chain_id, expected_chain_id: body.expected_chain_id, expected_updated_at: body.expected_updated_at, chain_revision: Number(body.chain_revision) };
}
export function captionChainProblem(chain: Chain, models: ReadyModel[]): string {
  const steps = [...chain.prompt_chain_steps].sort((a, b) => a.position - b.position);
  const active = steps.filter(step => step.enabled !== false);
  if (!active.length) return 'Enable at least one step.';
  if (!active[0].include_image) return 'The first active step must include the source image.';
  if (active.some(step => step.output_type !== 'text')) return 'Caption applications require text output from every active step.';
  if (!parseCaptionPromptChain({ ...chain, steps })) return 'Save valid prompts and registered models before assigning this chain.';
  try { prepareSteps(active, models); }
  catch (error) { return error instanceof Error ? error.message : 'Check model input support.'; }
  for (const step of active) {
    const model = models.find(item => item.id === step.model_id);
    if (model?.configured === false) return model.configuration_error || `${model.name} needs working credentials.`;
  }
  return '';
}
