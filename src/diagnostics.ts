import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { localReadiness } from './omega/ollama.js';
import { providerConfiguration } from './omega/provider.js';
import { probe, rehearsalDir } from './security/probes.js';
import { dockerReadiness, nodeImage } from './security/sandbox.js';

export type Status = 'PASS' | 'FAIL' | 'BLOCKED' | 'WARNING' | 'NOT CONFIGURED';
export interface Check { name: string; status: Status; detail: string }

export function nodeSupported(version: string) {
  const [major, minor] = version.split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 18);
}

const packages = {
  omega: [],
  'omega-core': ['ProviderRegistry', 'EchoModelProvider', 'createProviderFromModel', 'createOllamaChatProvider', 'parseAgentSpec',
    'DockerSandbox', 'CommandSubagentRunner', 'FileOmegaDurableTaskJournalStore',
    'runOmegaDurableTaskEpoch', 'planOmegaDurableTaskRecovery', 'replayOmegaDurableTaskEpoch'],
  'omega-sdk': ['createOmega', 'agent', 'tool', 'runAgent'],
  'omega-memory': ['FileMemoryStore', 'createMemoryRecord'],
};

async function packageCheck(part: string, exports: string[]): Promise<Check> {
  const name = `@future-agi/${part}`;
  try {
    const file = new URL(`../node_modules/${name}/package.json`, import.meta.url);
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    if (manifest.name !== name || manifest.version !== '1.5.0') {
      return { name, status: 'FAIL', detail: 'Expected installed version 1.5.0' };
    }
    if (exports.length) {
      const api = await import(name);
      const missing = exports.filter(key => typeof api[key] !== 'function');
      if (missing.length) return { name, status: 'FAIL', detail: `Missing: ${missing.join(', ')}` };
    }
    return { name, status: 'PASS', detail: exports.length ? '1.5.0, required exports available' : '1.5.0 CLI package' };
  } catch {
    return { name, status: 'FAIL', detail: 'Package missing or failed to load' };
  }
}

function storageCheck(): Check {
  const name = 'Persistent storage';
  try {
    const dir = rehearsalDir('doctor');
    try {
      const path = join(dir, 'probe');
      writeFileSync(path, 'shift', { flag: 'wx', flush: true });
      if (readFileSync(path, 'utf8') !== 'shift') throw new Error('Read mismatch');
    } finally {
      rmSync(dir, { recursive: true });
    }
    return { name, status: 'PASS', detail: 'runs/rehearsal write, flush, read and cleanup' };
  } catch {
    return { name, status: 'FAIL', detail: 'Unsafe or inaccessible rehearsal storage' };
  }
}

export function configurationChecks(env: NodeJS.ProcessEnv): Check[] {
  const provider = providerConfiguration(env);
  const sonar = ['SONAR_ORGANIZATION', 'SONAR_PROJECT_KEY', 'SONAR_TOKEN'].filter(key => env[key]?.trim());
  const providerStatus: Record<typeof provider, Status> = {
    configured: 'WARNING', absent: 'NOT CONFIGURED', unsupported: 'BLOCKED',
  };
  return [
    { name: 'OpenAI SDK (optional)', status: providerStatus[provider],
      detail: provider === 'configured' ? 'OpenAI SDK configuration present; live access not tested' :
        'Requires OMEGA_MODEL=openai:<model> and OPENAI_API_KEY; no custom base URL or CLI OAuth' },
    { name: 'SonarQube Cloud', status: sonar.length === 3 ? 'PASS' : sonar.length ? 'WARNING' : 'NOT CONFIGURED',
      detail: sonar.length === 3 ? 'Configuration present; remote access not tested' : 'Requires organization, project key and token' },
  ];
}

export async function localCheck(env: NodeJS.ProcessEnv, transport = fetch): Promise<Check> {
  const result = await localReadiness(env, transport);
  return { name: 'Local Ollama', status: result.ready ? 'PASS' : 'BLOCKED',
    detail: result.ready ? `${result.local.model} installed on loopback; inference not tested` : result.reason };
}

export async function diagnose(): Promise<Check[]> {
  const local = await localCheck(process.env);
  const omega = await Promise.all(Object.entries(packages).map(([part, names]) => packageCheck(part, names)));
  const git = probe('git', ['--version'])?.match(/^git version (\d+\.\d+\.\d+)/)?.[1];
  const tirion = probe('tirion', ['--version'])?.match(/^tirion (\d+(?:\.\d+){2,3}(?:\+[a-f0-9]+)?)/i)?.[1];
  const help = tirion && probe('tirion', ['--help']);
  const compatible = ['--prompt', '--format', 'result-json', '--mode', '--timeout', '--prompt-permission-mode', 'fail-on-ask']
    .every(option => help?.includes(option));
  const docker = dockerReadiness();
  const coreReady = omega.find(check => check.name === '@future-agi/omega-core')?.status === 'PASS';
  return [
    { name: 'Node.js', status: nodeSupported(process.versions.node) ? 'PASS' : 'FAIL', detail: process.version },
    ...omega,
    { name: 'Git', status: git ? 'PASS' : 'FAIL', detail: git ?? 'CLI unavailable' },
    { name: 'Tirion CLI', status: compatible ? 'PASS' : 'FAIL', detail: compatible ? `${tirion}, headless flags verified` : 'CLI unavailable or missing required options' },
    { name: 'Tirion generation', status: 'BLOCKED', detail: 'No isolated Tirion worker with an approved model route provisioned' },
    { name: 'Docker CLI', status: docker.version ? 'PASS' : 'FAIL', detail: docker.version ?? 'CLI unavailable' },
    { name: 'Docker Linux engine', status: docker.linux ? 'PASS' : 'BLOCKED', detail: docker.linux ?? 'Unavailable or inaccessible' },
    { name: 'Omega DockerSandbox', status: coreReady && docker.imageId ? 'PASS' : 'BLOCKED',
      detail: coreReady && docker.imageId ? 'Preflight only; use smoke:sandbox for execution' : `Requires Omega core, Linux engine and pinned ${nodeImage}` },
    local, ...configurationChecks(process.env), storageCheck(),
  ];
}

export function exitCode(checks: Check[]) {
  if (checks.some(check => check.status === 'FAIL')) return 1;
  return checks.some(check => ['BLOCKED', 'NOT CONFIGURED'].includes(check.status)) ? 2 : 0;
}

export function formatReport(checks: Check[], json: boolean) {
  if (json) return JSON.stringify({ checks, exitCode: exitCode(checks) });
  return checks.map(({ status, name, detail }) => `${status.padEnd(14)} ${name}: ${detail}`).join('\n');
}
