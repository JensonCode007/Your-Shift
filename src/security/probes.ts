import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Only for trusted, fixed diagnostic commands. Never return stderr or process errors.
export function probe(command: 'git' | 'docker' | 'tirion' | 'powercfg', args: string[]): string | undefined {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['PATH', 'SystemRoot', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP']) {
    env[key] = process.env[key];
  }
  try {
    return execFileSync(command, args, {
      env, encoding: 'utf8', shell: false, windowsHide: true, timeout: 8_000,
      maxBuffer: 128 * 1024, stdio: ['ignore', 'pipe', 'pipe'], killSignal: 'SIGKILL',
    }).trim();
  } catch {
    return undefined;
  }
}

export function runRoot(kind: 'rehearsal' | 'phase-2b2' | 'live' | 'recovery' | 'sonar' | 'shifts') {
  let root = process.cwd();
  for (const name of ['runs', kind]) {
    root = resolve(root, name);
    mkdirSync(root, { recursive: true, mode: 0o700 });
    if (!lstatSync(root).isDirectory()) throw new Error('Unsafe storage directory');
  }
  return root;
}

export function rehearsalDir(prefix: 'doctor' | 'sandbox' | 'durability' | 'local' | 'proof') {
  return mkdtempSync(join(runRoot('rehearsal'), `${prefix}-`));
}
