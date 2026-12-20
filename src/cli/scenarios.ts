import {checkScenario, scenarioCount} from '../proof/scenarios.js';

const results = Array.from({length:scenarioCount}, (_,i) => checkScenario(i));
console.table(results.map(({name,setting,parameter,samples,verified}) => ({
  name, setting, parameter, ...samples[1], verified
})));
if (!results.every(r => r.verified)) process.exitCode = 1;
