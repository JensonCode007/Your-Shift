import { request } from 'node:http';
import pins from '../../worker/pins.json' with { type: 'json' };
import { contextSize, deadlines, model, strictJson } from '../../worker/policy.mjs';
import { Blocked } from '../omega/budget.js';

const routes = { version: '/api/version', tags: '/api/tags', show: '/api/show', chat: '/api/chat' } as const;
export type Transport = (route: keyof typeof routes, body: string | undefined, signal: AbortSignal) => Promise<string>;
const limit = 256 * 1024;
const refuse = () => new Blocked('Local Ollama response refused');

// A fresh TCP connection to a numeric loopback address. No agent, proxy, redirects,
// authentication, inherited headers, retries or URL supplied by the container.
export const loopback: Transport = (route, body, parent) => new Promise((resolve, reject) => {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(route === 'chat' ? deadlines.chat : 4000)]);
  const failure = () => signal.aborted ? new Blocked(signal.reason?.name === 'TimeoutError' ? 'TIMEOUT' : 'CANCELLED') : refuse();
  const req = request({ hostname: '127.0.0.1', port: 11434, path: routes[route], agent: false, signal,
    method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {},
  }, res => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    res.on('error', () => reject(failure()));
    if (res.statusCode !== 200 || res.headers['content-encoding'] ||
        !/^application\/(?:json|x-ndjson)(?:;|$)/i.test(res.headers['content-type'] ?? '')) {
      reject(new Blocked('Ollama HTTP or content type rejected (' + res.statusCode + ')'));
      res.destroy();
      return;
    }
    res.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > limit) res.destroy(refuse());
      else chunks.push(chunk);
    });
    res.on('end', () => {
      if (!res.complete || bytes > limit) return reject(refuse());
      try { resolve(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
      catch { reject(refuse()); }
    });
  });
  req.on('error', () => reject(failure()));
  req.end(body);
});

function parse(text: string) {
  if (Buffer.byteLength(text) > limit) throw refuse();
  try { return strictJson(text); } catch { throw refuse(); }
}

export async function pinnedTag(signal: AbortSignal, send: Transport) {
  const tags = parse(await send('tags', undefined, signal));
  const matches = Array.isArray(tags?.models) ? tags.models.filter((m: {name?: string}) => m?.name === model) : [];
  const tag = matches[0];
  if (matches.length !== 1 || tag.digest !== pins.modelDigest || tag.details?.format !== 'gguf' ||
      tag.size !== 2497293931 || tag.remote_host || tag.remote_model || (tag.model && tag.model !== model)) {
    throw new Blocked('Pinned local model unavailable or ambiguous');
  }
  return { name: model, model, digest: pins.modelDigest, size: tag.size, details: { format: 'gguf', family: 'qwen3' } };
}

// Serve a fixed, sanitized snapshot in the container. No worker metadata request
// is ever forwarded, even if the worker bypasses its own loopback adapter.
export async function metadata(signal: AbortSignal, send: Transport = loopback) {
  const tag = await pinnedTag(signal, send);
  const version = parse(await send('version', undefined, signal))?.version;
  const show = parse(await send('show', JSON.stringify({ model }), signal));
  const context = show?.model_info?.['qwen3.context_length'];
  if (version !== pins.ollamaVersion || show?.model_info?.['general.architecture'] !== 'qwen3' ||
      !Number.isSafeInteger(context) || context < contextSize || show.remote_model || show.remote_host ||
      !Array.isArray(show.capabilities) || !show.capabilities.includes('completion')) throw refuse();
  const capabilities = ['completion', 'tools', 'thinking'].filter(c => show.capabilities.includes(c));
  return { '/api/tags': { models: [tag] }, '/api/version': { version }, '/api/show': {
    capabilities, details: tag.details, model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': context },
  } };
}

function validAssistant(message: Record<string, unknown> | undefined) {
  return message?.role === 'assistant' && typeof message.content === 'string' &&
    Object.keys(message).every(k => k === 'role' || k === 'content' || k === 'thinking') &&
    (message.thinking === undefined || message.thinking === '');
}

function validCount(count: unknown, bound: number) {
  return count === undefined || (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 && count <= bound);
}

// Buffer the whole native reply before releasing any answer. Preserve JSON vs NDJSON,
// but only return validated fields. The controller later compares the CLI final text.
export function checkedReply(text: string, stream: boolean) {
  if (Buffer.byteLength(text) > limit) throw refuse();
  const lines = stream ? text.trimEnd().split('\n') : [text];
  if (lines.length > 1024) throw refuse();
  let answer = '';
  const safe = lines.map((line, index) => {
    const item = parse(line);
    const message = item?.message;
    const last = index === lines.length - 1;
    if (item?.done_reason === 'length') throw new Blocked('Ollama reached output limit');
    if (message?.thinking) throw new Blocked('Unexpected Ollama reasoning field');
    if (!validAssistant(message)) throw new Blocked('Invalid Ollama assistant message');
    if (!validCount(item?.eval_count, 512) || !validCount(item?.prompt_eval_count, contextSize - 512)) {
      throw new Blocked('Ollama token counts outside budget');
    }
    if (item?.model !== model || 'error' in item || item.done !== last || item.remote_host || item.remote_model ||
        (last ? item.done_reason !== 'stop' : !!item.done_reason) || 'tool_calls' in item) {
      throw new Blocked('Unexpected model, tool call or incomplete Ollama response');
    }
    answer += message.content;
    return JSON.stringify({ model, message: { role: 'assistant', content: message.content }, done: last,
      done_reason: item.done_reason, eval_count: item.eval_count, prompt_eval_count: item.prompt_eval_count });
  });
  if (!answer.trim() || Buffer.byteLength(answer) > 65536) throw new Blocked('Empty or oversized Ollama answer');
  return { answer, text: safe.join('\n') + (stream ? '\n' : '') };
}
