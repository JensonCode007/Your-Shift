import { setTimeout as sleep } from 'node:timers/promises';
import { join, relative } from 'node:path';
import { writeFileSync } from 'node:fs';
import type { Actions } from '../omega/shift.js';

// This process never launches the signed-in desktop CLI or selects a hosted provider.
for (const name of Object.keys(process.env)) {
  if (!/^(PATH|PATHEXT|SystemRoot|WINDIR|TEMP|TMP|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|COMSPEC|SYSTEMDRIVE)$/i.test(name)) {
    delete process.env[name];
  }
}
process.env.NODE_USE_ENV_PROXY = '0';
const { runRoot, probe } = await import('../security/probes.js');
const root = runRoot('shifts');
process.env.OMEGA_HOME = join(root,'omega');
const { createShift, lock, memoryMiB, minMemory, openShift } = await import('../omega/shift.js');
const { candidate } = await import('../proof/inspect.js');
const { dockerReadiness } = await import('../security/sandbox.js');
const { Blocked } = await import('../omega/budget.js');
const { metadata } = await import('../tirion/local.js');
const { checkWorker, inspectCapacity, targetDigest } = await import('../tirion/runner.js');
const { runProof } = await import('../omega/proof-run.js');
const { recording } = await import('../omega/checkpoint.js');
const { verifier } = await import('../omega/verifier.js');
const { dockerRunner } = await import('../proof/runner.js');

const actions: Actions = {
  probe: (await import('../proof/campaign.js')).probeFault,
  now: Date.now, memory:memoryMiB,
  inspect: () => candidate().candidate.jobId,
  async work(dir,mode,signal) {
    try { return await execute(dir,mode,signal); }
    catch { return {type:'REJECTED', reason:'Unexpected execution failure, review evidence'}; }
  },
};
const execute: Actions['work'] = async (dir,mode,signal) => {
    if (mode !== 'smoke') {
      const abort = new AbortController();
      signal.addEventListener('abort',()=>abort.abort(),{once:true});
      signal.throwIfAborted();
      const { report } = await runProof([],abort,true,dir);
      return { type:report.verdict === 'LOCAL_PROOF_VERIFIED' ? 'VERIFIED' : report.verdict,
        evidence:report.evidence,reason:report.reason,testHash:report.artifactHash };
    }
    const { imageId } = dockerReadiness();
    if (!imageId) return { type:'BLOCKED',reason:'Pinned Docker verifier unavailable' };
    const inspection = candidate();
    const submission = recording(inspection);
    const steps: object[] = [];
    const decision = await verifier(inspection,submission,'run_a9db2744-f503-41a1-8361-9d554c80e0f2',
      dockerRunner(imageId,signal),step => steps.push(step),()=>{ recording(inspection); },signal);
    const path = join(dir,'recorded-verification.json');
    writeFileSync(path,JSON.stringify({ source:'recorded-tirion', decision, steps },null,2),
      {flag:'wx',mode:0o600,flush:true});
    return { type:decision.verdict === 'LOCAL_PROOF_VERIFIED' ? 'VERIFIED' : decision.verdict,
      evidence:relative(process.cwd(),path),traceId:decision.traceId,reason:decision.reason,testHash:decision.testContentHash };
};
function acSleepSeconds() {
  const power = probe('powercfg',['/query','SCHEME_CURRENT','SUB_SLEEP','STANDBYIDLE']);
  const ac = power?.match(/Current AC Power Setting Index:\s*(0x[\da-f]+)/i);
  return ac ? Number(ac[1]) : null;
}
async function check() {
  const signal = AbortSignal.timeout(60000);
  const availableMiB = memoryMiB();
  const checks = { availableMiB, requiredMiB:minMemory, docker:!!dockerReadiness().imageId,
    ollama:false, worker:false, memory:availableMiB >= minMemory, sleepSeconds:null as number|null };
  checks.sleepSeconds = acSleepSeconds();
  try { await metadata(signal); checks.ollama=true; } catch { /* report without remote fallback */ }
  try {
    const worker = inspectCapacity(targetDigest);
    await checkWorker(worker,signal);
    checks.worker=true;
  } catch (error) {
    console.log(error instanceof Blocked ? error.message : 'Worker unavailable');
  }
  checks.availableMiB = Math.min(availableMiB,memoryMiB());
  checks.memory = checks.availableMiB >= minMemory;
  console.log(JSON.stringify(checks));
  return checks.docker && checks.ollama && checks.worker && checks.memory && checks.sleepSeconds === 0 ? 0 : 2;
}
async function main() {
  const [cmd,arg,...extra] = process.argv.slice(2);
  if (extra.length || !['status','resume','live','extended','smoke','check','rehearsal'].includes(cmd) ||
      ['status','resume'].includes(cmd) !== !!arg) throw new Error('Invalid shift arguments');
  if (cmd === 'status') {
    console.log(JSON.stringify(openShift(arg,actions).status(),null,2));
    return 0;
  }
  const release = lock(root);
  try {
    if (cmd === 'check') return await check();
    const live = cmd === 'live' || cmd === 'extended';
    if (live && acSleepSeconds() !== 0) {
      throw new Error('Verify Windows AC sleep is set to Never before starting a new shift');
    }
    const id = cmd === 'resume' ? arg : createShift(cmd === 'rehearsal' ? cmd : live ? 'live' : 'smoke',Date.now(),root,cmd==='extended');
    const shift = openShift(id,actions);
    console.log('Shift',id,'Evidence',relative(process.cwd(),shift.dir));
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT',stop);
    process.once('SIGTERM',stop);
    shift.startOrResume();
    for (;;) {
      const wait = await shift.tick(controller.signal);
      if (wait === undefined) break;
      await sleep(wait,undefined,{signal:controller.signal}).catch(err => {
        if (!controller.signal.aborted) throw err;
      });
    }
    const summary = controller.signal.aborted ? shift.status() : shift.finish();
    console.log(JSON.stringify(summary,null,2));
    return summary.passed ? 0 : 2;
  } finally { release(); }
}
try { process.exitCode = await main(); }
catch (error) {
  console.error('Shift stopped. Preserve the log for review.',error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 2;
}
