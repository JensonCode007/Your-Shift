import { isDeepStrictEqual } from 'node:util';

export const model = 'qwen3:4b';
export const contextSize = 8192;
// Leave time for memory sampling, digest checks and cleanup at every boundary.
export const deadlines = Object.freeze({
  chat: 420_000, cli: 450_000, child: 460_000, worker: 475_000, controller: 520_000,
});
export const posture = 'docker-external-v1:network-none:readonly:seccomp:uid1000:cpu2:1GiB:pids128';
export const args = ['--mode', 'build', '--access', 'manual', '--build-provider-profile', 'ollama',
  '--build-base-model', model, '--prompt', '-', '--format', 'result-json',
  '--deny-tool', '*', '--no-subagents', '--no-memory-auto-save', '--max-model-requests', '1',
  '--prompt-permission-mode', 'fail-on-ask', '--shell-sandbox', 'external', '--quiet', '--ephemeral',
  '--max-output-tokens', '512', '--timeout', String(deadlines.cli / 1000)];

export function sessionNotice(stderr, id) {
  return typeof id === 'string' && /^sess_[a-f0-9]{16}$/.test(id) &&
    stderr.equals(Buffer.from('tirion: session ' + id + '\n'));
}

export function operation(argv) {
  if (isDeepStrictEqual(argv, ['check'])) return 'check';
  if (isDeepStrictEqual(argv, ['tirion', '--version'])) return 'version';
  if (isDeepStrictEqual(argv, ['tirion', ...args])) return 'generate';
  throw new Error('Worker command refused');
}

// JSON.parse accepts repeated names (including escape aliases). Reject ambiguous objects
// before using any parsed values. JSON.parse itself checks the full JSON grammar.
export function strictJson(text) {
  const value = JSON.parse(text);
  const stack = [];
  for (const [token, quoted, colon] of text.matchAll(/("(?:[^"\\]|\\.)*")\s*(:)?|[{}\[\]]/g)) {
    if (colon) {
      const key = JSON.parse(quoted);
      const keys = stack.at(-1);
      if (keys.has(key)) throw new Error('Duplicate key');
      keys.add(key);
    } else if (!quoted) {
      if (token === '{' || token === '[') stack.push(new Set());
      else stack.pop();
      if (stack.length > 24) throw new Error('JSON too deep');
    }
  }
  return value;
}

function fields(value, names) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(k => names.includes(k));
}

function messagesValid(messages) {
  return Array.isArray(messages) && messages.length > 0 && messages.length <= 16 &&
    messages.at(-1)?.role === 'user' && messages.every(m => fields(m, ['role', 'content']) &&
      ['user', 'system'].includes(m.role) && typeof m.content === 'string' && m.content.length > 0);
}

function validChat(body) {
  return fields(body, ['model', 'messages', 'options', 'stream', 'think', 'keep_alive', 'tools']) &&
    messagesValid(body.messages) && (body.tools === undefined || isDeepStrictEqual(body.tools, [])) &&
    (body.stream === undefined || typeof body.stream === 'boolean') &&
    (body.think === undefined || typeof body.think === 'boolean') &&
    (body.keep_alive === undefined || [0, '0', '0s'].includes(body.keep_alive)) &&
    (body.options === undefined || (fields(body.options, ['num_ctx', 'num_predict', 'temperature', 'top_p', 'seed']) &&
      Object.values(body.options).every(Number.isFinite)));
}

// Independent gate instances on both sides. Only the controller has upstream access.
export function gate(allowInference) {
  let attempts = 0;
  let refused = false;
  function deny() {
    refused = true;
    throw new Error('Worker route refused');
  }
  return {
    forward(method, path, text) {
      if (refused || attempts || typeof text !== 'string' || Buffer.byteLength(text) > 128 * 1024) return deny();
      if (method === 'GET' && (path === '/api/tags' || path === '/api/version') && !text) return;
      if (method !== 'POST' || !['/api/show', '/api/chat'].includes(path)) return deny();
      let body;
      try { body = strictJson(text); } catch { return deny(); }
      if (body?.model !== model) return deny();
      if (path === '/api/show') return fields(body, ['model']) ? JSON.stringify({ model }) : deny();
      if (!allowInference || !validChat(body)) return deny();
      attempts++;
      return JSON.stringify({ model, messages: body.messages, stream: body.stream !== false, think: false,
        options: { num_ctx: contextSize, num_predict: 512, temperature: 0 }, keep_alive: 0 });
    },
    complete: () => !refused && attempts === (allowInference ? 1 : 0),
  };
}
