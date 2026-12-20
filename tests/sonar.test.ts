import test from 'node:test';
import assert from 'node:assert/strict';
import { cloud, config, gate, scannerTask } from '../src/sonar/cloud.js';
import { stageLab, verifyScanDirectory } from '../src/sonar/candidate.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const scan = { project:'lab', revision:'a'.repeat(40), taskId:'task', startedAt:Date.now() };
const task = { id:'task', type:'REPORT', componentKey:'lab', status:'SUCCESS', analysisId:'exact' };
const analysis = { key:'exact', revision:scan.revision, date:new Date().toISOString() };
const ready = { status:'OK', conditions:[] };
function mock(changes: Record<string,unknown> = {}) {
  const responses: Record<string,unknown> = {
    'api/ce/task':{ task }, 'api/project_analyses/search':{ analyses:[analysis] },
    'api/qualitygates/project_status':{ projectStatus:ready }, 'api/issues/search':{ issues:[] }, ...changes,
  };
  return async (path:string, params: Record<string,string>) => {
    if (path.endsWith('project_status')) assert.deepEqual(params,{analysisId:'exact'});
    return responses[path];
  };
}

test('exact candidate commit reproducibly adds only the recorded patch', () => {
  const first = stageLab();
  const second = stageLab();
  assert.equal(first.revision,second.revision);
  assert.equal(first.revision,'a264f2f726a8f0514058be9c39324ddbd3016dc0');
  assert.notEqual(first.revision,first.fixedSha);
  verifyScanDirectory(first.directory,first.revision);
  assert.throws(() => verifyScanDirectory('../other',first.revision), /INVALID_DIRECTORY/);
  assert.throws(() => verifyScanDirectory(first.directory,first.fixedSha), /SOURCE_CHANGED/);
  writeFileSync(join(second.directory,'tests','unexpected.js'),'// injected control',{flag:'wx'});
  assert.throws(() => verifyScanDirectory(second.directory,second.revision), /SOURCE_CHANGED/);
});

test('separate projects and trusted scanner metadata required', () => {
  assert.throws(() => config({SONAR_ORGANIZATION:'org',SONAR_PROJECT_KEY:'a',SONAR_LAB_PROJECT_KEY:'a'}));
  const raw = 'serverUrl=https://sonarcloud.io\nprojectKey=lab\nceTaskId=task\n';
  assert.equal(scannerTask(raw,'lab'),'task');
  assert.throws(() => scannerTask(raw,'product'));
  assert.throws(() => scannerTask(raw+'ceTaskId=other','lab'));
  assert.throws(() => scannerTask(raw.replace('sonarcloud.io','example.org'),'lab'));
});

test('only matching analysis passes and Scout receives bounded component evidence', async () => {
  const finding = {component:'lab:src/discount.js',line:1,rule:'javascript:S1',severity:'MAJOR',message:'ignored'};
  const read = mock({'api/issues/search':{issues:[finding,{...finding,component:'other:src/discount.js'}]}});
  const receipt = await gate(scan,read,true);
  assert.ok(receipt.passed);
  assert.equal(receipt.branch,'master');
  assert.equal((await gate(scan,read,false)).branch,'main');
  assert.deepEqual(receipt.findings,[{file:'src/discount.js',line:1,rule:'javascript:S1',severity:'MAJOR'}]);
  assert.equal((await gate(scan,read,false)).findings,undefined);
});

for (const [name, item] of Object.entries({stale:{revision:'b'.repeat(40)}, missing:{revision:undefined},
  wrongAnalysis:{key:'wrong'}, expired:{date:'2000-01-01T00:00:00Z'}})) {
  test('green gate rejected for ' + name, async () => {
    await assert.rejects(gate(scan,mock({'api/project_analyses/search':{analyses:[{...analysis,...item}]}}),true),/STALE/);
  });
}

test('task binding and successful computation required', async () => {
  for (const change of [{id:'other'},{componentKey:'product'},{status:'FAILED'},{analysisId:null}]) {
    await assert.rejects(gate(scan,mock({'api/ce/task':{task:{...task,...change}}}),true),/WRONG_TASK|COMPUTE_FAILED/);
  }
});

test('pending computation has a finite budget', async () => {
  let waits = 0;
  await assert.rejects(gate(scan,mock({'api/ce/task':{task:{...task,status:'PENDING'}}}),true,
    async () => { waits++; }),/TIMEOUT/);
  assert.equal(waits,19);
});

test('gate warnings, errors and failed conditions block review', async () => {
  for (const projectStatus of [{status:'WARN'},{status:'ERROR'},{status:'NONE'},
    {status:'OK',conditions:[{status:'ERROR',metricKey:'coverage'}]}]) {
    assert.equal((await gate(scan,mock({'api/qualitygates/project_status':{projectStatus}}),true)).passed,false);
  }
});

test('API rejects redirects, unauthenticated access and arbitrary endpoints', async () => {
  assert.throws(() => cloud(''));
  const read = cloud('synthetic',async (url,init) => {
    assert.equal(new URL(String(url)).origin,'https://sonarcloud.io');
    assert.equal(init?.redirect,'error');
    return new Response('private',{ status:403 });
  });
  await assert.rejects(gate(scan,read,true),/SONAR_HTTP_403/);
  await assert.rejects(read('https://example.org',{}),/INVALID_ENDPOINT/);
});

test('partial issue pages and malformed relevant findings block review', async () => {
  for (const response of [{issues:[],paging:{total:101}}, {issues:[{component:'lab:src/discount.js'}]}]) {
    const receipt = await gate(scan,mock({'api/issues/search':response}),true);
    assert.equal(receipt.findings,null);
  }
});
