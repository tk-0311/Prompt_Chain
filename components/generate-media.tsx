'use client';

import { useState } from 'react';
import { captionChainProblem } from '@/lib/assignments';
import type { StudioCaptionResult } from '@/lib/studio-caption-media';
import CaptionGenerationResult from './caption-generation-result';
import type { Chain, Run, Step } from '@/lib/domain';
import { resolveStepModel, type CatalogModel } from '@/lib/models';
import GenerationForm from './generation-form';
import RunCard from './run-card';
import ChainId from './chain-id';

type Props = {
  initialFormat?: 'caption'|'chain';
  onRunChanged: (run:Run)=>void;
  onRunDeleted: (id:string)=>void;
  chains: Chain[];
  models: CatalogModel[];
  loading: boolean;
  selectedChainId: string | null;
  onSelect: (id: string) => void;
  onEdit: (chain: Chain) => void;
  onViewHistory: (chainId?: string, kind?: 'caption' | 'chain') => void;
  onGenerate: (chainId: string, form: FormData) => void | Promise<void>;
  busy: boolean;
  run: Run | null;
  captionResult: StudioCaptionResult | null;
  publishing: boolean;
  onPublish: (index:number)=>void;
  onResume: (run: Run) => void;
};

function stepModel(step: Step, models: CatalogModel[]) {
  try { return resolveStepModel(step, models) as CatalogModel; }
  catch { return undefined; }
}

export default function GenerateMedia({ initialFormat, onRunChanged, onRunDeleted, chains, models, loading, selectedChainId, onSelect, onEdit, onViewHistory, onGenerate, busy, run, onResume, captionResult, publishing, onPublish }: Props) {
  const [format,setFormat]=useState<'caption'|'chain'>(initialFormat??'caption');
  const selected = chains.find(chain => chain.id === selectedChainId) ?? chains[0];
  const steps = [...(selected?.prompt_chain_steps ?? [])].sort((a, b) => a.position - b.position);
  const active = steps.filter(step => step.enabled !== false);
  const needsImage = active.some(step => step.include_image);
  const requestsImages = active.some(step => step.output_type === 'image');
  const supportedImageOutput = active.filter(step => step.output_type === 'image').every(step => {
    const model = stepModel(step, models);
    return model?.provider === 'gemini' && model.capabilities.image_output === true;
  });
  const currentRun = run && selected && run.chain_id === selected.id ? run : null;

  return <div className="generate-media-view">
    <div className="page-heading"><div><div className="eyebrow">FROM PROMPT TO RESULT</div><h1>Generate media<span className="heading-dot">.</span></h1><p>Choose a saved chain, add its starting material, and follow each response.</p></div><button className="secondary generation-history-button" type="button" onClick={() => onViewHistory()}>View all generated media ↗</button></div>
    {loading && !chains.length ? <div className="empty" role="status"><span className="spinner" />Loading saved chains…</div> : !selected ? <div className="empty"><span className="empty-icon" aria-hidden="true">✳</span><h2>Start with a saved prompt chain.</h2><p>Create and save a chain in Prompt chains, then return here to generate its results.</p></div> : <>
      <label className="generation-format">Output format<select value={format} disabled={busy} onChange={event=>setFormat(event.target.value as 'caption'|'chain')}><option value="caption">Humor Project caption media</option><option value="chain">General chain test</option></select><span className="generation-field-help">Caption media saves the source photo and nine options: three dry, three wholesome, and three absurd.</span></label><div className="generation-workspace">
        <div className="generation-inputs">
          <section className="panel generation-chain-panel" aria-labelledby="generation-chain-heading">
            <div className="generation-panel-heading"><div className="section-label">YOUR GENERATION SETUP</div><button className="text-button" type="button" onClick={() => onEdit(selected)} disabled={busy || loading}>Edit chain ↗</button></div>
            <label htmlFor="generation-chain-select" id="generation-chain-heading">Prompt chain<select id="generation-chain-select" value={selected.id} disabled={busy || loading} onChange={event => onSelect(event.target.value)}>{chains.map(chain => <option key={chain.id} value={chain.id}>{chain.name} · {chain.id}</option>)}</select></label>
            <ChainId id={selected.id} />
            <p className="generation-chain-description">{selected.description || 'Run these saved prompts in order, using each response in the steps that follow.'}</p>
            <div className="generation-chain-facts"><span>{active.length} active {active.length === 1 ? 'step' : 'steps'}</span><span>{needsImage ? 'Source image required' : 'No source image needed'}</span><span>{format==='caption'?'Photo + nine caption options':requestsImages ? supportedImageOutput ? 'Image + text output' : 'Image output needs attention' : 'Text output'}</span></div>
            <p className="generation-output-note">{requestsImages ? supportedImageOutput ? 'This chain requests image output from a model with verified image generation support.' : 'This chain requests image output, but its selected models do not have verified image generation support. Edit the chain before generating.' : 'This chain produces text responses, such as descriptions and captions. Reading a source photo does not mean generating an image.'}</p>
            <details className="generation-outline"><summary>View the active steps</summary><ol>{active.map(step => {
              const model = stepModel(step, models);
              return <li key={step.id}><strong>{step.title || 'Untitled step'}</strong><span>{model?.name ?? step.model_name ?? step.model ?? 'Choose a model'} · {step.include_image ? 'Source image + text' : 'Text input'} → {step.output_type === 'image' ? 'Image + text' : 'Text'}</span></li>;
            })}</ol></details>
            <button className="secondary small generation-chain-history" type="button" onClick={() => onViewHistory(selected.id,format)}>View this chain’s media ↗</button>
          </section>
          <section className="panel generation-start-panel" aria-labelledby="generation-input-heading"><div className="section-label">THE STARTING MATERIAL</div><h2 id="generation-input-heading">Make something new.</h2><p className="panel-description">The saved prompts can be enough on their own. Add text or a photo when this chain needs it.</p><GenerationForm allowSaveOnly={format==='chain'} key={`${selected.id}:${format}`} steps={steps} models={models} chainId={selected.id} disabledReason={loading ? 'Loading chain and model settings…' : format==='caption'?captionChainProblem(selected,models)||undefined:undefined} progressLabel={format==='caption'?'Generating captions':undefined} busy={busy} stepIndex={currentRun?.next_step ?? 0} onGenerate={form => {form.set('format',format);return onGenerate(selected.id,form);}} /></section>
        </div>
        <section className="generation-results" aria-labelledby="generation-results-heading"><div className="generation-results-heading"><div><div className="section-label">THE OUTPUT OF YOUR IDEAS</div><h2 id="generation-results-heading">Your results</h2></div>{currentRun && <span className={`status ${currentRun.status}`}>{currentRun.status === 'running' ? 'In progress' : currentRun.status}</span>}</div>
          {format==='caption'?(captionResult&&captionResult.chain.id===selected.id?<CaptionGenerationResult result={captionResult} publishing={publishing} onPublish={onPublish}/>:<div className="panel generation-results-empty"><h3>{busy?'Generating caption media…':'Your caption media will appear here.'}</h3><p>The source photo is saved once. Choose a caption to publish it in the shared media library.</p></div>):currentRun ? <RunCard onChanged={onRunChanged} onDeleted={onRunDeleted} run={currentRun} busy={busy} onResume={onResume} /> : <div className="panel generation-results-empty"><span className="generation-result-mark" aria-hidden="true">✳</span><h3>Your next result starts here.</h3><p>Generate this chain to see its final result, every step’s response, and the prompts used along the way.</p><div className="generation-result-flow" aria-hidden="true"><span>01</span><i>→</i><span>02</span><i>→</i><span>✳</span></div></div>}
          <p className="generation-save-note">Runs and responses are saved in the response history. Generating here does not change the chains assigned to either app.</p>
        </section>
      </div>
    </>}
  </div>;
}
