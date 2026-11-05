import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseRunChange,runChangeError} from '../lib/run-management';
test('run edits preserve input whitespace and trim names and notes',()=>{
  assert.deepEqual(parseRunChange({revision:1,name:' Run ',input:' Input\n',notes:' Note '}),{revision:1,name:'Run',input:' Input\n',notes:'Note'});
});
test('run mutations reject attempts to change responses, status, ownership or revisions',()=>{
  for(const field of ['steps','status','created_by','prompt_chain_run_steps'])assert.throws(()=>parseRunChange({revision:1,name:'Run',input:'',notes:'',[field]:[]}));
  for(const revision of [null,'1',0,-1,1.1])assert.throws(()=>parseRunChange({revision},true));
  assert.throws(()=>parseRunChange({revision:1,name:'',input:'',notes:''}));
  assert.throws(()=>parseRunChange({revision:1,name:'Run',input:'x'.repeat(10001),notes:''}));
});
test('run errors distinguish stale data, active leases, missing rows and access denial',()=>{
  assert.equal(runChangeError('40001').status,409);assert.equal(runChangeError('55P03').status,409);assert.equal(runChangeError('P0002').status,404);assert.equal(runChangeError('42501').status,403);
});
