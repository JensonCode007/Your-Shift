import { diagnose, exitCode, formatReport } from '../diagnostics.js';

const checks = await diagnose();
console.log(formatReport(checks, process.argv.includes('--json')));
process.exitCode = exitCode(checks);
