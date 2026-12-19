import assert from 'node:assert/strict';
import test from 'node:test';
import { configurationChecks, exitCode, formatReport, nodeSupported, type Check } from '../src/diagnostics.js';
import { providerConfiguration, singleRequest } from '../src/omega/provider.js';
import { dockerReadiness } from '../src/security/sandbox.js';

test('Node version floor matches package engines', () => {
  assert.equal(nodeSupported('21.99.0'), false);
  assert.equal(nodeSupported('22.17.9'), false);
  assert.equal(nodeSupported('22.18.0'), true);
  assert.equal(nodeSupported('23.0.0'), true);
});

test('provider readiness distinguishes absent, partial, offline and explicit SDK configuration', () => {
  assert.equal(providerConfiguration({}), 'absent');
  assert.equal(providerConfiguration({ OMEGA_MODEL: 'openai:example' }), 'unsupported');
  assert.equal(providerConfiguration({ OMEGA_MODEL: 'echo', OPENAI_API_KEY: 'fixture' }), 'unsupported');
  assert.equal(providerConfiguration({ OMEGA_MODEL: 'openai:example', OPENAI_API_KEY: 'fixture' }), 'configured');
  assert.equal(providerConfiguration({ OMEGA_MODEL: 'openai:example', OPENAI_API_KEY: 'fixture', OPENAI_BASE_URL: 'other' }), 'unsupported');
});

test('both diagnostic formats withhold secrets and user-supplied configuration strings', () => {
  const env = { OPENAI_API_KEY: 'private-fixture', OMEGA_MODEL: 'openai:private-fixture',
    SONAR_ORGANIZATION: 'private-fixture', SONAR_PROJECT_KEY: 'private-fixture', SONAR_TOKEN: 'private-fixture' };
  const checks = configurationChecks(env);
  assert.deepEqual(checks.map(c => c.status), ['WARNING', 'PASS']);
  assert.deepEqual(configurationChecks({}).map(c => c.status), ['NOT CONFIGURED', 'NOT CONFIGURED']);
  assert.equal(configurationChecks({ SONAR_TOKEN: 'fixture' })[1].status, 'WARNING');
  for (const json of [true, false]) assert.doesNotMatch(formatReport(checks, json), /private-fixture/);
  assert.deepEqual(JSON.parse(formatReport(checks, true)), { checks, exitCode: 0 });
});

test('hard failure takes precedence over blocked and missing integrations', () => {
  const checks: Check[] = [{ name: 'a', status: 'WARNING', detail: '' }];
  assert.equal(exitCode(checks), 0);
  checks.push({ name: 'b', status: 'BLOCKED', detail: '' });
  assert.equal(exitCode(checks), 2);
  checks.push({ name: 'c', status: 'FAIL', detail: '' });
  assert.equal(exitCode(checks), 1);
});

test('a transport failure consumes the only live request; redirects and other origins are denied', async () => {
  let calls = 0;
  const request = singleRequest(async (_, init) => {
    calls++;
    assert.equal(init?.redirect, 'error');
    throw new Error('transport unavailable');
  });
  await assert.rejects(request('file:///'), /refused/);
  await assert.rejects(request('https://api.openai.com/v1'), /unavailable/);
  await assert.rejects(request('https://api.openai.com/v1'), /refused/);
  assert.equal(calls, 1);
});

test('Docker preflight requires Linux and an inspected immutable image ID; never pulls', () => {
  function preflight(server: string, image?: string) {
    return dockerReadiness((command, args) => {
      assert.equal(command, 'docker');
      if (args[0] === '--version') return 'Docker version 29.1.2';
      if (args[0] === 'version') return server;
      assert.deepEqual(args.slice(0, 2), ['image', 'inspect']);
      assert.match(args.at(-1)!, /^node@sha256:[a-f0-9]{64}$/);
      return image;
    });
  }
  const id = `sha256:${'a'.repeat(64)}`;
  assert.equal(preflight('windows 29.1.2', id).imageId, undefined);
  assert.equal(preflight('linux 29.1.2').imageId, undefined);
  assert.equal(preflight('linux 29.1.2', 'node:latest').imageId, undefined);
  assert.equal(preflight('linux 29.1.2', id).imageId, id);
});
