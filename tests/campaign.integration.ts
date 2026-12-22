import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignSize, probeFault, nextTests } from '../src/proof/campaign.js';

test('all fault models have validated witnesses in pinned Docker',async ()=>{
  const results: Awaited<ReturnType<typeof probeFault>>[] = [];
  for(let index=0;index<campaignSize;index++){
    results.push(await probeFault(index,AbortSignal.timeout(60000)));
  }
  assert.equal(new Set(results.map(r=>r.expressionHash)).size,32);
  assert.equal(results[0].coverage,'boundary');
  assert.equal(results[1].coverage,'baseline');
  assert.equal(results[6].coverage,'gap');
  assert.deepEqual(['baseline','boundary','gap'].map(c=>results.filter(r=>r.coverage===c).length),[11,3,18]);
  const plan=nextTests(results);
  assert.deepEqual(plan.flatMap(p=>p.faults).sort(),results.filter(r=>r.coverage==='gap').map(r=>r.name).sort());
  assert.ok(plan.length<18);
});
