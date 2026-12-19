import { rmSync } from 'node:fs';
import { probe, rehearsalDir } from './probes.js';

export const nodeImage = 'node:22.22.2-bookworm-slim';
const pinnedImage = 'node@sha256:9f6d5975c7dca860947d3915877f85607946403fc55349f39b4bc3688448bb6e';

export function dockerReadiness(run = probe) {
  const version = run('docker', ['--version'])?.match(/^Docker version (\d+\.\d+\.\d+)/)?.[1];
  const server = version && run('docker', ['version', '--format', '{{.Server.Os}} {{.Server.Version}}']);
  const linux = server?.match(/^linux (\d+\.\d+\.\d+)/)?.[1];
  // Omega uses docker create, which can pull missing tags. Never pass it a tag.
  const image = linux && run('docker', ['image', 'inspect', '--format', '{{.Id}}', pinnedImage]);
  const imageId = image && /^sha256:[a-f0-9]{64}$/.test(image) ? image : undefined;
  return { version, linux, imageId };
}

// This fixed probe runs inside the container. Only emit the runtime version, never its environment.
const checkIsolation = `
const fs = require('node:fs');
const os = require('node:os');
if (Object.keys(os.networkInterfaces()).some(name => name !== 'lo')) process.exit(10);
if (fs.existsSync('/var/run/docker.sock') || fs.existsSync('/run/docker.sock')) process.exit(11);
if (Object.keys(process.env).some(key => /TOKEN|CREDENTIAL|SECRET|API_KEY|DOCKER_HOST/i.test(key))) process.exit(12);
process.stdout.write(process.version);
`;

export async function nodeSandbox(root: string, imageId: string, maxOutputBytes: number) {
  if (!/^sha256:[a-f0-9]{64}$/.test(imageId)) throw new Error('Immutable local image required');
  const { DockerSandbox } = await import('@future-agi/omega-core');
  return new DockerSandbox({
    mode: 'docker', root, image: imageId, network: 'none', inheritEnv: false, commandAllowlist: ['node'],
    memory: '512m', cpus: 1, timeoutMs: 30_000, maxOutputBytes,
  });
}

export async function smokeSandbox() {
  const { version, linux, imageId } = dockerReadiness();
  if (!version) return { status: 'BLOCKED', detail: 'Docker CLI unavailable' };
  if (!linux) return { status: 'BLOCKED', detail: 'Docker Linux engine unavailable or inaccessible' };
  if (!imageId) return { status: 'BLOCKED', detail: `Local ${nodeImage} required; no download attempted` };
  const root = rehearsalDir('sandbox');
  try {
    const sandbox = await nodeSandbox(root, imageId, 1024);
    const result = await sandbox.run({ command: 'node', args: ['-e', checkIsolation] });
    if (result.timedOut || result.cancelled || result.truncated || result.exitCode !== 0 ||
        result.stdout !== 'v22.22.2') {
      return { status: 'FAIL', detail: 'Isolation or runtime check failed', exitCode: result.exitCode, timedOut: result.timedOut };
    }
    return { status: 'PASS', engine: linux, imageId, node: result.stdout, network: 'none', inheritedEnv: false };
  } finally {
    rmSync(root, { recursive: true });
  }
}
