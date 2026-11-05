import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDraftPublication } from '../lib/draft-publication';
const selection = { draftId: '11111111-1111-4111-8111-111111111111', index: 0, revision: 1 };
test('draft publication accepts explicit zero-based selections and a positive revision', () => {
  assert.deepEqual(parseDraftPublication(selection), selection);
  assert.equal(parseDraftPublication({ ...selection, index: 8, revision: 2 }).index, 8);
});
test('draft publication rejects coerced indexes, missing revisions and ownership overrides', () => {
  for (const value of [null, [], {}, { ...selection, draftId: 'bad' }, { ...selection, user_id: crypto.randomUUID() }, { draftId: selection.draftId, index: 0 }]) assert.throws(() => parseDraftPublication(value));
  for (const index of [null, '0', -1, 9, 1.5, NaN]) assert.throws(() => parseDraftPublication({ ...selection, index }));
  for (const revision of [null, '1', 0, -1, 1.5, Infinity]) assert.throws(() => parseDraftPublication({ ...selection, revision }));
});
