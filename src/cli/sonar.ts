import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from '../proof/lab.js';
import { fullSha } from '../proof/inspect.js';
import { runRoot } from '../security/probes.js';
import { stageLab } from '../sonar/candidate.js';
import { cloud, config, gate, GateError, scannerTask } from '../sonar/cloud.js';

const env = process.env;
const action = process.argv[2];
const root = runRoot('sonar');
const receipt = join(root, 'receipt.json');
function save(data: object) {
  writeFileSync(receipt, JSON.stringify(data,null,2) + '\n', { flag:'wx', mode:0o600, flush:true });
}
function mainRevision() {
  const revision = git(process.cwd(),['rev-parse','HEAD']).trim();
  if (!fullSha(revision) || revision !== env.GITHUB_SHA || git(process.cwd(),['status','--porcelain'])) {
    throw new GateError('UNEXPECTED_CHECKOUT');
  }
  return revision;
}
async function main() {
  if (action === 'prepare') {
    console.log(JSON.stringify(stageLab(),null,2));
    return;
  }
  const projects = config();
  const lab = env.SCAN_TARGET === 'lab';
  if (!lab && env.SCAN_TARGET !== 'product') throw new GateError('INVALID_TARGET');
  if (env.GITHUB_REF !== 'refs/heads/main' || !['workflow_dispatch','push'].includes(env.GITHUB_EVENT_NAME ?? '') ||
      !env.GITHUB_OUTPUT || !env.GITHUB_RUN_ID) throw new GateError('TRUSTED_WORKFLOW_REQUIRED');
  const controller = mainRevision();
  const project = lab ? projects.lab : projects.product;
  if (!project) throw new GateError('MISSING_LAB_PROJECT');
  const manifest = lab ? stageLab() : undefined;
  if (manifest && (env.VERIFIED_PATCH !== manifest.patchHash || env.VERIFIED_TEST !== manifest.testHash ||
      env.VERIFIED_BASE !== manifest.fixedSha)) throw new GateError('MISSING_LOCAL_PROOF');
  const revision = manifest?.revision ?? controller;
  const directory = manifest?.directory ?? '.';
  const identity = { organization:projects.organization, project, revision, controller, target:env.SCAN_TARGET,
    run:env.GITHUB_RUN_ID, manifest:manifest && { ...manifest, directory:undefined } };
  const state = join(root,'scan.json');
  if (action === 'stage') {
    if (existsSync(receipt) || existsSync(join(directory,'.scannerwork','report-task.txt'))) throw new GateError('OLD_SCAN');
    writeFileSync(state,JSON.stringify({ identity, directory, startedAt:Date.now() }),{ flag:'wx' });
    for (const [k,v] of Object.entries({ directory, revision, project, organization:projects.organization })) {
      appendFileSync(env.GITHUB_OUTPUT,k + '=' + v + '\n');
    }
    return;
  }
  if (action !== 'gate') throw new GateError('INVALID_COMMAND');
  const prior = JSON.parse(readFileSync(state,'utf8'));
  if (JSON.stringify(prior.identity) !== JSON.stringify(identity) ||
      (lab ? !/^runs\/sonar\/regression-lab-[a-zA-Z0-9]{6}$/.test(prior.directory) : prior.directory !== '.')) {
    throw new GateError('MANIFEST_CHANGED');
  }
  if (lab && (git(prior.directory,['rev-parse','HEAD']).trim() !== revision ||
      git(prior.directory,['diff','HEAD','--name-only']) ||
      git(prior.directory,['ls-files','--others','--','src','tests']))) throw new GateError('SOURCE_CHANGED');
  const taskId = scannerTask(readFileSync(join(prior.directory,'.scannerwork','report-task.txt'),'utf8'),project);
  const scan = { project, revision, taskId, startedAt:prior.startedAt };
  try {
    const result = await gate(scan,cloud(env.SONAR_TOKEN ?? ''),lab);
    const outcome = !result.passed ? 'BLOCKED' : lab ? 'ELIGIBLE_FOR_HUMAN_REVIEW' : 'PRODUCT_GATE_PASSED';
    save({ ...identity, ...result, outcome, approved:false });
    console.log(outcome);
    if (!result.passed) process.exitCode = 1;
  } catch (error) {
    save({ ...identity, ...scan, outcome:'BLOCKED', reason:error instanceof GateError ? error.message : 'API_UNAVAILABLE' });
    throw error;
  }
}
main().catch(error => {
  console.error('BLOCKED',error instanceof GateError ? error.message : 'CHECKOUT_OR_SCAN_UNAVAILABLE');
  process.exitCode = 2;
});
