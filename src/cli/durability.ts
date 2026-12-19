import { durabilityProof } from '../omega/durability.js';

try {
  console.log(JSON.stringify({ status: 'PASS', ...await durabilityProof() }));
} catch {
  console.error('FAIL: worker termination, journal replay or counter verification failed.');
  process.exitCode = 1;
}
