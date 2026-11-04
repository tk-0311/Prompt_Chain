// Run with node --env-file=.env.local scripts/verify-provider.mjs.
// Reads secrets in memory and prints only model availability and a short test output.
const key=process.env.GEMINI_API_KEY;
if(!key)throw new Error('GEMINI_API_KEY is missing');
const headers={'x-goog-api-key':key,'Content-Type':'application/json'};
const response=await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',{headers,signal:AbortSignal.timeout(15000)});
if(!response.ok)throw new Error(`Model lookup failed (${response.status})`);
const {models=[]}=await response.json();
const configured=process.env.GEMINI_MODEL;
console.log(JSON.stringify({configuredModel:configured,available:models.some(m=>m.name===`models/${configured}`),imageModels:models.filter(m=>/image|banana/i.test(m.name)&&m.supportedGenerationMethods?.includes('generateContent')).map(m=>m.name.replace('models/',''))}));
const result=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(configured)}:generateContent`,{method:'POST',headers,signal:AbortSignal.timeout(45000),body:JSON.stringify({contents:[{parts:[{text:'Write a single short funny caption about a cat sitting on a laptop.'}]}],generationConfig:{maxOutputTokens:1024}})});
if(!result.ok)throw new Error(`Generation failed (${result.status})`);
const body=await result.json();console.log(JSON.stringify({finishReason:body.candidates?.[0]?.finishReason,text:body.candidates?.[0]?.content?.parts?.filter(p=>!p.thought).map(p=>p.text??'').join('').slice(0,300)}));
