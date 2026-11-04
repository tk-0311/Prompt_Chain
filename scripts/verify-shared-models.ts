// Trusted operator check. Pipe a single JSON array of catalog rows (including
// encrypted_api_key) on stdin. Keys are decrypted only in memory and never logged.
// node --env-file=.env.local --use-system-ca --import tsx/esm scripts/verify-shared-models.ts /path/to/nonprivate-image.png
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { decryptApiKey } from '../lib/api-key-crypto';
import { generateWithModel } from '../lib/ai-provider';
import { imageMime } from '../lib/gemini';
import { modelCapabilities, type AiModel } from '../lib/models';

async function main() {
  const lines = createInterface({ input: process.stdin });
  const [line] = await once(lines, 'line'); lines.close(); process.stdin.pause();
  const models = JSON.parse(line) as (AiModel & { encrypted_api_key?: string })[];
  const bytes = readFileSync(process.argv[2]); const mime = imageMime(bytes);
  if (!mime) throw new Error('Use a nonprivate PNG, JPEG, or WebP test fixture.');
  let description = '';
  for (const model of [...models].sort((a, b) => Number(modelCapabilities(b).image_input) - Number(modelCapabilities(a).image_input))) {
    const environmentKeys = { gemini: process.env.GEMINI_API_KEY, openai: process.env.OPENAI_API_KEY, grok: process.env.XAI_API_KEY || process.env.GROK_API_KEY, anthropic: process.env.ANTHROPIC_API_KEY, openai_compatible: undefined };
    const key = model.encrypted_api_key ? decryptApiKey(model.encrypted_api_key, model) : environmentKeys[model.provider];
    if (!key) throw new Error(`Missing credentials for ${model.name}.`);
    const vision = modelCapabilities(model).image_input === true;
    const result = await generateWithModel(model, key, vision ? 'Describe the visible image in one short sentence.' : `Write one short funny caption about this description: ${description || 'A cat on a laptop.'}`, vision ? [{ mimeType: mime, base64: bytes.toString('base64') }] : [], 'text');
    if (vision) description = result.text;
    console.log(JSON.stringify({ model: model.model_id, input: vision ? 'image + text' : 'text', success: true, output: result.text.slice(0, 240) }));
  }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Verification failed.'); process.exitCode = 1; });
