// Operator verification using nonprivate fixture media. A single JSON line on
// stdin supplies {models,chains}; encrypted credentials stay in process memory.
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { decryptApiKey } from '../lib/api-key-crypto';
import { runCaptionChain } from '../lib/caption-chain-runner';
import { imageMime } from '../lib/gemini';
import { parseCaptionPromptChain } from '../lib/chain-contract';
import type { AiModel } from '../lib/models';
async function main() {
  const lines = createInterface({ input: process.stdin }); const [line] = await once(lines, 'line'); lines.close(); process.stdin.pause();
  const input = JSON.parse(line) as { models: (AiModel & { encrypted_api_key?: string })[]; chains: unknown[] };
  const bytes = readFileSync(process.argv[2]); const mimeType = imageMime(bytes); if (!mimeType) throw new Error('Use a nonprivate PNG, JPEG, or WebP fixture.');
  let failed = false;
  for (const value of input.chains) {
    const chain = parseCaptionPromptChain(value); if (!chain) throw new Error('Invalid configured caption chain.');
    const started = Date.now();
    try {
    const result = await runCaptionChain({ models: input.models }, chain, 'all', { mimeType, base64: bytes.toString('base64') }, async model => {
      const row = input.models.find(item => item.id === model.id)!;
      if (row.encrypted_api_key) return decryptApiKey(row.encrypted_api_key, row);
      const key = { gemini: process.env.GEMINI_API_KEY, openai: process.env.OPENAI_API_KEY, anthropic: process.env.ANTHROPIC_API_KEY, grok: process.env.XAI_API_KEY || process.env.GROK_API_KEY, openai_compatible: undefined }[model.provider];
      if (!key) throw new Error('Missing provider credentials.'); return key;
    }, () => {});
    console.log(JSON.stringify({ surface: chain.surface, revision: chain.revision, steps: chain.steps.length, captions: result.captions.length, model: result.model, duration_ms: Date.now() - started, success: true }));
    } catch (error) { failed = true; const failure = error as { status?: number; model?: string; context?: { phase?: string; stepIndex?: number } }; console.log(JSON.stringify({ surface: chain.surface, success: false, status: failure.status, model: failure.model, phase: failure.context?.phase, step: failure.context?.stepIndex })); }
  }
  if (failed) process.exitCode = 1;
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Verification failed.'); process.exitCode = 1; });
