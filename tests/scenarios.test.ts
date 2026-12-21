import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkScenario, extendedCount} from '../src/proof/scenarios.js';
import {campaignSize, nextTests, type Finding} from '../src/proof/campaign.js';

test('every scheduled fixture isolates one regression between two passing controls',()=>{
  assert.equal(extendedCount,campaignSize);
  const cases = Array.from({length:extendedCount},(_,i)=>checkScenario(i));
  assert.equal(new Set(cases.map(c=>c.name+' '+c.samples[1].value)).size,32);
  for (const c of cases) {
    assert.equal(c.verified,true);
    assert.deepEqual(c.samples.map(s=>s.before===s.want),[true,false,true]);
    assert.ok(c.samples.every(s=>s.after===s.want));
  }
  assert.deepEqual(cases.slice(0,3).map(c=>c.samples[1]),[
    {value:5,want:1,before:2,after:1},
    {value:3600,want:false,before:true,after:false},
    {value:201,want:101,before:100,after:101}
  ]);
});

test('out-of-range indices cannot silently repeat a fixture',()=>{
  for(const i of [-1,0.5,NaN,32]) assert.throws(()=>checkScenario(i),RangeError);
});

test('recommended inputs credit each previously missed fault once',()=>{
  const gap=(name:Finding['name'],witnesses:number[]):Finding=>({
    index:0,name,witnesses,coverage:'gap',witness:witnesses[0],expected:false,
    differences:witnesses.length,inputs:24,expressionHash:'mock',receiptHash:'mock'
  });
  const findings:Finding[]=[gap('round',[999.5,999.999]),gap('ceiling',[999.01,999.5]),
    gap('upper-cap',[10000]),{...gap('early',[999]),coverage:'baseline'}];
  assert.deepEqual(nextTests(findings),[
    {input:999.5,expected:false,faults:['round','ceiling']},
    {input:10000,expected:true,faults:['upper-cap']}
  ]);
  assert.deepEqual(nextTests([]),[]);
});
