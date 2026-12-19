import { createServer } from 'node:http';
import { gate, strictJson } from './policy.mjs';

function requireValid(ok) {
  if (!ok) throw new Error('Invalid isolated worker exchange');
}

// The CLI never inherits either protocol pipe. Frames are not shell commands,
// paths, URLs, or console output, even when model content includes newlines.
export async function* frames(input) {
  let pending = Buffer.alloc(0);
  let count = 0;
  for await (const chunk of input) {
    count += chunk.length;
    requireValid(count <= 544 * 1024);
    pending = Buffer.concat([pending, chunk]);
    const end = pending.indexOf(10);
    if (end < 0) continue;
    requireValid(end === pending.length - 1);
    const line = new TextDecoder('utf-8', { fatal: true }).decode(pending.subarray(0, end));
    const parts = strictJson(line);
    requireValid(Array.isArray(parts) && parts.length === 3 && parts.every(p => typeof p === 'string') && JSON.stringify(parts) === line);
    pending = Buffer.alloc(0);
    yield parts;
  }
  requireValid(!pending.length);
}

async function body(req) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    requireValid(length <= 128 * 1024);
    chunks.push(chunk);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

export function adapter(snapshot, exchange, abort) {
  const policy = gate(true);
  const seen = new Set();
  let statusReads = 0;
  let busy = false;
  let challenge;
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 10000 }, async (req, res) => {
    try {
      const status = req.url === '/api/ps';
      requireValid(!busy && (status ? ++statusReads <= 2 : !seen.has(req.url)) && req.headers.host === '127.0.0.1:11434' &&
        !req.headers.authorization && !req.headers['proxy-authorization'] && !req.headers.cookie && !req.headers['content-encoding']);
      busy = true;
      seen.add(req.url);
      const raw = await body(req);
      if (status) requireValid(req.method === 'GET' && !raw);
      const approved = status ? undefined : policy.forward(req.method, req.url, raw);
      let text;
      let stream = false;
      if (req.url === '/api/chat') {
        stream = strictJson(approved).stream;
        const [kind, nonce, result] = await exchange(raw);
        requireValid(kind === 'reply' && nonce && result);
        challenge = nonce;
        text = result;
      } else if (status) {
        text = JSON.stringify({ models: [] });
      } else {
        requireValid(Object.hasOwn(snapshot, req.url));
        text = JSON.stringify(snapshot[req.url]);
      }
      res.writeHead(200, { 'Content-Type': stream ? 'application/x-ndjson' : 'application/json' });
      res.end(text);
      busy = false;
    } catch {
      res.destroy();
      abort();
    }
  });
  server.maxConnections = 4;
  server.on('clientError', abort);
  server.on('upgrade', abort);
  server.on('connect', abort);
  return { server, finish() {
    requireValid(!busy && policy.complete() && challenge);
    return challenge;
  } };
}
