// Trusted controller program copied into the disposable Docker workspace only. The test
// files run in separate node:test children, never in the reporter's JS context.
const { run } = require('node:test');
const { existsSync, readFileSync } = require('node:fs');
const { resolve, relative } = require('node:path');
const { networkInterfaces } = require('node:os');
const { createHash } = require('node:crypto');

if (process.version !== 'v22.22.2' || Object.keys(networkInterfaces()).some(key => key !== 'lo') ||
    existsSync('/var/run/docker.sock') || existsSync('/run/docker.sock') ||
    Object.keys(process.env).some(key => /TOKEN|CREDENTIAL|SECRET|API_KEY|DOCKER_HOST/i.test(key))) process.exit(10);

const existing = 'tests/discount.test.js';
const regression = 'tests/regression.test.js';
const files = { baseline: [existing], regression: [regression], suite: [existing, regression] }[process.argv[2]];
function digest() {
  return files.includes(regression) ? createHash('sha256').update(readFileSync(regression)).digest('hex') : null;
}

async function main() {
  const before = digest();
  const cases = [];
  let summary;
  let diagnostic = '';
  let unexpectedOutput = false;
  for await (const { type, data } of run({ files: files.map(file => resolve(file)), isolation: 'process', concurrency: 1 })) {
    if (type === 'test:summary' && !data.file) summary = data;
    if (type === 'test:stdout') unexpectedOutput = true;
    if (type === 'test:stderr') diagnostic = (diagnostic + data.message).slice(0, 8192);
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    const error = data.details.error;
    const cause = error?.cause;
    const file = relative(process.cwd(), data.file || '');
    const assertion = cause?.code === 'ERR_ASSERTION' && error.failureType === 'testCodeFailure';
    const frame = assertion && cause.stack?.split('\n').find(line => /^\s+at /.test(line));
    const assertionLine = frame && Number(frame.split(`${resolve(regression)}:`)[1]?.split(':')[0]);
    cases.push({
      name: data.name, file, line: data.line, passed: type === 'test:pass',
      ran: data.nesting === 0 && !data.skip && !data.todo && data.details.type !== 'suite',
      ...(assertion && {
        code: cause.code, operator: cause.operator, actual: cause.actual, expected: cause.expected,
        assertionLine, atBoundary: assertionLine === Number(process.argv[3]),
      }),
    });
    if (cases.length > 3) process.exit(11);
  }
  if (!summary) process.exit(12);
  // Stderr can only disqualify proof. Never forward raw output or use it to establish an assertion.
  const problem = /ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND/.test(diagnostic) ? 'MISSING_DEPENDENCY' :
    /SyntaxError:/.test(diagnostic) ? 'SYNTAX_ERROR' : diagnostic || unexpectedOutput ? 'UNTRUSTED_OUTPUT' : null;
  process.stdout.write(JSON.stringify({ node: process.version, before, after: digest(), cases, problem,
    success: summary.success, counts: summary.counts }));
  process.exitCode = summary.success ? 0 : 1;
}
main().catch(() => { process.exitCode = 13; });
