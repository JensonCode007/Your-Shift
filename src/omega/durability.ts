import { fork } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { rehearsalDir } from '../security/probes.js';

function worker(dir: string, phase: 'interrupt' | 'resume', writer?: number) {
  const jobId = basename(dir);
  return new Promise<{ pid: number; journalRecordId?: string }>((resolve, reject) => {
    const child = fork(new URL('./durability-worker.ts', import.meta.url), [jobId, phase], {
      cwd: dir, execArgv: ['--import', 'tsx'], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP },
      timeout: 30_000, killSignal: 'SIGKILL',
    });
    let confirmed = false;
    let journalRecordId: string | undefined;
    child.once('error', reject);
    child.once('message', msg => {
      if (!msg || typeof msg !== 'object' || !('phase' in msg) ||
          !('jobId' in msg) || msg.jobId !== jobId ||
          !('writer' in msg) || msg.writer !== (writer ?? child.pid)) return;
      if (phase === 'interrupt' && msg.phase === 'checkpoint') {
        confirmed = child.kill('SIGKILL');
      } else if (phase === 'resume' && msg.phase === 'recovered' &&
                 'replayed' in msg && msg.replayed === true &&
                 'journalRecordId' in msg && typeof msg.journalRecordId === 'string') {
        confirmed = true;
        journalRecordId = msg.journalRecordId;
      }
    });
    child.once('close', (code, signal) => {
      const expectedExit = phase === 'interrupt' ? signal === 'SIGKILL' : code === 0;
      if (!confirmed || !expectedExit || !child.pid) return reject(new Error(`Worker ${phase} failed`));
      resolve({ pid: child.pid, journalRecordId });
    });
  });
}

export async function durabilityProof() {
  const dir = rehearsalDir('durability');
  const first = await worker(dir, 'interrupt');
  const counter = () => readFileSync(join(dir, 'counter.txt'), 'utf8');
  const before = counter();
  if (before !== `${first.pid}\n`) throw new Error('Unexpected initial count');
  const second = await worker(dir, 'resume', first.pid);
  const after = counter();
  if (after !== before || first.pid === second.pid || !second.journalRecordId) {
    throw new Error('Activity was not replayed exactly once');
  }
  return {
    jobId: basename(dir), terminatedPid: first.pid, recoveredPid: second.pid,
    journalRecordId: second.journalRecordId, replayed: true,
    executions: after.trim().split('\n').length, evidence: dir,
  };
}
