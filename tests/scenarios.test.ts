import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkScenario, scenarioCount} from '../src/proof/scenarios.js';
import {campaignSize} from '../src/proof/campaign.js';

test('every scheduled fixture isolates one regression between two passing controls',()=>{
  assert.equal(scenarioCount,campaignSize);
  const cases = Array.from({length:scenarioCount},(_,i)=>checkScenario(i));
  assert.equal(new Set(cases.map(c=>c.name+' '+c.samples[1].value)).size,24);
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
  for(const i of [-1,0.5,NaN,24]) assert.throws(()=>checkScenario(i),RangeError);
});
