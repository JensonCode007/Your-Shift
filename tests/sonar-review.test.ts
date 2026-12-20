import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewScan } from '../src/omega/sonar-review.js';
import { gate } from '../src/sonar/cloud.js';

const scan = {project:'lab',taskId:'task',revision:'a'.repeat(40),startedAt:Date.now()};
for (const [scenario,action,blocked] of [
  ['clean','REVIEW_TEST',false], ['minor','REVIEW_FLAGGED_LINES',false],
  ['critical','RESOLVE_CRITICAL_FINDINGS',true], ['missing','RETRY_ISSUE_LOOKUP',true],
  ['failed','FIX_GATE',true], ['product','PRODUCT_GATE_PASSED',false]
] as const) {
  test('Omega Sonar review handles '+scenario, async () => {
    const receipt = await gate(scan, async path => {
      if (path.endsWith('ce/task')) return {task:{id:'task',componentKey:'lab',type:'REPORT',status:'SUCCESS',analysisId:'id'}};
      if (path.endsWith('project_status')) return {projectStatus:{status:scenario==='failed'?'ERROR':'OK',conditions:[]}};
      if (path.endsWith('issues/search')) {
        if (scenario==='missing') throw Error('Unavailable');
        return {issues:scenario==='clean'?[]:[{component:'lab:src/discount.js',rule:'js:S1',line:2,severity:scenario==='critical'?'CRITICAL':'MINOR'}]};
      }
      return {analyses:[{revision:scan.revision,key:'id',date:new Date().toISOString()}]};
    },scenario!=='product');
    const result = await reviewScan(receipt);
    assert.equal(result.action,action);
    assert.equal(result.outcome==='BLOCKED',blocked);
    assert.equal(result.approved,false);
    assert.ok(result.traceId && result.runId);
  });
}
