import { uuidPattern } from './domain';
import { draftRevision } from './caption-drafts';

export function parseDraftPublication(value: unknown): { draftId: string; index: number; revision: number } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Choose one of the saved captions.');
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some(key => !['draftId', 'index', 'revision'].includes(key))
    || typeof body.draftId !== 'string' || !uuidPattern.test(body.draftId)
    || typeof body.index !== 'number' || !Number.isInteger(body.index) || body.index < 0 || body.index > 8) throw new Error('Choose one of the saved captions.');
  return { draftId: body.draftId, index: body.index, revision: draftRevision(body.revision) };
}
