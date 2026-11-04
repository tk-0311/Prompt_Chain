import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from 'next/constants';
import { getSupabaseConfig } from '../lib/supabase-config';
import nextConfig from '../next.config';

test('Supabase accepts the documented public variables and server-only integration variables', () => {
  assert.deepEqual(getSupabaseConfig({
    NEXT_PUBLIC_SUPABASE_URL: ' https://project.supabase.co/ ',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ' publishable-key ',
  }), { url: 'https://project.supabase.co', key: 'publishable-key' });
  assert.deepEqual(getSupabaseConfig({
    SUPABASE_URL: 'https://server.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'server-key',
    NEXT_PUBLIC_SUPABASE_URL: 'https://public.supabase.co', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'public-key',
  }), { url: 'https://server.supabase.co', key: 'server-key' });
  assert.deepEqual(getSupabaseConfig({
    SUPABASE_URL: ' ', SUPABASE_PUBLISHABLE_KEY: '',
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'local-key',
  }), { url: 'http://127.0.0.1:54321', key: 'local-key' });
});

test('missing settings identify variable names and the Vercel remediation without exposing values', () => {
  assert.throws(() => getSupabaseConfig({}), /NEXT_PUBLIC_SUPABASE_URL.*NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.*redeploy/);
  assert.throws(() => getSupabaseConfig({ SUPABASE_URL: 'https://project.supabase.co' }), /Missing: NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
  assert.throws(() => getSupabaseConfig({ SUPABASE_PUBLISHABLE_KEY: 'private-test-value' }), error => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /Missing: NEXT_PUBLIC_SUPABASE_URL/);
    assert.ok(!error.message.includes('private-test-value'));
    return true;
  });
});

test('malformed project URLs fail before initializing the SDK', () => {
  for (const url of ['not-a-url', 'file:///private/tmp/test', 'https://user:password@project.supabase.co', 'https://project.supabase.co?key=secret']) {
    assert.throws(() => getSupabaseConfig({ SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: 'test-key' }), /Supabase URL/);
  }
});

test('production builds fail early on missing configuration, while config inspection still works', () => {
  const names = ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'];
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  try {
    names.forEach(name => { delete process.env[name]; });
    assert.equal(nextConfig(PHASE_DEVELOPMENT_SERVER).poweredByHeader, false);
    assert.throws(() => nextConfig(PHASE_PRODUCTION_BUILD), /Supabase is not configured/);
    process.env.SUPABASE_URL = 'https://project.supabase.co';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'test-key';
    assert.equal(nextConfig(PHASE_PRODUCTION_BUILD).poweredByHeader, false);
  } finally {
    names.forEach(name => {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    });
  }
});
