import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createShift, liveMs, lock, minMemory, openShift, type Actions } from '../src/omega/shift.js';
import { budget } from '../src/omega/budget.js';
import { evaluate } from '../src/proof/campaign.js';

function setup(t: TestContext, extended=false) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(),'shift-clock-')));
  t.after(()=>rmSync(root,{recursive:true}));
  const start = Date.now();
  const id = createShift('live',start,root,extended);
  const clock = { now:start,memory:minMemory,calls:0 };
  const actions: Actions = {
    probe:async index=>({index,name:'exclusive',coverage:'gap',witness:0,expected:false,
      witnesses:[0],differences:1,inputs:24,expressionHash:'simulation',receiptHash:'simulation'}),
    now:()=>clock.now,memory:()=>clock.memory,inspect:()=>'lab',
    async work(dir,mode) {
      clock.calls++;
      if (mode!=='smoke') {
        const ledger=budget(join(dir,'ledger'),undefined,2);
        ledger.reserve('scout','lab',8*2**30);
        ledger.reserve('tirion','lab',8*2**30,true);
      }
      return {type:'VERIFIED'};
    },
  };
  const open = () => openShift(id,actions,root);
  const shift = open();
  shift.startOrResume();
  const signal = new AbortController().signal;
  return {root,id,clock,actions,open,shift,start,signal};
}

test('live rehearsal uses two independent slots and stops after four probes',async t=>{
  const {clock,actions,root,signal} = setup(t);
  const trial=openShift(createShift('rehearsal',clock.now,root),actions,root);
  trial.startOrResume();
  for(let i=0;i<15;i++){
    const delay=await trial.tick(signal);
    if(delay===undefined) break;
    clock.now+=delay;
  }
  const result=trial.finish();
  assert.equal(result.passed,true);
  assert.equal(result.remaining,0);
  assert.equal(result.continuousWindow,false);
  assert.equal(result.campaign.completed,4);
  assert.equal(clock.calls,1);
});

test('eight hours must complete 32 distinct pairs and cannot finish at six hours',async t=>{
  const {clock,shift,signal,start,open} = setup(t,true);
  for(let i=0;i<480;i++){
    if(i===360) assert.equal(shift.status().continuousWindow,false);
    const delay=await shift.tick(signal);
    assert.equal(delay,60000);
    clock.now+=delay;
  }
  assert.equal(clock.now,start+28800000);
  assert.equal(await shift.tick(signal),undefined);
  const result=shift.finish();
  assert.equal(result.passed,true);
  assert.equal(result.campaign.completed,32);
  assert.equal(result.campaign.scenarios.length,32);
  assert.equal(open().status().logHash,result.logHash);
  assert.equal(clock.calls,1);
});

test('simulated six hours checks 24 intervals and dispatches only once',async t=>{
  const {clock,shift,signal,start} = setup(t);
  for(let i=0;i<360;i++){
    const delay = await shift.tick(signal);
    assert.equal(delay,60000);
    clock.now += delay;
  }
  assert.equal(clock.now,start+liveMs);
  assert.equal(await shift.tick(signal),undefined);
  const result = shift.finish();
  assert.equal(result.inspections,24);
  assert.equal(result.campaign.completed,24);
  assert.deepEqual(result.campaign.scenarios.map(s=>s.index),Array.from({length:24},(_,i)=>i));
  assert.match(readFileSync(join(shift.dir,'report.md'),'utf8'),/Half refund \| divisor 2 \| 1601 \| 800 \| 801 \| 801/);
  assert.equal(result.campaign.complete,true);
  assert.equal(result.passed,true);
  assert.match(readFileSync(join(shift.dir,'report.md'),'utf8'),/24 of 24 complete/);
  assert.equal(result.continuousWindow,true);
  assert.equal(clock.calls,1);
});

test('low RAM waits without spending budget, then dispatches once across inspections',async t=>{
  const {clock,shift,signal} = setup(t);
  clock.memory--;
  const delay = await shift.tick(signal);
  assert.equal(delay,60000);
  assert.equal(clock.calls,0);
  assert.equal(shift.status().campaign.completed,1);
  assert.equal(shift.status().remaining,2);
  clock.now += delay;
  clock.memory++;
  await shift.tick(signal);
  for (let i=0;i<16;i++) { clock.now+=60000; await shift.tick(signal); }
  assert.equal(clock.calls,1);
  assert.equal(shift.status().inspections,3);
  assert.equal(shift.status().campaign.completed,2);
  assert.equal(shift.status().outcome,'VERIFIED');
});

test('failed probe stays visible and resume never repeats the same slot',async t=>{
  const {clock,actions,shift,signal,open} = setup(t);
  const seen:number[]=[];
  const probe = actions.probe;
  actions.probe = async (index,stop)=>{
    seen.push(index);
    if (index===0) throw new Error('Docker offline');
    return probe(index,stop);
  };
  await shift.tick(signal);
  const resumed=open();
  resumed.startOrResume();
  await resumed.tick(signal);
  clock.now+=900000;
  await resumed.tick(signal);
  assert.deepEqual(seen,[0,1]);
  assert.equal(resumed.status().campaign.complete,false);
  assert.equal(resumed.status().campaign.completed,1);
  assert.equal(resumed.status().campaign.missing[0],0);
  assert.equal(resumed.status().passed,false);
  assert.equal(clock.calls,1);
});

test('incomplete and invalid reference receipts fail closed',()=>{
  assert.throws(()=>evaluate(0,'[]'),/receipt/);
  assert.throws(()=>evaluate(0,JSON.stringify(Array(24).fill([false,true]))),/reference/);
});

test('safe preflight retries are bounded, exhausted attempts remain blocked',async t=>{
  const {clock,actions,shift,signal} = setup(t);
  actions.work = async ()=> {clock.calls++;return {type:'BLOCKED',reason:'offline'};};
  for(let i=0;i<32;i++){await shift.tick(signal);clock.now+=60000;}
  assert.equal(clock.calls,4);
  assert.equal(shift.status().outcome,'BLOCKED');
});

test('interrupted inference keeps reservations, deadline and blocks duplicate work',async t=>{
  const {clock,actions,shift,signal,open,start} = setup(t);
  actions.work = async dir=>{
    clock.calls++;
    budget(join(dir,'ledger'),undefined,2).reserve('scout','lab',8*2**30);
    throw new Error('power loss');
  };
  await assert.rejects(shift.tick(signal),/power loss/);
  const recovered = open();
  recovered.startOrResume();
  clock.now += 910000;
  await recovered.tick(signal);
  assert.equal(recovered.status().outcome,'BLOCKED');
  assert.equal(recovered.status().remaining,1);
  assert.equal(clock.calls,1);
  clock.now = start + liveMs;
  assert.equal(await recovered.tick(signal),undefined);
  assert.equal(recovered.finish().continuousWindow,false);
  assert.throws(()=>open().startOrResume(),/Closed/);
});

test('exclusive writer, partial log rejection and invalid paths',t=>{
  const {shift,open,root,actions} = setup(t);
  const release = lock(root);
  try { assert.throws(()=>lock(root),/active/); } finally { release(); }
  lock(root)();
  assert.throws(()=>openShift('../bad',actions,root),/Invalid/);
  appendFileSync(join(shift.dir,'events.jsonl'),'{');
  assert.throws(open,/Partial/);
});

test('short smoke cannot be reported as a six-hour live window',async t=>{
  const {root,clock,actions,signal} = setup(t);
  const smoke = openShift(createShift('smoke',clock.now,root),actions,root);
  smoke.startOrResume();
  await smoke.tick(signal);
  clock.now+=45000;
  await smoke.tick(signal);
  assert.equal(smoke.finish().continuousWindow,false);
  assert.equal(readFileSync(join(smoke.dir,'events.jsonl'),'utf8').includes('VERIFIED'),true);
});
