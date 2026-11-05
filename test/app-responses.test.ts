import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAppResponseId, parseAppResponseQuery } from '../lib/app-responses';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const parse = (query: string) => parseAppResponseQuery(new URLSearchParams(query));

test('app response history defaults to both applications and supports independent surface pages', () => {
  assert.deepEqual(parse(''), { offset: 0 });
  assert.deepEqual(parse('offset=100000'), { offset: 100000 });
  for (const surface of ['admin_panel', 'humor_project', 'prompt_studio']) {
    assert.deepEqual(parse(`offset=20&surface=${surface}`), { offset: 20, surface });
  }
});

test('pagination rejects values JavaScript would otherwise coerce or round into plausible offsets', () => {
  for (const offset of ['', ' ', '-1', '+1', '01', '1.0', '1e2', '0x10', 'Infinity', 'NaN', '100001', '9007199254740993']) {
    assert.throws(() => parse(new URLSearchParams({ offset }).toString()), /page/i, `must reject offset ${JSON.stringify(offset)}`);
  }
});

test('app response history accepts only its exact supported surface values', () => {
  for (const surface of ['', 'all', 'admin', 'Admin_Panel', 'humor_project ', 'unknown']) {
    assert.throws(() => parse(new URLSearchParams({ surface }).toString()), /application filter/i, `must reject surface ${JSON.stringify(surface)}`);
  }
});

test('ambiguous repeated filters and unsupported fields cannot silently change history scope', () => {
  for (const query of ['surface=admin_panel&surface=humor_project', 'offset=0&offset=10', 'status=failed', 'chain_id=' + id]) {
    assert.throws(() => parse(query), /filters/i, `must reject ${query}`);
  }
});

test('a valid chain UUID cannot falsely associate past app responses with a current assignment', () => {
  assert.throws(() => parse(`chain=${id}`), /saved app runs do not record a chain ID/i);
  for (const chain of ['', 'bad-id', `${id},${id}`, `${id} `]) {
    assert.throws(() => parse(new URLSearchParams({ chain }).toString()), /invalid chain/i);
  }
});

test('detail IDs accept UUIDs, preserve their spelling and reject query-like or malformed identifiers', () => {
  assert.equal(parseAppResponseId(id), id);
  assert.equal(parseAppResponseId(id.toUpperCase()), id.toUpperCase());
  for (const value of [null, undefined, 1, [], {}, '', 'not-a-uuid', `${id} `, `${id}/steps`, `eq.${id}`, `${id},${id}`, '00000000-0000-0000-0000-000000000000']) {
    assert.throws(() => parseAppResponseId(value), /invalid response history ID/i, `must reject ${JSON.stringify(value)}`);
  }
});
