'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Run } from '@/lib/domain';
export default function RunManagementDialog({run,deleting,onClose,onChanged,onDeleted}:{run:Run;deleting:boolean;onClose:()=>void;onChanged:(run:Run)=>void;onDeleted:(id:string)=>void}){
  const dialog=useRef<HTMLDialogElement>(null),pending=useRef(false);
  const [name,setName]=useState(run.display_name??run.chain_name),[input,setInput]=useState(run.input_text),[notes,setNotes]=useState(run.notes??'');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const canChangeInput=run.status==='queued'&&run.next_step===0&&!run.prompt_chain_run_steps.length;
  useEffect(()=>{dialog.current?.showModal();},[]);
  async function save(event:FormEvent){
    event.preventDefault();if(pending.current)return;pending.current=true;setBusy(true);setError('');
    try{
      const response=await fetch(`/api/runs/${run.id}`,{method:deleting?'DELETE':'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(deleting?{revision:run.edit_revision}:{revision:run.edit_revision,name,input,notes})});
      const body=await response.json();if(!response.ok)throw new Error(body.error||'Could not change this run.');
      if(deleting)onDeleted(run.id);else onChanged(body.run);
      onClose();
    }catch(error){setError(error instanceof Error?error.message:'Could not change this run.');}
    finally{pending.current=false;setBusy(false);}
  }
  return <dialog ref={dialog} className={`draft-dialog${deleting?' draft-delete-dialog':''}`} aria-labelledby="run-management-heading" onCancel={event=>{event.preventDefault();if(!busy)onClose();}}><form className="draft-editor" onSubmit={save} aria-busy={busy}>
    <h2 id="run-management-heading">{deleting?'Delete general chain run?':'Edit general chain run'}</h2>
    {deleting?<p>This permanently removes this run and its saved step responses. Shared photos and published captions stay available.</p>:<>
      <label>Run name<input required maxLength={100} value={name} disabled={busy} onChange={event=>setName(event.target.value)}/></label>
      <label>Starting input<textarea rows={4} maxLength={10000} value={input} disabled={busy||!canChangeInput} onChange={event=>setInput(event.target.value)}/></label>
      {!canChangeInput&&<p className="meta">This run has started. Create a new run to use different starting input; its recorded prompts and AI responses stay intact.</p>}
      <label>Notes<textarea rows={4} maxLength={5000} value={notes} disabled={busy} onChange={event=>setNotes(event.target.value)}/></label>
    </>}
    {error&&<p className="error" role="alert">{error}</p>}
    <div className="actions draft-editor-footer"><button type="button" className="secondary" disabled={busy} onClick={onClose}>Cancel</button><button className={deleting?'danger-button':'primary'} disabled={busy}>{busy?'Saving…':deleting?'Delete run':'Save run'}</button></div>
  </form></dialog>;
}
