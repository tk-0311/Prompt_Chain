import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftOptions, draftRevision, parseDraftForm, draftError } from '../lib/caption-drafts';
const options = Array.from({ length: 9 }, (_, index) => `Caption ${index + 1}`);
function form(captions: unknown = options, style = 'mixed') {
  const value = new FormData(); value.set('captions', JSON.stringify(captions)); value.set('style', style);
  value.set('prompt', ' A photo description. '); value.set('model', ' Manual '); return value;
}
test('draft validation retains three-per-style ordering and trims captions and metadata', () => {
  const value = form(options.map(caption => ` ${caption} `));
  assert.deepEqual(parseDraftForm(value, false), { captions: options, style: 'mixed', prompt: 'A photo description.', model: 'Manual', revision: undefined });
  assert.deepEqual(draftOptions(options.slice(0, 3), 'dry'), { captions: options.slice(0, 3), style: 'dry' });
});
test('draft options reject missing, duplicate, oversized and incompatible caption formats', () => {
  for (const captions of [null, [], ['One'], ['One', 'one', 'Three'], ['', 'Two', 'Three'], ['a'.repeat(281), 'Two', 'Three'], [null, 'Two', 'Three']]) assert.throws(() => draftOptions(captions, 'dry'));
  assert.throws(() => draftOptions(options, 'dry')); assert.throws(() => draftOptions(options.slice(0, 3), 'mixed'));
  assert.equal(draftOptions(['😸'.repeat(280), 'Two', 'Three'], 'dry').captions[0].length, 560, 'count Unicode characters consistently with Postgres');
});
test('edits require an exact positive revision, and creation cannot supply one', () => {
  const value = form(); assert.throws(() => parseDraftForm(value, true));
  value.set('revision', '2'); assert.equal(parseDraftForm(value, true).revision, 2);
  assert.throws(() => parseDraftForm(value, false));
  for (const revision of [null, '1', 0, -1, 1.1, NaN, Infinity, 2147483648]) assert.throws(() => draftRevision(revision));
  for (const revision of ['', ' 1', '01', '1e1', '1.0', '0x10']) { value.set('revision', revision); assert.throws(() => parseDraftForm(value, true)); }
});
test('forms reject repeated fields, ownership fields and blank metadata', () => {
  const repeated = form(); repeated.append('style', 'dry'); assert.throws(() => parseDraftForm(repeated, false));
  const reassigned = form(); reassigned.set('user_id', crypto.randomUUID()); assert.throws(() => parseDraftForm(reassigned, false));
  for (const field of ['prompt', 'model']) { const value = form(); value.set(field, ' '); assert.throws(() => parseDraftForm(value, false)); }
  const badJson = form(); badJson.set('captions', '{'); assert.throws(() => parseDraftForm(badJson, false));
});
test('draft errors expose actionable messages without raw database details', () => {
  assert.equal(draftError('40001').status, 409); assert.equal(draftError('23505').status, 409);
  assert.equal(draftError('42501').status, 403); assert.equal(draftError('P0002').status, 404);
  assert.equal(draftError('P0001').status, 429); assert.equal(draftError('unknown').status, 400);
});
