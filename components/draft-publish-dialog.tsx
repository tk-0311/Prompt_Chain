'use client';
/* eslint-disable @next/next/no-img-element -- The source photo is a signed storage URL. */
import { useEffect, useRef, useState } from 'react';
import type { CaptionMediaItem } from '@/lib/caption-media';
import { CAPTION_STYLE_LABELS, CAPTION_STYLE_ORDER, type CaptionStyle } from '@/lib/caption-choices';

export default function DraftPublishDialog({ item, onCancel, onPublished }: { item: CaptionMediaItem; onCancel: () => void; onPublished: (url: string | null) => void }) {
  const dialog = useRef<HTMLDialogElement>(null), pending = useRef(false);
  const [selected, setSelected] = useState<number | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function publish() {
    if (selected === null || pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try {
      const response = await fetch('/api/media/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draftId: item.id, index: selected, revision: item.revision }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not publish this caption.');
      onPublished(typeof result.url === 'string' ? result.url : null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not publish this caption.'); }
    finally { pending.current = false; setBusy(false); }
  }
  const groups = item.style === 'mixed' ? CAPTION_STYLE_ORDER : [item.style as CaptionStyle];
  return <dialog ref={dialog} className="draft-dialog" aria-labelledby="draft-publish-title" onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}><section className="draft-editor">
    <header className="draft-editor-heading"><h2 id="draft-publish-title">Publish to HumorProject Personal</h2><button className="icon-button" disabled={busy} onClick={onCancel} aria-label="Close publish dialog">×</button></header>
    <p>Choose one caption to publish with this photo on HumorProject Personal. The published post keeps the draft’s original creator.</p>
    {item.image_url ? <img className="draft-publish-photo" src={item.image_url} alt="Photo that will be published with your selected caption" /> : <p className="meta">Photo preview unavailable. Publication requires an available saved photo.</p>}
    <div className="draft-caption-groups">{groups.map((style, group) => <fieldset key={style} disabled={busy}><legend>{CAPTION_STYLE_LABELS[style]} captions</legend>{item.captions.slice(group * 3, group * 3 + 3).map((caption, index) => {
      const position = group * 3 + index;
      return <label key={position} className={`draft-publish-option${selected === position ? ' selected' : ''}`}><input type="radio" name="draft-caption" value={position} checked={selected === position} onChange={() => setSelected(position)} /><span>{caption}</span></label>;
    })}</fieldset>)}</div>
    {selected !== null && <div className="draft-publication-note" role="status"><strong>Selected caption</strong><p>{item.captions[selected]}</p></div>}
    {error && <p className="error" role="alert">{error}</p>}
    <footer className="actions draft-editor-footer"><button className="secondary" disabled={busy} onClick={onCancel}>Cancel</button><button className="primary" disabled={busy || selected === null} onClick={publish}>{busy ? 'Publishing…' : 'Publish to HumorProject Personal'}</button></footer>
  </section></dialog>;
}
