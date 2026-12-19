// Explicit future provisioning check only. No prompt, bridge or inference path.
import { immutable, inspectWorker } from '../src/tirion/container.js';

const [id, ...extra] = process.argv.slice(2);
if (!id || extra.length || !immutable.test(id)) throw new Error('Expected one reviewed local image ID');
try {
  const result = await inspectWorker(id, AbortSignal.timeout(30000));
  console.log(JSON.stringify({ imageId: id, ...result, approval: 'REVIEW_REQUIRED' }));
} catch {
  console.error('Worker preflight failed; confirm isolation, version, required sandbox and cleanup.');
  process.exitCode = 1;
}
