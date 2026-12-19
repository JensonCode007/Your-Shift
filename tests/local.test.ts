import assert from 'node:assert/strict';
import test from 'node:test';
import { localCheck } from '../src/diagnostics.js';
import { localProvider, localReadiness } from '../src/omega/ollama.js';
import { runLocalScout, validateScout } from '../src/omega/local-scout.js';
import { agentSpec } from '../src/agents/contracts.js';

const model = 'qwen3:4b';
const entry = { name: model, details: { format: 'gguf' }, size: 123, digest: 'a'.repeat(64) };
const answer = { buggyResult: false, expectedAssertion: { input: 18, equals: true } };
const reply = { model, message: { role: 'assistant', content: JSON.stringify(answer), thinking: 'private fixture' },
  done: true, done_reason: 'stop', prompt_eval_count: 80, eval_count: 24 };
const tags = 'http://127.0.0.1:11434/api/tags';
const chat = 'http://127.0.0.1:11434/api/chat';

test('doctor only requests local metadata; missing, remote or malformed models block without inference', async () => {
  const calls: string[] = [];
  const check = await localCheck({}, async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.redirect, 'error');
    return Response.json({ models: [entry] });
  });
  assert.equal(check.status, 'PASS');
  assert.match(check.detail, /inference not tested/);
  assert.deepEqual(calls, [tags]);
  for (const models of [null, [], [{ ...entry, name: 'qwen3:8b' }], [{ ...entry, remote_host: 'remote' }],
    [{ ...entry, digest: 'invalid' }], [{ ...entry, size: 0 }]]) {
    const result = await runLocalScout({}, async () => Response.json({ models }));
    assert.equal(result.status, 'BLOCKED');
  }
  const offline = await localCheck({}, async () => { throw new Error('private fixture'); });
  assert.equal(offline.status, 'BLOCKED');
  assert.doesNotMatch(offline.detail, /private fixture/);
});

test('local configuration refuses cloud tags, paths and unbounded timeouts before transport', async () => {
  let calls = 0;
  for (const env of [{ OMEGA_LOCAL_MODEL: 'qwen3:cloud' }, { OMEGA_LOCAL_MODEL: 'qwen3:4b-cloud' },
    { OMEGA_LOCAL_MODEL: 'host/model:4b' }, { OMEGA_LOCAL_TIMEOUT_MS: '0' },
    { OMEGA_LOCAL_TIMEOUT_MS: '120001' }, { OMEGA_LOCAL_TIMEOUT_MS: 'NaN' }]) {
    const result = await localReadiness(env, async () => { calls++; return Response.json({}); });
    assert.equal(result.ready, false);
  }
  assert.equal(calls, 0);
});

test('offline transport exercises the real Omega Ollama wire format and validates the Scout receipt', async () => {
  const calls: string[] = [];
  const result = await runLocalScout({ OLLAMA_HOST: 'https://other.invalid', OLLAMA_API_KEY: 'private fixture',
    OMEGA_MODEL: 'openai:unused', OMEGA_LOCAL_MODEL: model, OMEGA_LOCAL_TIMEOUT_MS: '25000' }, async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    assert.equal(new Headers(init?.headers).has('authorization'), false);
    if (url === tags) return Response.json({ models: [entry] });
    assert.equal(init?.method, 'POST');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, model);
    assert.equal(body.think, false);
    assert.equal(body.stream, false);
    assert.equal(body.tools, undefined);
    assert.equal(body.options.num_ctx, 1024);
    assert.equal(body.keep_alive, 0);
    assert.equal(body.options.num_predict, 160);
    assert.equal(body.format.additionalProperties, false);
    assert.deepEqual(body.format.properties.expectedAssertion.required, ['input', 'equals']);
    return Response.json(reply);
  });
  assert.deepEqual(calls, [tags, chat]);
  assert.equal(result.status, 'PASS');
  assert.equal(result.validated, true);
  assert.equal(result.timeoutMs, 25000);
  assert.ok(result.traceId && result.runId && result.latencyMs >= 0);
  assert.equal(result.provider, 'ollama:qwen3:4b');
  assert.equal(result.outputTokens, 24);
  assert.deepEqual(result.answer, answer);
  assert.doesNotMatch(JSON.stringify(result), /private fixture/);
});

test('rejects prose, reasoning, partial or incorrect assertions and extra fields', () => {
  const json = JSON.stringify(answer);
  for (const invalid of [null, '', '{', 'null', '[]', `\x60\x60\x60${json}\x60\x60\x60`, `<think>text</think>${json}`,
    ' '.repeat(2048) + json, JSON.stringify({ ...answer, extra: true }), JSON.stringify({ ...answer, buggyResult: true }),
    JSON.stringify({ ...answer, expectedAssertion: { input: 17, equals: false } })]) {
    assert.equal(validateScout(invalid), undefined);
  }
});

test('wrong models, truncation, malformed responses and transport failures cannot pass or retry', async () => {
  for (const response of [{ ...reply, model: 'other' }, { ...reply, done: false }, { ...reply, done_reason: 'length' },
    { ...reply, message: { content: 'private fixture' } }, null]) {
    let attempts = 0;
    const result = await runLocalScout({}, async url => {
      if (url === tags) return Response.json({ models: [entry] });
      attempts++;
      if (!response) throw new Error('private fixture');
      return Response.json(response);
    });
    assert.equal(result.status, 'FAIL');
    assert.equal(result.validated, false);
    assert.equal(attempts, 1);
    assert.doesNotMatch(JSON.stringify(result), /private fixture/);
  }
});

test('failed validation distinguishes each wrong field from malformed or untrusted output', async () => {
  for (const [content, reason] of [
    ['<think>private fixture</think>', 'Malformed Scout JSON'],
    [JSON.stringify({ ...answer, extra: 'private fixture' }), 'Scout schema mismatch'],
    [JSON.stringify({ ...answer, buggyResult: true }), 'Incorrect buggyResult'],
    [JSON.stringify({ ...answer, expectedAssertion: { input: 19, equals: true } }), 'Incorrect expectedAssertion.input'],
    [JSON.stringify({ ...answer, expectedAssertion: { input: 18, equals: false } }), 'Incorrect expectedAssertion.equals'],
  ]) {
    const result = await runLocalScout({}, async url => url === tags ? Response.json({ models: [entry] }) :
      Response.json({ ...reply, message: { role: 'assistant', content } }));
    assert.equal(result.status, 'FAIL');
    assert.equal(result.reason, reason);
    assert.doesNotMatch(JSON.stringify(result), /private fixture/);
  }
});

test('timeouts and memory refusals fail closed with safe diagnostics', async () => {
  for (const failure of ['timeout', 'memory']) {
    const result = await runLocalScout({}, async url => {
      if (url === tags) return Response.json({ models: [entry] });
      if (failure === 'timeout') throw new DOMException('private fixture', 'TimeoutError');
      return Response.json({ error: 'model requires more system memory (private fixture)' }, { status: 500 });
    });
    assert.equal(result.status, 'FAIL');
    assert.match(result.reason, failure === 'timeout' ? /timed out/ : /Insufficient memory/);
    assert.doesNotMatch(JSON.stringify(result), /private fixture/);
  }
});

test('a failed local POST exhausts the one-shot provider budget', async () => {
  let attempts = 0;
  const provider = await localProvider({ model, timeoutMs: 3000, digest: entry.digest }, { type: 'object' }, async () => {
    attempts++;
    throw new Error('offline');
  });
  const send = () => provider.generate({ agent: agentSpec('scout', provider.id), messages: [], tools: [], modalities: ['text'] });
  await assert.rejects(send());
  await assert.rejects(send());
  assert.equal(attempts, 1);
});
