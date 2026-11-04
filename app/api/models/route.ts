import { requireSuperadmin, json, errorResponse } from '@/lib/server';
export async function GET() {
  try {
    await requireSuperadmin(); const fallback = process.env.GEMINI_MODEL || 'gemini-3.6-flash';
    if(!process.env.GEMINI_API_KEY) return json({models:[{id:fallback,name:fallback}],defaultModel:fallback,configured:false});
    try {
      const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',{headers:{'x-goog-api-key':process.env.GEMINI_API_KEY},cache:'no-store',signal:AbortSignal.timeout(10000)});
      const body = await response.json();
      const models = response.ok && Array.isArray(body.models) ? body.models.filter((m: {name:string;supportedGenerationMethods?:string[]}) => m.name.startsWith('models/gemini-') && m.supportedGenerationMethods?.includes('generateContent')).map((m:{name:string;displayName:string})=>({id:m.name.replace('models/',''),name:m.displayName})) : [];
      if(!models.some((m:{id:string})=>m.id === fallback)) models.unshift({id:fallback,name:fallback});
      return json({models,defaultModel:fallback,configured:true,warning:!response.ok?'Could not refresh model availability. Check your Gemini API key.':undefined});
    } catch { return json({models:[{id:fallback,name:fallback}],defaultModel:fallback,configured:true,warning:'Could not refresh model availability.'}); }
  } catch(error) { return errorResponse(error); }
}
