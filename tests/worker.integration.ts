// Explicit Docker integration only. No model routes, real ledger or generation authority.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { CommandSubagentRunner } from '@future-agi/omega-core';
import { freemem } from 'node:os';
import { args, model } from '../worker/policy.mjs';
import { bridge } from '../src/tirion/bridge.js';
import { clientEnvironment, desktopPipe, inspectWorker, runArgs } from '../src/tirion/container.js';
import { metadata, type Transport } from '../src/tirion/local.js';
import { targetDigest } from '../src/tirion/runner.js';
import { headlessRequest, parseReceipt } from '../src/tirion/headless.js';
import { createLab } from '../src/proof/lab.js';
import { inspectFix } from '../src/proof/inspect.js';

test('review image exchanges one synthetic chat via production IPC', async t => {
  const id = process.argv[2]!;
  const slow = process.argv[3] === '--slow';
  const signal = AbortSignal.timeout(slow ? 200000 : 45000);
  const check = await inspectWorker(id, signal);
  t.diagnostic(check.sandboxHash);
  const cwd = mkdtempSync(join(tmpdir(), 'shift-review-'));
  t.after(() => rmdirSync(cwd));
  const tag = { name: model, model, digest: targetDigest, size: 2497293931, details: { format: 'gguf' } };
  const content = JSON.stringify({testContent:'OFFLINE_FIXTURE'});
  let calls = 0;
  const send: Transport = async (route, body) => {
    if (route === 'chat') {
      assert.equal(++calls, 1);
      assert.equal(JSON.parse(body!).options.num_ctx, 8192);
      if (slow) await delay(125000, undefined, { signal });
    }
    return JSON.stringify({
      tags: {models:[tag]}, version: {version:'0.17.0'},
      show: {capabilities:['completion','tools','thinking'], model_info:{'general.architecture':'qwen3','qwen3.context_length':40960}},
      chat: {model, message:{role:'assistant',content},done:true,done_reason:'stop'}
    }[route]);
  };
  const snapshot = await metadata(signal, send);
  const lab = createLab();
  t.after(() => rmSync(lab.root, {recursive:true}));
  const request = headlessRequest(inspectFix(lab.root,lab.fixedSha,'offline'),signal);
  const prompt = request.stdin!;
  const child = spawn('docker', ['--config', cwd, '--host', desktopPipe, ...runArgs(id, 'shift-' + randomUUID()), 'tirion', ...args],
    { cwd, env:clientEnvironment(), stdio:'pipe', windowsHide:true });
  let reserved = false;
  const exchange = () => bridge(child, {signal, snapshot, prompt, reserve() {
    t.diagnostic('Available at simulated dispatch in MiB: ' + Math.floor(freemem()/2**20));
    assert.ok(!reserved);
    reserved = true;
    return { purpose:'tirion', jobId:'offline', timestamp:'fixture', attempt:1, remaining:0, freeBytes:0 };
  }}, send);
  const denied = (): never => { throw new Error('Filesystem denied'); };
  const result = await new CommandSubagentRunner().run({...request, sandbox: {
    mode:'docker', readFile:denied, writeFile:denied, listFiles:denied,
    async run(command) {
      assert.equal(command.stdin, prompt);
      assert.deepEqual(command.args, args);
      return {stdout:await exchange(),stderr:'',exitCode:0,timedOut:false};
    }
  }});
  assert.equal(result.status,'succeeded');
  const receipt = result.stdout;
  assert.ok(reserved);
  assert.equal(calls, 1);
  assert.equal(parseReceipt(receipt)?.content, 'OFFLINE_FIXTURE');
});
