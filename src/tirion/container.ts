import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import type { Sandbox, SandboxRunCommand } from '@future-agi/omega-core';
import pins from '../../worker/pins.json' with { type: 'json' };
import { args, posture, strictJson } from '../../worker/policy.mjs';
import { Blocked } from '../omega/budget.js';
import { sha256 } from '../proof/inspect.js';
import { bridge, type Operation } from './bridge.js';
import { launchEnv, maxBytes, timeoutMs } from './headless.js';
import { loopback } from './local.js';

const execute = promisify(execFile);
export const desktopPipe = 'npipe:////./pipe/dockerDesktopLinuxEngine';
export const immutable = /^sha256:[a-f0-9]{64}$/;
export function runArgs(id: string, name: string) {
  if (!immutable.test(id) || !/^shift-[a-f0-9-]{36}$/.test(name)) throw new Blocked('Invalid worker identity');
  return ['run', '--name', name, '--rm', '--pull=never', '--init', '--read-only', '--network=none',
    '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128', '--cpus=2', '--memory=1g',
    '--memory-swap=1g', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777', '--user', '1000:1000',
    '--log-driver=none', '--interactive', id];
}

export function clientEnvironment() {
  return { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP };
}

// An empty Docker client config avoids automatic proxy/credential injection. No
// workspace, host environment or client files are mounted into the container.
async function isolated<T>(id: string, signal: AbortSignal, run: (argv: string[], cwd: string) => Promise<T>) {
  signal.throwIfAborted();
  const name = `shift-${randomUUID()}`;
  const argv = runArgs(id, name);
  const cwd = mkdtempSync(join(tmpdir(), 'shift-client-'));
  const client = ['--config', cwd, '--host', desktopPipe];
  try {
    return await run([...client, ...argv], cwd);
  } catch (error) {
    // Closing docker.exe alone does not guarantee termination of the container.
    await execute('docker', [...client, 'container', 'kill', name], { cwd, env: clientEnvironment(),
      windowsHide: true, timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 4096 }).catch(() => undefined);
    throw error instanceof Blocked ? error : new Blocked('Worker failed; confirm container cleanup');
  } finally { rmdirSync(cwd); }
}

export function inspectWorker(id: string, signal: AbortSignal) {
  return isolated(id, signal, async (argv, cwd) => {
    const { stdout, stderr } = await execute('docker', [...argv, 'check'], { cwd, env: clientEnvironment(),
      signal, timeout: 30000, killSignal: 'SIGKILL', maxBuffer: maxBytes, windowsHide: true });
    const check = strictJson(stdout);
    if (stderr || check?.version !== `tirion ${pins.tirionVersion}` || check.inference !== false ||
        check.sandbox !== posture) throw new Blocked('Worker readiness refused');
    return { version: pins.tirionVersion, sandbox: check.sandbox, sandboxHash: sha256(check.sandbox) };
  });
}

function denied(): never { throw new Blocked('Worker filesystem access forbidden'); }

// Omega's subagent runner owns command identity and outcome. This adapter replaces
// only the one-shot Sandbox.run transport; never delegate a general Docker command.
export function ipcSandbox(id: string, op: Operation): Sandbox {
  let started = false;
  return {
    mode: 'docker', readFile: denied, writeFile: denied, listFiles: denied,
    async run(command: SandboxRunCommand) {
      if (started || command.command !== 'tirion' || command.cwd !== '.' || command.stdin !== op.prompt ||
          command.timeoutMs !== timeoutMs || command.signal !== op.signal || !isDeepStrictEqual(command.args, args) ||
          !isDeepStrictEqual(command.env, launchEnv)) throw new Blocked('Unexpected Omega subagent command');
      started = true;
      const stdout = await isolated(id, op.signal, (argv, cwd) => {
        const child = spawn('docker', [...argv, 'tirion', ...args], { cwd, env: clientEnvironment(),
          stdio: 'pipe', windowsHide: true, shell: false });
        return bridge(child, op, loopback);
      });
      return { stdout, stderr: '', exitCode: 0, timedOut: false };
    },
  };
}
