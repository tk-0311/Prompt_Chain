import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin, checkOrigin, json, errorResponse, readJson, HttpError } from '@/lib/server';
import { parseAssignment, captionChainProblem } from '@/lib/assignments';
import { loadModelCatalog, loadModelApiKey } from '@/lib/model-catalog';
import type { Chain } from '@/lib/domain';

async function GETHandler() {
  try {
    const { client } = await requireSuperadmin();
    const { data, error } = await client.from('prompt_chain_assignments').select('surface,chain_id,updated_at').order('surface');
    if (error || data?.length !== 2) throw new HttpError(503, 'The application chain assignments are unavailable. Check database setup.');
    return json({ assignments: data });
  } catch (error) { return errorResponse(error); }
}
async function POSTHandler(request: Request) {
  try {
    checkOrigin(request); const { client } = await requireSuperadmin();
    let input;
    try { input = parseAssignment(await readJson(request)); }
    catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, error instanceof Error ? error.message : 'Invalid assignment.'); }
    const { data, error: chainError } = await client.from('prompt_chains').select('*,prompt_chain_steps(*)').eq('id', input.chain_id).maybeSingle();
    if (chainError) throw new HttpError(503, 'Could not check this prompt chain.');
    if (!data) throw new HttpError(404, 'This prompt chain no longer exists. Refresh the list.');
    const chain = data as Chain;
    if (chain.revision !== input.chain_revision) throw new HttpError(409, 'This chain changed. Refresh the list and review its current revision.');
    let models;
    try { models = await loadModelCatalog(client); } catch { throw new HttpError(503, 'Could not load registered models. Refresh and try again.'); }
    const problem = captionChainProblem(chain, models);
    if (problem) throw new HttpError(400, problem);
    try {
      const ids = new Set(chain.prompt_chain_steps.filter(step => step.enabled !== false).map(step => step.model_id));
      await Promise.all([...ids].map(id => loadModelApiKey(client, models.find(model => model.id === id)!)));
    } catch (error) { throw new HttpError(503, error instanceof Error ? error.message : 'Check this chain’s model credentials.'); }
    const { data: assignment, error } = await client.rpc('assign_prompt_chain', { p_surface: input.surface, p_chain_id: input.chain_id, p_expected_chain_id: input.expected_chain_id, p_expected_updated_at: input.expected_updated_at, p_revision: input.chain_revision });
    if (error) throw new HttpError(error.code === '40001' ? 409 : error.code === '42501' ? 403 : error.code === 'P0002' ? 404 : 400, error.code === '40001' ? 'The application assignment or selected chain changed. Refresh and review before applying again.' : error.code === '42501' ? 'Only superadmins can change application chains.' : error.code === 'P0002' ? 'This chain or application assignment no longer exists.' : 'Choose a saved caption chain with a source image on its first active step and text outputs.');
    return json({ assignment });
  } catch (error) { return errorResponse(error); }
}

export const GET = withStudioTelemetry('studio.assignments', 'GET', 'request', GETHandler);

export const POST = withStudioTelemetry('studio.assignments', 'POST', 'request', POSTHandler);
