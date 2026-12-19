import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { candidate } from '../src/proof/inspect.js';
import { capture, openJob, recording } from '../src/omega/checkpoint.js';
import { authentic } from '../src/tirion/runner.js';

test('recorded handoffs never authorize live generation or concurrent replay', async () => {
  const inspection = candidate();
  assert.equal(authentic(recording(inspection).generation!), false);
  assert.throws(() => openJob(inspection,'../live'), /Invalid recovery id/);
  const id = await capture(inspection, async (point,id) => {
    if (point === 'started') assert.throws(() => openJob(inspection,id), /Manual review/);
  });
  const job = openJob(inspection,id);
  await assert.rejects(job.claim(), /still active/);
  await job.claim(true);
  await assert.rejects(job.claim(true), /EEXIST/);
  appendFileSync(join(job.dir,'omega-journal.jsonl'),'{');
  assert.throws(job.check);
  assert.throws(() => openJob(inspection,id));
});

test('changes to checkpoint, intent or recorded test block restart', async () => {
  const inspection = candidate();
  for (const name of ['checkpoint.json','intent.json','seal.json']) {
    const id = await capture(inspection, async () => {});
    const job = openJob(inspection,id);
    const path = join(job.dir,name);
    const data = JSON.parse(readFileSync(path,'utf8'));
    if (name === 'seal.json') data.content += '// edited';
    else if (name === 'intent.json') data.pid++;
    else data.journalHash = '0'.repeat(64);
    writeFileSync(path, JSON.stringify(data)+'\n');
    assert.throws(job.check);
    assert.throws(() => openJob(inspection,id));
  }
});
