import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';

test('morning chart reflects the published shift in inspection order',()=>{
  const {events,m}=JSON.parse(readFileSync('runs/public/shift.json','utf8'));
  assert.equal(events.length,459);
  assert.equal(events.at(-1).type,'END');
  assert.ok(events.at(-1).time-m.start>=21600000);
  const probes=events.filter(e=>e.type==='PROBE_RESULT');
  const chart=readFileSync('docs/morning-report.svg','utf8');
  const fills=[...chart.matchAll(/rx="8" fill="(#[a-f0-9]+)"/g)].map(match=>match[1]);
  const colors={baseline:'#97bfff',boundary:'#60e6b5',gap:'#ffc477'};
  assert.equal(probes.length,24);
  assert.deepEqual(fills,probes.map(e=>colors[e.finding.coverage]));
  assert.deepEqual(probes.flatMap((e,i)=>e.finding.coverage==='boundary'?[i+1]:[]),[1,12,23]);
  assert.equal(probes.filter(e=>e.finding.coverage==='gap').length,12);
});
