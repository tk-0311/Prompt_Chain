'use client';

/* eslint-disable @next/next/no-img-element -- Caption photos use short-lived signed storage URLs. */
import { useEffect, useRef, useState } from 'react';
import type { CaptionMediaItem } from '@/lib/caption-media';
import { captionStyleAt,CAPTION_STYLE_LABELS } from '@/lib/caption-choices';
import SavedImagePicker from './saved-image-picker';
import DraftEditor from './draft-editor';
import DraftDeleteDialog from './draft-delete-dialog';
import DraftPublishDialog from './draft-publish-dialog';
import { CopyTextButton } from './run-card';

type Kind = CaptionMediaItem['kind'];
type Page = { items: CaptionMediaItem[]; hasMore: boolean };
type View = 'all' | Kind;
const sectionNames = { published: 'Published captions', drafts: 'Caption drafts' };
const date = (value: string) => new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

async function loadPage(kind: Kind, offset: number, signal: AbortSignal, chainId?: string): Promise<Page> {
  const params = new URLSearchParams({ kind, offset: String(offset) });
  if (chainId) params.set('chain', chainId);
  const response = await fetch(`/api/media?${params}`, { cache: 'no-store', signal });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Could not load caption media.');
  return body as Page;
}

function SourcePhoto({ item }: { item: CaptionMediaItem }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const unavailable = item.image_unavailable || !item.image_url || failedUrl === item.image_url;
  return <figure className="caption-media-photo">
    {unavailable ? <div className="caption-media-photo-unavailable"><span aria-hidden="true">▧</span><span>Source photo unavailable</span></div> : <a href={item.image_url ?? undefined} target="_blank" rel="noreferrer" aria-label="Open uploaded source photo">
      <img src={item.image_url ?? undefined} loading="lazy" decoding="async" alt={item.kind === 'drafts' ? 'Uploaded source photo for these caption options' : 'Uploaded source photo for this caption'} onError={() => setFailedUrl(item.image_url)} />
      <span className="caption-media-open">Open source photo ↗</span>
    </a>}
    <figcaption>Uploaded source photo</figcaption>
  </figure>;
}

function CaptionCard({ item, onEdit, onDelete, onPublish }: { item: CaptionMediaItem; onEdit: () => void; onDelete: () => void; onPublish: () => void }) {
  const draft = item.kind === 'drafts';
  const publishedDraft = draft && !!item.published_generation_id;
  return <article className="caption-media-card" aria-label={`${draft ? 'Caption draft' : 'Published caption'} saved ${date(item.created_at)}`}>
    <SourcePhoto item={item} />
    <div className="caption-media-card-body">
      <div className="caption-media-card-heading"><span className={`status ${!draft || publishedDraft ? 'completed' : ''}`}>{draft ? publishedDraft ? 'Published draft' : 'Draft' : 'Published'}</span><time dateTime={item.created_at}>{date(item.created_at)}</time></div>
      {(item.model.trim() || item.style.trim()) && <p className="caption-media-metadata">{item.model.trim() && <span>{item.model}</span>}{item.style.trim() && <span>{item.style}</span>}</p>}
      {draft && item.captions.length > 0 ? <div className="caption-media-options"><div className="section-label">CAPTION OPTIONS <span className="count-pill">{item.captions.length}</span></div><ol>{item.captions.map((caption, index) => <li key={index}>
        <div className="caption-media-option-heading"><span>{item.style==='mixed'?`${CAPTION_STYLE_LABELS[captionStyleAt(index)!]} ${index%3+1}`:`Option ${index+1}`}{item.selected_index === index && <span className="caption-media-selected">Selected</span>}</span>{caption && <CopyTextButton text={caption} label={`caption option ${index + 1}`} />}</div>
        <p>{caption || 'This caption option is empty.'}</p>
      </li>)}</ol></div> : item.caption ? <div className="caption-media-caption"><div className="caption-media-caption-heading"><span className="section-label">CAPTION</span><CopyTextButton text={item.caption} label="saved caption" /></div><p>{item.caption}</p></div> : <p className="caption-media-empty-caption">No caption text was saved.</p>}
      {publishedDraft && <p className="caption-media-published-note"><span className="status completed">Published</span><span>Linked published caption <code>{item.published_generation_id}</code></span></p>}
      {draft && <div className="actions caption-draft-actions">{!publishedDraft && <button className="primary small" disabled={!item.revision} onClick={onPublish}>Publish draft</button>}<button className="secondary small" disabled={!item.revision} onClick={onEdit}>Edit draft</button><button className="text-button danger-text" disabled={!item.revision} onClick={onDelete}>Delete draft</button></div>}
      {item.prompt.trim() && <details className="caption-media-prompt"><summary>Saved prompt or generation description</summary><pre>{item.prompt}</pre></details>}
    </div>
  </article>;
}

function MediaSection({ kind, hidden, chainId, libraryRevision, onPublished }: { kind: Kind; hidden: boolean; chainId?: string; libraryRevision: number; onPublished: () => void }) {
  const [publishing, setPublishing] = useState<CaptionMediaItem | null>(null);
  const [editor, setEditor] = useState<{ item: CaptionMediaItem | null } | null>(null);
  const [deleting, setDeleting] = useState<CaptionMediaItem | null>(null);
  const [message, setMessage] = useState('');
  const [publishedUrl, setPublishedUrl] = useState<string | null>(null);
  const [items, setItems] = useState<CaptionMediaItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const appendController = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    loadPage(kind, 0, controller.signal, chainId).then(page => {
      if (controller.signal.aborted) return;
      setError('');
      setItems(page.items);
      setHasMore(page.hasMore);
      setOffset(page.items.length);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load caption media.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => { controller.abort(); appendController.current?.abort(); };
  }, [kind, refreshVersion, chainId, libraryRevision]);

  useEffect(() => {
    const reload=()=>{setLoading(true);setError('');setRefreshVersion(value=>value+1);};
    window.addEventListener('focus',reload);
    return ()=>window.removeEventListener('focus',reload);
  },[]);

  function refresh() {
    setLoading(true);
    setError('');
    setRefreshVersion(value => value + 1);
  }

  async function more() {
    if (loading || !hasMore) return;
    const controller = new AbortController();
    appendController.current = controller;
    setLoading(true);
    setError('');
    try {
      const page = await loadPage(kind, offset, controller.signal, chainId);
      if (controller.signal.aborted) return;
      setItems(previous => [...previous, ...page.items.filter(item => !previous.some(saved => saved.id === item.id))]);
      setHasMore(page.hasMore);
      setOffset(value => value + page.items.length);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load more caption media.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return <section className="caption-media-section" hidden={hidden} aria-labelledby={`caption-media-${kind}-heading`} aria-busy={loading}>
    <header className="caption-media-section-heading"><div><h3 id={`caption-media-${kind}-heading`}>{sectionNames[kind]}</h3><p>{kind === 'published' ? 'Saved captions paired with their source photos.' : 'Unpublished caption options. Publishing removes the draft and its other options.'}{items.length > 0 && <span> {items.length} shown</span>}</p></div><div className="actions">{kind === 'drafts' && !chainId && <button type="button" className="primary small" onClick={() => { setMessage(''); setPublishedUrl(null); setEditor({ item: null }); }}>Create draft</button>}<button type="button" className="secondary small" disabled={loading} onClick={refresh} aria-label={`Refresh ${sectionNames[kind].toLowerCase()}`}>{loading && !items.length ? 'Loading…' : '↻ Refresh'}</button></div></header>
    {message && <p className="success" role="status">{message} {publishedUrl && <a className="text-button" href={publishedUrl} target="_blank" rel="noreferrer">View in HumorProject Personal ↗</a>}</p>}
    {error && <p className="error caption-media-list-error" role="alert">{error} {items.length ? 'Try loading more again, or refresh this section.' : 'Use Refresh to try again.'}</p>}
    {loading && !items.length ? <p className="awaiting" role="status"><span className="spinner" />Loading {sectionNames[kind].toLowerCase()}…</p> : items.length ? <div className="caption-media-grid">{items.map(item => <CaptionCard key={item.id} item={item} onEdit={() => { setMessage(''); setPublishedUrl(null); setEditor({ item }); }} onDelete={() => { setMessage(''); setPublishedUrl(null); setDeleting(item); }} onPublish={() => { setMessage(''); setPublishedUrl(null); setPublishing(item); }} />)}</div> : !error && <div className="caption-media-empty"><span aria-hidden="true">▧</span><h4>{kind === 'published' ? 'No published captions yet.' : 'No caption drafts yet.'}</h4><p>{kind === 'published' ? 'Published captions and their source photos will appear here.' : 'Saved caption options and their source photos will appear here.'}</p></div>}
    {editor && <DraftEditor item={editor.item} onCancel={() => setEditor(null)} onSaved={() => { setEditor(null); setMessage('Draft saved.'); refresh(); }} />}
    {publishing && <DraftPublishDialog item={publishing} onCancel={() => setPublishing(null)} onPublished={url => { setPublishing(null); setPublishedUrl(url); setMessage('Published to HumorProject Personal.'); onPublished(); }} />}
    {deleting && <DraftDeleteDialog item={deleting} onCancel={() => setDeleting(null)} onDeleted={() => { setDeleting(null); setMessage('Draft deleted.'); refresh(); }} />}
    {hasMore && <button type="button" className="secondary load-more" disabled={loading} onClick={more}>{loading ? 'Loading…' : `Load more ${sectionNames[kind].toLowerCase()} ↓`}</button>}
  </section>;
}

export default function CaptionMediaLibrary({ chainId }: { chainId?: string }) {
  const [libraryRevision, setLibraryRevision] = useState(0);
  const published = () => setLibraryRevision(value => value + 1);
  const [view, setView] = useState<View>('all');
  return <section className="caption-media-library" aria-labelledby="caption-media-library-heading">
    <header className="caption-media-library-heading"><div><h2 id="caption-media-library-heading">Caption media</h2><p>{chainId ? 'Drafts and published captions from the selected chain.' : 'Generated captions and options paired with uploaded source photos.'}</p></div>{!chainId && <div className="caption-media-filters" role="group" aria-label="Caption media category">{([{ value: 'all', label: 'All' }, { value: 'published', label: 'Published' }, { value: 'drafts', label: 'Drafts' }] as const).map(option => <button type="button" key={option.value} className={`secondary small${view === option.value ? ' active' : ''}`} aria-pressed={view === option.value} onClick={() => setView(option.value)}>{option.label}</button>)}</div>}</header>
    {!chainId && <details className="saved-source-library"><summary>View all saved source photos</summary><SavedImagePicker onSelect={image=>window.open(image.previewUrl,'_blank','noopener,noreferrer')}/></details>}
    <MediaSection libraryRevision={libraryRevision} onPublished={published} chainId={chainId} kind="published" hidden={!chainId && view !== 'all' && view !== 'published'} />
    <MediaSection key={chainId ?? 'all'} kind="drafts" libraryRevision={libraryRevision} onPublished={published} chainId={chainId} hidden={!chainId && view !== 'all' && view !== 'drafts'} />
  </section>;
}
