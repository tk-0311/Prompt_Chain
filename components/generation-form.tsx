'use client';

/* eslint-disable @next/next/no-img-element -- The selected file preview uses a temporary browser object URL. */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import SavedImagePicker from './saved-image-picker';
import type { SavedImage } from '@/lib/storage/saved-images';
import type { Step } from '@/lib/domain';
import type { CatalogModel } from '@/lib/models';
import { runInputProblem, runModelProblem } from '@/lib/run-input';

type Props = {
  steps: Step[];
  models: CatalogModel[];
  chainId: string | null;
  disabledReason?: string;
  progressLabel?: string;
  allowSaveOnly?: boolean;
  busy: boolean;
  stepIndex: number;
  onGenerate: (form: FormData) => void | Promise<void>;
};
type Selection = { file: File; preview: string };
const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];

export default function GenerationForm({ steps, models, chainId, disabledReason, progressLabel, allowSaveOnly, busy, stepIndex, onGenerate }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const [savedImage,setSavedImage]=useState<SavedImage|null>(null);
  const [showSaved,setShowSaved]=useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [fileError, setFileError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [pending, setPending] = useState(false);
  const active = steps.filter(step => step.enabled !== false);
  const needsImage = active.some(step => step.include_image);
  const locked = busy || pending;
  const inputProblem = runInputProblem(steps, !!selection || !!savedImage);
  const modelProblem = runModelProblem(steps, models);
  const reason = disabledReason || (!chainId ? 'Save this chain before generating.' : '') || fileError || modelProblem || inputProblem;

  useEffect(() => {
    const preview = selection?.preview;
    return () => { if (preview) URL.revokeObjectURL(preview); };
  }, [selection?.preview]);

  function clearFile() {
    if (locked) return;
    setSelection(null);
    setSavedImage(null);
    setFileError('');
    setSubmitError('');
    if (input.current) input.current.value = '';
  }

  function chooseFile(file: File | null) {
    if (locked) return;
    setSubmitError('');
    if (!file) { clearFile(); return; }
    if (!imageTypes.includes(file.type) || file.size === 0 || file.size > 3 * 1024 * 1024) {
      setSelection(null);
      setFileError('Choose a PNG, JPEG, or WebP image up to 3 MB. Empty files cannot be used.');
      if (input.current) input.current.value = '';
      return;
    }
    setFileError('');
    setSavedImage(null);
    setSelection({ file, preview: URL.createObjectURL(file) });
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || submitting.current || reason || !chainId) return;
    const form = new FormData(event.currentTarget);
    const submitter=(event.nativeEvent as SubmitEvent).submitter;
    if(allowSaveOnly&&submitter instanceof HTMLButtonElement&&submitter.name==='save_only')form.set('save_only','true');
    const text = form.get('input_text');
    if (typeof text !== 'string' || text.length > 10000) {
      setSubmitError('Keep the starting text within 10,000 characters.');
      return;
    }
    if (selection) form.set('image', selection.file);
    else if(savedImage) form.set('savedImageId',savedImage.id);
    submitting.current = true;
    setPending(true);
    setSubmitError('');
    try {
      await onGenerate(form);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Could not start generation. Try again.');
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return <form className="generation-form" onSubmit={generate} aria-busy={locked}>
    <label htmlFor={`${id}-text`}>Starting text <span className="optional">optional</span></label>
    <textarea id={`${id}-text`} name="input_text" rows={4} maxLength={10000} disabled={locked} aria-describedby={`${id}-text-help`} placeholder="Add a topic, context, or instructions for this run…" />
    <p className="generation-field-help" id={`${id}-text-help`}>Leave this empty when the saved prompts contain everything the chain needs. Up to 10,000 characters.</p>
    <div className="generation-source-label">Source image <span className="optional">{needsImage ? 'required' : 'not used by this chain'}</span></div>
    <label className={`upload-zone generation-upload-zone${selection ? ' has-image' : ''}${locked ? ' generation-upload-locked' : ''}`} htmlFor={`${id}-image`} onDragOver={event => event.preventDefault()} onDrop={event => {
      event.preventDefault();
      if (locked) return;
      if (event.dataTransfer.files.length > 1) {
        setFileError('Choose one source image for this run.');
        return;
      }
      chooseFile(event.dataTransfer.files[0] ?? null);
    }}>
      {selection || savedImage ? <><img src={selection?.preview ?? savedImage?.previewUrl} alt="Selected source image preview" /><span>{selection?.file.name ?? 'Saved image'}</span></> : <><span className="upload-icon" aria-hidden="true">↥</span><b>Drop an image or browse</b><span>PNG, JPEG, WebP · up to 3 MB</span></>}
      <input ref={input} id={`${id}-image`} type="file" accept="image/png,image/jpeg,image/webp" disabled={locked} aria-label="Source image" aria-describedby={`${id}-image-help`} onChange={event => chooseFile(event.target.files?.[0] ?? null)} />
    </label>
    {(selection || savedImage || fileError) && <button className="text-button generation-remove-image" type="button" disabled={locked} onClick={clearFile}>{selection || savedImage ? 'Remove source image ×' : 'Clear image error ×'}</button>}
    <button className="secondary small" type="button" disabled={locked} onClick={()=>setShowSaved(value=>!value)}>{showSaved?'Hide saved images':'Choose a saved image'}</button>
    {showSaved&&<SavedImagePicker selectedId={savedImage?.id} disabled={locked} onSelect={image=>{setSavedImage(image);setSelection(null);setFileError('');setSubmitError('');setShowSaved(false);if(input.current)input.current.value='';}}/>}
    <p className="generation-field-help" id={`${id}-image-help`}>{needsImage ? 'The enabled steps that request the original image will receive this file.' : 'No enabled step uses a source image. Leave this empty, or edit the chain to enable image input.'}</p>
    {fileError && <p className="error generation-form-error" role="alert">{fileError}</p>}
    {submitError && <p className="error generation-form-error" role="alert">{submitError}</p>}
    <button className="primary full generation-submit" type="submit" disabled={locked || !!reason} aria-describedby={`${id}-status`}>{locked ? <><span className="spinner" />{progressLabel ?? 'Generating'}{!progressLabel && busy && active.length ? ` step ${Math.min(Math.max(stepIndex, 0) + 1, active.length)} of ${active.length}` : ''}…</> : <>Generate media <span aria-hidden="true">▶</span></>}</button>
    <p className={`generation-form-status${reason && !locked ? ' generation-form-blocked' : ''}`} id={`${id}-status`} role="status">{locked ? 'Each completed response will appear in the results.' : reason || 'Ready to generate. Each step passes its result to the next.'}</p>
    {allowSaveOnly&&<button className="secondary full" type="submit" name="save_only" value="true" disabled={locked||!!reason}>Save run without starting</button>}
  </form>;
}
