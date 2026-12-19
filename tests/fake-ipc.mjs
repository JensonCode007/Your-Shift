// Offline process fixture only. No Docker, sockets, CLI, model or executable source.
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { frames, adapter } from '../worker/adapter.mjs';
import { model } from '../worker/policy.mjs';

const scenario = process.argv[2];
const input = frames(process.stdin);
const [kind, prompt, snapshot] = (await input.next()).value;
assert.equal(kind, 'start');
assert.equal(prompt, 'offline prompt');
assert.equal(process.env.SHIFT_PRIVATE_FIXTURE, undefined);
const raw = JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], stream: false });
const line = parts => JSON.stringify(parts) + '\n';
const chat = line(['chat', raw]);
const bad = {
  duplicatePrompt: line(['chat', JSON.stringify({model, messages: Array(2).fill({role:'user',content:prompt})})]),
  prefix: line(['chat', raw.replace(prompt, 'extra ' + prompt)]),
  malformed: '{\n', diagnostic: 'log ' + chat, duplicated: chat + chat, extra: line(['chat', raw, 'other']),
  wrong: line(['chat', raw.replace(model, 'other')]), malformedBody: line(['chat', '{']),
  altered: line(['chat', raw.replace(prompt, 'alternate')]), destination: line(['https://other.invalid', raw]),
  oversized: 'x'.repeat(524289), forged: line(['result', '', '{}']), utf8: Buffer.from([255, 10]),
  unknown: line(['chat', raw.replace('{', '{"endpoint":"http://other.invalid",')]),
};
if (Object.hasOwn(bad, scenario)) process.stdout.write(bad[scenario]);
else if (scenario === 'exit') process.exit(0);
else if (scenario === 'stderr') process.stderr.write(chat);
else if (scenario === 'wait') await new Promise(resolve => setTimeout(resolve, 30000));
else {
  const relay = adapter(JSON.parse(snapshot), async body => {
    const request = line(['chat', body]);
    process.stdout.write(request.slice(0, 5));
    process.stdout.write(request.slice(5));
    return (await input.next()).value;
  }, () => process.exit(2));
  function simulate(url, body) {
    const request = Object.assign(Readable.from(body ? [Buffer.from(body)] : []), {
      method: body ? 'POST' : 'GET', url, headers: { host: '127.0.0.1:11434' },
    });
    return new Promise((resolve, reject) => relay.server.emit('request', request, {
      writeHead: status => assert.equal(status, 200), end: resolve, destroy: reject,
    }));
  }
  assert.equal(JSON.parse(await simulate('/api/tags')).models.length, 1);
  assert.deepEqual(JSON.parse(await simulate('/api/ps')), {models:[]});
  if (scenario === 'statusFlood') {
    await simulate('/api/ps');
    await simulate('/api/ps');
  }
  const response = JSON.parse(await simulate('/api/chat', raw));
  assert.deepEqual(JSON.parse(await simulate('/api/ps')), {models:[]});
  const answer = response.message.content;
  const receipt = JSON.stringify({ schema_version: 1, exit_code: 0, outcome: { status: 'completed' }, stop_reason: 'end_turn',
    configured_model: model, effective_model: model, provider: 'ollama', model_steps: 1, sandbox_degraded: false,
    approval_bypass: false, tools: { calls: 0 }, permissions: { mode: 'fail-on-ask', auto_approved: 0, denied: 0 }, effective_restrictions: {
      deny_patterns: ['*'], unmatched_deny: [], no_subagents: true, no_memory_auto_save: true, max_model_requests: 1, max_output_tokens: 512,
    }, final_text: scenario === 'substitute' ? JSON.stringify({ testContent: 'different' }) : answer });
  const nonce = relay.finish();
  const payload = scenario === 'overflow' ? 'a'.repeat(65537) : receipt;
  const result = line(['result', scenario === 'nonce' ? 'forged' : nonce, payload]);
  process.stdout.write(scenario === 'repeat' ? chat : scenario === 'trailing' ? result + chat : result);
  if (scenario === 'nonzero') process.exitCode = 1;
}
process.stdin.resume();
