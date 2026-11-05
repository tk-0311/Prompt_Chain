import { uuidPattern } from './domain';

export type CaptionMediaKind = 'published' | 'drafts';
export type CaptionMediaItem = {
  id: string;
  kind: CaptionMediaKind;
  prompt: string;
  model: string;
  style: string;
  created_at: string;
  caption: string | null;
  captions: string[];
  published_generation_id: string | null;
  selected_index: number | null;
  revision: number | null;
  image_url: string | null;
  image_unavailable: boolean;
};
export type CaptionMediaRecord = {
  id: string;
  style: string;
  created_at: string;
  image_path: string | null;
  prompt?: string | null;
  model?: string | null;
  caption?: string | null;
  captions?: string[] | null;
  published_generation_id?: string | null;
  selected_index?: number | null;
  edit_revision?: number;
};
export const CAPTION_MEDIA_PAGE_SIZE = 12;

export function parseCaptionMediaQuery(params: URLSearchParams): { kind: CaptionMediaKind; offset: number; chain?: string } {
  for (const field of params.keys()) {
    if (!['kind', 'offset', 'chain'].includes(field) || params.getAll(field).length !== 1) throw new Error('Invalid caption media filters.');
  }
  const kind = params.get('kind') ?? 'published';
  if (kind !== 'published' && kind !== 'drafts') throw new Error('Choose published captions or caption drafts.');
  const offsetText = params.get('offset') ?? '0';
  const offset = Number(offsetText);
  if (!/^(0|[1-9][0-9]*)$/.test(offsetText) || !Number.isSafeInteger(offset) || offset > 100000) throw new Error('Invalid caption media page.');
  const chain = params.get('chain');
  if (chain !== null && (kind !== 'drafts' || !uuidPattern.test(chain))) throw new Error('Invalid caption media chain filters.');
  return { kind, offset, ...(chain ? { chain } : {}) };
}

export async function signCaptionMediaItem(kind: CaptionMediaKind, row: CaptionMediaRecord, signPath: (path: string) => Promise<string>): Promise<CaptionMediaItem> {
  let imageUrl: string | null = null;
  if (row.image_path) {
    try { imageUrl = await signPath(row.image_path) || null; }
    catch { /* Captions remain readable when an individual source image is missing. */ }
  }
  // Explicit fields prevent storage paths, ownership and raw signing errors from
  // entering the response. Published prompt/model columns are intentionally private.
  return {
    id: row.id,
    kind,
    prompt: kind === 'drafts' ? row.prompt ?? '' : '',
    model: kind === 'drafts' ? row.model ?? '' : '',
    style: row.style,
    created_at: row.created_at,
    caption: kind === 'published' ? row.caption ?? null : null,
    captions: kind === 'drafts' ? [...(row.captions ?? [])] : [],
    published_generation_id: kind === 'drafts' ? row.published_generation_id ?? null : null,
    selected_index: kind === 'drafts' ? row.selected_index ?? null : null,
    revision: kind === 'drafts' ? row.edit_revision ?? null : null,
    image_url: imageUrl,
    image_unavailable: imageUrl === null,
  };
}
