import { fullSha } from '../proof/inspect.js';
import { setTimeout as delay } from 'node:timers/promises';

const host = 'https://sonarcloud.io';
const key = /^[A-Za-z0-9_.:-]{1,200}$/;
export class GateError extends Error {}
function requireValue(value: unknown, reason: string): asserts value {
  if (!value) throw new GateError(reason);
}
export function config(env = process.env) {
  const { SONAR_ORGANIZATION: organization, SONAR_PROJECT_KEY: product, SONAR_LAB_PROJECT_KEY: lab = '' } = env;
  requireValue(organization && product && key.test(organization) && key.test(product) &&
    (!lab || key.test(lab)) && product !== lab, 'MISSING_OR_INVALID_PROJECTS');
  return { organization, product, lab };
}

export function scannerTask(raw: string, project: string) {
  const fields = new Map<string,string>();
  for (const line of raw.split(/\r?\n/).filter(Boolean)) {
    const i = line.indexOf('=');
    requireValue(i > 0 && !fields.has(line.slice(0,i)), 'INVALID_TASK_FILE');
    fields.set(line.slice(0,i),line.slice(i+1));
  }
  const taskId = fields.get('ceTaskId');
  requireValue(fields.get('serverUrl') === host && fields.get('projectKey') === project &&
    taskId && key.test(taskId), 'TASK_BINDING_MISMATCH');
  return taskId;
}

export function cloud(token: string, transport = fetch) {
  requireValue(token && !/\s/.test(token), 'MISSING_TOKEN');
  return async (path: string, params: Record<string,string>) => {
    requireValue(/^api\/[a-z_]+\/[a-z_]+$/.test(path), 'INVALID_ENDPOINT');
    const response = await transport(host + '/' + path + '?' + new URLSearchParams(params), {
      redirect: 'error', signal: AbortSignal.timeout(10000), headers: { Authorization: 'Bearer ' + token },
    });
    requireValue(response.ok, 'SONAR_HTTP_' + response.status);
    const body = await response.text();
    requireValue(body.length < 1_000_000, 'OVERSIZED_RESPONSE');
    return JSON.parse(body);
  };
}
type ReadApi = ReturnType<typeof cloud>;
export interface Scan { project: string; revision: string; taskId: string; startedAt: number }

async function latest(read: ReadApi, scan: Scan, analysisId: string, branch: string) {
  const data = await read('api/project_analyses/search',{ project: scan.project, branch, ps: '1' });
  const item = data.analyses?.[0];
  requireValue(item?.key === analysisId && item.revision === scan.revision && fullSha(item.revision), 'STALE_OR_WRONG_REVISION');
  const time = Date.parse(item.date);
  requireValue(Number.isFinite(time) && time >= scan.startedAt - 60000 && time <= Date.now() + 60000 &&
    Date.now() - time <= 3600000, 'STALE_ANALYSIS');
  return new Date(time).toISOString();
}

// Issue search is current-project data. Keep only bounded metadata and never
// send issue descriptions, paths from other components or server prose to Scout.
export async function scoutFindings(read: ReadApi, project: string) {
  const { issues, paging } = await read('api/issues/search', { componentKeys: project, branch: 'master', resolved: 'false', ps: '100' });
  requireValue(Array.isArray(issues) && (paging?.total ?? issues.length) === issues.length, 'INVALID_FINDINGS');
  const relevant = issues.filter(i => i?.component === project + ':src/discount.js');
  requireValue(relevant.length <= 20 && relevant.every(i =>
    typeof i.rule === 'string' && key.test(i.rule) && Number.isSafeInteger(i.line) && i.line > 0 &&
    ['INFO','MINOR','MAJOR','CRITICAL','BLOCKER'].includes(i.severity)), 'INCOMPLETE_FINDINGS');
  return relevant
    .map(i => ({ file:'src/discount.js', line:i.line, rule:i.rule, severity:i.severity }));
}

export async function gate(scan: Scan, read: ReadApi, lab: boolean, wait = async () => { await delay(3000); }) {
  const { taskId, project, revision } = scan;
  requireValue(fullSha(revision) && key.test(project) && key.test(taskId), 'INVALID_SCAN');
  for (let attempt = 0; attempt < 20; attempt++) {
    const { task } = await read('api/ce/task',{ id: taskId });
    requireValue(task?.id === taskId && task.componentKey === project && task.type === 'REPORT', 'WRONG_TASK');
    if (['PENDING','IN_PROGRESS'].includes(task.status)) {
      if (attempt < 19) await wait();
      continue;
    }
    const analysisId = task.analysisId;
    requireValue(task.status === 'SUCCESS' && typeof analysisId === 'string' && key.test(analysisId), 'COMPUTE_FAILED');
    const branch = lab ? 'master' : 'main';
    const analyzedAt = await latest(read, scan, analysisId, branch);
    const { projectStatus } = await read('api/qualitygates/project_status',{ analysisId });
    const status = projectStatus?.status;
    requireValue(['OK','ERROR','WARN','NONE'].includes(status), 'UNKNOWN_GATE');
    const failed = (projectStatus.conditions ?? []).filter((c: {status:string}) => c.status !== 'OK')
      .map((c: {metricKey:string}) => typeof c.metricKey === 'string' && key.test(c.metricKey) ? c.metricKey : 'unknown');
    const findings = lab ? await scoutFindings(read, project).catch(() => null) : undefined;
    await latest(read, scan, analysisId, branch);
    return { ...scan, branch, analysisId, analyzedAt, status, failed, findings,
      dashboard: host + '/dashboard?id=' + encodeURIComponent(project),
      passed: status === 'OK' && failed.length === 0 };
  }
  throw new GateError('COMPUTE_TIMEOUT');
}
