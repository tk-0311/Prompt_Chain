import { createHash } from 'node:crypto';
import { imageMime } from './gemini';
import { UUID } from './chain-contract';
export function captionRequest(body: Record<string, unknown>) {
  if (Object.keys(body).some(key => !['version', 'surface', 'chain_id', 'revision', 'style', 'image', 'image_hash', 'cached_image_description', 'source_context'].includes(key)) || body.version !== 1 || !['admin_panel', 'humor_project'].includes(String(body.surface)) || !['all', 'dry', 'wholesome', 'absurd'].includes(String(body.style)) || typeof body.chain_id !== 'string' || !UUID.test(body.chain_id) || !Number.isInteger(body.revision) || Number(body.revision) < 1 || typeof body.image_hash !== 'string' || !/^[a-f0-9]{64}$/.test(body.image_hash)) throw new Error('Use a saved caption chain and a supported humor style.');
  const sourceContext = body.source_context;
  if (sourceContext !== undefined && (typeof sourceContext !== 'string' || !sourceContext.trim() || sourceContext.length > 10000)) throw new Error('Keep source context between 1 and 10,000 characters.');
  const cachedImageDescription = body.cached_image_description;
  if (cachedImageDescription !== undefined && (typeof cachedImageDescription !== 'string' || !cachedImageDescription.trim() || cachedImageDescription.length > 10000)) {
    throw new Error('The saved image description is invalid.');
  }
  const image = body.image as { mime_type?: unknown; base64?: unknown } | undefined;
  if (Boolean(image) === Boolean(cachedImageDescription)) throw new Error('Provide either an image or its saved description.');
  if (!image) return {
    surface: body.surface as 'admin_panel' | 'humor_project', style: body.style as 'all' | 'dry' | 'wholesome' | 'absurd',
    chain_id: body.chain_id, revision: Number(body.revision), imageHash: body.image_hash, image: undefined,
    cachedImageDescription: (cachedImageDescription as string).trim(), sourceContext: sourceContext?.trim(),
  };
  if (typeof image !== 'object' || Array.isArray(image) || Object.keys(image).some(key => !['mime_type', 'base64'].includes(key))) throw new Error('Upload a PNG, JPEG, or WebP image under 3 MB.');
  if (typeof image.base64 !== 'string' || image.base64.length > 4 * 1024 * 1024 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image.base64)) throw new Error('Upload a PNG, JPEG, or WebP image under 3 MB.');
  const bytes = Buffer.from(image.base64, 'base64'); const mime = imageMime(bytes);
  if (!bytes.length || bytes.length > 3 * 1024 * 1024 || !mime || image.mime_type !== mime || createHash('sha256').update(bytes).digest('hex') !== body.image_hash) throw new Error('Upload a PNG, JPEG, or WebP image under 3 MB.');
  return { surface: body.surface as 'admin_panel' | 'humor_project', style: body.style as 'all' | 'dry' | 'wholesome' | 'absurd', chain_id: body.chain_id, revision: Number(body.revision), imageHash: body.image_hash, image: { mimeType: mime, base64: bytes.toString('base64') }, cachedImageDescription: undefined, sourceContext: sourceContext?.trim() };
}
