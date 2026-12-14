export type ImageData = { mimeType: string; base64: string };
export function imageMime(bytes: Uint8Array): string | null {
  if(bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((n,i)=>bytes[i] === n)) return 'image/png';
  if(bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if(bytes.length >= 12 && String.fromCharCode(...bytes.slice(0,4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8,12)) === 'WEBP') return 'image/webp';
  return null;
}
export async function generate(model: string, key: string, prompt: string, images: ImageData[], outputType: 'text'|'image', transport: typeof fetch = fetch, onUsage?: (body: unknown) => void) {
  if(!key) throw new Error('Gemini is not configured on the server.');
  let response: Response;
  try {
    response = await transport(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':key},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(50000),
      body:JSON.stringify({contents:[{role:'user',parts:[{text:prompt},...images.map(image=>({inlineData:{mimeType:image.mimeType,data:image.base64}}))]}],generationConfig:{maxOutputTokens:8192,...(outputType === 'image' ? {responseModalities:['TEXT','IMAGE']} : {})}}),
    });
  } catch { throw new Error('The model request timed out or could not connect. You can retry this step.'); }
  if(!response.ok) {
    if(response.status >= 500) throw new Error(`Gemini is temporarily unavailable (HTTP ${response.status}). Retry this step shortly.`);
    throw new Error(response.status === 429 ? 'Gemini quota or rate limit reached. Wait before retrying.' : [401,403].includes(response.status) ? 'Gemini rejected the server API key. Check its permissions.' : response.status === 404 ? 'This model is unavailable. Choose an available Gemini model.' : 'Gemini rejected this request. Check model and image-output support, then retry.');
  }
  const raw = await response.text();
  if(raw.length > 24*1024*1024) throw new Error('The model response was too large.');
  const body = JSON.parse(raw);
  onUsage?.(body);
  const candidate = body.candidates?.[0];
  if(!candidate || candidate.finishReason !== 'STOP') throw new Error('The model returned a blocked or incomplete response. Adjust the prompt and start a new run.');
  const parts = candidate.content?.parts as {text?:string;thought?:boolean;inlineData?:{mimeType:string;data:string}}[] | undefined;
  const text = (parts ?? []).filter(p=>!p.thought).map(p=>p.text ?? '').join('\n').trim();
  const media = (parts ?? []).filter(p=>!p.thought && p.inlineData).map(p=>p.inlineData!);
  if(text.length > 100000 || media.length > 4) throw new Error('The model response exceeded the output limit.');
  if(outputType === 'text' && !text) throw new Error('The model returned no text.');
  if(outputType === 'image' && !media.length) throw new Error('No image was returned. Use a model that supports image generation.');
  const checked = media.map(image=> {
    const bytes = Buffer.from(image.data,'base64'); const mimeType = imageMime(bytes);
    if(!mimeType || bytes.length > 10*1024*1024 || mimeType !== image.mimeType) throw new Error('The model returned an unsupported image.');
    return {bytes,mimeType};
  });
  return {text,media:checked};
}
