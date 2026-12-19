// Linux entrypoint only. Never inherit protocol pipes into a CLI process.
import { execFile, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, writeFileSync, mkdtempSync, readFileSync, statfsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { promisify } from 'node:util';
import { adapter, frames } from './adapter.mjs';
import { args, contextSize, deadlines, posture, sessionNotice, model, operation, strictJson } from './policy.mjs';
import pins from './pins.json' with { type: 'json' };

const binary = '/opt/tirion/tirion';
const env = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/tmp', LANG: 'C.UTF-8',
  TIRION_HOME: '/tmp/shift-tirion', TIRION_BUILD_PROVIDER_PROFILE: 'ollama',
  TIRION_BUILD_BASE_MODEL: model, OLLAMA_BASE_URL: 'http://127.0.0.1:11434/api', OLLAMA_NUM_CTX: String(contextSize), OLLAMA_KEEP_ALIVE: '0' };

function confined() {
  const status = readFileSync('/proc/self/status', 'utf8');
  const mounts = readFileSync('/proc/mounts', 'utf8');
  const limits = { 'cpu.max': '200000 100000', 'memory.max': '1073741824', 'memory.swap.max': '0', 'pids.max': '128' };
  for (const [file, expected] of Object.entries(limits)) {
    if (readFileSync('/sys/fs/cgroup/' + file, 'utf8').trim() !== expected) fail();
  }
  if (readFileSync('/proc/net/route', 'utf8').trim().split('\n').length !== 1) fail();
  const tmp = statfsSync('/tmp');
  if (process.platform !== 'linux' || process.arch !== 'x64' || process.version !== 'v22.22.2' ||
      process.getuid() !== 1000 || process.getgid() !== 1000 || Object.keys(networkInterfaces()).some(name => name !== 'lo') ||
      existsSync('/run/docker.sock') || existsSync('/var/run/docker.sock') || !/^NoNewPrivs:\s+1$/m.test(status) ||
      !/^CapEff:\s+0+$/m.test(status) || !/^Seccomp:\s+2$/m.test(status) || !/^\S+ \/ \S+ ro,/m.test(mounts) ||
      !/^tmpfs \/tmp tmpfs rw,nosuid,nodev,noexec,/m.test(mounts) || tmp.bsize * tmp.blocks > 128 * 1024 ** 2 ||
      Object.keys(process.env).some(k => /TOKEN|CREDENTIAL|SECRET|API_KEY|PROXY|DOCKER_HOST/i.test(k))) fail();
}

function fail() {
  process.stderr.write('Isolated worker failed closed.\n');
  process.exit(1);
}

const write = parts => process.stdout.write(JSON.stringify(parts) + '\n');
async function generate(cwd) {
  const input = frames(process.stdin);
  const [kind, prompt, snapshot] = (await input.next()).value;
  if (kind !== 'start' || !prompt || Buffer.byteLength(prompt) > 4096) fail();
  const relay = adapter(strictJson(snapshot), async raw => {
    write(['chat', raw]);
    return (await input.next()).value;
  }, fail);
  const { server } = relay;
  server.listen(11434, '127.0.0.1');
  await once(server, 'listening');
  const cli = promisify(execFile)(binary, args, { cwd, env, timeout: deadlines.child, killSignal: 'SIGKILL',
    encoding: 'buffer', maxBuffer: 65536, shell: false });
  cli.child.stdin.on('error', fail).end(prompt);
  const { stdout, stderr } = await cli;

  server.close();
  server.closeAllConnections();
  const receipt = new TextDecoder('utf-8', { fatal: true }).decode(stdout);
  if (!sessionNotice(stderr, strictJson(receipt).session_id)) fail();
  write(['result', relay.finish(), receipt]);
  if (!(await input.next()).done) fail();
}

async function main() {
  confined();
  const mode = operation(process.argv.slice(2));
  const cwd = mkdtempSync('/tmp/shift-');
  mkdirSync(env.TIRION_HOME + '/config', { recursive: true, mode: 0o700 });
  writeFileSync(env.TIRION_HOME + '/config/user-settings.toml', '[provider_profiles.ollama]\n',
    { flag: 'wx', mode: 0o600 });
  const options = { env, cwd, timeout: 12000, killSignal: 'SIGKILL', maxBuffer: 65536, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
  const version = execFileSync(binary, ['--version'], options).trim();
  if (version !== `tirion ${pins.tirionVersion}`) fail();
  if (mode === 'version') return process.stdout.write(version);
  if (mode === 'check') {
    const help = execFileSync(binary, [...args, '--help'], options);
    if (!help.includes('--shell-sandbox') || !help.includes('external')) fail();
    process.stdout.write(JSON.stringify({ version, inference: false, sandbox: posture }));
    return;
  }
  await generate(cwd);
}
setTimeout(fail, deadlines.worker).unref();
main().catch(fail);
