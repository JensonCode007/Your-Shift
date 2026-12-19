import test from 'node:test';
import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '../src/proof/inspect.js';

const cli = 'src/cli/recovery.ts';
function ledger() {
  const path = 'runs/phase-2b2';
  return existsSync(path) ? readdirSync(path).filter(f => /^request-\d+\.json$/.test(f)).sort()
    .map(f => [f,sha256(readFileSync(join(path,f),'utf8'))]) : [];
}
function resume(id: string) {
  const run = spawnSync(process.execPath, ['--import','tsx',cli,'resume','--job',id],
    { encoding: 'utf8', windowsHide: true, timeout: 180000 });
  assert.equal(run.status,0,run.stdout + run.stderr);
  return JSON.parse(run.stdout);
}
for (const point of ['generation','sealed']) {
  test('kill after ' + point + ' and verify recorded Tirion output in a fresh process', async () => {
    const before = ledger();
    const child = fork(cli,['run','--pause-after',point],{ execArgv:['--import','tsx'], silent:true });
    const closed = once(child,'close');
    child.stderr?.pipe(process.stderr);
    child.stdout?.pipe(process.stdout);
    const timeout = setTimeout(() => child.kill('SIGKILL'),120000);
    try {
      const [ready] = await Promise.race([once(child,'message'),closed.then(() => { throw new Error('No checkpoint'); })]);
      assert.equal(ready.pid,child.pid);
      assert.equal(ready.point,point);
      assert.match(ready.id,/^[a-f0-9]{64}$/);
      assert.ok(child.kill('SIGKILL'));
      await closed;
      const dir = join('runs/recovery',ready.id);
      const seal = () => readFileSync(join(dir,'seal.json'),'utf8');
      const original = seal();
      const report = resume(ready.id);
      const { summary, decision, steps } = report;
      assert.notEqual(report.owner.pid,ready.pid);
      assert.equal(summary.originalPid,ready.pid);
      assert.equal(summary.recovery,point === 'generation' ? 'journal-replay' : 'seal-reconciliation');
      assert.equal(summary.sealHash,sha256(original));
      assert.equal(summary.invocationId,JSON.parse(original).receipt.invocationId);
      assert.equal(decision.verdict,'LOCAL_PROOF_VERIFIED');
      assert.deepEqual(steps.map((s: { outcome: string }) => s.outcome),
        ['PASS','PASS','EXPECTED_ASSERTION_FAILURE','PASS','PASS','PASS','PASS']);
      assert.deepEqual(resume(ready.id),report);
      assert.equal(seal(), original);
      assert.deepEqual(ledger(),before);
      console.log(summary.recovery, ready.id, decision.verdict, 'unchanged ledger',before.length);
    } finally { clearTimeout(timeout); if (child.exitCode === null && !child.killed) child.kill('SIGKILL'); }
  });
}
