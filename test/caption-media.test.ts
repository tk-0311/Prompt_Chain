import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCaptionMediaQuery, signCaptionMediaItem, type CaptionMediaRecord } from '../lib/caption-media';

const parse = (query: string) => parseCaptionMediaQuery(new URLSearchParams(query));
const record = (extra: Partial<CaptionMediaRecord> = {}): CaptionMediaRecord => ({
  id: '11111111-1111-4111-8111-111111111111', style: 'dry', created_at: '2026-11-05T01:00:00Z',
  image_path: 'private-owner/private-source.png', caption: 'Management has approved another nap.', ...extra,
});

test('caption media defaults to published captions and supports separate draft pagination', () => {
  assert.deepEqual(parse(''), { kind: 'published', offset: 0 });
  assert.deepEqual(parse('kind=drafts&offset=12'), { kind: 'drafts', offset: 12 });
  assert.deepEqual(parse('kind=published&offset=100000'), { kind: 'published', offset: 100000 });
});

test('caption media rejects coerced, rounded and unbounded offsets', () => {
  for (const offset of ['', ' ', '-1', '+12', '012', '1.0', '1e2', '0x10', 'Infinity', 'NaN', '100001', '9007199254740993']) {
    assert.throws(() => parse(new URLSearchParams({ offset }).toString()), /page/i, `must reject ${JSON.stringify(offset)}`);
  }
});

test('only supported kinds and unambiguous known filters can change media scope', () => {
  for (const kind of ['', 'all', 'draft', 'Published', 'published ', 'unknown']) {
    assert.throws(() => parse(new URLSearchParams({ kind }).toString()), /published captions or caption drafts/i);
  }
  for (const query of ['kind=published&kind=drafts', 'offset=0&offset=12', 'surface=admin_panel', 'owner_id=someone']) {
    assert.throws(() => parse(query), /filters/i);
  }
});

test('chain filtering supports drafts and published media with a valid chain', () => {
  const chain='11111111-1111-4111-8111-111111111111';
  assert.deepEqual(parse(`kind=drafts&chain=${chain}`), {kind:'drafts',offset:0,chain});
  assert.deepEqual(parse(`chain=${chain}`),{kind:'published',offset:0,chain});
  for(const query of [ 'kind=drafts&chain=invalid', `kind=drafts&chain=${chain}&chain=${chain}`]) assert.throws(()=>parse(query), /filters/i);
});

test('published items preserve captions without disclosing paths, ownership or private prompt/model fields', async () => {
  const row = { ...record(), prompt: 'private-prompt', model: 'private-model', user_id: 'private-owner', situation: 'private-situation' };
  const item = await signCaptionMediaItem('published', row, async path => {
    assert.equal(path, row.image_path);
    return 'https://media.example/signed-photo';
  });
  assert.deepEqual(item, {
    id: row.id, kind: 'published', prompt: '', model: '', style: row.style, created_at: row.created_at,
    caption: row.caption, captions: [], published_generation_id: null, selected_index: null, revision: null,
    image_url: 'https://media.example/signed-photo', image_unavailable: false,
  });
  assert.doesNotMatch(JSON.stringify(item), /private-|image_path|user_id|situation/);
});

test('draft items retain every candidate and the selected zero index without mutating the saved record', async () => {
  const row = record({ prompt: 'Caption this sleepy cat.', model: 'gemini-3.6-flash', captions: ['Nap committee chair.', 'Meeting adjourned until dinner.'], published_generation_id: '22222222-2222-4222-8222-222222222222', selected_index: 0 });
  const saved = structuredClone(row);
  const item = await signCaptionMediaItem('drafts', row, async () => 'https://media.example/draft-photo');
  assert.equal(item.caption, null);
  assert.equal(item.prompt, row.prompt);
  assert.equal(item.model, row.model);
  assert.deepEqual(item.captions, row.captions);
  assert.notEqual(item.captions, row.captions);
  assert.equal(item.published_generation_id, row.published_generation_id);
  assert.equal(item.selected_index, 0);
  assert.deepEqual(row, saved);
  assert.equal('image_path' in item, false);
});

test('an image signing failure is isolated and never hides captions or exposes the raw error', async () => {
  const items = await Promise.all([record(), record({ id: '33333333-3333-4333-8333-333333333333', image_path: 'available.png', caption: 'The keyboard manager.' })].map(row => signCaptionMediaItem('published', row, async path => {
    if (path.startsWith('private-owner')) throw new Error('Secret signing failure for private-owner/private-source.png with private-key');
    return 'https://media.example/available';
  })));
  assert.equal(items[0].caption, 'Management has approved another nap.');
  assert.equal(items[0].image_url, null);
  assert.equal(items[0].image_unavailable, true);
  assert.equal(items[1].caption, 'The keyboard manager.');
  assert.equal(items[1].image_url, 'https://media.example/available');
  assert.equal(items[1].image_unavailable, false);
  assert.doesNotMatch(JSON.stringify(items), /private-owner|private-source|private-key|Secret signing failure/);
});

test('missing paths and empty signed URLs preserve draft text with an unavailable-image flag', async () => {
  const row = record({ image_path: null, prompt: 'A funny prompt.', model: 'model-name', captions: ['Still readable.'], selected_index: null, published_generation_id: null });
  let signingCalls = 0;
  const item = await signCaptionMediaItem('drafts', row, async () => { signingCalls++; return 'https://media.example/unexpected'; });
  assert.deepEqual(item.captions, ['Still readable.']);
  assert.equal(item.prompt, 'A funny prompt.');
  assert.equal(item.image_url, null);
  assert.equal(item.image_unavailable, true);
  assert.equal(item.published_generation_id, null);
  assert.equal(item.selected_index, null);
  assert.equal(signingCalls, 0, 'a missing stored path must not trigger a storage request');
  const empty = await signCaptionMediaItem('published', record(), async () => '');
  assert.equal(empty.image_url, null);
  assert.equal(empty.image_unavailable, true);
});
