import { CAPTION_STYLE_ORDER } from './caption-choices';

export function draftOptions(value: unknown, style: unknown): { captions: string[]; style: string } {
  if (!Array.isArray(value) || ![3, 9].includes(value.length)) throw new Error('Use three or nine caption options.');
  const captions = value.map(option => {
    if (typeof option !== 'string' || !option.trim() || Array.from(option.trim()).length > 280) throw new Error('Each caption must contain 1–280 characters.');
    return option.trim();
  });
  if (new Set(captions.map(option => option.toLowerCase())).size !== captions.length) throw new Error('Caption options must be distinct.');
  if (typeof style !== 'string' || (captions.length === 9 ? style !== 'mixed' : !CAPTION_STYLE_ORDER.includes(style as typeof CAPTION_STYLE_ORDER[number]))) throw new Error('Use mixed style for nine captions, or one humor style for three captions.');
  return { captions, style };
}

export function draftRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 2147483647) throw new Error('Reload this draft before saving or deleting it.');
  return value;
}

export function parseDraftForm(form: FormData, editing: boolean) {
  for (const field of form.keys()) {
    if (!['captions', 'style', 'prompt', 'model', 'image', 'savedImageId', ...(editing ? ['revision'] : [])].includes(field) || form.getAll(field).length !== 1) throw new Error('Invalid draft fields.');
  }
  let options: unknown;
  try { options = JSON.parse(String(form.get('captions'))); }
  catch { throw new Error('Enter valid caption options.'); }
  const result = draftOptions(options, form.get('style'));
  const prompt = form.get('prompt'), model = form.get('model');
  if (typeof prompt !== 'string' || !prompt.trim() || Array.from(prompt.trim()).length > 3000) throw new Error('Keep the draft description between 1 and 3,000 characters.');
  if (typeof model !== 'string' || !model.trim() || Array.from(model.trim()).length > 100) throw new Error('Keep the model label between 1 and 100 characters.');
  const revisionText = form.get('revision');
  const revision = editing ? draftRevision(typeof revisionText === 'string' && /^[1-9][0-9]*$/.test(revisionText) ? Number(revisionText) : null) : undefined;
  return { ...result, prompt: prompt.trim(), model: model.trim(), revision };
}

export function draftError(code?: string): { status: number; message: string } {
  if (code === '40001') return { status: 409, message: 'This draft changed in another app. Cancel and reopen it to load the latest version.' };
  if (code === '23505') return { status: 409, message: 'These caption options already exist for this photo. Open the existing draft or change the captions.' };
  if (code === 'P0002') return { status: 404, message: 'This draft is no longer available.' };
  if (code === '42501') return { status: 403, message: 'Superadmin access is required to manage drafts.' };
  if (code === 'P0001') return { status: 429, message: 'Your daily draft allowance has been reached.' };
  return { status: 400, message: 'Could not save this draft. Check its photo, caption options and description.' };
}
