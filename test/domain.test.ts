import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isSuperadmin,parseChain,moveStep,buildPrompt,type Step,type Output} from '../lib/domain';
const step=(title:string):Step=>({id:crypto.randomUUID(),title,prompt:'Make a caption.',model:'gemini-3.6-flash',include_image:false,output_type:'text'});
test('access requires the literal profile flag, never a role or user metadata',()=>{
  for(const profile of [null,{}, {role:'admin'}, {is_superadmin:'true'}, {is_superadmin:1}, {user_metadata:{is_superadmin:true}}])assert.equal(isSuperadmin(profile),false);
  assert.equal(isSuperadmin({is_superadmin:true}),true);
});
test('moving steps preserves identities and contents without mutating the original',()=>{
  const steps=[step('Describe'),step('Joke'),step('Captions')];const moved=moveStep(steps,1,0);
  assert.deepEqual(moved.map(s=>s.title),['Joke','Describe','Captions']);assert.deepEqual(steps.map(s=>s.title),['Describe','Joke','Captions']);assert.equal(new Set(moved.map(s=>s.id)).size,3);
  assert.deepEqual(moveStep(steps,-1,2),steps);
});
test('chain validation rejects duplicate IDs, missing prompts, forward references and oversized chains',()=>{
  const first=step('First');const second=step('Second');const valid={id:null,name:'My chain',description:'',steps:[first,second]};
  assert.equal(parseChain(valid).steps.length,2);
  assert.throws(()=>parseChain({...valid,steps:[first,first]}),/unique/);
  assert.throws(()=>parseChain({...valid,steps:[{...first,prompt:''}]}),/prompt/);
  assert.throws(()=>parseChain({...valid,steps:[{...first,prompt:'{{step:2}}'}]}),/earlier/);
  assert.throws(()=>parseChain({...valid,steps:Array.from({length:21},()=>step('Too many'))}),/1–20/);
  assert.throws(()=>parseChain({...valid,id:crypto.randomUUID(),revision:0}),/Reload/);
  assert.throws(()=>parseChain({...valid,steps:[{...first,model:'../../arbitrary-url'}]}),/registered/);
});
test('prompts use actual prior outputs after reordering and do not recursively interpolate their content',()=>{
  const output:Output={position:0,title:'First',model:'gemini-3.6-flash',text:'a cat {{input}}',media:[],duration_ms:1};
  const prompt=buildPrompt({...step('Second'),prompt:'Use {{previous}} and {{input}} and {{step:1}}'},'on a chair',[output]);
  assert.match(prompt,/Use a cat \{\{input\}\} and on a chair and a cat \{\{input\}\}/);
  assert.match(prompt,/<previous-step-output>/);
});
