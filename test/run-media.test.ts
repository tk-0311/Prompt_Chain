import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Run } from '../lib/domain';
import { signRunMedia } from '../lib/run-media';

const fixture = (): Run => ({
  id: crypto.randomUUID(), chain_id: crypto.randomUUID(), chain_name: 'Image to captions',
  chain_revision: 2, steps: [], input_text: 'A cat at work', status: 'completed', next_step: 2,
  error: null, created_at: '2026-11-04T12:00:00Z',
  input_media: [{ path: 'source.png', mime_type: 'image/png', url: 'expired-source-url' }],
  prompt_chain_run_steps: [
    { position: 1, title: 'Captions', model: 'text-model', text: 'The keyboard manager.', media: [], duration_ms: 30 },
    { position: 0, title: 'Picture', model: 'image-model', text: 'A cat at a keyboard.',
      media: [{ path: 'result.png', mime_type: 'image/png' }], duration_ms: 20 },
  ],
});

test('a missing source image preserves every response and signs available output images', async () => {
  const run = fixture();
  const saved = structuredClone(run);
  const signed = await signRunMedia(run, async path => {
    if (path === 'source.png') throw new Error('Object not found');
    return `https://media.example/${path}`;
  });
  assert.deepEqual(signed.input_media[0], { path: 'source.png', mime_type: 'image/png', unavailable: true });
  assert.deepEqual(signed.prompt_chain_run_steps.map(step => step.text), ['A cat at a keyboard.', 'The keyboard manager.']);
  assert.equal(signed.prompt_chain_run_steps[0].media[0].url, 'https://media.example/result.png');
  assert.equal(signed.input_text, saved.input_text);
  assert.equal(signed.status, 'completed');
  assert.deepEqual(run, saved, 'signing must not mutate saved run snapshots');
});

test('a missing output image does not hide its text response or a valid source', async () => {
  const signed = await signRunMedia(fixture(), async path => {
    if (path === 'result.png') throw new Error('Storage unavailable');
    return 'https://media.example/source.png';
  });
  assert.equal(signed.input_media[0].url, 'https://media.example/source.png');
  assert.equal(signed.prompt_chain_run_steps[0].text, 'A cat at a keyboard.');
  assert.deepEqual(signed.prompt_chain_run_steps[0].media[0], { path: 'result.png', mime_type: 'image/png', unavailable: true });
});

test('all signing failures leave the history page and textual outputs readable', async () => {
  const runs = [fixture(), fixture()];
  const signed = await Promise.all(runs.map(run => signRunMedia(run, async () => { throw new Error('Storage unavailable'); })));
  assert.equal(signed.length, 2);
  for (const run of signed) {
    assert.equal(run.prompt_chain_run_steps.length, 2);
    assert.equal(run.prompt_chain_run_steps[1].text, 'The keyboard manager.');
    assert.equal(run.input_media[0].unavailable, true);
    assert.equal(run.prompt_chain_run_steps[0].media[0].unavailable, true);
    assert.equal('url' in run.input_media[0], false);
  }
});

test('media signing can recover on refresh without keeping stale failure flags or URLs', async () => {
  const run = fixture();
  run.input_media[0].unavailable = true;
  const signed = await signRunMedia(run, async path => `https://fresh.example/${path}`);
  assert.equal(signed.input_media[0].url, 'https://fresh.example/source.png');
  assert.equal('unavailable' in signed.input_media[0], false);
});

test('an empty signed URL is treated as unavailable, and text-only runs need no storage calls', async () => {
  const signed = await signRunMedia(fixture(), async () => '');
  assert.equal(signed.input_media[0].unavailable, true);
  const textOnly = fixture();
  textOnly.input_media = [];
  textOnly.prompt_chain_run_steps.forEach(step => { step.media = []; });
  let calls = 0;
  const result = await signRunMedia(textOnly, async () => { calls++; return ''; });
  assert.equal(calls, 0);
  assert.equal(result.prompt_chain_run_steps[1].text, 'The keyboard manager.');
});

 test('shared caption images and older Studio files are signed from their recorded buckets', async () => {
  const run=fixture();run.input_media[0].bucket='caption-images';
  const seen:string[]=[];const result=await signRunMedia(run,async(path,bucket)=>{seen.push(`${bucket}/${path}`);return `https://signed.example/${path}`;});
  assert.ok(seen.includes('caption-images/source.png'));
  assert.ok(seen.includes('prompt-chain-media/result.png'));
  assert.equal(result.input_media[0].bucket,'caption-images');
  assert.equal(result.prompt_chain_run_steps[0].text,'A cat at a keyboard.');
 });
