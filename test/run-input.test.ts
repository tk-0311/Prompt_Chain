import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Step } from '../lib/domain';
import { runInputProblem } from '../lib/run-input';

const step = (extra: Partial<Step> = {}): Step => ({
  id: crypto.randomUUID(), title: 'Write captions', prompt: 'Write five funny cat captions.',
  model: 'gemini-3.6-flash', include_image: false, output_type: 'text', enabled: true, ...extra,
});

test('a complete saved prompt can run without starting text or an image', () => {
  assert.equal(runInputProblem([step()], false), '');
});

test('any enabled step requesting the original image requires an upload', () => {
  const steps = [step(), step({ title: 'Describe this image', include_image: true })];
  assert.match(runInputProblem(steps, false), /Add a source image for “Describe this image”/);
  assert.equal(runInputProblem(steps, true), '');
});

test('uploaded images cannot be silently ignored by every enabled step', () => {
  const problem = runInputProblem([step()], true);
  assert.match(problem, /does not use a source image/);
  assert.match(problem, /remove the uploaded image/);
});

test('disabled image steps neither require nor consume an uploaded image', () => {
  const steps = [step({ enabled: false, include_image: true }), step()];
  assert.equal(runInputProblem(steps, false), '');
  assert.match(runInputProblem(steps, true), /does not use a source image/);
});

test('chains with no enabled steps cannot start an empty run', () => {
  assert.match(runInputProblem([], false), /Enable at least one step/);
  assert.match(runInputProblem([step({ enabled: false })], true), /Enable at least one step/);
});

test('legacy steps without an enabled field still require and consume source images', () => {
  const steps = [step({ enabled: undefined, include_image: true })];
  assert.match(runInputProblem(steps, false), /Add a source image/);
  assert.equal(runInputProblem(steps, true), '');
});
