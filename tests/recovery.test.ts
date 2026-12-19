import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { stableMemory, recoveryFingerprint } from '../src/omega/recovery.js';
import { liveEpoch } from '../src/omega/live-epoch.js';

test('memory dips reset the streak and waiting is bounded and cancellable', async () => {
  const signal = new AbortController().signal;
  let samples = 0;
  const pause = async () => {};
  await stableMemory(signal, () => (++samples === 4 ? 6 : 7) * 1024 ** 3, pause);
  assert.equal(samples, 9);
  await assert.rejects(stableMemory(signal, () => 0, pause), /headroom/);
  samples = 0;
  await assert.rejects(stableMemory(signal, () => { samples++; return 6075 * 2**20; }, pause, 8), /headroom/);
  assert.equal(samples, 8);
  await assert.rejects(stableMemory(AbortSignal.abort(), () => 8e9, pause), /abort/i);
});

test('only one reviewed recovery, no altered evidence or new reservation', async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'shift-recovery-'));
  t.after(() => rmSync(tmp, {recursive:true, force:true}));
  const root = join(tmp, 'live');
  const prior = join(root, 'proof-abc123');
  mkdirSync(prior, {recursive:true});
  mkdirSync(join(tmp,'phase-2b2'));
  const jobId = 'd'.repeat(64);
  const source = {jobId, candidateId:'c', buggySha:'b', fixedSha:'f'};
  const reason = 'Need amd64 Docker, two CPUs, 7 GiB engine RAM and 6 GiB available host RAM';
  const events = [{status:'INSPECTED'}, {status:'READY'}, {status:'BLOCKED',detail:reason}].map(e => ({...e,jobId,remaining:6}));
  const write = (name:string, value:unknown) => writeFileSync(join(prior,name), JSON.stringify(value));
  write('../operation-'+jobId+'.json',{jobId,evidence:'proof-abc123',startedAt:new Date().toISOString()});
  write('candidate.json',source);
  write('report.json',{...source,events,reason,remaining:6,steps:[],verdict:'BLOCKED'});
  write('report.md','fixture');
  writeFileSync(join(prior,'events.jsonl'),events.map(e=>JSON.stringify(e)).join('\n'));
  writeFileSync(join(prior,'omega-journal.jsonl'),['started','failed'].map(status =>
    JSON.stringify({taskId:jobId,stepId:'scout',recordId:'record',status})).join('\n'));
  const fingerprint = recoveryFingerprint(root,jobId,6);
  const role = async () => ({runId:'run',traceId:'trace'});
  const run = (hash:string) => liveEpoch(mkdtempSync(join(root,'proof-')),jobId,
    {scout:role,engineer:role,verifier:role},{fingerprint:hash,remaining:6});
  await assert.rejects(run('0'.repeat(64)),/fingerprint/);
  await run(fingerprint);
  await assert.rejects(run(fingerprint),/already claimed/);
  write('../../phase-2b2/request-1.json',{attempt:1,timestamp:new Date().toISOString()});
  assert.throws(()=>recoveryFingerprint(root,jobId,6),/inconsistent/);
  assert.throws(()=>recoveryFingerprint(root,jobId,5),/inconsistent/);
});

test('Engineer retry skips Scout and rejects changed records, duplicate claims and later slots', async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'shift-engineer-'));
  t.after(() => rmSync(tmp,{recursive:true,force:true}));
  const root = join(tmp,'live');
  const prior = join(root,'proof-abc123');
  mkdirSync(prior,{recursive:true});
  mkdirSync(join(tmp,'phase-2b2'));
  const jobId = 'a'.repeat(64);
  const base = {jobId,candidateId:'candidate'};
  const write = (name:string, value:unknown) => writeFileSync(join(prior,name), JSON.stringify(value));
  write('../operation-'+jobId+'.json',{jobId});
  write('../recovery-'+jobId+'.json',{jobId,evidence:'proof-abc123',startedAt:'2026-01-01',recovery:{remaining:6}});
  const slot = {purpose:'scout',attempt:1,jobId,timestamp:'2026-01-02',remaining:5};
  write('../../phase-2b2/request-1.json',slot);
  const identity = {runId:'run1',traceId:'trace1'};
  write('candidate.json',base);
  write('scout.json',{...base,...identity,slot});
  write('engineer.json',{...base,scoutRunId:identity.runId,reason:'PROCESS_FAILED'});
  write('report.json',{...base,remaining:5,steps:[],events:[{}],verdict:'BLOCKED',reason:'PROCESS_FAILED'});
  write('events.jsonl',{});
  write('report.md','fixture');
  writeFileSync(join(prior,'omega-journal.jsonl'),['started','succeeded','started','failed'].map((status,i)=>
    JSON.stringify({taskId:jobId,epochId:'reviewed-recovery-v1',stepId:i<2?'scout':'engineer',status,result:identity})).join('\n'));
  const {engineerEvidence} = await import('../src/omega/recovery.js');
  const {fingerprint} = engineerEvidence(root,jobId,5);
  const calls:string[] = [];
  const role = (name:string) => async () => { calls.push(name); return identity; };
  const run = () => liveEpoch(mkdtempSync(join(root,'proof-')),jobId,
    {scout:role('scout'),engineer:role('engineer'),verifier:role('verifier')},{engineerOnly:true,fingerprint,remaining:5});
  write('scout.json',{...base,...identity,slot,extra:true});
  await assert.rejects(run(),/fingerprint/);
  write('scout.json',{...base,...identity,slot});
  await run();
  await assert.rejects(run(),/already claimed|inconsistent/);
  const failedSlot = {...slot,attempt:2,purpose:'tirion',remaining:4};
  write('../../phase-2b2/request-2.json',failedSlot);
  await assert.rejects(run(),/inconsistent/);
  assert.deepEqual(calls,['engineer','verifier']);
  const {readFileSync} = await import('node:fs');
  const intent = JSON.parse(readFileSync(join(root,'engineer-retry-'+jobId+'.json'),'utf8'));
  const retryDir = join(root,intent.evidence);
  const next = () => engineerEvidence(root,jobId,4);
  assert.throws(next,/inconsistent/);
  for (const name of ['candidate.json','events.jsonl','rejection.json','report.md','scout-reference.json']) {
    writeFileSync(join(retryDir,name),'{}');
  }
  const reason = 'TIMEOUT';
  writeFileSync(join(retryDir,'engineer.json'),JSON.stringify({...base,scoutRunId:identity.runId,failedSlot,reason}));
  writeFileSync(join(retryDir,'report.json'),JSON.stringify({...base,reason,remaining:4,verdict:'BLOCKED',steps:[]}));
  assert.throws(next,/inconsistent/);
  writeFileSync(join(retryDir,'omega-journal.jsonl'),['started','failed'].map(status =>
    JSON.stringify({taskId:jobId,stepId:'engineer',status})).join('\n'));
  const {budget} = await import('../src/omega/budget.js');
  const ledger = join(tmp,'phase-2b2');
  const reserve = (hash:string) => budget(ledger,hash).reserve('tirion',jobId,8*1024**3,true);
  assert.throws(() => reserve(fingerprint),/changed|inconsistent/);
  const reviewed = next().fingerprint;
  assert.throws(() => reserve(reviewed),/inconsistent/);
  write('../engineer-retry-'+jobId+'-1.json',{jobId,recovery:{fingerprint:reviewed,remaining:4,engineerOnly:true}});
  assert.equal(reserve(reviewed).attempt,3);
  assert.throws(() => reserve(reviewed),/inconsistent/);
});
