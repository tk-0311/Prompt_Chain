import { imageMime } from './gemini';
import { UUID } from './chain-contract';
export function captionRequest(body: Record<string, unknown>) {
  if (Object.keys(body).some(key => !['version', 'surface', 'chain_id', 'revision', 'style', 'image'].includes(key)) || body.version !== 1 || !['admin_panel', 'humor_project'].includes(String(body.surface)) || !['all', 'dry', 'wholesome', 'absurd'].includes(String(body.style)) || typeof body.chain_id !== 'string' || !UUID.test(body.chain_id) || !Number.isInteger(body.revision) || Number(body.revision) < 1) throw new Error('Use a saved caption chain and a supported humor style.');
  const image = body.image as { mime_type?: unknown; base64?: unknown } | undefined;
  if (!image || typeof image.base64 !== 'string' || image.base64.length > 4 * 1024 * 1024 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image.base64)) throw new Error('Upload a PNG, JPEG, or WebP image under 3 MB.');
  const bytes = Buffer.from(image.base64, 'base64'); const mime = imageMime(bytes);
  if (!bytes.length || bytes.length > 3 * 1024 * 1024 || !mime || image.mime_type !== mime) throw new Error('Upload a PNG, JPEG, or WebP image under 3 MB.');
  return { surface: body.surface as 'admin_panel' | 'humor_project', style: body.style as 'all' | 'dry' | 'wholesome' | 'absurd', chain_id: body.chain_id, revision: Number(body.revision), image: { mimeType: mime, base64: bytes.toString('base64') } };
}
