// All IPC peers, responses and ledgers here are private offline fixtures.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CommandSubagentRunner } from '@future-agi/omega-core';
import { args } from '../worker/policy.mjs';
import { budget, Blocked } from '../src/omega/budget.js';
import { liveEpoch } from '../src/omega/live-epoch.js';
import { bridge } from '../src/tirion/bridge.js';
import { clientEnvironment, ipcSandbox, runArgs } from '../src/tirion/container.js';
import { launchEnv, parseReceipt, timeoutMs } from '../src/tirion/headless.js';
import { checkedReply, metadata, type Transport } from '../src/tirion/local.js';
import { targetDigest } from '../src/tirion/runner.js';

const fake = fileURLToPath(new URL('./fake-ipc.mjs', import.meta.url));
const model = 'qwen3:4b';
const tag = { name: model, model, digest: targetDigest, size: 2497293931, details: { format: 'gguf' } };
const contents = 'offline data\n["chat","not a control frame"]';
const reply = { model, message: { role: 'assistant', content: JSON.stringify({ testContent: contents }) }, done: true, done_reason: 'stop' };
const fixtures = {
  tags: { models: [tag, { name: 'other' }] }, version: { version: '0.17.0' }, chat: reply,
  show: { capabilities: ['completion', 'thinking'], modelfile: 'private fixture',
    model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': 40960 } },
};
const offline: Transport = async route => JSON.stringify(fixtures[route]);
const free = 7 * 1024 ** 3;
function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'shift-offline-'));
  t.after(() => rmSync(dir, { recursive: true }));
  return dir;
}

async function harness(t: TestContext) {
  const dir = temp(t);
  const snapshot = await metadata(AbortSignal.timeout(5000), offline);
  const calls: string[] = [];
  function run(scenario: string, send = offline, signal = AbortSignal.timeout(6000), job = scenario) {
    const child = spawn(process.execPath, [fake, scenario], { cwd: dir, env: clientEnvironment(), stdio: 'pipe', windowsHide: true });
    return bridge(child, { prompt: 'offline prompt', signal, snapshot,
      beforeDispatch: async () => { if (scenario === 'lowMemory') throw new Blocked('Low memory'); },
      reserve: () => budget(dir).reserve('tirion', job, free, true) },
      async (route, body, abort) => {
        calls.push(route);
        if (route === 'chat') {
          assert.ok(budget(dir).remaining() < 6);
          assert.deepEqual(JSON.parse(body!), { model, messages: [{ role: 'user', content: 'offline prompt' }],
            options: { num_predict: 512, temperature: 0, num_ctx: 8192 }, stream: false, think: false, keep_alive: 0,
            format: {type:'object',properties:{testContent:{type:'string'}},required:['testContent'],additionalProperties:false} });
        }
        return send(route, body, abort);
      });
  }
  return { run, calls, dir, snapshot };
}

test('late memory refusal precedes metadata, reservation and model dispatch', async t => {
  const {run, calls, dir} = await harness(t);
  await assert.rejects(run('lowMemory'), /Low memory/);
  assert.deepEqual(calls, []);
  assert.equal(budget(dir).remaining(), 6);
});

test('offline: real child, split frames, adapter and bounded native reply; no diagnostic or credential leakage', async t => {
  const { run, calls, dir, snapshot } = await harness(t);
  assert.doesNotMatch(JSON.stringify(snapshot), /private fixture|other/);
  assert.ok(Object.keys(clientEnvironment()).every(key => ['PATH', 'TEMP', 'TMP', 'SystemRoot'].includes(key)));
  const receipt = await run('success');
  assert.equal(parseReceipt(receipt)?.content, contents);
  assert.deepEqual(calls, ['tags', 'chat', 'tags']);
  assert.equal(budget(dir).remaining(), 5);
  await assert.rejects(run('success'), /already reserved/);
  assert.equal(calls.filter(r => r === 'chat').length, 1);
});

test('offline: real Omega command runner carries bounded IPC receipt and identity with no previews', async t => {
  const { run, snapshot } = await harness(t);
  const signal = AbortSignal.timeout(6000);
  const prompt = 'offline prompt';
  const sandbox = ipcSandbox('unapproved', { signal, prompt, snapshot, reserve: assert.fail });
  const result = await new CommandSubagentRunner().run({
    task: 'offline transport test', signal, timeoutMs, stdin: prompt, env: launchEnv, traceValueFree: true, previewChars: 0,
    profile: { id: 'tirion', runtime: 'code-agent', name: 'Tirion', command: 'tirion', args: [...args] },
    sandbox: { ...sandbox, async run(command) {
      assert.equal(command.stdin, prompt);
      assert.equal(command.signal, signal);
      assert.deepEqual(command.env, launchEnv);
      assert.deepEqual(command.args, args);
      assert.equal(command.cwd, '.');
      assert.equal(command.timeoutMs, timeoutMs);
      return { stdout: await run('omega', offline, signal), stderr: '', timedOut: false, exitCode: 0 };
    } },
  });
  assert.equal(result.status, 'succeeded');
  assert.ok(result.id);
  assert.equal(parseReceipt(result.stdout)?.content, contents);
  assert.doesNotMatch(JSON.stringify(result.evidence), /offline data|testContent/);
});

test('offline: malformed, forged, pipelined, oversized, wrong model, arbitrary route or premature EOF never dispatch', async t => {
  const { run, calls, dir } = await harness(t);
  for (const scenario of ['malformed', 'diagnostic', 'duplicated', 'extra', 'wrong', 'malformedBody', 'altered', 'destination',
    'oversized', 'forged', 'utf8', 'unknown', 'exit', 'stderr', 'duplicatePrompt', 'prefix', 'statusFlood']) {
    await assert.rejects(run(scenario), Blocked, scenario);
  }
  assert.equal(calls.includes('chat'), false);
  assert.equal(budget(dir).remaining(), 6);
});

test('offline: concurrent controllers for one job race for only one persistent reservation', async t => {
  const { run, calls, dir } = await harness(t);
  const attempts = await Promise.allSettled([run('race'), run('race')]);
  assert.equal(attempts.filter(a => a.status === 'fulfilled').length, 1);
  assert.equal(calls.filter(route => route === 'chat').length, 1);
  assert.equal(budget(dir).remaining(), 5);
});

test('offline: repeated request, mismatched answer, nonce, receipt overflow, extra bytes and failure exit all reject', async t => {
  const { run, calls, dir } = await harness(t);
  for (const scenario of ['repeat', 'substitute', 'nonce', 'overflow', 'trailing', 'nonzero']) {
    await assert.rejects(run(scenario), Blocked, scenario);
  }
  assert.equal(calls.filter(route => route === 'chat').length, 6);
  assert.equal(budget(dir).remaining(), 0);
  await assert.rejects(run('exhausted'), /exhausted/);
  assert.equal(calls.filter(route => route === 'chat').length, 6);
});

test('offline: timeout, cancellation and transport errors stop the peer without refund, retry or private errors', async t => {
  const { run, calls, dir } = await harness(t);
  await assert.rejects(run('wait', offline, AbortSignal.timeout(100)), /TIMEOUT/);
  await assert.rejects(run('wait', offline, AbortSignal.abort()), /CANCELLED/);
  const controller = new AbortController();
  await assert.rejects(run('abort', async (route, body, signal) => {
    if (route === 'chat') controller.abort();
    signal.throwIfAborted();
    return offline(route, body, signal);
  }, controller.signal), /CANCELLED/);
  await assert.rejects(run('error', async (route, body, signal) => {
    if (route === 'chat') throw new Error('private fixture');
    return offline(route, body, signal);
  }), /Invalid or incomplete/);
  assert.equal(calls.filter(route => route === 'chat').length, 2);
  assert.equal(budget(dir).remaining(), 4);
});

test('offline: digest drift before dispatch consumes nothing, after dispatch invalidates the result', async t => {
  const { run, dir } = await harness(t);
  for (const mismatch of [1, 2]) {
    let checks = 0;
    await assert.rejects(run(`drift-${mismatch}`, async (route, body, signal) => {
      if (route === 'tags' && ++checks === mismatch) return JSON.stringify({ models: [{ ...tag, digest: '0'.repeat(64) }] });
      return offline(route, body, signal);
    }), /Pinned/);
    assert.equal(budget(dir).remaining(), 7 - mismatch);
  }
});

test('offline: reject ambiguous, remote, malformed and oversized metadata and chat responses', async () => {
  for (const invalid of [null, {}, { models: [tag, tag] }, { models: [{ ...tag, remote_host: 'remote' }] }]) {
    await assert.rejects(metadata(AbortSignal.timeout(500), async () => JSON.stringify(invalid)), Blocked);
  }
  for (const raw of ['{', 'x'.repeat(262145), 'null', JSON.stringify(reply).replace('{', '{"model":"other",'),
    ...[{ model: 'other' }, { done: false }, { done_reason: 'length' }, { eval_count: 513 }, { error: 'private' },
      { message: { ...reply.message, tool_calls: [{}] } }, { message: { ...reply.message, thinking: 'private' } }]
      .map(change => JSON.stringify({ ...reply, ...change }))]) assert.throws(() => checkedReply(raw, false), Blocked);
  const chunk = { model, message: { role: 'assistant', content: 'one' }, done: false };
  const lines = [chunk, reply].map(value => JSON.stringify(value)).join('\n');
  assert.equal(checkedReply(lines, true).answer, 'one' + reply.message.content);
  assert.throws(() => checkedReply(lines + '\n' + lines, true), Blocked);
});

test('offline: sandbox denies arbitrary commands and filesystem operations, immutable Docker argv has no mounts', async t => {
  const image = `sha256:${'a'.repeat(64)}`;
  const name = `shift-${'b'.repeat(36)}`;
  const args = runArgs(image, name);
  assert.equal(args.at(-1), image);
  for (const flag of ['--read-only', '--network=none', '--pull=never', '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--pids-limit=128', '--cpus=2', '--memory=1g', '--memory-swap=1g', '--tmpfs', '1000:1000', '--log-driver=none']) assert.ok(args.includes(flag));
  assert.doesNotMatch(args.join(' '), /--env|--mount|--volume|--privileged|--publish|--device|docker.sock/);
  assert.throws(() => runArgs('some:tag', name), Blocked);
  const { snapshot } = await harness(t);
  const sandbox = ipcSandbox(image, { prompt: 'unused', snapshot, signal: AbortSignal.abort(), reserve: assert.fail });
  await assert.rejects(sandbox.run({ command: 'bash' }), Blocked);
  assert.throws(() => sandbox.readFile('file'), Blocked);
  assert.throws(() => sandbox.writeFile('file', 'test'), Blocked);
  assert.throws(() => sandbox.listFiles('.'), Blocked);
});

test('offline: native Omega epoch journals role identities and blocks competing or restarted jobs', async t => {
  const root = temp(t);
  const dir = mkdtempSync(join(root, 'proof-'));
  const order: string[] = [];
  const role = (id: string) => async () => {
    order.push(id);
    return { runId: `run-${id}`, traceId: `trace-${id}`, private: 'not journaled' };
  };
  const steps = { scout: role('scout'), engineer: role('engineer'), verifier: role('verifier') };
  const job = 'a'.repeat(64);
  const receipt = await liveEpoch(dir, job, steps);
  assert.equal(receipt.counts.journaled, 3);
  assert.equal(receipt.taskId, job);
  const journal = readFileSync(join(dir, 'omega-journal.jsonl'), 'utf8');
  assert.match(journal, /trace-engineer/);
  assert.doesNotMatch(journal, /not journaled/);
  await assert.rejects(liveEpoch(mkdtempSync(join(root, 'proof-')), job, steps), /already claimed/);
  assert.deepEqual(order, ['scout', 'engineer', 'verifier']);
  const interrupted = mkdtempSync(join(root, 'proof-'));
  const failed = { ...steps, engineer: async () => { throw new Blocked('private fixture'); } };
  await assert.rejects(liveEpoch(interrupted, 'b'.repeat(64), failed), /private fixture/);
  assert.doesNotMatch(readFileSync(join(interrupted, 'omega-journal.jsonl'), 'utf8'), /private fixture/);
  await assert.rejects(liveEpoch(interrupted, 'b'.repeat(64), steps), /already claimed/);
  assert.equal(order.at(-1), 'scout');
});

test('offline: partial ledger and insufficient free memory cannot dispatch', t => {
  const dir = temp(t);
  assert.throws(() => budget(dir).reserve('tirion', 'job', free - 2 * 1024 ** 3, true), /6 GiB/);
  writeFileSync(join(dir, 'request-1.json'), '{');
  assert.throws(() => budget(dir).reserve('tirion', 'job', free, true), /Incomplete/);
  assert.throws(() => budget(dir).remaining(), /Incomplete/);
  assert.throws(() => budget(dir).reserve('scout', 'job', free), /Incomplete/);
  assert.equal(readFileSync(join(dir, 'request-1.json'), 'utf8'), '{');
});
