import type { Step } from '@/lib/domain';
import { inputLabel, PROVIDERS, resolveStepModel, type CatalogModel } from '@/lib/models';

export function selectedModel(step: Step, models: CatalogModel[]): CatalogModel | undefined {
  try { return resolveStepModel(step, models) as CatalogModel; } catch { return undefined; }
}
export default function ModelPicker({ step, index, models, onChange }: { step: Step; index: number; models: CatalogModel[]; onChange: (values: Partial<Step>) => void }) {
  const model = selectedModel(step, models);
  return <>
    <div className="step-config">
      <label>Model<select value={model?.id ?? ''} aria-label={`Model for step ${index + 1}`} onChange={event => {
        const chosen = models.find(item => item.id === event.target.value);
        if (chosen) onChange({ model_id: chosen.id, model: chosen.model_id, provider: undefined, api_base_url: undefined, model_name: undefined });
      }}><option value="" disabled>Choose a registered model</option>{models.map(item => <option key={item.id} value={item.id}>{item.name} · {inputLabel(item)}{!item.configured ? ' · Needs credentials' : ''}</option>)}</select></label>
      <label>Output<select value={step.output_type} onChange={event => onChange({ output_type: event.target.value as Step['output_type'] })}><option value="text">Text</option><option value="image" disabled={model?.capabilities.image_output !== true}>Image + text{model?.capabilities.image_output !== true ? ' (unavailable)' : ''}</option></select></label>
    </div>
    {model && <div className="model-info"><div><span className={`model-capability ${model.capabilities.image_input === true ? 'vision' : ''}`}>{inputLabel(model)}</span><span className="meta">{PROVIDERS[model.provider]} · {model.model_id}</span></div>{model.capabilities.source ? <a href={model.capabilities.source} target="_blank" rel="noreferrer">Provider specs ↗</a> : <p className="hint">Text requests are available. Image input and generation stay disabled until this model’s capabilities are verified.</p>}{model.capabilities.image_input === true && <p className="hint">Accepts images for understanding. Produces text output.</p>}{model.configuration_error && <p className="error" role="status">{model.configuration_error}</p>}{step.include_image && model.capabilities.image_input !== true && <p className="error" role="status">Turn off the source image for this step or choose an image-capable model.</p>}</div>}
    {!model && <p className="error" role="status">Select a model from the shared Supabase catalog.</p>}
  </>;
}
