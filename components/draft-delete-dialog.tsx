'use client';
import { useEffect, useRef, useState } from 'react';
import type { CaptionMediaItem } from '@/lib/caption-media';
export default function DraftDeleteDialog({ item, onCancel, onDeleted }: { item: CaptionMediaItem; onCancel: () => void; onDeleted: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), pending = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function remove() {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try {
      const response = await fetch(`/api/drafts/${item.id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: item.revision }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not delete the draft.');
      onDeleted();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not delete the draft.'); }
    finally { pending.current = false; setBusy(false); }
  }
  return <dialog ref={dialog} className="draft-dialog draft-delete-dialog" aria-labelledby="draft-delete-title" onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}><section className="draft-editor">
    <h2 id="draft-delete-title">Delete this draft?</h2><p>This removes its {item.captions.length} saved caption options and draft history links. Published captions and the shared photo stay available.</p><p className="meta">This deletion cannot be undone.</p>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button className="secondary" disabled={busy} onClick={onCancel}>Keep draft</button><button className="danger-button" disabled={busy} onClick={remove}>{busy ? 'Deleting…' : 'Delete draft'}</button></div>
  </section></dialog>;
}
