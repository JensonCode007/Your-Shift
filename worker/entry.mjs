// Container entrypoint only. Never accept commands, paths or network origins from a prompt.
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { args, gate, model, operation } from './policy.mjs';
import pins from './pins.json' with { type: 'json' };

const binary = '/opt/tirion/tirion';
const upstream = 'http://127.0.0.1:11435';
const base = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/tmp', LANG: 'C.UTF-8' };
const env = { ...base, TIRION_HOME: '/tmp/shift-tirion', TIRION_OFFLINE: '1', TIRION_BUILD_PROVIDER_PROFILE: 'ollama',
  TIRION_BUILD_BASE_MODEL: model, OLLAMA_BASE_URL: 'http://127.0.0.1:11434/api', OLLAMA_NUM_CTX: '4096', OLLAMA_KEEP_ALIVE: '0' };

function confined() {
  if (process.platform !== 'linux' || process.arch !== 'x64' || process.getuid() === 0 ||
      Object.keys(networkInterfaces()).some(name => name !== 'lo') || existsSync('/run/docker.sock') ||
      existsSync('/var/run/docker.sock') || !/^NoNewPrivs:\s+1$/m.test(readFileSync('/proc/self/status', 'utf8'))) {
    throw new Error('Expected isolated Linux worker');
  }
}

async function ready(server) {
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null || server.signalCode) break;
    const response = await fetch(`${upstream}/api/tags`, { redirect: 'error', signal: AbortSignal.timeout(500) }).catch(() => null);
    if (!response?.ok) { await delay(150); continue; }
    const { models } = await response.json();
    const item = models?.[0];
    if (models?.length !== 1 || item.name !== model || item.digest !== pins.modelDigest || item.details?.format !== 'gguf' ||
        item.remote_host || item.remote_model) throw new Error('Model identity mismatch');
    return;
  }
  throw new Error('Ollama not ready');
}

function relay(policy) {
  return createServer(async (req, res) => {
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 128 * 1024) throw new Error('Request too large');
        chunks.push(chunk);
      }
      const body = policy.forward(req.method, req.url, Buffer.concat(chunks).toString('utf8'));
      const response = await fetch(upstream + req.url, { method: req.method, body, redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(110000) });
      if (!response.ok) throw new Error('Backend refused request');
      res.writeHead(200, { 'Content-Type': response.headers.get('content-type') ?? 'application/json' });
      let received = 0;
      for await (const chunk of response.body) {
        received += chunk.length;
        if (received > 1024 * 1024) throw new Error('Response too large');
        res.write(chunk);
      }
      res.end();
    } catch {
      if (!res.headersSent) res.writeHead(403);
      res.end();
    }
  });
}

async function main() {
  confined();
  const mode = operation(process.argv.slice(2));
  const cwd = mkdtempSync('/tmp/shift-');
  const options = { env, cwd, timeout: 15000, maxBuffer: 65536, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
  if (mode === 'version') return process.stdout.write(execFileSync(binary, ['--version'], options));
  const server = spawn('/usr/bin/ollama', ['serve'], { cwd, stdio: 'ignore', env: { ...base,
    OLLAMA_MODELS: '/opt/models', OLLAMA_HOST: '127.0.0.1:11435', OLLAMA_KEEP_ALIVE: '0', OLLAMA_NUM_PARALLEL: '1',
    OLLAMA_NO_CLOUD: '1', OLLAMA_NOPRUNE: '1' } });
  const policy = gate(mode === 'generate');
  const proxy = relay(policy);
  try {
    await once(server, 'spawn');
    await ready(server);
    proxy.listen(11434, '127.0.0.1');
    await once(proxy, 'listening');
    if (mode === 'check') {
      const version = execFileSync(binary, ['--version'], options).trim();
      const sandbox = execFileSync(binary, ['--shell-sandbox', 'required', 'doctor', '--linux-sandbox'], options);
      if (!policy.complete()) throw new Error('Unexpected request during preflight');
      process.stdout.write(JSON.stringify({ version, digest: pins.modelDigest, inference: false, sandbox }));
      return;
    }
    const cli = spawn(binary, args, { env, cwd, stdio: ['inherit', 'inherit', 'inherit'], timeout: 115000, killSignal: 'SIGKILL' });
    const [code] = await once(cli, 'close');
    process.exitCode = policy.complete() ? (code ?? 143) : 1;
  } finally {
    proxy.close();
    proxy.closeAllConnections();
    server.kill('SIGKILL');
  }
}
main().catch(() => { process.stderr.write('Isolated worker failed closed.\n'); process.exitCode = 1; });
