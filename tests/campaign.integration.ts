import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignSize, probeFault } from '../src/proof/campaign.js';

test('all fault models have validated witnesses in pinned Docker',async ()=>{
  const results: Awaited<ReturnType<typeof probeFault>>[] = [];
  for(let index=0;index<campaignSize;index++){
    results.push(await probeFault(index,AbortSignal.timeout(60000)));
  }
  assert.equal(new Set(results.map(r=>r.expressionHash)).size,24);
  assert.equal(results[0].coverage,'boundary');
  assert.equal(results[1].coverage,'baseline');
  assert.equal(results[6].coverage,'gap');
  assert.deepEqual(['baseline','boundary','gap'].map(c=>results.filter(r=>r.coverage===c).length),[9,3,12]);
});
