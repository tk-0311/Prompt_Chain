'use client';
/* eslint-disable @next/next/no-img-element -- Private photos use signed URLs and local previews. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CAPTION_STYLE_LABELS, CAPTION_STYLE_ORDER } from '@/lib/caption-choices';
import { draftOptions } from '@/lib/caption-drafts';
import type { CaptionMediaItem } from '@/lib/caption-media';
import { imageFileError } from '@/lib/images';
import type { SavedImage } from '@/lib/storage/saved-images';
import SavedImagePicker from './saved-image-picker';

type Selection = { file: File; preview: string };
export default function DraftEditor({ item, onCancel, onSaved }: { item: CaptionMediaItem | null; onCancel: () => void; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), fileInput = useRef<HTMLInputElement>(null), pending = useRef(false);
  const [captions, setCaptions] = useState<string[]>(item?.captions ?? Array<string>(9).fill(''));
  const [style, setStyle] = useState(item?.style ?? 'mixed');
  const [prompt, setPrompt] = useState(item?.prompt ?? 'Manual caption draft.');
  const [model, setModel] = useState(item?.model ?? 'Manual');
  const [selection, setSelection] = useState<Selection | null>(null), [savedImage, setSavedImage] = useState<SavedImage | null>(null);
  const [picker, setPicker] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const preview = selection?.preview ?? savedImage?.previewUrl ?? item?.image_url;
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => () => { if (selection) URL.revokeObjectURL(selection.preview); }, [selection]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    let options;
    try { options = draftOptions(captions, style); }
    catch (cause) { setError((cause as Error).message); return; }
    if (!item && !selection && !savedImage) { setError('Upload a photo or choose a saved image.'); return; }
    pending.current = true; setBusy(true); setError('');
    const form = new FormData();
    form.set('captions', JSON.stringify(options.captions)); form.set('style', options.style);
    form.set('prompt', prompt); form.set('model', model);
    if (item) form.set('revision', String(item.revision));
    if (selection) form.set('image', selection.file); else if (savedImage) form.set('savedImageId', savedImage.id);
    try {
      const response = await fetch(`/api/drafts${item ? `/${item.id}` : ''}`, { method: item ? 'PUT' : 'POST', body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save the draft.');
      onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save the draft.'); }
    finally { pending.current = false; setBusy(false); }
  }

  return <dialog ref={dialog} className="draft-dialog" aria-labelledby="draft-editor-title" onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}>
    <form onSubmit={save} className="draft-editor" aria-busy={busy}>
      <header className="draft-editor-heading"><div><div className="eyebrow">CAPTION DRAFT</div><h2 id="draft-editor-title">{item ? 'Edit draft' : 'Create draft'}</h2></div><button type="button" className="icon-button" disabled={busy} onClick={onCancel} aria-label="Close draft editor">×</button></header>
      {item?.published_generation_id && <p className="draft-publication-note">This draft has a published caption. Changes here update the draft options and photo; its published caption stays as saved.</p>}
      <section className="draft-photo-editor" aria-label="Draft photo">
        {preview ? <img src={preview} alt="Photo for this draft" /> : <div className="caption-media-photo-unavailable">Choose a photo for this draft</div>}
        <div><label>Upload a photo<input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={event => {
          const file = event.target.files?.[0]; if (!file) return;
          const issue = imageFileError(file.size, file.type);
          if (issue) { setError(issue); event.target.value = ''; return; }
          setError(''); setSavedImage(null); setSelection({ file, preview: URL.createObjectURL(file) });
        }} /></label><p className="meta">JPEG, PNG, or WebP · up to 3 MB</p><div className="actions"><button type="button" className="secondary small" disabled={busy} aria-expanded={picker} onClick={() => setPicker(value => !value)}>{picker ? 'Hide saved images' : 'Choose a saved image'}</button>{(selection || savedImage) && <button type="button" className="text-button" disabled={busy} onClick={() => { setSelection(null); setSavedImage(null); if (fileInput.current) fileInput.current.value = ''; }}>{item ? 'Keep current photo' : 'Clear photo'}</button>}</div></div>
      </section>
      {picker && <SavedImagePicker disabled={busy} selectedId={savedImage?.id} onSelect={image => { setSavedImage(image); setSelection(null); setPicker(false); setError(''); if (fileInput.current) fileInput.current.value = ''; }} />}
      {!item && <label>Caption format<select disabled={busy} value={captions.length} onChange={event => {
        const count = Number(event.target.value); setCaptions(current => Array.from({ length: count }, (_, index) => current[index] ?? '')); setStyle(count === 9 ? 'mixed' : 'dry');
      }}><option value={9}>Nine captions · three per style</option><option value={3}>Three captions · one style</option></select></label>}
      {captions.length === 3 && <label>Humor style<select value={style} disabled={busy} onChange={event => setStyle(event.target.value)}>{CAPTION_STYLE_ORDER.map(value => <option key={value} value={value}>{CAPTION_STYLE_LABELS[value]}</option>)}</select></label>}
      <p className="meta">Each caption must be distinct and contain 1–280 characters.</p>
      <div className="draft-caption-groups">{(captions.length === 9 ? CAPTION_STYLE_ORDER : [style as typeof CAPTION_STYLE_ORDER[number]]).map((value, group) => <fieldset key={value} disabled={busy}><legend>{CAPTION_STYLE_LABELS[value]} captions</legend>{captions.slice(group * 3, group * 3 + 3).map((caption, index) => <label key={index}>{CAPTION_STYLE_LABELS[value]} caption {index + 1}<textarea value={caption} rows={3} maxLength={280} required onChange={event => { const text = event.target.value; setCaptions(current => current.map((option, position) => position === group * 3 + index ? text : option)); }} /></label>)}</fieldset>)}</div>
      <details className="draft-metadata"><summary>Draft description and model label</summary><label>Description<textarea value={prompt} onChange={event => setPrompt(event.target.value)} maxLength={3000} rows={3} required disabled={busy} /></label><label>Model label<input value={model} onChange={event => setModel(event.target.value)} maxLength={100} required disabled={busy} /></label></details>
      {!item && <p className="meta">Manual drafts save your photo and captions without running a model. The shared daily draft allowance applies.</p>}
      {error && <p role="alert" className="error">{error}</p>}
      <footer className="actions draft-editor-footer"><button type="button" className="secondary" disabled={busy} onClick={onCancel}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : item ? 'Save draft' : 'Create draft'}</button></footer>
    </form>
  </dialog>;
}
