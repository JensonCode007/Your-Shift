import { createLab, GitError } from '../proof/lab.js';
import { rehearse } from '../proof/rehearsal.js';

const [command, ...options] = process.argv.slice(2);
const json = options.length === 1 && options[0] === '--json';
async function main() {
  if (!['setup', 'demo', 'negative'].includes(command) || (options.length && !json)) {
    console.error('Usage: npm run <lab:setup|proof:demo|proof:negative> [-- --json]');
    return 1;
  }
  if (command === 'setup') {
    const lab = createLab();
    console.log(json ? JSON.stringify(lab) : `Regression Lab  ${lab.root}\nOriginal  ${lab.buggySha}\nFixed     ${lab.fixedSha}`);
    return 0;
  }
  if (!json) console.log('\nYOUR SHIFT  /  Regression Lab  /  local rehearsal — not autonomous generation\n');
  const report = await rehearse(command === 'negative', line => { if (!json) console.log(line); });
  if (json) console.log(JSON.stringify(report));
  if (report.verdict === 'BLOCKED') return 2;
  const expected = command === 'negative' ? report.verdict === 'REJECTED' && report.reason === 'TEST_PASSED_ON_BUGGY_REVISION' :
    report.verdict === 'LOCAL_PROOF_VERIFIED';
  return expected ? 0 : 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  const message = error instanceof GitError ? error.message : 'Lab setup or evidence storage failed. Process output withheld.';
  console.log(json ? JSON.stringify({ verdict: 'BLOCKED', message }) : `BLOCKED: ${message}`);
  process.exitCode = 2;
}
