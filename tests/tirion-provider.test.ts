import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';
import { ProviderRegistry, type ModelProvider, type ModelRequest } from '@future-agi/omega-core';
import { createOmega } from '@future-agi/omega-sdk';
import { agentSpec } from '../src/agents/contracts.js';

const fixture = fileURLToPath(new URL('./fake-tirion.mjs', import.meta.url));
const prompt = 'Reply with exactly SHIFT_OK';
const scout = agentSpec('scout', 'offline-tirion-fixture');
const run = promisify(execFile);
const flags = [
  '--prompt', '-', '--format', 'result-json', '--deny-tool', '*', '--no-subagents',
  '--max-model-requests', '1', '--max-output-tokens', '32', '--no-memory-auto-save',
  '--shell-sandbox', 'required', '--prompt-permission-mode', 'fail-on-ask',
  '--ephemeral', '--timeout', '5',
];

// Only this synthetic Scout challenge can cross the process boundary. Nothing
// in production can select this provider or substitute a real CLI executable.
function fixtureProvider(scenario: string): ModelProvider {
  return {
    id: scout.model, supports: ['text'],
    async generate(request) {
      const users = request.messages.filter(message => message.role === 'user');
      if (request.agent.id !== scout.id || request.tools.length || users.length !== 1 ||
          users[0].content !== prompt || !isDeepStrictEqual(request.modalities, ['text'])) {
        throw new Error('Unsupported fixture request');
      }
      const { signal } = request;
      signal?.throwIfAborted();
      try {
        const operation = run(process.execPath, [fixture, scenario, ...flags], {
          shell: false, windowsHide: true, env: { SystemRoot: process.env.SystemRoot },
          signal, timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024, encoding: 'utf8',
        });
        const { child } = operation;
        child.stdin!.on('error', () => child.kill('SIGKILL')).end(users[0].content);
        const { stdout } = await operation;
        const receipt = JSON.parse(stdout);
        if (receipt.schema_version !== 1 || receipt.exit_code !== 0 || receipt.outcome?.status !== 'completed' ||
            receipt.provider !== 'fixture' || receipt.effective_model !== 'offline-scout' || receipt.model_steps !== 1 ||
            receipt.sandbox_degraded !== false || receipt.approval_bypass !== false ||
            !isDeepStrictEqual(receipt.tools, { calls: 0 }) || !isDeepStrictEqual(receipt.permissions, { asks: 0 }) ||
            !isDeepStrictEqual(receipt.effective_restrictions, {
              deny_patterns: ['*'], unmatched_deny: [], no_subagents: true,
              no_memory_auto_save: true, max_model_requests: 1, max_output_tokens: 32,
            }) || receipt.final_text !== 'SHIFT_OK') {
          throw new Error('Invalid fixture receipt');
        }
        return { content: receipt.final_text };
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') signal?.throwIfAborted();
        throw new Error('Offline fixture rejected');
      }
    },
  };
}

test('one real Omega Scout turn returns only the synthetic child answer', async t => {
  const provider = fixtureProvider('success');
  const generate = t.mock.method(provider, 'generate');
  const app = createOmega({ agents: [scout], providers: new ProviderRegistry().register(provider), maxTurns: 1 });
  const result = await app.run('scout', prompt, { signal: AbortSignal.timeout(10000) });
  assert.equal(generate.mock.callCount(), 1);
  assert.equal(result.agentId, 'scout');
  assert.equal(result.content, 'SHIFT_OK');
  assert.ok(result.traceId && result.id && !result.stopReason);
  assert.deepEqual(result.toolResults, []);
  assert.deepEqual(result.memoriesWritten, []);
});

const request: ModelRequest = {
  agent: scout, modalities: ['text'], messages: [{ role: 'user', content: prompt }], tools: [],
};

test('offline adapter rejects unsafe receipts and process failures without returning child output', async () => {
  for (const scenario of ['tools', 'unmatched', 'missing', 'degraded', 'bypass', 'extra-step', 'wrong-route',
    'partial', 'unexpected-text', 'oversized', 'bad-json', 'bad-exit']) {
    await assert.rejects(fixtureProvider(scenario).generate(request), { message: 'Offline fixture rejected' }, scenario);
  }
});

test('offline adapter refuses other input and propagates cancellation to the waiting child', async () => {
  const provider = fixtureProvider('wait');
  await assert.rejects(provider.generate({ ...request, messages: [{ role: 'user', content: '--allow-network' }] }),
    /Unsupported fixture request/);
  await assert.rejects(provider.generate({ ...request, tools: [
    { name: 'shell', description: 'Not permitted', inputSchema: { type: 'object' } },
  ] }), /Unsupported fixture request/);
  const controller = new AbortController();
  const result = provider.generate({ ...request, signal: controller.signal });
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
});
