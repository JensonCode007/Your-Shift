import {createServer} from 'node:http';
import {existsSync, lstatSync, readFileSync, readdirSync, realpathSync} from 'node:fs';
import {join, basename} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const here=fileURLToPath(new URL('.',import.meta.url));
const shifts=join(here,'..','runs','shifts');
const allowed=/^(live|rehearsal|smoke)-[A-Za-z0-9]{6}$/;
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const safeDir=(p:string)=>lstatSync(p).isDirectory() && realpathSync.native(p)===p;
function read(path:string,max=128*1024) {
  try {
    const f=lstatSync(path);
    if(!f.isFile() || f.nlink!==1 || f.size>max || realpathSync.native(path)!==path) throw Error('Unsafe evidence');
    return readFileSync(path,'utf8');
  } catch(e) { if ((e as NodeJS.ErrnoException).code==='ENOENT') return ''; throw e; }
}
const json=(path:string)=>JSON.parse(read(path)||'{}');
const text=(v:unknown,n=120)=>typeof v==='string'?v.slice(0,n):'';
const num=(v:unknown)=>typeof v==='number' && Number.isFinite(v)?v:null;
function list(){
  if(!existsSync(shifts))return [];
  if(!safeDir(shifts)) throw Error();
  return readdirSync(shifts).filter(id=>allowed.test(id)).flatMap(id=>{
    try{
      const root=join(shifts,id);
      if(!safeDir(root))return [];
      const m=json(join(root,'manifest.json'));
      if(m.id!==id || m.mode!==id.split('-')[0] || !Number.isSafeInteger(m.start) ||
         !Number.isSafeInteger(m.deadline) || m.deadline<=m.start)return [];
      return [{id,start:m.start,mode:m.mode,deadline:m.deadline,limit:num(m.limit)}];
    }catch{return []}
  }).sort((a,b)=>b.start-a.start);
}
export function snapshot(id:string){
  const runs=list();
  const archives=new Map();
  for(const [name,digest] of [
    ['extended.json','6977e594a91ce62cff3f0bf00579b3b6d3d2d93043990d811913227ca3c58f39'],
    ['shift.json','f4159d1db2f72208a63760062b6d911ee89125cf03d2522dd415f27002bb5130']
  ]){
    const raw=read(join(here,'..','runs','public',name),1048576);
    if(sha(raw.replaceAll('\r\n','\n'))!==digest)throw Error('Unverified archive');
    const archive=JSON.parse(raw);
    if(!runs.some(r=>r.id===archive.m.id)){
      runs.push(archive.m);
      archives.set(archive.m.id,archive);
    }
  }
  const m=id?runs.find(x=>x.id===id):runs.find(x=>x.mode==='live')??runs[0];
  if(!m)throw Error('Missing shift');
  if(archives.has(m.id))return {...archives.get(m.id),runs,archive:true};
  const root=join(shifts,m.id);
  const raw=read(join(root,'events.jsonl'),4194304);
  let hash=sha(read(join(root,'manifest.json')));
  const events=raw.split('\n').slice(0,-1).map((line,i)=>{
    const e=JSON.parse(line);
    if(e.sequence!==i+1 || e.previous!==hash || !Number.isFinite(Date.parse(e.timestamp)))throw Error('Log mismatch');
    hash=sha(line);
    const f=e.finding;
    const sample=e.scenario?.samples?.[1];
    const scalar=(v:unknown)=>typeof v==='boolean'?v:num(v);
    return {type:text(e.type),time:Date.parse(e.timestamp),ram:num(e.availableMiB),left:num(e.remaining),
      scenario:sample?{name:text(e.scenario.name,40),input:num(sample.value),before:scalar(sample.before),
        after:scalar(sample.after),expected:scalar(sample.want),verified:e.scenario.verified===true}:null,
      reason:text(e.reason,200),index:num(e.index),finding:f?{name:text(f.name),coverage:text(f.coverage),
        witness:num(f.witness),expected:f.expected===true,differences:num(f.differences),inputs:num(f.inputs)}:null};
  });
  const final=json(join(root,'report.json'));
  if(final.logHash && final.logHash!==hash) throw Error('Final hash mismatch');
  const smoke=m.mode==='smoke';
  const name=readdirSync(root).filter(x=>/^proof-[a-zA-Z0-9]{6}$/.test(x)&&safeDir(join(root,x)))
    .sort((a,b)=>lstatSync(join(root,b)).birthtimeMs-lstatSync(join(root,a)).birthtimeMs)[0];
  const dir=join(root,name??'');
  const report=smoke?json(join(root,'recorded-verification.json')):name?json(join(dir,'report.json')):{};
  const role=(key:string)=>name?json(join(dir,key+'.json')):{};
  const scout=role('scout'), engineer=role('engineer'), verifier=report.decision??role('verifier');
  const artifact=role('artifact'), gen=role('generation'), candidate=role('candidate');
  const code=name?read(join(dir,'regression.test.js.txt'),32768):'';
  const seal=events.find(e=>e.type==='VERIFIED');
  const ref=seal?JSON.parse(raw.split('\n')[events.indexOf(seal)]):null;
  if(seal && !smoke && (basename(ref.evidence)!==name || sha(code)!==ref.testHash || artifact.testContentHash!==ref.testHash)) throw Error();
  const steps=(report.steps??[]).slice(0,12).map((s:any)=>({step:text(s.step),status:text(s.outcome),ms:num(s.durationMs),
    actual:typeof s.assertion?.actual==='boolean'?s.assertion.actual:null,expected:typeof s.assertion?.expected==='boolean'?s.assertion.expected:null}));
  const activity=(report.events??[]).slice(0,50).map((e:any)=>({name:text(e.component),status:text(e.status),time:Date.parse(e.timestamp),ms:num(e.durationMs)}));
  return {runs,m,events,steps,activity,hash,at:Date.now(),passed:typeof final.passed==='boolean'?final.passed:null,
    proposals:(final.campaign?.proposed??[]).slice(0,24).map((p:any)=>({
      input:num(p.input),expected:p.expected===true,count:p.faults.length})),
    code:code&&artifact.testContentHash===sha(code)?code:'',testHash:text(artifact.testContentHash||verifier.testContentHash),
    patchHash:text(artifact.patchHash),before:text(candidate.buggySha),after:text(candidate.fixedSha),
    reason:text(scout.analysis?.justification,240),provider:text(gen.provider),model:text(gen.model??scout.model),
    invocation:text(gen.invocationId),image:text(role('docker').imageId),
    traces:[scout,engineer,verifier].map(r=>({trace:text(r.traceId),run:text(r.runId),ms:num(r.durationMs)}))};
}
const assets=new Map([['/',['index.html','text/html']],['/style.css',['style.css','text/css']],['/app.js',['app.js','text/javascript']],['/night.svg',['night.svg','image/svg+xml']]]);
export function start(port=4317){
  return createServer((req,res)=>{
    const host='127.0.0.1:'+req.socket.localPort;
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'");
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    const origin=req.headers.origin;
    const source=origin && URL.canParse(origin) ? new URL(origin) : null;
    const foreign=origin!==undefined && (!source || source.protocol!=='http:' || source.host!==host || source.origin!==origin);
    if(req.method!=='GET'||req.headers.host!==host || foreign ||
       req.headers['sec-fetch-site']==='cross-site')return res.writeHead(403).end();
    try {
      const url=req.url||'';
      const asset=assets.get(url);
      if(asset){res.setHeader('Content-Type',asset[1]+'; charset=utf-8');return res.end(read(join(here,asset[0]),524288));}
      if(/^\/api\/shift(?:\/(?:live|smoke|rehearsal)-[a-zA-Z0-9]{6})?$/.test(url)){
        res.setHeader('Content-Type','application/json');
        return res.end(JSON.stringify(snapshot(url.split('/')[3]??'')));
      }
      res.writeHead(404).end();
    }catch{res.writeHead(503).end('Evidence unavailable');}
  }).listen(port,'127.0.0.1');
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  start().once('listening',()=>console.log('Your Shift listening on 127.0.0.1:4317'));
}
