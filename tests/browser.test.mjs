import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as settle } from 'node:timers/promises';
import { JSDOM } from 'jsdom';

test('dashboard renders the archived shift, filters events and handles stale data', async t => {
  const {window} = new JSDOM(readFileSync('dashboard/index.html','utf8'), {
    url:'http://127.0.0.1:4317/', pretendToBeVisual:true
  });
  t.after(()=>window.close());
  const {document,location,Option,Event} = window;
  Object.assign(globalThis,{window,document,location,Option});
  const el = s => document.querySelector(s);
  const timers = new Map();
  t.mock.method(globalThis,'setInterval',(fn,ms)=>timers.set(ms,fn));
  window.scrollTo = ()=>{};
  const dialog = el('dialog');
  dialog.showModal = ()=>{dialog.open=true};
  dialog.close = ()=>{dialog.open=false};
  const archive = JSON.parse(readFileSync('runs/public/shift.json','utf8'));
  let online = true;
  const paths = [];
  t.mock.method(globalThis,'fetch',async path=>{
    paths.push(path);
    return {ok:online,json:async()=>structuredClone(archive)};
  });
  await import('../dashboard/app.js');
  await settle();
  assert.equal(paths[0],'/api/shift');
  assert.match(el('#state').textContent,/Passed/);
  assert.equal(el('#progress').value,100);
  assert.equal(document.querySelectorAll('.blocks button').length,24);
  for(const [key,title] of Object.entries({agent0:'Scout',agent1:'Engineer',agent2:'Verifier',fault0:'Fault check 1',checks:'Fault coverage',recovery:'Checkpoints',report:'Morning report'})){
    el('[data-show="'+key+'"]').click();
    assert.ok(dialog.open);
    assert.ok(el('#title').textContent.startsWith(title));
    assert.ok(el('#detail').textContent.length>20);
    el('#close').click();
    assert.ok(!dialog.open);
  }
  function navigate(tab){
    window.history.replaceState(null,'','#'+tab);
    window.dispatchEvent(new Event('hashchange'));
  }
  navigate('activity');
  for(const name of ['Proof','Checks','Runner','Heartbeats','All']){
    el('[data-filter="'+name+'"]').click();
    assert.equal(el('.tabs .active').textContent,name);
  }
  navigate('evidence');
  assert.ok(el('#app').textContent.includes(archive.testHash));
  navigate('overview');
  archive.m.deadline=archive.m.start+28800000;
  archive.hash='extended-example';
  archive.events.find(e=>e.finding).scenario={name:'Pagination',input:5,before:2,after:1,expected:1,verified:true};
  archive.proposals=[{input:999.5,expected:false,count:3}];
  timers.get(15000)();
  await settle();
  assert.equal(document.querySelectorAll('.blocks button').length,32);
  el('[data-show="fault0"]').click();
  assert.match(el('#detail').textContent,/Pagination/);
  el('#close').click();
  el('[data-show="report"]').click();
  assert.match(el('#detail').textContent,/3 additional faults/);
  el('#close').click();
  online=false;
  timers.get(15000)();
  await settle();
  assert.equal(el('#notice').hidden,false);
  assert.match(el('#notice').textContent,/last saved/);
  online=true;
  archive.events = archive.events.slice(0,1);
  archive.hash='changed';
  archive.at = archive.m.start+100;
  el('#runs').dispatchEvent(new Event('change'));
  await settle();
  assert.equal(paths.at(-1),'/api/shift/'+archive.m.id);
  assert.equal(el('#notice').hidden,true);
  assert.match(el('#state').textContent,/Live/);
  timers.get(1000)();
  archive.at += 140000;
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  assert.match(el('#state').textContent,/Check runner/);
});
