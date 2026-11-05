import { test } from 'node:test';
import assert from 'node:assert/strict';
import { humorProjectCaptionUrl } from '../lib/humor-project';
const id = '11111111-1111-4111-8111-111111111111';
test('local publications open the exact caption in HumorProject Personal on port 3000', () => {
  for (const origin of ['http://localhost:4400', 'http://127.0.0.1:4400', 'http://[::1]:4400']) assert.equal(humorProjectCaptionUrl(id, origin), `http://localhost:3000/captions/${id}`);
});
test('hosted destinations use explicit configuration and do not guess an app domain', () => {
  assert.equal(humorProjectCaptionUrl(id, 'https://studio.example', 'https://personal.example/'), `https://personal.example/captions/${id}`);
  assert.equal(humorProjectCaptionUrl(id, 'https://studio.example'), null);
  for (const invalid of ['javascript:alert(1)', 'not-a-url', 'https://user:pass@example.com', 'https://example.com/?token=private', 'https://example.com/#private']) assert.equal(humorProjectCaptionUrl(id, 'http://localhost:4400', invalid), null);
  assert.equal(humorProjectCaptionUrl('../private', 'http://localhost:4400'), null);
});
