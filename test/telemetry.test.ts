import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { attachTelemetryClient, observeTelemetryError, observeTelemetryJson, observeTelemetryModel, withStudioTelemetry } from '../lib/telemetry';
import { ProviderError } from '../lib/ai-provider';

function fixture() {
  const events: Record<string, unknown>[] = [];
  const client = { rpc: async (name: string, args: Record<string, unknown>) => { assert.equal(name, 'record_app_telemetry_v4'); events.push(args); return { error: null }; } } as unknown as Pick<SupabaseClient, 'rpc'>;
  return { client, events };
}

test('a handled API failure keeps its actual HTTP status and records one failure with safe context', async () => {
  const { client, events } = fixture();
  const handler = withStudioTelemetry('studio.service.source-concepts', 'POST', 'ai', async () => {
    attachTelemetryClient(client);
    observeTelemetryJson({ error: 'Never recorded provider message', model: 'registered-model', provider_status: 429,
      failed_step: { phase: 'provider_response', stepIndex: 2, stepCount: 3, stepTitle: 'Saved step', provider: 'gemini', prompt: 'secret' } });
    return Response.json({ error: 'Product-facing failure' }, { status: 502 });
  });
  assert.equal((await handler()).status, 502);
  assert.equal(events.length, 1);
  assert.equal(events[0].p_http_status, 502);
  assert.equal(events[0].p_success, false);
  assert.equal(events[0].p_provider_status, 429);
  assert.equal((events[0].p_chain_context as Record<string, unknown>).surface, 'prompt_studio');
  assert.doesNotMatch(JSON.stringify(events), /secret|Never recorded/);
});

test('an AI run can fail with HTTP 200 without being counted as a successful operation', async () => {
  const { client, events } = fixture();
  const handler = withStudioTelemetry('studio.runs.advance', 'POST', 'ai', async () => {
    attachTelemetryClient(client); observeTelemetryModel('current-model');
    observeTelemetryError(new Error('Private provider response'));
    observeTelemetryJson({ run: { status: 'failed', error: 'Private provider response' } });
    return Response.json({ run: { status: 'failed' } });
  });
  await handler();
  assert.equal(events[0].p_http_status, 200);
  assert.equal(events[0].p_success, false);
  assert.equal(events[0].p_model, 'current-model');
  assert.equal(events[0].p_provider_status, null);
  assert.doesNotMatch(JSON.stringify(events), /Private/);
});

test('reading an old failed run is a successful read and anonymous requests create no database metrics', async () => {
  const { client, events } = fixture();
  await withStudioTelemetry('studio.run', 'GET', 'request', async () => {
    attachTelemetryClient(client); observeTelemetryJson({ run: { status: 'failed' } }); return Response.json({ run: { status: 'failed' } });
  })();
  await withStudioTelemetry('studio.chains', 'GET', 'request', async () => Response.json({ error: 'Sign in' }, { status: 401 }))();
  assert.equal(events.length, 1);
  assert.equal(events[0].p_success, true);
});

test('an actual provider 429 survives a failed-run HTTP 200 without treating ordinary HTTP errors as provider errors', async () => {
  const { client, events } = fixture();
  await withStudioTelemetry('studio.runs.advance', 'POST', 'ai', async () => {
    attachTelemetryClient(client); observeTelemetryModel('current-model');
    observeTelemetryError(new ProviderError('Private provider response', 429));
    observeTelemetryJson({ run: { status: 'failed' } });
    return Response.json({ run: { status: 'failed' } });
  })();
  assert.equal(events[0].p_http_status, 200);
  assert.equal(events[0].p_success, false);
  assert.equal(events[0].p_provider_status, 429);
  assert.equal(events[0].p_error_category, 'rate_limit');
  await withStudioTelemetry('studio.chains', 'GET', 'request', async () => {
    attachTelemetryClient(client); observeTelemetryError(Object.assign(new Error('Private authentication detail'), { status: 403 }));
    return Response.json({ error: 'Forbidden' }, { status: 403 });
  })();
  assert.equal(events[1].p_provider_status, null);
  assert.equal(events[1].p_error_category, 'authorization');
});

test('unexpected exceptions are recorded once and rethrown without changing the original error', async () => {
  const { client, events } = fixture(), failure = new Error('Sensitive exception detail');
  await assert.rejects(withStudioTelemetry('studio.chains', 'GET', 'request', async () => {
    attachTelemetryClient(client); throw failure;
  })(), error => error === failure);
  assert.equal(events.length, 1);
  assert.equal(events[0].p_success, false);
  assert.equal(events[0].p_http_status, 500);
  assert.doesNotMatch(JSON.stringify(events), /Sensitive/);
});

test('simultaneous requests keep model, client and success metadata isolated', async () => {
  const one = fixture(), two = fixture();
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const first = withStudioTelemetry('studio.service.captions', 'POST', 'ai', async () => {
    attachTelemetryClient(one.client); observeTelemetryModel('first-model'); await gate;
    return Response.json({ captions: [] });
  })();
  const second = withStudioTelemetry('studio.service.image-description', 'POST', 'ai', async () => {
    attachTelemetryClient(two.client); observeTelemetryModel('second-model'); return Response.json({ description: 'private' });
  })();
  await second; release(); await first;
  assert.equal(one.events[0].p_model, 'first-model');
  assert.equal(two.events[0].p_model, 'second-model');
  assert.equal(one.events.length, 1);
  assert.equal(two.events.length, 1);
});
