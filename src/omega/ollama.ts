import type { JsonObject, ModelProvider } from '@future-agi/omega-core';

// Independent of OMEGA_MODEL, hosted credentials and Ollama's configurable server address.
const origin = 'http://127.0.0.1:11434';
export const localDefaults = { model: 'qwen3:4b', timeoutMs: 90_000 };

export interface LocalModel {
  model: string;
  digest: string;
  timeoutMs: number;
}

type Readiness = { ready: true; local: LocalModel } | { ready: false; reason: string };

export async function localReadiness(env: NodeJS.ProcessEnv, transport = fetch): Promise<Readiness> {
  const model = env.OMEGA_LOCAL_MODEL?.trim() || localDefaults.model;
  const timeoutMs = Number(env.OMEGA_LOCAL_TIMEOUT_MS?.trim() || localDefaults.timeoutMs);
  if (!/^[a-z0-9][a-z0-9._-]{0,63}:[a-z0-9][a-z0-9._-]{0,63}$/.test(model) || model.includes('cloud') ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120_000) {
    return { ready: false, reason: 'Invalid local model tag or timeout' };
  }
  try {
    const response = await transport(`${origin}/api/tags`, {
      redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return { ready: false, reason: 'Ollama model listing failed' };
    const { models } = await response.json();
    if (!Array.isArray(models)) return { ready: false, reason: 'Invalid Ollama model listing' };
    const entry = models.find(item => item?.name === model);
    if (!entry || entry.remote_model || entry.remote_host || entry.details?.format !== 'gguf' ||
        !(entry.size > 0) || typeof entry.digest !== 'string' || !/^[a-f0-9]{64}$/.test(entry.digest)) {
      return { ready: false, reason: 'Required local GGUF model not found; no download attempted' };
    }
    return { ready: true, local: { model, digest: entry.digest, timeoutMs } };
  } catch {
    return { ready: false, reason: 'Cannot read Ollama metadata at 127.0.0.1:11434' };
  }
}

export class LocalInferenceError extends Error {}

// Use the native provider directly: unlike the vendor factory it does not inherit
// OLLAMA_HOST or OLLAMA_API_KEY. One attempt consumes the budget even on failure.
export async function localProvider(local: LocalModel, format: JsonObject, transport = fetch, numCtx: 1024 | 2048 = 1024): Promise<ModelProvider> {
  const { createOllamaChatProvider } = await import('@future-agi/omega-core');
  let sent = false;
  const native = createOllamaChatProvider({
    id: `ollama:${local.model}`, model: local.model, baseUrl: origin, format,
    // The synthetic turn is short. Bound KV cache memory and release the model after it.
    think: false, numCtx, keepAlive: 0, totalTimeoutMs: local.timeoutMs, timeoutMs: local.timeoutMs,
    fetch: async (input, init) => {
      if (sent || input !== `${origin}/api/chat` || init?.method !== 'POST') throw new Error('Local request refused');
      sent = true;
      const response = await transport(input, { ...init, redirect: 'error', credentials: 'omit' });
      if (!response.ok) {
        // Classify before Omega masks the provider error; never log the response body.
        const body = await response.json().catch(() => null);
        const memory = typeof body?.error === 'string' && body.error.includes('requires more system memory');
        throw new LocalInferenceError(memory ? 'Insufficient memory to load local model' : `Ollama HTTP ${response.status}`);
      }
      return response;
    },
  });
  return {
    id: native.id, supports: ['text'], billing: native.billing, honorsMaxOutputTokens: true,
    async generate(request) {
      if (request.tools.length || request.reasoningEffort) throw new Error('Unsupported local smoke request');
      const { raw, content, usage, toolCalls } = await native.generate(request);
      if (!raw || typeof raw !== 'object' || !('model' in raw) || raw.model !== local.model ||
          !('done' in raw) || raw.done !== true || !('done_reason' in raw) || raw.done_reason !== 'stop' ||
          'error' in raw || toolCalls?.length) throw new LocalInferenceError('Incomplete or unexpected local response');
      // Never forward message.thinking or the raw provider envelope into the agent trace.
      return { content, usage };
    },
  };
}
