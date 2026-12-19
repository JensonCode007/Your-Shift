import { writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { budget } from '../omega/budget.js';
import { runLocalScout } from '../omega/local-scout.js';
import { rehearsalDir } from '../security/probes.js';

if (process.argv.length !== 2) {
  console.error('Usage: npm run smoke:local');
  process.exitCode = 1;
} else {
  try {
    const path = join(rehearsalDir('local'), 'scout.json');
    const result = await runLocalScout(process.env, async (url, init) => {
      if (init?.method === 'POST') budget().reserve('local-smoke', basename(dirname(path)));
      return fetch(url, init);
    });
    writeFileSync(path, JSON.stringify(result, null, 2), { flag: 'wx', mode: 0o600, flush: true });
    console.log(JSON.stringify({ ...result, evidence: relative(process.cwd(), path) }));
    process.exitCode = result.status === 'PASS' ? 0 : result.status === 'BLOCKED' ? 2 : 1;
  } catch {
    console.error('FAIL: local Scout probe or evidence storage failed. Provider output withheld.');
    process.exitCode = 1;
  }
}
