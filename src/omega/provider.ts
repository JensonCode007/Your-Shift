// The 1.5.0 model factory handles OPENAI_API_KEY itself. Never read the CLI login store.
export function providerConfiguration(env: NodeJS.ProcessEnv) {
  const model = env.OMEGA_MODEL?.trim();
  if (!model && !env.OPENAI_API_KEY) return 'absent';
  if (!model || !/^openai:[a-zA-Z0-9._-]+$/.test(model) || !env.OPENAI_API_KEY?.trim() || env.OPENAI_BASE_URL) {
    return 'unsupported';
  }
  return 'configured';
}

export function singleRequest(transport: typeof fetch): typeof fetch {
  let sent = false;
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== 'https://api.openai.com' || sent) throw new Error('Smoke request refused');
    sent = true;
    return transport(input, { ...init, redirect: 'error' });
  };
}

export async function smokeProvider(live: boolean) {
  const { createProviderFromModel, EchoModelProvider } = await import('@future-agi/omega-core');
  if (!live) return new EchoModelProvider();
  const model = process.env.OMEGA_MODEL?.trim();
  if (!model || providerConfiguration(process.env) !== 'configured') {
    throw new Error('Live SDK provider not configured');
  }
  return createProviderFromModel(model, {
    retry: false,
    totalTimeoutMs: 20_000,
    fetch: singleRequest(fetch),
  });
}
