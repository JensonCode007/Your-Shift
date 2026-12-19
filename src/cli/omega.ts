import { ProviderRegistry } from '@future-agi/omega-core';
import { createOmega } from '@future-agi/omega-sdk';
import { agentSpec, type Role } from '../agents/contracts.js';
import { providerConfiguration, smokeProvider } from '../omega/provider.js';

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--live')) {
    console.error('Usage: npm run smoke:omega [-- --live]');
    return 1;
  }
  const live = args.length === 1;
  if (live && providerConfiguration(process.env) !== 'configured') {
    console.error('BLOCKED: live SDK smoke requires OMEGA_MODEL=openai:<model> and OPENAI_API_KEY. No Echo fallback.');
    return 2;
  }
  const provider = await smokeProvider(live);
  const roles: Role[] = live ? ['scout'] : ['scout', 'engineer', 'verifier'];
  const app = createOmega({
    agents: roles.map(role => agentSpec(role, provider.id)),
    providers: new ProviderRegistry().register(provider),
    maxTurns: 1,
  });
  const prompt = 'Reply with exactly SHIFT_OK';
  for (const role of roles) {
    const result = await app.run(role, prompt, {
      modelSettings: { maxOutputTokens: 32 },
      signal: AbortSignal.timeout(25_000),
    });
    const expected = live ? 'SHIFT_OK' : `Echo: ${prompt}`;
    if (result.agentId !== role || result.content !== expected || !result.traceId || !result.id ||
        result.stopReason || result.toolResults.length || result.memoriesWritten.length) {
      throw new Error('Unexpected smoke receipt');
    }
    console.log(JSON.stringify({ status: 'PASS', mode: live ? 'live OpenAI' : 'offline deterministic Echo',
      role, runId: result.id, traceId: result.traceId }));
  }
  return 0;
}

try {
  process.exitCode = await main();
} catch {
  console.error('FAIL: Omega run failed or returned an unexpected receipt. Provider output withheld.');
  process.exitCode = 1;
}
