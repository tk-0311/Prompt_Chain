import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generate,imageMime} from '../lib/gemini';
const reply=(body:unknown,status=200)=>(async()=>Response.json(body,{status})) as typeof fetch;
test('sequential provider requests carry prompt, images and the chosen model',async()=>{
  let request:Record<string,unknown>={};let called='';
  const transport=(async(url,init)=>{called=String(url);request=JSON.parse(String(init?.body));return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'hidden'},{text:'Five funny captions'}]}}]});}) as typeof fetch;
  const result=await generate('gemini-3.6-flash','secret','Make captions',[{mimeType:'image/png',base64:'sample'}],'text',transport);
  assert.match(called,/gemini-3.6-flash:generateContent$/);assert.equal(result.text,'Five funny captions');
  assert.ok(JSON.stringify(request).includes('inlineData'));assert.ok(!JSON.stringify(request).includes('secret'));
});
test('provider refusal, truncation, quota and empty image output become actionable errors',async()=>{
  await assert.rejects(()=>generate('gemini-test','key','',[],'text',reply({candidates:[{finishReason:'MAX_TOKENS'}]})),/incomplete/);
  await assert.rejects(()=>generate('gemini-test','key','',[],'text',reply({error:{message:'sensitive-raw-error'}},429)),/quota/);
  await assert.rejects(()=>generate('gemini-test','key','',[],'image',reply({candidates:[{finishReason:'STOP',content:{parts:[{text:'No image'}]}}]})),/No image/);
});
test('image generation requests modalities and verifies returned image signatures',async()=>{
  let modalities:unknown;const png=Buffer.from([137,80,78,71,13,10,26,10,0]);
  const transport=(async(_url,init)=>{modalities=JSON.parse(String(init?.body)).generationConfig.responseModalities;return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{inlineData:{mimeType:'image/png',data:png.toString('base64')}}]}}]});}) as typeof fetch;
  const result=await generate('gemini-image','key','Draw something',[],'image',transport);
  assert.deepEqual(modalities,['TEXT','IMAGE']);assert.equal(result.media[0].mimeType,'image/png');assert.equal(imageMime(Buffer.from('<svg>bad</svg>')),null);
});
