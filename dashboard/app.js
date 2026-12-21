'use strict';
const $=s=>document.querySelector(s);
const icons={refresh:'M20 7v5h-5 M20 12a8 8 0 1 0-2 5',arrow:'M4 12h16m-6-6 6 6-6 6',scout:'M20 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0M18 16l5 6M8 10h8m-4-4v8',engineer:'M7 6l-6 6 6 6m10-12 6 6-6 6M14 3l-4 18',verifier:'M12 2l9 4v6q-1 7-9 10-8-3-9-10V6zM8 12l3 3 5-6',down:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',check:'M4 12l5 5L20 6',pulse:'M2 12h5l3-9 4 18 3-9h5',clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'};
const icon=k=>'<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[k]+'"/></svg>';
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
const time=(t,sec=true)=>new Date(t).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',second:sec?'2-digit':undefined});
const stamp=t=>new Date(t).toLocaleDateString('en-GB',{day:'numeric',month:'short'})+' · '+time(t,false);
const period=ms=>[3600,60,1].map((n,i)=>String(Math.floor(Math.max(0,ms)/1000/n)%(i?60:100)).padStart(2,'0')).join(':');
const duration=ms=>ms==null?'—':ms<1000?ms+'ms':ms<60000?(ms/1000).toFixed(1)+'s':Math.floor(ms/60000)+'m '+Math.floor(ms%60000/1000)+'s';
const pretty=s=>s.replaceAll('_',' ').toLowerCase().replace(/^./,x=>x.toUpperCase());
const tag=(s,c='')=>'<span class="tag '+c+'"><i class="dot"></i>'+esc(s)+'</span>';
const row=(k,v)=>'<div class="row"><small>'+esc(k)+'</small><span class="mono">'+esc(v??'Unavailable')+'</span></div>';
const more=(s,url)=>'<a class="more" href="#'+url+'">'+s+icon('arrow')+'</a>';
const action=(name,s)=>'<button class="more" data-show="'+name+'">'+s+icon('arrow')+'</button>';
const panel=(title,link,body)=>'<section class="panel"><div class="bar"><h2>'+title+'</h2>'+link+'</div>'+body+'</section>';
const roles=['Scout','Engineer','Verifier'];
const descriptions=['Identifies the missing test case','Generates a regression test via Tirion','Runs isolated Docker checks'];
let d, filter='All',selected='',busy=false, received=0,failed=false;
const last=()=>d.events.at(-1);
const has=t=>d.events.some(e=>e.type===t);
const count=t=>d.events.filter(e=>e.type===t).length;
const ended=()=>has('END');
const now=()=>d.at+Date.now()-received;
const planned=()=>d.m.mode==='live'?(d.m.deadline-d.m.start===28800000?32:24):4;
const findings=()=>d.events.filter(e=>e.type==='PROBE_RESULT'&&e.finding).map(e=>e.finding);
function state(){
 if(ended())return d.passed===true?['Passed','green']:d.passed===false?['Incomplete','amber']:['Ended',''];
 if(failed)return ['Offline','amber'];
 if(last()?.type==='PAUSE')return ['Paused','amber'];
 if(!last()||now()-last().time>130000||now()>d.m.deadline)return ['Check runner','amber'];
 return ['Live','green'];
}
function hero(){
 const title={live:'Night shift',smoke:'Offline rehearsal',rehearsal:'Live rehearsal'}[d.m.mode];
 return '<section class="hero"><div class="line"><h1>'+title+'</h1><span id="state">'+tag(...state())+'</span></div><p class="sub">Regression Lab &nbsp; / &nbsp; <span class="mono">'+esc(d.m.id)+'</span></p><div class="bar"><div class="line bottom"><span class="clock" id="timer"></span><small id="clocklabel"></small></div><b id="percent"></b></div><progress id="progress" max="100" aria-label="Time elapsed"></progress><div class="bar"><small>Start &nbsp; '+stamp(d.m.start)+'</small><small>'+(ended()?'End &nbsp; '+stamp(last().time):'Target &nbsp; '+stamp(d.m.deadline))+'</small></div></section>';
}
function tick(){
 if(!d||!$('#timer'))return;
 const [s,c]=state(), live=s==='Live', span=d.m.deadline-d.m.start;
 const elapsed=Math.max(0,(live?now():last()?.time??d.m.start)-d.m.start);
 const pct=Math.min(100,elapsed*100/span);
 $('#state').innerHTML=tag(s,c);
 $('#timer').textContent=period(live?span-elapsed:elapsed);
 $('#clocklabel').textContent=live?'remaining':'logged';
 $('#progress').value=pct;
 $('#percent').textContent=pct.toFixed(1)+'%';
}
function agents(){
 return roles.map((r,i)=>{
 const done=i===2?has('VERIFIED'):i===1?!!d.invocation:!!d.traces[i].run;
 const recorded=d.m.mode==='smoke'&&i!==2;
 const stopped=has('BLOCKED')||has('REJECTED');
 const label=recorded?'Recorded':done?['Validated','Generated','Verified'][i]:stopped?'Stopped':has('DISPATCH')&&(!i||d.traces[i-1].run)?'Running':'Queued';
 const ms=i===2&&d.steps.length?d.steps.reduce((s,a)=>s+a.ms,0):d.traces[i].ms;
 return '<button class="role" data-show="agent'+i+'"><span class="badge '+['blue','purple','green'][i]+'">'+icon(r.toLowerCase())+'</span><span><h3>'+r+'</h3><small>'+descriptions[i]+'</small></span>'+tag(label,recorded?'':done?'green':stopped?'amber':'')+'<span class="time">'+duration(ms)+'</span></button>';
 }).join('');
}
function checks(){
 const f=findings(), events=d.events;
 const blocks=Array.from({length:planned()},(_,i)=>{
 const e=events.findLast(a=>a.index===i);
 const name=e?.finding?.name|| (e?pretty(e.type):'Scheduled');
 const cls=e?.type==='PROBE_FAILED'?'fail':({boundary:'hit',baseline:'base',gap:'gap'}[e?.finding?.coverage]||'');
 const title='Check '+(i+1)+' · '+esc(name);
 return '<button class="'+cls+'" data-show="fault'+i+'" title="'+title+'" aria-label="'+title+'">'+String(i+1).padStart(2,'0')+'</button>';
 }).join('');
 const next=d.events.findLast(e=>e.type==='QUEUED');
 const upcoming=d.m.mode==='live' && state()[0]==='Live' && next && next.time+900000<d.m.deadline && now()<next.time+900000;
 return '<div class="stat"><b>'+f.length+' <small>/ '+planned()+'</small></b><small>checks complete</small></div><div class="blocks">'+blocks+'</div><div class="key">'+[['baseline','Existing tests','blue'],['boundary','New boundary','purple'],['gap','Gaps','amber']].map(([k,l,c])=>'<span><i class="dot '+c+'"></i>'+l+' <b>'+f.filter(a=>a.coverage===k).length+'</b></span>').join('')+'</div>'+(upcoming?'<div class="next">'+icon('clock')+' Next check around '+time(next.time+900000,false)+'</div>':'');
}
function resources(){
 const values=d.events.filter(e=>e.ram!=null), first=d.m.start, span=Math.max(1,(last()?.time||first)-first);
 if(!values.length)return '<p>Waiting for samples</p>';
 const top=Math.max(...values.map(e=>e.ram),6272)*1.1;
 const points=values.map(e=>[(e.time-first)*500/span,78-e.ram*74/top].join(',')).join(' ');
 const y=78-6272*74/top;
 return '<div class="stat"><b>'+ (values.at(-1).ram/1024).toFixed(2)+' <small>GiB</small></b><small>available at '+time(values.at(-1).time)+'</small></div>'+
 '<svg role="img" aria-label="Available memory since shift start" viewBox="0 0 500 80" preserveAspectRatio="none" class="graph"><defs><linearGradient id="ram" x2="0" y2="1"><stop stop-color="#8672ff" stop-opacity=".35"/><stop offset="1" stop-color="#8672ff" stop-opacity="0"/></linearGradient></defs><path stroke="#696288" stroke-dasharray="5 5" d="M0 '+y+'H500"/><polygon fill="url(#ram)" points="0,80 '+points+' 500,80"/><polyline fill="none" stroke="#aa97ff" stroke-width="2" points="'+points+'"/></svg><div class="scale"><span>'+time(first,false)+'</span><span>Dispatch threshold 6,272 MiB</span><span>'+time(last().time,false)+'</span></div><div class="bar divider"><small>Local requests reserved</small><span class="mono">'+(d.m.limit-last().left)+' / '+d.m.limit+'</span></div>';
}
function timeline(){
 const names={START:'Shift started',QUEUED:'Inspection queued',INSPECT:'Lab inspected',DISPATCH:'Proof started',VERIFIED:'Regression verified',UNCHANGED:'No candidate changes',PROBE_RESULT:'Fault checked',PROBE_FAILED:'Fault check failed',PROBE_START:'Fault check started',END:'Shift ended',HEARTBEAT:'Heartbeat',DEFER:'Dispatch deferred',RESUME:'Runner resumed',PAUSE:'Runner paused',GAP:'Clock gap detected'};
 return [...d.events.map(e=>({...e,label:(names[e.type]||pretty(e.type))+(e.finding?' · '+e.finding.name:''),group:e.type==='HEARTBEAT'?'Heartbeats':e.type.startsWith('PROBE')?'Checks':'Runner'})),
 ...d.activity.map(e=>({...e,type:e.status,label:e.name+' · '+pretty(e.status),group:'Proof'}))].sort((a,b)=>b.time-a.time);
}
function logs(recent=false){
 const entries=timeline().filter(e=>recent?['VERIFIED','PROBE_RESULT','Scout','Engineer','DEFER','PROBE_FAILED','BLOCKED','REJECTED','END','START','GAP'].includes(e.name||e.type):filter==='All'||e.group===filter);
 return entries.slice(0,recent?5:entries.length).map(e=>{
 const color=/FAILED|BLOCKED|GAP|REJECTED/.test(e.type)?'red':e.group==='Proof'?'purple':e.group==='Checks'?'blue':e.type==='HEARTBEAT'?'':'green';
 return '<div class="activity"><i class="dot '+color+'"></i><strong>'+esc(e.label)+(e.reason&&!recent?' <small>'+esc(e.reason)+'</small>':'')+'</strong><span class="time right">'+time(e.time)+'</span>'+tag(e.group,color)+'</div>';
 }).join('')||'<p class="empty">No events yet</p>';
}
function overview(){
 return hero()+'<div class="grid">'+panel('Agent pipeline',more('View proof','evidence'),agents())+panel('Fault checks',action('checks','Details'),checks())+
 panel('Recent activity',more('Full log','activity'),logs(true))+panel('System memory',action('recovery','Checkpoints'),resources())+'</div>'+
 '<section class="panel quality"><div class="bar"><div class="line"><h2>Review</h2>'+tag('Human review required','amber')+tag('SonarQube unconfirmed')+'</div><button class="btn" data-show="report">View morning report '+icon('arrow')+'</button></div></section>';
}
function comparison(){
 const fail=d.steps.find(s=>s.step==='original');
 if(fail?.status!=='EXPECTED_ASSERTION_FAILURE'||!has('VERIFIED'))return '';
 const passes=d.steps.filter(s=>/^fixed-\d+$/.test(s.step)&&s.status==='PASS').length;
 return '<section class="comparison"><span class="badge green">'+icon('check')+'</span><div><h3>Regression caught at the discount threshold</h3><small>At a subtotal of 1000, the original code denied the discount. Successful reruns on the fix: '+passes+'.</small></div><div class="diff"><code>− &nbsp;subtotal &gt; 1000</code><code>+ &nbsp;subtotal &gt;= 1000</code></div></section>';
}
function proof(){
 const status=has('VERIFIED')?tag('Verified','green'):has('REJECTED')?tag('Rejected','red'):has('BLOCKED')?tag('Blocked','amber'):tag('Pending');
 const steps=d.steps.map(s=>'<div class="row"><span>'+esc(s.step.replaceAll('-',' '))+'</span><span class="line"><small>'+duration(s.ms)+'</small>'+tag(s.status==='EXPECTED_ASSERTION_FAILURE'?'Failed as expected':pretty(s.status),s.status==='PASS'?'green':s.status==='EXPECTED_ASSERTION_FAILURE'?'purple':'red')+'</span></div>').join('');
 const fail=d.steps.find(s=>s.step==='original');
 return '<div class="section bar"><div><h1>Regression evidence</h1><p>Regression Lab · '+esc(d.m.id)+'</p></div>'+action('report','Morning report')+'</div>'+comparison()+'<div class="grid"><div class="stack">'+panel('Discount eligibility',status,
 '<p>'+esc(d.reason||last()?.reason||'Inspect the verification evidence below.')+'</p>'+row('Original revision',d.before||'—')+row('Fixed revision',d.after||'—')+
 (fail?.actual!=null?row('Expected / actual',fail.expected+' / '+fail.actual):'')+
 '<h3 class="spacer">Generated test</h3>'+(d.code?'<pre>'+esc(d.code)+'</pre>':'<p>Test source unavailable in this run.</p>')+row('Test SHA-256',d.testHash||'—')+row('Patch SHA-256',d.patchHash||'—'))+
 panel('Analysis & review',tag('Pending','amber'),'<p>This run has no matching SonarQube gate receipt. Review the exact revision before publication.</p><div class="line"><a rel="noreferrer" target="_blank" href="https://sonarcloud.io/dashboard?id=JensonCode007_Your-Shift">Your Shift ↗</a><a rel="noreferrer" target="_blank" href="https://sonarcloud.io/dashboard?id=jensoncode007_regression-lab">Regression Lab ↗</a></div>')+'</div><div class="stack">'+
 panel('Docker verification',tag(d.steps.length+' steps'),steps||'<p>Waiting for verification</p>')+panel('Agent handoffs',action('recovery','Recovery'),agents())+'</div></div>';
}
function chart(){
 const events=timeline(), end=last()?.time||d.m.start, width=Math.max(1,end-d.m.start);
 const tracks=[['Agent work','#ae9aff',events.filter(e=>roles.includes(e.name)||d.steps.some(s=>s.step===e.name))],
 ['Fault checks','#7bbaff',events.filter(e=>e.type==='PROBE_RESULT')],
 ['Heartbeats','#57d6b1',events.filter(e=>e.type==='HEARTBEAT')]];
 return '<section class="panel timeline"><div class="bar"><h2>Logged window</h2><small>'+period(width)+' elapsed</small></div>'+
 tracks.map(([label,color,points])=>'<div class="track"><small>'+label+'</small><svg viewBox="0 0 800 20" preserveAspectRatio="none" role="img" aria-label="'+label+'">'+points.map(e=>{
 const w=Math.max(2,(e.ms||0)*800/width),x=Math.max(0,(e.time-d.m.start)*800/width-w);
 return '<rect x="'+x+'" width="'+w+'" height="16" y="2" rx="2" fill="'+color+'"><title>'+esc(time(e.time)+' '+e.label)+'</title></rect>';
 }).join('')+'</svg></div>').join('')+'<div class="scale"><span>'+stamp(d.m.start)+'</span><span>'+stamp(end)+'</span></div></section>';
}
function activity(){
 return '<div class="section bar"><div><h1>Activity</h1><p>'+esc(d.m.id)+' · '+timeline().length+' events in local time</p></div>'+action('recovery','Checkpoint history')+'</div>'+
 chart()+panel('Execution timeline','', '<div class="tabs">'+['All','Proof','Checks','Runner','Heartbeats'].map(k=>'<button class="btn '+(filter===k?'active':'')+'" data-filter="'+k+'">'+k+'</button>').join('')+'</div><div class="spacer">'+logs()+'</div>');
}
function modal(k){
 let title,body;
 if(k.startsWith('agent')){
 const i=+k.slice(5),r=d.traces[i];
 title=roles[i]+' handoff';
 body='<p>'+esc([d.reason||descriptions[0],d.invocation?'Tirion generated the test inside the isolated worker.':descriptions[1],descriptions[2]][i])+'</p>'+
 row('Omega run',r.run||'Unavailable')+row('Trace',r.trace||'Unavailable')+
 (i===2?row('Docker image',d.image||'Unavailable'):row('Model',d.model||'Unavailable')+row('Duration',duration(r.ms)))+
 (i===1?row('Invocation',d.invocation||'Unavailable')+row('Provider',d.provider||'Unavailable'):'');
 }else if(k.startsWith('fault')){
 const i=Number(k.slice(5)),e=d.events.findLast(e=>e.index===i),f=e?.finding;
 title='Fault check '+(i+1);
 const sample=e?.scenario;
 body=f?row('Fault model',f.name)+row('Observed',time(e.time))+row('Detected by',({gap:'Additional input needed',baseline:'Existing inputs',boundary:'Boundary test'})[f.coverage])+row('Example subtotal',f.witness)+row('Expected eligibility',String(f.expected))+row('Different outputs',f.differences+' / '+f.inputs)+'<p>Each check compares a deliberate change with the fixed rule. A gap means the tested examples missed this simulated fault.</p>':'<p>'+esc(e?pretty(e.type):'Scheduled. No result yet.')+'</p>';
 if(sample)body+='<h3>Separate deterministic example</h3>'+row('Rule',sample.name)+row('Input',sample.input)+
   row('Original → fixed',sample.before+' → '+sample.after)+row('Expected',sample.expected)+
   row('Boundary and both controls',sample.verified?'Passed':'Check results');
 }else if(k==='checks'){
 title='Fault coverage';body='<p>Select a check for the input that exposed the difference. The existing inputs are 999 and 1001. The generated test covers 1000.</p>'+checks()+'<div class="divider">'+findings().map(f=>row(f.name,f.coverage+' · '+f.witness)).join('')+'</div>';
 }else if(k==='recovery'){
 title='Checkpoints & recovery';
 body=row('Last saved event',last()?time(last().time):'—')+row('Heartbeats',count('HEARTBEAT'))+row('Deferrals',count('DEFER'))+row('Clock gaps',count('GAP'))+row('Pauses / resumes',count('PAUSE')+' / '+count('RESUME'))+row('Proof dispatches',count('DISPATCH'))+row('Log SHA-256',d.hash)+'<p>Resuming an interrupted trial preserves its history and disqualifies it from a continuous run.</p>';
 }else{
 title='Morning report';
 const gaps=findings().filter(f=>f.coverage==='gap');
 body=tag(ended()?state()[0]:'Interim report',ended()?state()[1]:'purple')+row('Shift',d.m.id)+row('Window',stamp(d.m.start)+' → '+stamp(ended()?last().time:d.m.deadline))+row('Regression proof',d.events.findLast(e=>['VERIFIED','BLOCKED','REJECTED'].includes(e.type))?.type||'Pending')+row('Fault checks',findings().length+' / '+planned())+row('Coverage gaps',gaps.length)+row('Suggested inputs',[...new Set(gaps.map(f=>f.witness))].join(', ')||'None yet')+row('Review','Required')+'<p>Local summary only. Check the log and review suggested inputs before sharing.</p><button class="btn" id="save">'+icon('down')+' Download summary</button>';
 }
 if(k==='report' && d.proposals?.length){
   body+='<h3>What to test next</h3><p>Each row counts faults missed by the current tests and all suggestions above it. Confirm which subtotals are valid first.</p>'+
     d.proposals.map(p=>row(p.input+' → '+p.expected,p.count+' additional '+(p.count===1?'fault':'faults'))).join('');
 }
 $('dialog').dataset.view=k;
 $('#title').textContent=title;$('#detail').innerHTML=body;
 if(!$('dialog').open)$('dialog').showModal();
}
function render(){
 if(!d)return;
 const tab=['activity','evidence'].includes(location.hash.slice(1))?location.hash.slice(1):'overview';
 document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('selected',a.hash==='#'+tab));
 const focus=document.activeElement?.dataset;
 $('#app').innerHTML=tab==='overview'?overview():tab==='activity'?activity():proof();
 if(focus?.filter||focus?.show)Array.from(document.querySelectorAll('#app button')).find(b=>focus.filter?b.dataset.filter===focus.filter:b.dataset.show===focus.show)?.focus({preventScroll:true});
 tick();
}
async function refresh(){
 if(busy)return;
 busy=true;$('#sync').textContent='Syncing…';
 try{
 const req=selected;
 const res=await fetch('/api/shift'+(req?'/'+req:''),{signal:AbortSignal.timeout(6000)});
 if(!res.ok)throw Error();
 const data=await res.json();
 if(req!==selected)return;
 const changed=failed||!d||d.m.id!==data.m.id||d.hash!==data.hash||d.passed!==data.passed||d.steps.length!==data.steps.length;
 d=data;received=Date.now();failed=false;selected=d.m.id;
 const select=$('#runs');
 if(select.options.length!==d.runs.length||select.value!==selected){
 select.replaceChildren(...d.runs.map(r=>new Option(r.mode==='live'?((r.deadline-r.start)/3600000)+'h · '+r.id:r.id,r.id)));select.value=selected;
 }
 $('#notice').hidden=true;$('#sync').textContent=d.archive?'Saved run':'Synced '+time(d.at);
 if(changed){
   render();
   const dialog=$('dialog');
   if(dialog.open)modal(dialog.dataset.view);
 }else tick();
 }catch{
 failed=true;$('#sync').textContent='Offline';$('#notice').hidden=false;
 $('#notice').textContent='Unable to verify the local evidence. '+(d?'Showing the last saved view for '+d.m.id+'.':'Check that a shift exists and the viewer is running.');
 if(d)$('#runs').value=selected=d.m.id;
 else $('#app').textContent='No verified data available.';
 tick();
 }finally{busy=false;if(selected&&selected!==d?.m.id&&d)setTimeout(refresh,0)}
}
$('#refresh').innerHTML=icon('refresh');$('#refresh').onclick=refresh;
$('#runs').onchange=e=>{selected=e.target.value;filter='All';void refresh()};
$('#close').onclick=()=>$('dialog').close();
document.addEventListener('click',e=>{
 const b=e.target.closest('button');
 if(b?.dataset.show)modal(b.dataset.show);
 if(b?.dataset.filter){filter=b.dataset.filter;render()}
 if(b?.id==='save'){
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob(['Your Shift · '+new Date(d.at).toISOString()+'\n'+$('#detail').innerText.replace('Download summary','')],{type:'text/plain'}));
 a.download=d.m.id+'-summary.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
 }
});
window.addEventListener('hashchange',()=>{render();window.scrollTo(0,0)});
setInterval(tick,1000);setInterval(()=>{if(!document.hidden)void refresh()},15000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh()});
void refresh();
