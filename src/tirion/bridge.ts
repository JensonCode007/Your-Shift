import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { gate, strictJson } from '../../worker/policy.mjs';
import { Blocked, type Ledger } from '../omega/budget.js';
import { maxBytes, parseReceipt, timeoutMs } from './headless.js';
import { checkedReply, type metadata, pinnedTag, type Transport } from './local.js';

export interface Operation {
  prompt: string;
  snapshot: Awaited<ReturnType<typeof metadata>>;
  signal: AbortSignal;
  beforeDispatch?: (signal: AbortSignal) => Promise<void>;
  reserve: () => ReturnType<Ledger['reserve']>;
}

// Dedicated, non-TTY pipes. One compact JSON array per LF. No scanning for
// commands in diagnostics, the model answer, or the nested CLI result string.
const wireLimit = 512 * 1024;
const refused = () => new Blocked('Invalid or incomplete generation IPC');

function frame(bytes: Buffer) {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const value: unknown = strictJson(text);
  if (!Array.isArray(value) || JSON.stringify(value) !== text || !value.every(v => typeof v === 'string')) throw refused();
  return value as string[];
}

function approvedChat(raw: string, prompt: string) {
  const body = gate(true).forward('POST', '/api/chat', raw);
  if (!body) throw refused();
  const approved = JSON.parse(body);
  const { messages, stream } = approved;
  const matches = messages.filter((m: {content: string}) => m.content.includes(prompt));
  if (matches.length !== 1 || matches[0].role !== 'user' || matches[0].content !== prompt) throw refused();
  // Keep the CLI messages intact. Ask native Ollama for one complete object
  // and send the validated reply back as one final frame for streaming clients.
  const format = { type: 'object', properties: { testContent: { type: 'string' } },
    required: ['testContent'], additionalProperties: false };
  return { body: JSON.stringify({ ...approved, stream: false, format }), stream };
}

export function bridge(child: ChildProcessWithoutNullStreams, op: Operation, send: Transport) {
  const stop = new AbortController();
  const signal = AbortSignal.any([op.signal, stop.signal, AbortSignal.timeout(timeoutMs)]);
  return new Promise<string>((resolve, reject) => {
    let state: 'chat' | 'busy' | 'result' | 'terminal' = 'chat';
    let pending = Buffer.alloc(0);
    let total = 0;
    let answer = '';
    let receipt = '';
    let challenge = '';
    let finished = false;
    let closed = false;
    function fail(error?: unknown) {
      if (finished) return;
      finished = true;
      const reason = signal.aborted ? (signal.reason?.name === 'TimeoutError' ? 'TIMEOUT' : 'CANCELLED') : undefined;
      stop.abort();
      const failure = reason ? new Blocked(reason) : error instanceof Blocked ? error : refused();
      if (closed) return reject(failure);
      // Reap the client before releasing its private working directory on Windows.
      const deadline = setTimeout(() => reject(new Blocked('Worker termination unconfirmed')), 2000);
      child.once('close', () => { clearTimeout(deadline); reject(failure); });
      child.stdin.destroy();
      child.kill('SIGKILL');
    }
    function write(data: string[]) {
      const line = JSON.stringify(data) + '\n';
      if (Buffer.byteLength(line) > wireLimit) throw refused();
      child.stdin.write(line);
    }
    async function chat(raw: string) {
      const { body, stream } = approvedChat(raw, op.prompt);
      await op.beforeDispatch?.(signal);
      signal.throwIfAborted();
      await pinnedTag(signal, send);
      signal.throwIfAborted();
      op.reserve(); // durable exclusive write before the only inference dispatch
      const reply = checkedReply(await send('chat', body, signal), false);
      signal.throwIfAborted();
      await pinnedTag(signal, send);
      signal.throwIfAborted();
      answer = reply.answer;
      challenge = randomUUID();
      state = 'result';
      write(['reply', challenge, reply.text + (stream ? '\n' : '')]);
    }
    function accept(parts: string[]) {
      if (state === 'chat' && parts.length === 2 && parts[0] === 'chat') {
        state = 'busy'; // latch synchronously, before metadata or any async work
        void chat(parts[1]).catch(fail);
        return;
      }
      if (state !== 'result' || parts.length !== 3 || parts[0] !== 'result' || parts[1] !== challenge ||
          Buffer.byteLength(parts[2]) > maxBytes || !parseReceipt(parts[2]) ||
          strictJson(parts[2]).final_text.trim() !== answer.trim()) throw refused();
      receipt = parts[2];
      state = 'terminal';
      child.stdin.end();
    }
    child.stdout.on('data', (chunk: Buffer) => {
      if (finished) return;
      total += chunk.length;
      if (total > wireLimit || state === 'busy' || state === 'terminal') return fail();
      pending = Buffer.concat([pending, chunk]);
      const end = pending.indexOf(10);
      if (end < 0) return;
      if (end !== pending.length - 1) return fail(); // pipelining and trailing bytes
      try { accept(frame(pending.subarray(0, end))); } catch { fail(); }
      pending = Buffer.alloc(0);
    });
    for (const pipe of [child, child.stdin, child.stdout, child.stderr]) pipe.on('error', fail);
    child.stderr.on('data', () => fail());
    child.once('close', code => {
      closed = true;
      if (finished) return;
      if (code !== 0 || state !== 'terminal' || pending.length || signal.aborted) return fail();
      finished = true;
      stop.abort();
      resolve(receipt);
    });
    signal.addEventListener('abort', () => fail(), { once: true });
    if (signal.aborted || !op.prompt || Buffer.byteLength(op.prompt) > 4096) return fail();
    try { write(['start', op.prompt, JSON.stringify(op.snapshot)]); } catch { fail(); }
  });
}
