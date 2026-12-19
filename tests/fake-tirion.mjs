// Test fixture only. No Tirion binary, provider, workspace discovery or model calls.
import assert from 'node:assert/strict';

const [scenario, ...args] = process.argv.slice(2);
assert.deepEqual(args, [
  '--prompt', '-', '--format', 'result-json', '--deny-tool', '*', '--no-subagents',
  '--max-model-requests', '1', '--max-output-tokens', '32', '--no-memory-auto-save',
  '--shell-sandbox', 'required', '--prompt-permission-mode', 'fail-on-ask',
  '--ephemeral', '--timeout', '5',
]);
let input = '';
for await (const chunk of process.stdin) input += chunk;
assert.equal(input, 'Reply with exactly SHIFT_OK');

// Deliberately synthetic v1 subset, not a captured CLI response. In particular,
// the nested activity counters must be confirmed before any real integration.
const receipt = {
  schema_version: 1, exit_code: 0, outcome: { status: 'completed' },
  provider: 'fixture', effective_model: 'offline-scout', model_steps: 1,
  sandbox_degraded: false, approval_bypass: false,
  tools: { calls: 0 }, permissions: { asks: 0 },
  effective_restrictions: {
    deny_patterns: ['*'], unmatched_deny: [], no_subagents: true,
    no_memory_auto_save: true, max_model_requests: 1, max_output_tokens: 32,
  },
  final_text: 'SHIFT_OK',
};

switch (scenario) {
  case 'success': break;
  case 'tools': receipt.tools.calls++; break;
  case 'unmatched': receipt.effective_restrictions.unmatched_deny.push('*'); break;
  case 'missing': delete receipt.effective_restrictions; break;
  case 'degraded': receipt.sandbox_degraded = true; break;
  case 'bypass': receipt.approval_bypass = true; break;
  case 'extra-step': receipt.model_steps++; break;
  case 'wrong-route': receipt.provider = 'unexpected'; break;
  case 'partial': receipt.outcome.status = 'incomplete'; break;
  case 'unexpected-text': receipt.final_text += '\n'; break;
  case 'oversized': receipt.final_text = 'x'.repeat(65537); break;
  case 'bad-json': process.stdout.write('{'); break;
  case 'bad-exit': process.exitCode = 1; break;
  case 'wait': await new Promise(resolve => setTimeout(resolve, 30000)); break;
  default: throw new Error('Unknown fixture scenario');
}
if (scenario !== 'bad-json') process.stdout.write(JSON.stringify(receipt));
