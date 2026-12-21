import { rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rehearsalDir } from '../security/probes.js';
import { dockerReadiness, nodeSandbox } from '../security/sandbox.js';
import { materialize, checkTree, checkFile } from './artifact.js';
import { sha256 } from './inspect.js';
import { labFiles, sourcePath } from './lab.js';

// Fixed, reviewable fault models. No model output or repository text is interpolated into the probe.
const faults = [
  ['exclusive','x > 1000'],
  ['early','x >= 999'],
  ['reversed','x <= 1000'],
  ['equality-only','x === 1000'],
  ['always-eligible','true'],
  ['never-eligible','false'],
  ['round','Math.round(x) >= 1000'],
  ['ceiling','Math.ceil(x) >= 1000'],
  ['cents-rounding','Math.round(x * 100) >= 100000'],
  ['float32','Math.fround(x) >= 1000'],
  ['whole-amounts','Number.isInteger(x) && x >= 1000'],
  ['truncated-boundary','Math.trunc(x) > 1000'],
  ['absolute-value','Math.abs(x) >= 1000'],
  ['zero-default','(x || 1000) >= 1000'],
  ['signed-32','(x | 0) >= 1000'],
  ['unsigned-32','(x >>> 0) >= 1000'],
  ['lexical','String(x) >= "1000"'],
  ['wrong-unit','x >= 100000'],
  ['double-conversion','x * 100 >= 1000'],
  ['upper-cap','x >= 1000 && x < 10000'],
  ['strict-next-unit','x > 1001'],
  ['last-four-digits','x % 10000 >= 1000'],
  ['zero-remainder','x >= 1000 && x % 1000 !== 0'],
  ['unsafe-bit-shift','(x << 1) >= 2000'],
  ['cash-only','x >= 1000 && Number.isInteger(x * 10)'],
  ['ten-percent-buffer','x >= 1100'],
  ['single-voucher','x >= 1000 && x < 2000'],
  ['rounded-hundreds','Math.round(x / 100) >= 10'],
  ['leading-digit','x >= 1000 && String(x).startsWith("1")'],
  ['maximum-excluded','x >= 1000 && x < Number.MAX_SAFE_INTEGER'],
  ['five-cent-rounding','Math.round(x * 20) >= 20000'],
  ['unit-discount','x >= 1000 || x === 1'],
] as const;
export const campaignSize = faults.length;
const inputs = [999,1001,1000,0,1,10,99,999.01,999.5,999.999,999.99999,1000.01,1000.5,
  1002,2000,10000,11000,100000,2**30,2**31,2**32,-1,-1000,Number.MAX_SAFE_INTEGER];

export function evaluate(index:number, stdout:string) {
  const [name,expression] = faults[index];
  const values = JSON.parse(stdout);
  if (!Array.isArray(values) || values.length !== inputs.length) throw new Error('Invalid campaign receipt');
  const misses = inputs.filter((x,i)=>{
    const pair = values[i];
    if (!Array.isArray(pair) || pair.length !== 2 || pair[0] !== (x >= 1000) ||
        typeof pair[1] !== 'boolean') throw new Error('Invalid reference result');
    return pair[0] !== pair[1];
  });
  if (!misses.length) throw new Error('Fault has no verified witness');
  const baseline = misses.includes(999) || misses.includes(1001);
  const coverage = baseline ? 'baseline' : misses.includes(1000) ? 'boundary' : 'gap';
  return { index,name,coverage,witness:misses[0],expected:misses[0]>=1000,
    witnesses:misses,differences:misses.length,inputs:inputs.length,expressionHash:sha256(expression),receiptHash:sha256(stdout) } as const;
}
export type Finding = ReturnType<typeof evaluate>;

// Each proposed input must independently distinguish the fixed rule from the
// listed surviving faults in the observed matrix. Input order breaks ties.
export function nextTests(findings: Finding[]) {
  let gaps = findings.filter(f => f.coverage === 'gap');
  const plan = [];
  while (gaps.length) {
    const best = inputs.map(input => ({
      input, expected:input >= 1000,
      faults:gaps.filter(f=>f.witnesses.includes(input)).map(f=>f.name),
    })).sort((a,b)=>b.faults.length-a.faults.length)[0];
    if (!best.faults.length) break;
    plan.push(best);
    gaps = gaps.filter(f=>!best.faults.includes(f.name));
  }
  return plan;
}

export async function probeFault(index:number,signal:AbortSignal) {
  if (!Number.isInteger(index) || !faults[index]) throw new Error('Unknown fault');
  const {imageId} = dockerReadiness();
  if (!imageId) throw new Error('Verifier unavailable');
  const root = rehearsalDir('sandbox');
  const files = labFiles(true);
  try {
    materialize(root,files);
    const sandbox = await nodeSandbox(root,imageId,8192);
    const code = "import { qualifiesForDiscount as original } from './src/discount.js';" +
      'const mutant = x => (' + faults[index][1] + ');' +
      'process.stdout.write(JSON.stringify(' + JSON.stringify(inputs) + '.map(x=>[original(x),mutant(x)])))';
    const path = join(root,'campaign.mjs');
    writeFileSync(path,code,{flag:'wx',mode:0o644});
    checkFile(path,code);
    const result = await sandbox.run({command:'node',args:['campaign.mjs'],signal});
    checkFile(path,code);
    unlinkSync(path);
    checkTree(root,files);
    if (result.exitCode !== 0 || result.stderr || result.cancelled || result.timedOut || result.truncated) {
      throw new Error('Campaign execution failed');
    }
    return {...evaluate(index,result.stdout), imageId,sourceHash:sha256(files[sourcePath])};
  } finally { rmSync(root,{recursive:true}); }
}
