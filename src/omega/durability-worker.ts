import { appendFileSync } from 'node:fs';
import { FileOmegaDurableTaskJournalStore, runOmegaDurableTaskEpoch } from '@future-agi/omega-core';

// The parent assigns a private rehearsal directory as cwd to both workers.
const jobId = process.argv[2];
if (!process.send || !/^durability-[a-zA-Z0-9_-]+$/.test(jobId)) throw new Error('Expected a rehearsal worker');

const receipt = await runOmegaDurableTaskEpoch({
  taskId: jobId,
  epochId: 'proof-v1',
  journal: new FileOmegaDurableTaskJournalStore('omega-journal.jsonl'),
  steps: [
    {
      stepId: 'increment',
      stepKind: 'activity',
      handler() {
        appendFileSync('counter.txt', `${process.pid}\n`, { flush: true });
        return { result: process.pid };
      },
    },
    {
      stepId: 'finish',
      stepKind: 'compute',
      async handler({ priorResults }) {
        // Entering this step proves Omega already persisted the activity. Cut
        // power here, not in the middle of an ambiguous external operation.
        if (process.argv[3] === 'interrupt') {
          process.send?.({ phase: 'checkpoint', jobId, writer: priorResults.increment });
          await new Promise<void>(resolve => setTimeout(resolve, 10_000));
          throw new Error('Parent did not interrupt the worker');
        }
        return { result: priorResults.increment };
      },
    },
  ],
});

const [increment, finish] = receipt.steps;
if (receipt.status !== 'succeeded' || !increment.replayed || finish.result !== increment.result) {
  process.exitCode = 1;
} else {
  process.send({ phase: 'recovered', jobId: receipt.taskId, writer: increment.result,
    journalRecordId: increment.journalRecordId, replayed: increment.replayed });
}
