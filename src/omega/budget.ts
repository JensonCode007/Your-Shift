import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { freemem } from 'node:os';
import { join } from 'node:path';
import { engineerEvidence } from './recovery.js';


export const phaseLimit = 6;
export class Blocked extends Error {}
export type Purpose = 'scout' | 'tirion' | 'local-smoke';

// A slot is never released, even after a crash, timeout or invalid response. Exclusive creation
// serializes competing reservations without a read-modify-write counter or stale lock recovery.
function phaseRoot() {
  if (process.cwd() !== fileURLToPath(new URL('../../', import.meta.url)).slice(0, -1)) {
    throw new Blocked('Run from the project root; alternate phase ledgers forbidden');
  }
  const runs = join(process.cwd(), 'runs');
  const root = join(runs, 'phase-2b2');
  try {
    if (lstatSync(runs).isDirectory() && lstatSync(root).isDirectory() && lstatSync(join(root, 'request-1.json')).isFile()) return root;
  } catch { /* Never bootstrap a replacement for this phase's existing ledger. */ }
  throw new Blocked('Original Phase 2B.2 ledger missing or unsafe; review required');
}

export function budget(root = phaseRoot(), reviewedHash?: string, limit = phaseLimit) {
  if (!Number.isInteger(limit) || limit < 1 || limit > phaseLimit || (reviewedHash && limit !== phaseLimit)) {
    throw new Blocked('Invalid inference limit');
  }
  function used(generationJob?: string) {
    if (!lstatSync(root).isDirectory()) throw new Blocked('Unsafe budget directory');
    const entries = readdirSync(root).sort();
    if (entries.length > limit || entries.some((name, i) => name !== `request-${i + 1}.json` ||
        !lstatSync(join(root, name)).isFile())) throw new Blocked('Invalid inference ledger; review required');
    const reviewed = generationJob && reviewedHash ?
      engineerEvidence(join(root, '..', 'live'), generationJob, phaseLimit - entries.length, reviewedHash) : undefined;
    if (reviewed && reviewed.fingerprint !== reviewedHash) throw new Blocked('Generation evidence changed');
    for (const [index, file] of entries.entries()) {
      const path = join(root, file);
      const stat = lstatSync(path);
      if (stat.size > 4096 || stat.nlink !== 1) throw new Blocked('Unsafe reservation');
      let prior;
      try { prior = JSON.parse(readFileSync(path, 'utf8')); } catch { throw new Blocked('Incomplete reservation'); }
      if (!['scout', 'local-smoke', 'tirion'].includes(prior?.purpose) || !prior.jobId || prior.attempt !== index + 1 ||
          prior.remaining !== limit - prior.attempt) throw new Blocked('Invalid reservation');
      if (prior.purpose === 'tirion' && prior.jobId === generationJob && !reviewed?.failed.includes(index + 1)) {
        throw new Blocked('Generation already reserved');
      }
    }
    return entries.length;
  }
  return {
    remaining: () => limit - used(),
    reserve(purpose: Purpose, jobId: string, freeBytes = freemem(), uniqueGeneration = false) {
      const required = uniqueGeneration ? 6 : 3;
      if (!Number.isSafeInteger(freeBytes) || freeBytes < required * 1024 ** 3) throw new Blocked(`Less than ${required} GiB free before model dispatch`);
      if (uniqueGeneration && (!jobId || purpose !== 'tirion')) throw new Blocked('Invalid generation reservation');
      // Check prior jobs and derive the exclusive filename from the SAME snapshot.
      const attempt = used(uniqueGeneration ? jobId : undefined) + 1;
      if (attempt > limit) throw new Blocked('Inference budget exhausted');
      const slot = { purpose, jobId, timestamp: new Date().toISOString(), attempt, remaining: limit - attempt, freeBytes };
      try {
        writeFileSync(join(root, `request-${attempt}.json`), JSON.stringify(slot), { flag: 'wx', mode: 0o600, flush: true });
      } catch {
        throw new Blocked('Cannot exclusively reserve inference slot');
      }
      return slot;
    },
  };
}
export type Ledger = ReturnType<typeof budget>;
