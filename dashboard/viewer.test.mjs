import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';

import {start} from './server.ts';
import {once} from 'node:events';

const server=start(0);
after(()=>server.close());
await once(server,'listening');
const {port}=server.address();

function get(path,method='GET',headers={}){
  return new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port,path,method,headers,timeout:5000},res=>{
      let body='';
      res.setEncoding('utf8');
      res.on('data',part=>body+=part);
      res.on('end',()=>resolve({body,status:res.statusCode,headers:res.headers}));
    });
    req.on('timeout',()=>req.destroy(Error('Timeout')));
    req.on('error',reject);
    req.end();
  });
}

test('only local same-origin GET requests can read evidence',async()=>{
  assert.equal((await get('/','GET',{Origin:'http://127.0.0.1:'+port})).status,200);
  for(const method of ['PUT','POST','DELETE','PATCH']){
    assert.equal((await get('/api/shift',method)).status,403);
  }
  for(const headers of [{Host:'example.org'},{Origin:'https://example.org'},{'Sec-Fetch-Site':'cross-site'}]){
    assert.equal((await get('/api/shift','GET',headers)).status,403);
  }
});

test('raw files, path traversal and queries are unavailable',async()=>{
  for(const path of ['/server.ts','/../package.json','/api/shift/..','/api/shift?path=manifest.json','/api/shift/%2e%2e','/.env']){
    assert.equal((await get(path)).status,404);
  }
});

test('viewer assets use local content only',async()=>{
  for(const path of ['/','/app.js','/style.css','/night.svg']){
    const res=await get(path);
    assert.equal(res.status,200);
    assert.match(res.headers['content-security-policy'],/default-src 'self'/);
    assert.equal(res.headers['cache-control'],'no-store');
  }
});

test('every selectable run returns a bounded projection',async()=>{
  const res=await get('/api/shift');
  assert.equal(res.status,200);
  const {runs}=JSON.parse(res.body);
  assert.ok(runs.length);
  for(const run of runs){
    const response=await get('/api/shift/'+run.id);
    const data=JSON.parse(response.body);
    assert.equal(data.m.id,run.id);
    assert.match(data.hash,/^[a-f0-9]{64}$/);
    assert.ok(data.events.every(e=>Number.isFinite(e.time)));
    assert.equal(data.code.length<=32768,true);
    assert.equal(data.passed===true && !data.events.some(e=>e.type==='END'),false);
    assert.doesNotMatch(response.body,/"(?:prompt|stdout|stderr|env|credentials|authorization|token)"\s*:/i);
  }
});
