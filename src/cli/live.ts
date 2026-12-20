import { runProof } from '../omega/proof-run.js';
import { Blocked } from '../omega/budget.js';

const args = process.argv.slice(2);
const json = args[0] === '--json';
if (json) args.shift();
const abort = new AbortController();
process.once('SIGINT', () => abort.abort());
process.once('SIGTERM', () => abort.abort());

async function main() {
  const { report, summary } = await runProof(args, abort, json);
  const { verdict } = report;
  console.log(json ? JSON.stringify(report) : summary.join('\n'));
  return verdict === 'BLOCKED' ? 2 : verdict === 'REJECTED' ? 1 : 0;
}

try { process.exitCode = await main(); }
catch (error) {
  const reason = error instanceof Blocked ? error.message : 'Lab, inference ledger or evidence storage unavailable';
  console.log(json ? JSON.stringify({ verdict: 'BLOCKED', reason }) : `BLOCKED: ${reason}`);
  process.exitCode = 2;
}
