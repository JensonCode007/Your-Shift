import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('cancelled live proof records a block without consuming a request', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'cancelled-shift-'));
  mkdirSync(join(dir, 'ledger'));
  const { runProof } = await import('../src/omega/proof-run.ts');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(runProof(['--invalid'], controller, true, dir), /Usage/);
  const { report } = await runProof([], controller, true, dir);
  assert.equal(report.verdict, 'BLOCKED');
  assert.equal(report.remaining, 2);
  assert.deepEqual(report.steps, []);
  assert.deepEqual(JSON.parse(readFileSync(join(report.evidence, 'report.json'))), JSON.parse(JSON.stringify(report)));
});

test('CLI smoke verifies the recorded handoff and all four probes in Docker', async t => {
  const results = [];
  t.mock.method(console, 'log', value => results.push(value));
  process.argv = [process.execPath, 'src/cli/shift.ts', 'smoke'];
  await import('../src/cli/shift.ts');
  assert.equal(process.exitCode, 0, String(results.at(-1)).slice(0,400));
  const summary = JSON.parse(results.at(-1));
  assert.equal(summary.passed, true);
  assert.equal(summary.campaign.completed, 4);
  assert.equal(summary.remaining, 0);
  assert.equal(summary.continuousWindow, false);
});
