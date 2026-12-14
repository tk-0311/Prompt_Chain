import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { compatibleBaseUrl, validateModelInput, type AiModel } from './models';
import { generate, type ImageData } from './gemini';
import { providerStepCost, type StepCost } from './run-cost';

export class ProviderError extends Error {
  constructor(message: string, public status?: number) { super(message); }
}
export type ProviderRequest = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
export function buildProviderRequest(model: AiModel, key: string, prompt: string, images: ImageData[]): ProviderRequest {
  const imageUrl = (image: ImageData) => `data:${image.mimeType};base64,${image.base64}`;
  if (model.provider === 'openai') return {
    url: 'https://api.openai.com/v1/responses', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: { model: model.model_id, store: false, max_output_tokens: 8192,
      input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }, ...images.map(image => ({ type: 'input_image', image_url: imageUrl(image), detail: 'auto' }))] }] },
  };
  if (model.provider === 'anthropic') return {
    url: 'https://api.anthropic.com/v1/messages', headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: { model: model.model_id, max_tokens: 8192,
      messages: [{ role: 'user', content: [...images.map(image => ({ type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.base64 } })), { type: 'text', text: prompt }] }] },
  };
  if (!['grok', 'openai_compatible'].includes(model.provider)) throw new Error('Unsupported text provider.');
  const base = model.provider === 'grok' ? 'https://api.x.ai/v1' : compatibleBaseUrl(model.api_base_url);
  return { url: `${base}/chat/completions`, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: { model: model.model_id, max_tokens: 8192,
      messages: [{ role: 'user', content: images.length ? [{ type: 'text', text: prompt }, ...images.map(image => ({ type: 'image_url', image_url: { url: imageUrl(image) } }))] : prompt }] },
  };
}
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const objects = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.map(object) : [];
export function parseProviderText(provider: AiModel['provider'], body: unknown): string {
  const data = object(body);
  const unfinished = () => new ProviderError('The model returned an incomplete or blocked response. Adjust the prompt or retry this step.');
  let text: unknown;
  if (provider === 'openai') {
    if (data.status !== 'completed') throw unfinished();
    const messages = objects(data.output).filter(item => item.type === 'message');
    if (messages.some(item => item.status !== undefined && item.status !== 'completed')) throw unfinished();
    const parts = messages.flatMap(item => objects(item.content));
    if (parts.some(part => part.type === 'refusal')) throw unfinished();
    text = parts.filter(part => part.type === 'output_text').map(part => typeof part.text === 'string' ? part.text : '').join('\n');
  } else if (provider === 'anthropic') {
    if (data.stop_reason !== 'end_turn') throw unfinished();
    text = objects(data.content).filter(part => part.type === 'text').map(part => typeof part.text === 'string' ? part.text : '').join('\n');
  } else {
    const choice = objects(data.choices)[0] ?? {};
    const message = object(choice.message);
    if (choice.finish_reason !== 'stop' || message.refusal) throw unfinished();
    text = message.content;
  }
  if (typeof text !== 'string' || !text.trim() || text.length > 100000) throw new ProviderError('The model returned no usable text or exceeded the output limit.');
  return text.trim();
}

const blocked = new BlockList();
for (const [net, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['192.0.2.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(net, prefix, 'ipv4');
const publicV6 = new BlockList(); publicV6.addSubnet('2000::', 3, 'ipv6');
blocked.addSubnet('2001:db8::', 32, 'ipv6');
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  return family === 4 ? !blocked.check(address, 'ipv4') : family === 6 && publicV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

async function customRequest(config: ProviderRequest): Promise<{ status: number; body: unknown }> {
  const url = new URL(config.url);
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some(item => !isPublicAddress(item.address))) throw new ProviderError('The custom API must resolve to a public internet address.');
  const target = addresses[0];
  // Connect to the validated IP; TLS still verifies the original hostname.
  // No redirect is followed, so credentials cannot be forwarded to another host.
  return new Promise((resolve, reject) => {
    const request = httpsRequest({ hostname: target.address, family: target.family, servername: url.hostname, port: 443,
      path: url.pathname, method: 'POST', headers: { ...config.headers, Host: url.host }, signal: AbortSignal.timeout(50000),
    }, response => {
      const chunks: Buffer[] = []; let size = 0;
      response.on('data', (chunk: Buffer) => { size += chunk.length; if (size > 1024 * 1024) { response.destroy(new Error('Provider response too large')); return; } chunks.push(chunk); });
      response.on('error', reject);
      response.on('end', () => {
        try { resolve({ status: response.statusCode ?? 502, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
        catch { reject(new ProviderError('The provider returned an invalid response.', response.statusCode)); }
      });
    });
    request.on('error', () => reject(new ProviderError('Could not reach the AI provider. Please try again.')));
    request.end(JSON.stringify(config.body));
  });
}

export async function generateWithModel(model: AiModel, key: string, prompt: string, images: ImageData[], outputType: 'text' | 'image', transport: typeof fetch = fetch, onCost?: (cost: StepCost | null) => void) {
  validateModelInput(model, images.length > 0, outputType);
  if (!key) throw new Error(`${model.name} needs an API key.`);
  const requestedAt = new Date();
  if (model.provider === 'gemini') return generate(model.model_id, key, prompt, images, outputType, transport,
    onCost && (body => onCost(providerStepCost(model, body, outputType, requestedAt))));
  const config = buildProviderRequest(model, key, prompt, images);
  let status: number; let body: unknown;
  try {
    if (model.provider === 'openai_compatible') ({ status, body } = await customRequest(config));
    else {
      const response = await transport(config.url, { method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(50000), headers: config.headers, body: JSON.stringify(config.body) });
      status = response.status;
      const raw = await response.text();
      if (raw.length > 1024 * 1024) throw new ProviderError('The provider response exceeded the size limit.');
      body = JSON.parse(raw);
    }
  } catch (cause) {
    if (cause instanceof ProviderError) throw cause;
    throw new ProviderError('Could not reach the AI provider or read its response. You can retry this step.');
  }
  if (status < 200 || status >= 300) {
    // Provider errors may echo secrets, prompts, or image data. Never return them.
    const message = status === 401 || status === 403 ? 'The provider rejected this API key. Check the model’s key and account access.'
      : status === 429 ? 'The provider rate limit or quota was reached. Wait before retrying.'
      : status >= 500 ? 'The AI provider is temporarily unavailable. Please try again.'
      : 'The provider rejected this request. Check the model ID, account access, and supported inputs.';
    throw new ProviderError(message, status);
  }
  onCost?.(providerStepCost(model, body, outputType, requestedAt));
  return { text: parseProviderText(model.provider, body), media: [] };
}
