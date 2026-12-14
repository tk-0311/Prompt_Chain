'use client';
import { useState, useEffect, useRef } from 'react';
import Theme from './theme';
import ChainAssignments from './chain-assignments';
import RunCard from './run-card';
import { forgetRunCostAttempts, rememberCostAttempt } from './run-cost-data';
import AppResponseHistory from './app-response-history';
import GenerateMedia from './generate-media';
import GenerationForm from './generation-form';
import ModelPicker, { selectedModel } from './model-picker';
import ModelProviderCatalog from './model-provider-catalog';
import ChainId from './chain-id';
import { type CatalogModel } from '@/lib/models';
import { moveStep, type Step, type Chain, type Run } from '@/lib/domain';
import type { CostAttempt } from '@/lib/run-cost';

type Draft = {id:string|null;revision:number|null;name:string;description:string;steps:Step[]};
type Model = CatalogModel;
type WorkspacePage = 'chains' | 'generate' | 'responses' | 'catalog';
const workspaceLabels: Record<WorkspacePage, string> = {
  chains: 'Prompt chains',
  generate: 'Test a chain',
  responses: 'Prompt responses',
  catalog: 'Models & providers',
};
async function api<T>(path:string, init?:RequestInit):Promise<T> {
  const response = await fetch(path,{...init,cache:'no-store'}); const data = await response.json();
  if(!response.ok) { if(response.status === 401) location.href='/login'; throw new Error(data.error ?? 'The request failed.'); } return data;
}
const post = (value:unknown):RequestInit => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
const date = (value:string) => new Date(value).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const newStep = (model?:Model):Step => ({id:crypto.randomUUID(),title:'',prompt:'',model_id:model?.id ?? null,model:model?.model_id ?? '',include_image:false,output_type:'text',enabled:true});
function chainDraft(chain: Chain): Draft {
  return {
    id: chain.id,
    revision: chain.revision,
    name: chain.name,
    description: chain.description,
    steps: [...chain.prompt_chain_steps].sort((a, b) => a.position - b.position),
  };
}

export default function Studio({ email, initialChain, initialChainError }: {
  email: string;
  initialChain: Chain | null;
  initialChainError: string;
}) {
  const runChanged=(run:Run)=>{setRuns(old=>old.map(item=>item.id===run.id?run:item));setActiveRun(old=>old?.id===run.id?run:old);setNotice('Run updated.');};
  const runDeleted=(id:string)=>{forgetRunCostAttempts(id);setRuns(old=>old.filter(item=>item.id!==id));setActiveRun(old=>old?.id===id?null:old);setNotice('Run deleted.');};
  const [selectedChainId,setSelectedChainId] = useState<string|null>(null);
  const [page,setPage] = useState<WorkspacePage>('chains'); const [chains,setChains] = useState<Chain[]>([]); const [loading,setLoading] = useState(true);
  const [models,setModels] = useState<Model[]>([]); const [defaultModel,setDefaultModel] = useState(''); const [refreshingModels,setRefreshingModels] = useState(false);
  const [draft,setDraft] = useState<Draft|null>(() => initialChain ? chainDraft(initialChain) : null); const [dirty,setDirty] = useState(false); const [saving,setSaving] = useState(false); const [search,setSearch] = useState('');
  const [tab,setTab] = useState<'editor'|'history'>('editor'); const [runs,setRuns] = useState<Run[]>([]); const [hasMore,setHasMore] = useState(false); const [historyLoading,setHistoryLoading] = useState(false);
  const [activeRun,setActiveRun] = useState<Run|null>(null); const [running,setRunning] = useState(false); const runningRef = useRef(false);
  const [error,setError] = useState(initialChainError); const [notice,setNotice] = useState(''); const [deleting,setDeleting] = useState(false); const [deleteBusy,setDeleteBusy] = useState(false); const deleteDialog = useRef<HTMLDialogElement>(null); const drag = useRef<number|null>(null); const requestIndex=useRef(0);
  async function loadChains() { const data=await api<{chains:Chain[]}>('/api/chains'); setChains(data.chains); return data.chains; }
  async function loadModels() {const data=await api<{models:Model[];defaultModel:string}>('/api/models');setModels(data.models);setDefaultModel(data.defaultModel);}
  async function refreshModels() {setRefreshingModels(true);try{await loadModels();setNotice('Model catalog refreshed.');}catch(e){setError(e instanceof Error?e.message:'Could not refresh models.');}finally{setRefreshingModels(false);}}
  useEffect(()=> { let cancelled=false; Promise.all([api<{chains:Chain[]}>('/api/chains'),api<{models:Model[];defaultModel:string}>('/api/models')]).then(([chains,catalog])=>{if(cancelled)return;setChains(chains.chains);setModels(catalog.models);setDefaultModel(catalog.defaultModel);}).catch(e=>{if(!cancelled)setError(e.message);}).finally(()=>{if(!cancelled)setLoading(false);});return()=>{cancelled=true;}; },[]);
  useEffect(()=>{ const handler=(event:BeforeUnloadEvent)=>{if(dirty){event.preventDefault();}}; window.addEventListener('beforeunload',handler); return ()=>window.removeEventListener('beforeunload',handler); },[dirty]);
  useEffect(()=> { if(!notice)return; const timer=setTimeout(()=>setNotice(''),5000);return()=>clearTimeout(timer); },[notice]);
  useEffect(()=>{if(deleting)deleteDialog.current?.showModal();else deleteDialog.current?.close();},[deleting]);
  const historyChain=page==='chains' && tab==='history' ? draft?.id : null;
  async function loadHistory(append=false) {
    if(!historyChain)return;
    const index=++requestIndex.current;setHistoryLoading(true);
    try { const query=new URLSearchParams({chain:historyChain,offset:String(append?runs.length:0)});const data=await api<{runs:Run[];hasMore:boolean}>(`/api/runs?${query}`);if(index===requestIndex.current){setRuns(old=>append?[...old,...data.runs]:data.runs);setHasMore(data.hasMore);} }
    catch(e){if(index===requestIndex.current)setError(e instanceof Error?e.message:'Could not load runs.');} finally {if(index===requestIndex.current)setHistoryLoading(false);}
  }
  useEffect(()=>{if(historyChain)void loadHistory();else{++requestIndex.current;setRuns([]);setHasMore(false);setHistoryLoading(false);}},[historyChain]);
  function leave() {return !dirty || window.confirm('Discard your unsaved changes?');}
  function navigate(next:Exclude<WorkspacePage,'generate'>) {if(!leave())return;setPage(next);setDraft(null);setDirty(false);setTab('editor');setError('');}
  function open(chain:Chain) {if(!leave())return;setDraft(chainDraft(chain));setDirty(false);setPage('chains');setTab('editor');if(!runningRef.current)setActiveRun(null);setError('');}
  function create(example=false) {
    if(!leave())return;const steps=example?[
      {...newStep(models.find(model=>model.id===defaultModel && model.capabilities.image_input===true) ?? models.find(model=>model.configured && model.capabilities.image_input===true)),title:'Describe the image',include_image:true,prompt:'Describe the attached image in clear, specific detail. Focus on what is visibly present.'},
      {...newStep(models.find(model=>model.id===defaultModel)),title:'Find the funny',prompt:'Find a funny, unexpected observation about this description:\n\n{{previous}}'},
      {...newStep(models.find(model=>model.id===defaultModel)),title:'Write five captions',prompt:'Using this funny observation, write five short, distinct, funny captions. Return one caption per line.\n\n{{previous}}'},
    ]:[newStep(models.find(model=>model.id===defaultModel))];setDraft({id:null,revision:null,name:example?'From image to punchline':'',description:example?'One image. A fresh perspective. Five funny captions.':'',steps});setDirty(true);setPage('chains');setTab('editor');if(!runningRef.current)setActiveRun(null);setError('');
  }
  function update(values:Partial<Draft>) {setDraft(old=>old?{...old,...values}:old);setDirty(true);}
  function updateStep(index:number,values:Partial<Step>) {if(draft)update({steps:draft.steps.map((s,i)=>i===index?{...s,...values}:s)});}
  async function save() {
    if(!draft)return;setSaving(true);setError('');try{const saved=await api<{id:string}>('/api/chains',post(draft));const list=await loadChains();const chain=list.find(c=>c.id===saved.id);if(chain){setDraft(chainDraft(chain));setDirty(false);setNotice('Chain saved. Ready when you are.');}}catch(e){setError(e instanceof Error?e.message:'Could not save.');}finally{setSaving(false);}
  }
  async function execute(run:Run,retry=false) {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    setActiveRun(run);
    setError('');
    try {
      let current = run;
      for (let index = 0; index < 20; index++) {
        const { run: updated, costAttempt } = await api<{ run: Run; costAttempt?: CostAttempt }>(
          `/api/runs/${current.id}/advance`, post({ retry: index === 0 && retry }),
        );
        if (costAttempt) rememberCostAttempt(updated.id, costAttempt);
        current = updated;
        setActiveRun(updated);
        setRuns(old => old.map(item => item.id === updated.id ? updated : item));
        if (updated.status === 'completed' || updated.status === 'failed') break;
      }
      if (current.status === 'completed') setNotice('Your chain has finished. Take a look at the output.');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The run was interrupted.');
      try {
        const data = await api<{ run: Run }>(`/api/runs/${run.id}`);
        setActiveRun(data.run);
      } catch {
        // Keep the last confirmed progress visible.
      }
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }
  async function startGeneration(chainId:string,form:FormData) {
    if(runningRef.current)return;setSelectedChainId(chainId);form.set('chain_id',chainId);setError('');
    runningRef.current=true;setRunning(true);setActiveRun(null);
    try{const data=await api<{run:Run}>('/api/runs',{method:'POST',body:form});runningRef.current=false;if(form.get('save_only')==='true'){setActiveRun(data.run);setRunning(false);setNotice('Run created. Resume it when ready.');}else await execute(data.run);}catch(e){setError(e instanceof Error?e.message:'Could not start.');runningRef.current=false;setRunning(false);}
  }
  function generate(chainId?:string) {
    if(!leave())return;
    setSelectedChainId(chainId ?? (activeRun&&runningRef.current?activeRun.chain_id:selectedChainId) ?? chains[0]?.id ?? null);
    setDraft(null);setDirty(false);setPage('generate');setTab('editor');setError('');
  }
  function selectGenerationChain(id:string) {if(runningRef.current)return;setSelectedChainId(id);setActiveRun(null);setError('');}
  function viewChainRuns(chainId:string) {
    const chain=chains.find(item=>item.id===chainId);
    if(chain){open(chain);setTab('history');}
  }
  async function removeChain() {if(!draft?.id)return;setDeleteBusy(true);try{await api(`/api/chains/${draft.id}`,{method:'DELETE'});await loadChains();setDraft(null);setDirty(false);setDeleting(false);setNotice('Chain deleted. Its generated media is kept in the library.');}catch(e){setError(e instanceof Error?e.message:'Could not delete.');setDeleting(false);}finally{setDeleteBusy(false);}}
  async function logout(){if(!leave())return;try{await api('/api/session',{method:'DELETE'});location.href='/login';}catch(e){setError(e instanceof Error?e.message:'Could not sign out.');}}
  const filtered=chains.filter(c=>`${c.name} ${c.id} ${c.description}`.toLowerCase().includes(search.toLowerCase()));
  return <div className="app-shell"><aside className="sidebar"><a className="brand" href="/" onClick={e=>{e.preventDefault();navigate('chains');}}><span className="brand-mark">p<span>·</span></span>prompt studio</a><div className="workspace-label"><span className="workspace-avatar">H</span><div>The Humor Project<small>Superadmin workspace</small></div><span className="online-dot"/></div><div className="nav-label">WORKSPACE</div>
    <nav aria-label="Main navigation">
      <button className={page==='chains'?'nav-item active':'nav-item'} onClick={()=>navigate('chains')}><span>⌘</span>{workspaceLabels.chains}<span className="nav-count">{chains.length}</span></button>
      <button className={page==='generate'?'nav-item active':'nav-item'} onClick={()=>generate()}><span>▶</span>{workspaceLabels.generate}</button>
      <button className={page==='responses'?'nav-item active':'nav-item'} aria-current={page==='responses'?'page':undefined} onClick={()=>navigate('responses')}><span aria-hidden="true">▧</span>{workspaceLabels.responses}</button>
      <button className={page==='catalog'?'nav-item active':'nav-item'} aria-current={page==='catalog'?'page':undefined} onClick={()=>navigate('catalog')}><span aria-hidden="true">◇</span>{workspaceLabels.catalog}</button>
    </nav>
    <div className="sidebar-note"><span>✳</span><b>One step leads to another.</b><p>Build a process.<br/>See where it takes you.</p></div><div className="sidebar-bottom"><Theme/><button className="mobile-logout icon-button" aria-label="Sign out on mobile" onClick={logout}>↪</button><div className="profile"><div className="avatar">{email.slice(0,1).toUpperCase()}</div><div><strong title={email}>{email}</strong><small>Superadmin</small></div><button className="icon-button" aria-label="Sign out" onClick={logout}>↪</button></div></div></aside>
  <div className="workspace"><header className="topbar"><div className="breadcrumb">Workspace <span>/</span> <b>{workspaceLabels[page]}</b>{draft&&<><span>/</span><span className="crumb-name">{draft.name||'Untitled chain'}</span></>}</div><span className="permission-badge"><i/>Superadmin access</span></header><main id="main-content" className="main-content">{error&&<div role="alert" className="banner error">{error}<button aria-label="Dismiss error" onClick={()=>setError('')}>×</button></div>}{notice&&<div role="status" className="banner success">{notice}<button aria-label="Dismiss notice" onClick={()=>setNotice('')}>×</button></div>}
  {page === 'chains' && !draft && <>
    <div className="page-heading">
      <div>
        <div className="eyebrow">THE CREATIVE WORKSPACE</div>
        <h1>Prompt chains<span className="heading-dot">.</span></h1>
        <p>Big ideas, broken down into brilliant little steps.</p>
      </div>
      <button className="primary" onClick={() => create()}>＋ New chain</button>
    </div>
    <ChainAssignments
      chains={chains}
      models={models}
      loading={loading}
      onRefresh={async () => { await Promise.all([loadChains(), loadModels()]); }}
      onEdit={open}
    />
    <div className="intro-strip">
      <div className="flow-mini"><span>01</span><i>→</i><span>02</span><i>→</i><span>✳</span></div>
      <div>
        <b>A good prompt is just the beginning.</b>
        <p>Connect prompts. Pass the output forward. Make something new.</p>
      </div>
      <button className="text-button" onClick={() => create(true)}>Try the caption chain ↗</button>
    </div>
    <div className="library-toolbar">
      <div className="section-label">YOUR CHAINS <span className="count-pill">{chains.length}</span></div>
      <label className="search">
        <span>⌕</span>
        <input aria-label="Search chains" placeholder="Search chains…" value={search} onChange={e => setSearch(e.target.value)} />
      </label>
    </div>
    {loading ? (
      <div className="empty"><span className="spinner"/>Loading your workspace…</div>
    ) : filtered.length ? (
      <ul className="chain-list" role="list" aria-label="Your chains">
        {filtered.map(chain => (
          <li key={chain.id}>
            <button type="button" className="chain-row" onClick={() => open(chain)}>
              <span className="chain-row-details">
                <span className="chain-row-name">{chain.name}</span>
                <ChainId id={chain.id} />
                {chain.description && <span className="chain-row-description">{chain.description}</span>}
              </span>
              <span className="chain-row-meta">
                <span>{chain.prompt_chain_steps.length} {chain.prompt_chain_steps.length === 1 ? 'step' : 'steps'}</span>
                <span>Edited <time dateTime={chain.updated_at}>{date(chain.updated_at)}</time></span>
              </span>
              <span className="chain-row-arrow" aria-hidden="true">↗</span>
            </button>
          </li>
        ))}
      </ul>
    ) : (
      <div className="empty">
        <span className="empty-icon">⌘</span>
        <h2>{search ? 'No matching chains' : 'A blank canvas. A thousand possibilities.'}</h2>
        <p>{search ? 'Try another title, ID, or description.' : 'Create your first chain or start with our image-to-caption example.'}</p>
        <button className="primary" onClick={() => create(!search)}>{search ? 'Create a chain' : 'Start with the example'} ↗</button>
      </div>
    )}
    <div className="workspace-footer">
      BUILT FOR THE SPACE BETWEEN IDEA AND OUTPUT.
      <span>Sequential by design. Creative by nature.</span>
    </div>
  </>}
  {page==='chains'&&draft&&<><button className="back-link" onClick={()=>navigate('chains')}>← All prompt chains</button><div className="page-heading editor-heading"><div><div className="eyebrow">{draft.id?'CHAIN WORKSPACE':'A NEW CREATIVE PROCESS'}</div><h1>{draft.name||'Untitled chain'}</h1><ChainId id={draft.id} /><p>{dirty?'You have unsaved changes.':`All changes saved · Revision ${draft.revision}`}</p></div><div className="actions">{draft.id&&<button className="secondary" disabled={dirty||running||saving} onClick={()=>generate(draft.id!)}>Test chain ▶</button>}{draft.id&&<button className="icon-button danger" aria-label="Delete chain" disabled={running||saving} onClick={()=>setDeleting(true)}>⌫</button>}<button className="primary" disabled={saving||!dirty} onClick={save}>{saving?'Saving…':'Save chain'} <span>↗</span></button></div></div><div className="tabs" role="tablist" aria-label="Chain workspace"><button role="tab" aria-selected={tab==='editor'} onClick={()=>setTab('editor')}>⌘ Chain editor<span>{draft.steps.length}</span></button><button role="tab" aria-selected={tab==='history'} disabled={!draft.id} onClick={()=>setTab('history')}>▧ Run history</button></div>{tab==='editor'?<div className="editor-grid"><div className="editor-main"><section className="panel chain-details"><div className="section-label">THE BIG PICTURE</div><label>Chain name<input value={draft.name} maxLength={100} onChange={e=>update({name:e.target.value})} placeholder="Give your chain a name"/></label><label>Description <span className="optional">optional</span><textarea rows={2} maxLength={1000} value={draft.description} onChange={e=>update({description:e.target.value})} placeholder="What does this chain make possible?"/></label></section><div className="steps-heading"><h2>The steps <span className="count-pill">{draft.steps.length}</span></h2><div className="model-refresh"><span>Drag to reorder, or use the arrows</span><button className="text-button" onClick={refreshModels} disabled={refreshingModels}>{refreshingModels?'Refreshing…':'↻ Refresh models'}</button></div></div><div className="step-list">{draft.steps.map((step,index)=><section key={step.id} className="step-card" onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();if(drag.current!==null)update({steps:moveStep(draft.steps,drag.current,index)});drag.current=null;}}><header><span className="step-number">{String(index+1).padStart(2,'0')}</span><b>STEP {index+1}</b><span className="step-kind">{step.output_type==='image'?'▧ Image output':'T Text output'}</span><div className="step-actions"><button className="icon-button grip" draggable onDragStart={()=>{drag.current=index;}} onDragEnd={()=>{drag.current=null;}} aria-label={`Drag step ${index+1} to reorder`}>⠿</button><button className="icon-button" aria-label={`Move step ${index+1} up`} disabled={index===0} onClick={()=>update({steps:moveStep(draft.steps,index,index-1)})}>↑</button><button className="icon-button" aria-label={`Move step ${index+1} down`} disabled={index===draft.steps.length-1} onClick={()=>update({steps:moveStep(draft.steps,index,index+1)})}>↓</button><button className="icon-button danger" aria-label={`Delete step ${index+1}`} disabled={draft.steps.length===1} onClick={()=>update({steps:draft.steps.filter((_,i)=>i!==index)})}>×</button></div></header><div className="step-body"><label>Step name<input value={step.title} maxLength={100} onChange={e=>updateStep(index,{title:e.target.value})} placeholder="What happens in this step?"/></label><label>Prompt<textarea className="prompt-textarea" rows={5} value={step.prompt} maxLength={12000} onChange={e=>updateStep(index,{prompt:e.target.value})} placeholder="Describe what the model should do…"/></label><div className="token-hint">Pass in <code>{'{{input}}'}</code>{index>0&&<> or <code>{'{{previous}}'}</code></>}<span>Output flows to the next step automatically.</span></div><label className="checkbox"><input type="checkbox" checked={step.enabled!==false} onChange={event=>updateStep(index,{enabled:event.target.checked})}/>Enable this step</label><ModelPicker step={step} index={index} models={models} onChange={values=>updateStep(index,values)}/><label className="checkbox"><input type="checkbox" checked={step.include_image} disabled={!step.include_image && selectedModel(step,models)?.capabilities.image_input!==true} onChange={e=>updateStep(index,{include_image:e.target.checked})}/>Include the original source image</label></div>{index<draft.steps.length-1&&<span className="step-connector" aria-hidden="true">↓</span>}</section>)}</div><button className="add-step" disabled={draft.steps.length>=20} onClick={()=>update({steps:[...draft.steps,newStep(models.find(model=>model.id===defaultModel))]})}>＋ Add a step<span>{draft.steps.length}/20</span></button></div><aside className="run-panel"><section className="panel"><div className="section-label"><span className="live-dot"/>THE TEST KITCHEN</div><h2>Give it a run.</h2><p className="panel-description">Run your saved prompts and view every response below. Starting text is optional. Current catalog models return text and captions.</p><GenerationForm key={draft.id ?? 'new-chain'} steps={draft.steps} models={models} chainId={draft.id} disabledReason={dirty?'Save your changes to run the chain.':undefined} busy={running} stepIndex={activeRun?.next_step??0} onGenerate={form=>{if(draft.id&&!dirty)return startGeneration(draft.id,form);}}/></section><div className="process-note"><span>↳</span><p><b>A record of every idea.</b>Your input, prompts, and step outputs are saved with each run. Open Run history to see them.</p></div>{activeRun&&activeRun.chain_id===draft.id&&<RunCard onChanged={runChanged} onDeleted={runDeleted} run={activeRun} busy={running} onResume={run=>execute(run,true)}/>}</aside></div>:<div className="history-content"><div className="history-toolbar"><p>Every run of this chain, with the prompts and outputs it used.</p><button className="secondary small" onClick={()=>loadHistory()} disabled={historyLoading}>↻ Refresh</button></div>{historyLoading&&!runs.length?<div className="empty"><span className="spinner"/>Loading runs…</div>:runs.length?runs.map(run=><RunCard onChanged={runChanged} onDeleted={runDeleted} key={run.id} run={run} busy={running} onResume={run=>execute(run,true)}/>):<div className="empty"><span className="empty-icon">▧</span><h2>No outputs yet.</h2><p>Run this chain to see your results here.</p><button className="secondary" onClick={()=>setTab('editor')}>Back to the editor →</button></div>}{hasMore&&<button className="secondary load-more" disabled={historyLoading} onClick={()=>loadHistory(true)}>{historyLoading?'Loading…':'Load more runs ↓'}</button>}</div>}</>}
  {page==='generate'&&<GenerateMedia onRunChanged={runChanged} onRunDeleted={runDeleted} chains={chains} models={models} loading={loading} selectedChainId={selectedChainId ?? chains[0]?.id ?? null} onSelect={selectGenerationChain} onEdit={open} onViewHistory={viewChainRuns} onGenerate={startGeneration} busy={running} run={activeRun} onResume={run=>execute(run,true)}/>}
  {page==='catalog'&&<ModelProviderCatalog chains={chains} onModelsChanged={loadModels}/>}
  {page==='responses'&&<AppResponseHistory/>}

  </main></div><dialog ref={deleteDialog} className="delete-dialog" aria-labelledby="delete-title" onCancel={()=>setDeleting(false)}><section className="modal"><span className="modal-icon">⌫</span><h2 id="delete-title">Delete this chain?</h2><p>“{draft?.name}” and its steps will be permanently deleted. Generated outputs and run history will stay in the library.</p><div className="actions"><button className="secondary" autoFocus disabled={deleteBusy} onClick={()=>setDeleting(false)}>Keep chain</button><button className="danger-button" disabled={deleteBusy} onClick={removeChain}>{deleteBusy?'Deleting…':'Delete chain'}</button></div></section></dialog></div>;
}
