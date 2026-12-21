import { runDueOmegaDurableTaskSchedules } from '@future-agi/omega-core';
import { appendFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { freemem } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { budget } from './budget.js';
import { runRoot } from '../security/probes.js';
import { sha256 } from '../proof/inspect.js';
import { campaignSize, nextTests, type Finding } from '../proof/campaign.js';
import { checkScenario } from '../proof/scenarios.js';

export const liveMs = 6 * 3600000;
export const minMemory = 6 * 1024 + 128;
export const memoryMiB = () => Math.floor(freemem()/1048576);
export type Mode = 'smoke' | 'live' | 'rehearsal';
const profiles = {
  rehearsal: { duration: 900000, cadence: 15000, heartbeat: 5000 },
  smoke: { duration: 45000, cadence: 10000, heartbeat: 5000 },
  live: { duration: liveMs, cadence: 900000, heartbeat: 60000 },
};
type State = 'START' | 'RESUME' | 'PAUSE' | 'QUEUED' | 'INSPECT' | 'DEFER' | 'DISPATCH' |
  'VERIFIED' | 'BLOCKED' | 'REJECTED' | 'UNCHANGED' | 'HEARTBEAT' | 'GAP' | 'END' |
  'PROBE_START' | 'PROBE_RESULT' | 'PROBE_FAILED';
type Detail = { key?: string; epoch?: string; jobId?: string; reason?: string; retryAt?: number;
  evidence?: string; traceId?: string; testHash?: string; remaining?: number; finding?: Finding; index?: number;
  scenario?: ReturnType<typeof checkScenario> };
type Event = Detail & { sequence: number; timestamp: string; type: State; availableMiB: number; previous: string };
export type Outcome = Detail & { type: 'VERIFIED' | 'BLOCKED' | 'REJECTED' };
export interface Actions {
  probe: (index:number,signal:AbortSignal)=>Promise<Finding>;
  inspect: () => string;
  work: (dir: string, mode: Mode, signal: AbortSignal) => Promise<Outcome>;
  now: () => number;
  memory: () => number;
}

function directory(path: string) {
  if (!lstatSync(path).isDirectory() || realpathSync.native(path) !== resolve(path)) throw new Error('Unsafe shift path');
}
function file(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4 * 1024 * 1024) throw new Error('Unsafe shift file');
}
export function lock(root: string) {
  directory(root);
  const path = join(root,'operator.sqlite');
  if (readdirSync(root).includes('operator.sqlite')) file(path);
  const db = new DatabaseSync(path);
  try { db.exec('BEGIN IMMEDIATE'); }
  catch { db.close(); throw new Error('Another shift is active'); }
  return () => db.close();
}

export function createShift(mode: Mode, now: number, root = runRoot('shifts'), extended = false) {
  if (extended && mode !== 'live') throw new Error('Extended shifts require live mode');
  directory(root);
  const dir = mkdtempSync(join(root,mode + '-'));
  const id = basename(dir);
  mkdirSync(join(dir,'ledger'),{mode:0o700});
  const manifest = { id, mode, start:now, deadline:now + (extended ? 8*3600000 : profiles[mode].duration), model:'qwen3:4b',
    limit:mode === 'smoke' ? 0 : 2, version:extended ? 2 : 1 };
  for (const [name,content] of [['manifest.json', JSON.stringify(manifest)],['events.jsonl','']]) {
    writeFileSync(join(dir,name),content,{flag:'wx',mode:0o600,flush:true});
  }
  return id;
}

export function openShift(id:string, actions: Actions, root = runRoot('shifts')) {
  if (!/^(live|smoke|rehearsal)-[a-zA-Z0-9]{6}$/.test(id)) throw new Error('Invalid shift ID');
  const dir = join(root,id);
  directory(dir);
  const ledgerDir = join(dir,'ledger');
  directory(ledgerDir);
  const manifest = join(dir,'manifest.json');
  const log = join(dir,'events.jsonl');
  file(manifest);
  file(log);
  const raw = readFileSync(manifest,'utf8');
  const { mode, start, deadline, limit, ...rest } = JSON.parse(raw) as {
    mode:Mode; start:number; deadline:number; limit:number; id:string; model:string; version:number };
  const extended = rest.version === 2 && mode === 'live';
  if (!['live','smoke','rehearsal'].includes(mode) || rest.id !== id || !id.startsWith(mode+'-') ||
      rest.model !== 'qwen3:4b' || (!extended && rest.version !== 1) || !Number.isSafeInteger(start) ||
      deadline !== start + (extended ? 8*3600000 : profiles[mode].duration) || limit !== (mode === 'smoke' ? 0 : 2)) throw new Error('Invalid manifest');
  const profile = profiles[mode];
  const planned = extended ? campaignSize : mode === 'live' ? 24 : 4;
  const entries: Event[] = [];
  let previous = sha256(raw);
  const text = readFileSync(log,'utf8');
  if (text && !text.endsWith('\n')) throw new Error('Partial shift log');
  for (const line of text.split('\n').slice(0,-1)) {
    const row: Event = JSON.parse(line);
    if (row.previous !== previous || row.sequence !== entries.length+1 ||
        !Number.isFinite(Date.parse(row.timestamp))) throw new Error('Inconsistent shift log');
    previous = sha256(line);
    entries.push(row);
  }
  const last = () => entries.at(-1);
  const find = (...types:State[]) => entries.slice().reverse().find(e => types.includes(e.type));
  const final = () => find('VERIFIED','BLOCKED','REJECTED');
  const remaining = () => mode === 'smoke' ? 0 : budget(ledgerDir,undefined,limit).remaining();
  function record(type: State, data: Detail = {}) {
    if (find('END')) throw new Error('Closed shift');
    const gap = actions.now() - (last() ? Date.parse(last()!.timestamp) : start);
    if (type !== 'GAP' && (gap < 0 || gap > 130000)) {
      record('GAP',{reason:'Clock change or missed heartbeat'});
    }
    directory(dir);
    file(log);
    const row = { ...data, type, sequence:entries.length+1, timestamp:new Date(actions.now()).toISOString(),
      availableMiB:actions.memory(), remaining:remaining(), previous };
    const line = JSON.stringify(row);
    appendFileSync(log,line+'\n',{flush:true});
    entries.push(row);
    previous = sha256(line);
  }
  function startOrResume() {
    if (!last()) record('START');
    else {
      record('RESUME');
      if (find('DISPATCH','DEFER')?.type === 'DISPATCH' && !final()) {
        // Never replay an ambiguous request, even if a worker died before writing a receipt.
        record('BLOCKED',{ reason:'Interrupted dispatch requires evidence review' });
      }
    }
  }
  function status() {
    const result = final();
    const end = find('END');
    const elapsedMs = last() ? Date.parse(last()!.timestamp) - start : 0;
    const findings = entries.flatMap(e=>e.type==='PROBE_RESULT' && e.finding ? [e.finding] : []);
    const gaps = findings.filter(f=>f.coverage==='gap');
    const missing = Array.from({length:planned},(_,i)=>i).filter(i=>!findings.some(f=>f.index===i));
    const scenarios = entries.flatMap(e=>e.type==='PROBE_RESULT' && e.scenario ? [e.scenario] : []);
    const campaign = {planned, completed:findings.length, missing, scenarios, proposed:extended ? nextTests(findings) : [],
      complete:missing.length===0 && findings.length===planned && (!extended || scenarios.length===planned),
      baseline:findings.filter(f=>f.coverage==='baseline').length,
      addedByBoundary:findings.filter(f=>f.coverage==='boundary').length,
      uncovered:gaps.length, recommendedInputs:[...new Set(gaps.map(f=>f.witness))],findings};
    const continuousWindow = mode === 'live' && !!end && elapsedMs >= deadline-start && !find('GAP','RESUME','PAUSE');
    const passed = !!end && result?.type==='VERIFIED' && campaign.complete &&
      (mode==='smoke' || (remaining()===0 && (mode==='live' ? continuousWindow : !find('GAP','RESUME','PAUSE'))));
    return { id,mode,passed,start:new Date(start).toISOString(),deadline:new Date(deadline).toISOString(),
      elapsedMs, campaign, lastEvent:last()?.type, outcome:result?.type ?? 'PENDING', detail:result ?? find('DEFER'),
      inspections:entries.filter(e=>e.type === 'INSPECT').length, remaining:remaining(),
      continuousWindow,
      model:rest.model, cost:'unavailable', humanReview:'required', logHash:previous };
  }
  function finish() {
    const result = status();
    if (result.lastEvent !== 'END') throw new Error('Shift still open');
    writeFileSync(join(dir,'report.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx',flush:true,mode:0o600});
    const c = result.campaign;
    const lines = [
      '# Regression Lab shift ' + id, '',
      mode==='smoke' ? 'Short rehearsal using recorded Tirion output. No live inference.' :
        (mode==='rehearsal' ? 'Short live rehearsal with ' : 'Live schedule with ') +
          (limit-result.remaining) + ' of ' + limit + ' local requests reserved.',
      '', 'Overall result **' + (result.passed ? 'PASS' : 'INCOMPLETE OR FAILED') + '**',
      '', 'Started ' + result.start + ' · elapsed ' + Math.round(result.elapsedMs/1000) + ' seconds',
      '', 'Proof ' + result.outcome + ' · continuous scheduled window ' + (result.continuousWindow ? 'yes' : 'no'),
      '', '## Fault checks', '',
      c.completed + ' of ' + c.planned + ' complete. Missing indices ' + (c.missing.join(', ') || 'none') + '.',
      '', 'Existing inputs detect ' + c.baseline + ' faults. Input 1000 adds ' + c.addedByBoundary +
        '. The remaining ' + c.uncovered + ' observed faults need other inputs.',
      '', 'Review suggested inputs against the accepted subtotal domain before adding tests.',
      '', '| Fault | Detected by | Example subtotal | Expected eligibility |',
      '| --- | --- | ---: | --- |',
      ...c.findings.map(f=>'| '+f.name+' | '+(f.coverage==='gap'?'additional input needed':f.coverage)+
        ' | '+f.witness+' | '+f.expected+' |'),
      ...(extended ? ['', '## Recommended tests in order of additional faults detected', '',
        'These suggestions come from the observed input matrix. Confirm the valid money range before adding tests.', '',
        ...c.proposed.map(p=>'- '+p.input+' → '+p.expected+' covers '+p.faults.join(', '))] : []),
      '', '## Separate deterministic fixtures', '',
      'Each row checks two neighboring controls and one regression. These fixtures use no model requests.', '',
      '| Fixture | Setting | Input | Original | Fixed | Expected |',
      '| --- | --- | ---: | --- | --- | --- |',
      ...c.scenarios.map(({name,setting,parameter,samples}) => {
        const {value,before,after,want} = samples[1];
        return '| '+[name,setting+' '+parameter,value,before,after,want].join(' | ')+' |';
      }),
      '', 'See report.json and events.jsonl for evidence. Human review required.', ''
    ];
    writeFileSync(join(dir,'report.md'),lines.join('\n'),{flag:'wx',flush:true,mode:0o600});
    return result;
  }
  async function tick(signal: AbortSignal) {
    const now = actions.now();
    const gap = now - Date.parse(last()!.timestamp);
    if (signal.aborted) { record('PAUSE'); return; }
    if (now >= deadline) {
      if (!final()) record('BLOCKED',{reason:find('DEFER')?.reason ?? 'Window expired without a result'});
      record('END');
      return;
    }
    const queued = find('QUEUED');
    const pending = queued && !entries.some(e => e.sequence > queued.sequence && e.type === 'INSPECT');
    if (!pending) {
      await runDueOmegaDurableTaskSchedules({
        now:new Date(now).toISOString(),limit:1,
        schedules:[{ scheduleId:id,taskId:'regression-lab',cadence:'interval',intervalMs:profile.cadence,
          lastRunAt:queued?.timestamp,lastEpochId:queued?.epoch }],
        queue:{ async queueDueTask(plan,ctx) {
          if (entries.some(e=>e.key === ctx.scheduleRunKey)) return false;
          record('QUEUED',{key:ctx.scheduleRunKey,epoch:plan.nextEpochId});
          return true;
        } },
      });
    }
    const due = find('QUEUED')!;
    const inspected = find('INSPECT');
    const deferred = find('DEFER');
    const retry = !final() && deferred?.retryAt !== undefined && now >= deferred.retryAt;
    if (due && (!inspected || inspected.sequence < due.sequence || retry)) {
      let jobId: string;
      try { jobId = actions.inspect(); }
      catch {
        record('INSPECT',{epoch:due.epoch,reason:'Lab inspection failed'});
        record('BLOCKED',{reason:'Lab inspection failed, review required'});
        return profile.heartbeat;
      }
      record('INSPECT',{jobId,epoch:due.epoch});
      if (final()) record('UNCHANGED',{jobId,reason:'Lab already handled, no new inference'});
      else if (!deferred || retry) {
        const postpone = (reason:string) => {
          const count = entries.filter(e=>e.type === 'DEFER').length;
          const delay = Math.min(profile.cadence, (mode === 'live' ? 60000 : 1000) * 2 ** Math.min(count,4));
          record('DEFER',{reason,jobId,retryAt:actions.now()+delay});
        };
        if (mode !== 'smoke' && deadline-actions.now() < 600000) record('BLOCKED',{jobId,reason:'Insufficient time for proof'});
        else if (mode !== 'smoke' && actions.memory() < minMemory) postpone('Low available memory');
        else if (actions.now() < deadline && !signal.aborted) {
          record('DISPATCH',{jobId});
          const stop = AbortSignal.any([signal,AbortSignal.timeout(Math.max(1,deadline-actions.now()))]);
          const pulse = setInterval(() => record('HEARTBEAT'),profile.heartbeat);
          const outcome = await actions.work(dir,mode,stop).finally(() => clearInterval(pulse));
          if (outcome.type === 'BLOCKED' && mode !== 'smoke' && remaining() === limit &&
              !readdirSync(dir).some(f=>f.startsWith('operation-')) &&
              entries.filter(e=>e.type === 'DISPATCH').length < 4) {
            postpone(outcome.reason ?? 'Preflight unavailable');
          } else record(outcome.type,{...outcome,jobId});
        }
      }
    } else if (gap >= profile.heartbeat) record('HEARTBEAT');
    // One deterministic probe per Omega epoch, independent of inference retries.
    const index = entries.filter(e=>e.type==='QUEUED').length - 1;
    if (index >= 0 && index < planned && !signal.aborted && actions.now()<deadline &&
        !entries.some(e=>e.type==='PROBE_START' && e.index===index) &&
        find('INSPECT')?.jobId && find('INSPECT')!.sequence > due.sequence) {
      const info = {index,epoch:due.epoch,jobId:find('INSPECT')!.jobId};
      record('PROBE_START',info);
      const stop = AbortSignal.any([signal,AbortSignal.timeout(Math.max(1,Math.min(60000,deadline-actions.now())))]);
      try {
        const finding = await actions.probe(index,stop);
        if (finding.index!==index || actions.now()>=deadline || stop.aborted) throw new Error('Invalid probe');
        const scenario = checkScenario(index);
        if (!scenario.verified) throw new Error('Unexpected fixture result');
        record('PROBE_RESULT',{...info,finding,scenario});
      } catch {
        record('PROBE_FAILED',{...info,reason:'Incomplete probe or fixture check'});
      }
    }
    if (mode==='rehearsal' && final() && index>=planned-1 && !signal.aborted) {
      record('END');
      return;
    }
    return Math.max(1,Math.min(profile.heartbeat,deadline-actions.now(),
      Date.parse(due.timestamp)+profile.cadence-actions.now(),
      final() ? Infinity : (find('DEFER')?.retryAt ?? Infinity)-actions.now()));
  }
  return { tick, startOrResume, status, finish, dir, deadline };
}
