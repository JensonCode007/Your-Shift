import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { contextFiles, descriptors, requiredAssets, validSignature } from '../scripts/stage-worker.mjs';
import { args, deadlines, gate, model, operation, sessionNotice } from '../worker/policy.mjs';
import pins from '../worker/pins.json' with { type: 'json' };

// Pure policy checks. Do not import entry.mjs, run Docker, make HTTP calls or stage real files.
const chat = JSON.stringify({ model, messages: [{ role: 'user', content: 'fixture' }], options: { num_predict: 999999 } });

test('model deadline leaves space for CLI completion and worker cleanup', () => {
  assert.equal(Number(args[args.indexOf('--timeout') + 1]) * 1000, deadlines.cli);
  assert.ok(deadlines.chat > 125000 && deadlines.chat + 20000 <= deadlines.cli);
  assert.ok(deadlines.cli < deadlines.child && deadlines.child < deadlines.worker);
  assert.ok(deadlines.worker + 30000 <= deadlines.controller);
});

test('worker admits only the controlled argv, metadata check and version check', () => {
  assert.equal(operation(['check']), 'check');
  assert.equal(operation(['tirion', '--version']), 'version');
  assert.equal(operation(['tirion', ...args]), 'generate');
  for (const argv of [['bash'], ['tirion', ...args, '--allow-network'], ['tirion', ...args.slice(1)]]) {
    assert.throws(() => operation(argv));
  }
});

test('one upstream inference maximum, including concurrent calls and failed upstream responses', () => {
  const policy = gate(true);
  assert.equal(policy.complete(), false);
  policy.forward('GET', '/api/tags', '');
  const forwarded = JSON.parse(policy.forward('POST', '/api/chat', chat));
  assert.equal(forwarded.options.num_predict, 512);
  assert.equal(forwarded.options.num_ctx, 8192);
  assert.equal(forwarded.keep_alive, 0);
  assert.equal(policy.complete(), true);
  assert.throws(() => policy.forward('POST', '/api/chat', chat));
  assert.equal(policy.complete(), false);
  assert.throws(() => gate(false).forward('POST', '/api/chat', chat));
});

test('no alternate endpoints, model substitutions, tool offers or malformed requests', () => {
  for (const path of ['/api/pull', '/api/generate', '/v1/chat/completions', '/api/chat?other', '//host/api/chat']) {
    assert.throws(() => gate(true).forward('POST', path, chat));
  }
  for (const body of ['{}', 'invalid', chat.replace(model, 'other'), 'x'.repeat(131073),
    JSON.stringify({ ...JSON.parse(chat), tools: [{}] })]) {
    assert.throws(() => gate(true).forward('POST', '/api/chat', body));
  }
});

test('staging verifies pinned release sizes, rejects untrusted signatures and unsafe model paths', () => {
  assert.equal(Object.values(pins.assets).reduce((sum, [bytes]) => sum + bytes, 0), 2071759501);
  const good = `[GNUPG:] VALIDSIG signing-key 1 2 3 4 5 6 7 8 ${pins.signer}`;
  assert.ok(validSignature(good));
  assert.ok(!validSignature(good.replace(pins.signer, 'other')));
  assert.ok(!validSignature(`[GNUPG:] EXPKEYSIG key\n${good}`));
  const config = { digest: `sha256:${'a'.repeat(64)}`, size: 5 };
  const manifest = { schemaVersion: 2, config, layers: Array(4).fill(config) };
  assert.equal(descriptors(manifest).length, 5);
  assert.throws(() => descriptors({ ...manifest, config: { ...config, digest: '../config' } }));
  assert.throws(() => descriptors({ ...manifest, layers: [] }));
});

test('Dockerfile is digest pinned, offline and unprivileged; no build commands or whole checkout copies', () => {
  const text = readFileSync(new URL('../worker/Dockerfile', import.meta.url), 'utf8');
  assert.match(text, /^FROM node@sha256:[0-9a-f]{64}$/m);
  assert.match(text, /^USER 1000:1000$/m);
  assert.doesNotMatch(text, /^(?:RUN|EXPOSE|VOLUME|COPY \.)|https?:/m);
  assert.doesNotMatch(text, /models|ollama|entry\.mjs/);
  assert.match(text, /\/opt\/shift\/ipc\.mjs/);
  assert.deepEqual(contextFiles, ['Dockerfile', 'pins.json', 'ipc.mjs', 'adapter.mjs', 'policy.mjs']);
  assert.equal(requiredAssets.length, 5);
  assert.ok(requiredAssets.every(name => name.startsWith('tirion-')));
  assert.equal(requiredAssets.reduce((sum, name) => sum + pins.assets[name][0], 0), 287823564);
});

test('offline: closed metadata and native message shapes, no duplicate keys or unsupported options', () => {
  const input = JSON.parse(chat);
  for (const body of [chat.replace('{', '{"model":"other",'), chat.replace('{', '{"mo\\u0064el":"other",'),
    ...[{ messages: [{ role: 'tool', content: 'call' }] }, { options: { arbitrary: 1 } }, { stream: 'true' },
      { images: [] }, { messages: [{ role: 'user', content: 'x', images: ['payload'] }] }, { endpoint: 'other' }]
      .map(change => JSON.stringify({ ...input, ...change }))]) {
    assert.throws(() => gate(true).forward('POST', '/api/chat', body));
  }
  const policy = gate(false);
  assert.equal(policy.forward('GET', '/api/version', ''), undefined);
  assert.equal(policy.forward('POST', '/api/show', JSON.stringify({ model })), JSON.stringify({ model }));
  assert.throws(() => policy.forward('POST', '/api/show', JSON.stringify({ model, verbose: true })));
  assert.equal(policy.complete(), false);
});

test('quiet mode permits only the exact matching session notice', () => {
  const id = 'sess_0123456789abcdef';
  const line = 'tirion: session ' + id + '\n';
  assert.ok(sessionNotice(Buffer.from(line), id));
  assert.ok(!sessionNotice(Buffer.from(line), 'sess_fedcba9876543210'));
  for (const extra of ['', line + line, line + 'warning', line.trim()]) {
    assert.ok(!sessionNotice(Buffer.from(extra), id));
  }
});
