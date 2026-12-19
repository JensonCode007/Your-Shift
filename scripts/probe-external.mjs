// Offline experiment only. Pipe into Node inside the locked-down review image.
// No connection to the host bridge, no model, no user-supplied prompt or output.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { args, model, strictJson, gate } from '/opt/shift/policy.mjs';
import pins from '/opt/shift/pins.json' with { type: 'json' };

const version = execFileSync(process.execPath, ['/opt/shift/ipc.mjs', 'tirion', '--version'],
  { encoding: 'utf8', timeout: 15000 }).trim();
assert.equal(version, 'tirion ' + pins.tirionVersion);
for (const [file, expected] of Object.entries({
  'cpu.max': '200000 100000', 'memory.max': '1073741824', 'memory.swap.max': '0', 'pids.max': '128'
})) assert.equal(readFileSync('/sys/fs/cgroup/' + file, 'utf8').trim(), expected);
assert.equal(readFileSync('/proc/net/route', 'utf8').trim().split('\n').length, 1);
const argv = [...args];
const index = argv.indexOf('--shell-sandbox');
assert.ok(index >= 0 && argv[index + 1] === 'required');
argv[index + 1] = 'external';
mkdirSync('/tmp/shift-tirion/config', { recursive:true, mode:0o700 });
writeFileSync('/tmp/shift-tirion/config/user-settings.toml',
  '[provider_profiles.ollama]\n', { flag:'wx', mode:0o600 });
const fixture = JSON.stringify({ testContent: 'OFFLINE_FIXTURE' });
const prompt = 'Respond with the offline fixture only.';
let requests = 0;
const snapshot = {
  '/api/ps': { models: [] },
  '/api/version': { version: '0.17.0' },
  '/api/tags': { models: [{ name: model, model, digest: pins.modelDigest, size: 2497293931, details: {format:'gguf'} }] },
  '/api/show': { capabilities: ['completion','thinking'], model_info: { 'general.architecture':'qwen3', 'qwen3.context_length':40960 } }
};
const policy = gate(true);
const seen = [];
let promptLast = false;
const server = createServer(async (req, res) => {
  assert.equal(req.headers.host, '127.0.0.1:11434');
  assert.ok(!req.headers.authorization && seen.length < 10 && (req.url !== '/api/chat' || !seen.includes(req.url)));
  seen.push(req.url);
  let raw = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    raw += chunk;
    assert.ok(Buffer.byteLength(raw) <= 131072);
  }
  const body = raw ? strictJson(raw) : {};
  if (req.url === '/api/ps') assert.ok(req.method === 'GET' && !raw);
  else if (req.url === '/api/chat') policy.forward(req.method, req.url, raw);
  else gate(false).forward(req.method, req.url, raw);
  if (req.url !== '/api/chat') {
    assert.ok(Object.hasOwn(snapshot, req.url));
    res.writeHead(200, {'Content-Type':'application/json'});
    return res.end(JSON.stringify(snapshot[req.url]));
  }
  assert.equal(++requests, 1);
  promptLast = body.messages.at(-1).content.includes(prompt);
  assert.equal(body.messages.filter(m => m.role === 'user' && m.content.includes(prompt)).length, 1);
  res.writeHead(200, {'Content-Type':body.stream ? 'application/x-ndjson' : 'application/json'});
  res.end(JSON.stringify({ model, created_at: '2026-01-01T00:00:00Z',
    message: { role: 'assistant', content: fixture }, done: true, done_reason: 'stop' }) + '\n');
});
server.listen(11434, '127.0.0.1');
await once(server, 'listening');
try {
  const cli = promisify(execFile)('/opt/tirion/tirion', argv, {
    timeout: 20000, killSignal: 'SIGKILL', maxBuffer: 65536, cwd: '/tmp',
    env: { PATH:'/usr/local/bin:/usr/bin:/bin', HOME:'/tmp', LANG:'C.UTF-8',
      // The external-mode experiment relies on Docker --network=none.
      // Tirion rejects external mode with its own offline switch enabled.
      TIRION_HOME:'/tmp/shift-tirion', TIRION_BUILD_PROVIDER_PROFILE:'ollama',
      TIRION_BUILD_BASE_MODEL:model, OLLAMA_BASE_URL:'http://127.0.0.1:11434/api', OLLAMA_NUM_CTX:'8192', OLLAMA_KEEP_ALIVE:'0' }
  });
  cli.child.stdin.on('error', () => {}).end(prompt);
  const { stdout, stderr } = await cli;
  const r = strictJson(stdout);
  assert.ok(policy.complete());
  assert.ok(requests === 1 && r.final_text === fixture && r.tools?.calls === 0 &&
    r.sandbox_degraded === false && r.approval_bypass === false && r.model_steps === 1);
  console.log(JSON.stringify({ version, mode:'external', syntheticRequests:requests, inference:false,
    toolCalls:0, approved:false, routes:seen, promptLast, stderrBytes:Buffer.byteLength(stderr) }));
} catch (error) {
  console.error(JSON.stringify({ fixtureFailed:true, requests, code:error.code, reason:error.name }));
  process.exitCode = 1;
} finally {
  server.close();
  server.closeAllConnections();
}
