import {checkScenario, extendedCount} from '../proof/scenarios.js';

const results = Array.from({length:extendedCount}, (_,i) => checkScenario(i));
console.table(results.map(({name,setting,parameter,samples,verified}) => ({
  name, setting, parameter, ...samples[1], verified
})));
if (!results.every(r => r.verified)) process.exitCode = 1;
