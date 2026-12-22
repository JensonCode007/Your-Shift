import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';

test('the eight-hour export accounts for every scheduled check and missed fault',()=>{
  const s=JSON.parse(readFileSync('runs/public/extended.json','utf8'));
  assert.equal(s.passed,true);
  assert.equal(s.m.deadline-s.m.start,28800000);
  assert.equal(s.events.length,611);
  assert.equal(s.events.at(-1).type,'END');
  assert.ok(s.events.at(-1).time>=s.m.deadline);
  assert.equal(s.events.filter(e=>e.type==='HEARTBEAT').length,448);
  assert.ok(s.events.every((e,i)=>Date.parse(e.utc)===e.time &&
    !['GAP','RESUME','PAUSE','PROBE_FAILED'].includes(e.type) &&
    (!i || (e.time>=s.events[i-1].time && e.time-s.events[i-1].time<=130000))));
  const probes=s.events.filter(e=>e.type==='PROBE_RESULT');
  assert.deepEqual(probes.map(e=>e.index),Array.from({length:32},(_,i)=>i));
  assert.ok(probes.every(e=>e.scenario.verified && e.finding.inputs===24));
  assert.equal(new Set(probes.map(e=>e.finding.name)).size,32);
  assert.deepEqual(['baseline','boundary','gap'].map(c=>probes.filter(e=>e.finding.coverage===c).length),[11,3,18]);
  assert.equal(s.proposals.reduce((total,p)=>total+p.count,0),18);
  assert.equal(s.events.filter(e=>e.type==='DISPATCH').length,1);
  assert.equal(s.events.at(-1).left,0);
  assert.deepEqual(s.steps.map(step=>step.status),['PASS','PASS','EXPECTED_ASSERTION_FAILURE','PASS','PASS','PASS','PASS']);
});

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
