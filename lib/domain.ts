import type { CostAttempt } from './run-cost';

export type Step = { enabled?: boolean; model_id?: string | null; provider?: string; api_base_url?: string | null; model_name?: string; id: string; title: string; prompt: string; model: string; include_image: boolean; output_type: 'text' | 'image' };
export type Chain = { id: string; name: string; description: string; revision: number; updated_at: string; created_at: string; prompt_chain_steps: (Step & {position: number})[] };
export type Media = { bucket?: 'caption-images' | 'prompt-chain-media'; path: string; mime_type: string; url?: string; unavailable?: boolean };
export type Output = { position: number; title: string; model: string; text: string; media: Media[]; duration_ms: number; cost_attempt?: CostAttempt | null };
export type Run = { display_name?: string | null; notes?: string; edit_revision?: number; id: string; chain_id: string; chain_name: string; chain_revision: number; steps: Step[]; input_text: string; input_media: Media[]; status: 'queued' | 'running' | 'completed' | 'failed'; next_step: number; error: string | null; created_at: string; prompt_chain_run_steps: Output[] };
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function isSuperadmin(profile: unknown): boolean {
  return !!profile && typeof profile === 'object' && (profile as Record<string, unknown>).is_superadmin === true;
}
export function parseChain(value: unknown) {
  if (!value || typeof value !== 'object') throw new Error('Enter a chain name and at least one step.');
  const body = value as Record<string, unknown>;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (!name || name.length > 100) throw new Error('Use a chain name of 1–100 characters.');
  if (description.length > 1000) throw new Error('Keep the description under 1,000 characters.');
  if (!Array.isArray(body.steps) || body.steps.length < 1 || body.steps.length > 20) throw new Error('A chain needs 1–20 steps.');
  const ids = new Set<string>();
  let activeIndex = 0;
  const steps = body.steps.map((item, index): Step => {
    if (!item || typeof item !== 'object') throw new Error(`Step ${index + 1} is invalid.`);
    const step = item as Record<string, unknown>;
    if (typeof step.id !== 'string' || !uuidPattern.test(step.id) || ids.has(step.id)) throw new Error('Each step needs a unique ID.');
    ids.add(step.id);
    if (typeof step.title !== 'string' || !step.title.trim() || step.title.trim().length > 100) throw new Error(`Name step ${index + 1} (up to 100 characters).`);
    if (typeof step.prompt !== 'string' || !step.prompt.trim() || step.prompt.length > 12000) throw new Error(`Add a prompt to step ${index + 1} (up to 12,000 characters).`);
    if (step.model_id !== undefined && step.model_id !== null && (typeof step.model_id !== 'string' || !uuidPattern.test(step.model_id))) throw new Error(`Choose a registered model for step ${index + 1}.`);
    if (typeof step.model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,99}$/.test(step.model) || step.model.includes('://')) throw new Error(`Choose a registered model for step ${index + 1}.`);
    if (typeof step.include_image !== 'boolean' || !['text','image'].includes(String(step.output_type))) throw new Error(`Check the settings for step ${index + 1}.`);
    if (step.enabled !== undefined && typeof step.enabled !== 'boolean') throw new Error(`Check the enabled setting for step ${index + 1}.`);
    if (step.enabled !== false) activeIndex++;
    for (const match of step.prompt.matchAll(/\{\{step:(\d+)\}\}/g)) {
      if (step.enabled !== false && (+match[1] < 1 || +match[1] >= activeIndex)) throw new Error(`Step ${index + 1} can only reference earlier steps.`);
    }
    return { enabled: step.enabled !== false, ...(step.model_id ? {model_id: step.model_id as string} : {}), id: step.id, title: step.title.trim(), prompt: step.prompt.trim(), model: step.model, include_image: step.include_image, output_type: step.output_type as Step['output_type'] };
  });
  if (!steps.some(step => step.enabled !== false)) throw new Error('Enable at least one step.');
  if (body.id !== null && body.id !== undefined && (typeof body.id !== 'string' || !uuidPattern.test(body.id))) throw new Error('Invalid chain ID.');
  if (body.id && (!Number.isInteger(body.revision) || Number(body.revision) < 1)) throw new Error('Reload this chain before saving.');
  return { id: (body.id as string) || null, revision: body.id ? Number(body.revision) : null, name, description, steps };
}
export function buildPrompt(step: Step, input: string, outputs: Output[]) {
  const previous = outputs.at(-1)?.text ?? '';
  const rendered = step.prompt.replace(/\{\{(input|previous|step:\d+)\}\}/g, (_, token: string) => token === 'input' ? input : token === 'previous' ? previous : outputs[Number(token.slice(5)) - 1]?.text ?? '');
  return `${rendered}\n\n<chain-input>\n${input}\n</chain-input>${previous ? `\n<previous-step-output>\n${previous}\n</previous-step-output>` : ''}\n\nUse the input and previous step output as source material for the current task. Return the useful result without describing the chain.`;
}
export function moveStep(steps: Step[], from: number, to: number): Step[] {
  if (from < 0 || to < 0 || from >= steps.length || to >= steps.length) return steps;
  const next = [...steps]; const [item] = next.splice(from, 1); next.splice(to, 0, item); return next;
}
