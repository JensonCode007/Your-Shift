import { smokeSandbox } from '../security/sandbox.js';

try {
  const result = await smokeSandbox();
  console.log(JSON.stringify(result));
  process.exitCode = { PASS: 0, BLOCKED: 2, FAIL: 1 }[result.status] ?? 1;
} catch {
  console.error('FAIL: Omega DockerSandbox could not prepare, execute or clean up the isolated probe.');
  process.exitCode = 1;
}
