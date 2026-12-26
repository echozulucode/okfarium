// Synthetic multi-bundle end-to-end benchmark; no real bundles or profile.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {spawn,execFileSync} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,readFile,readdir,stat,writeFile,rm} from 'node:fs/promises';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join,resolve,toNamespacedPath} from 'node:path';
import net from 'node:net';
const root=await mkdtemp(join(tmpdir(),'okfarium-library-scale-'));
const settings=join(root,'settings'),cache=join(root,'cache'),exe=join(root,'okfarium-desktop.exe');
const full=process.argv.includes('--full'), medium=process.argv.includes('--medium'), scalable=full||medium, n=100, small=full?455:medium?50:3, large=scalable?5000:0;
const roots=[]; const registry=join(settings,'bundles.json');
let app,browser;
const metrics={roots:n,concepts:(n-1)*small+(large||small),runs:[]};
async function stop(){
 if(browser){await browser.close().catch(()=>{});browser=null}
 if(app&&app.exitCode===null&&app.signalCode===null){const done=once(app,'exit');app.kill();await done}
 app=null;
}
async function launch(label){
 const socket=net.createServer().listen(0,'127.0.0.1');await once(socket,'listening');
 const port=socket.address().port;await new Promise(r=>socket.close(r));
 const start=performance.now();
 app=spawn(exe,[],{cwd:root,windowsHide:true,stdio:'ignore',env:{
  ...process.env,OKFARIUM_UPDATE_DISABLED:"1",OKFARIUM_CONFIG_HOME:settings,OKFARIUM_INDEX_HOME:cache,OKFARIUM_NO_INDEX:'0',
  WEBVIEW2_USER_DATA_FOLDER:join(root,'webview'),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-background-networking'
 }});
 for(let i=0;i<100;i++){
  try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:500});break}
  catch{await new Promise(r=>setTimeout(r,200))}
 }
 assert.ok(browser,'WebView did not attach');
 const context=browser.contexts()[0];await context.setOffline(true);
 const page=context.pages()[0]||await context.waitForEvent('page');
 page.setDefaultTimeout(15000);
 await page.locator('#repos .repo-name').filter({hasText:/Bundle-|Saved-/}).first().waitFor();
 const firstVisible=performance.now()-start;
 const deadline=performance.now()+(scalable?1200000:120000);
 let lastProgress=0;
 while(!await page.locator('#add').isEnabled()){
  if(performance.now()>deadline)throw Error('Timed out restoring saved bundles');
  if(performance.now()-lastProgress>15000){
   const count=await page.evaluate(()=>repos.size);console.log(label+' restored '+count+'/'+n);lastProgress=performance.now();
  }
  await new Promise(r=>setTimeout(r,500));
 }
 const restored=performance.now()-start;
 // Startup refresh is nonblocking; finish it before deliberate stale-index assertions.
 await page.waitForFunction(()=>!refreshBatch,{},{timeout:scalable?1200000:120000});
 await page.locator('#results .card').first().waitFor();
 await new Promise(r=>setTimeout(r,1000));
 const bundleRows=await page.evaluate(()=>window.__TAURI__.core.invoke('list_bundles'));
 assert.equal(bundleRows.length,n);
 assert.equal(bundleRows.reduce((a,b)=>a+b.count,0),metrics.concepts+n);
 const query=async(q,id=null)=>{
  const t=performance.now();
  const entries=await page.evaluate(({q,id})=>window.__TAURI__.core.invoke('search',{query:q,repoId:id}),{q,id});
  return {entries,elapsed:performance.now()-t};
 };
 const paged=async(q,id=null,grouped=false,cursor=null,limit=50)=>{
  const t=performance.now();
  const data=await page.evaluate(input=>window.__TAURI__.core.invoke('search_library_page',input),{query:q,repoId:id,grouped,cursor,limit});
  return {data,elapsed:performance.now()-t};
 };
 const first=await paged('sharedsearch');assert.equal(first.data.total,metrics.concepts);
 const timings=[first.elapsed],keys=new Set(first.data.entries.map(e=>JSON.stringify([e.repo_id,e.path])));
 let next=first.data.nextCursor;
 // Complete traversal of the quick corpus; representative first ten pages on full-size benchmark.
 for(let i=1;next&&(scalable?i<10:true);i++){
  const result=await paged('sharedsearch',null,false,next);timings.push(result.elapsed);
  for(const e of result.data.entries){const key=JSON.stringify([e.repo_id,e.path]);assert.ok(!keys.has(key),'Duplicated paged result');keys.add(key)}
  next=result.data.nextCursor;
 }
 if(!scalable){assert.equal(keys.size,metrics.concepts);assert.equal(next,null)}
 // Alternate equal keyword queries with the same limit and scope, comparing
 // first-page construction and continuation in both modes. Do not compare
 // a grouped browse with a ranked keyword query.
 const comparison={flat:{first:[],next:[],visited:0},grouped:{first:[],next:[],visited:0}};
 for(let trial=0;trial<3;trial++){
  for(const grouped of (trial%2===0?[false,true]:[true,false])){
   const m=comparison[grouped?'grouped':'flat'];
   let result=await paged('sharedsearch',null,grouped);m.first.push(Math.round(result.elapsed));
   assert.equal(result.data.total,metrics.concepts);
   const seen=new Set();let continuation=result.data.nextCursor,visited=0;
   const verify=data=>{
    const defs=new Map(data.groups.map(g=>[g.key,g]));
    for(const e of data.entries){
     const key=JSON.stringify([e.repo_id,e.path]);assert.ok(!seen.has(key),'Duplicated search hit');seen.add(key);
     if(grouped){assert.ok(defs.has(e.group_key),'No matching group');let g=defs.get(e.group_key);while(g.parent_key){assert.ok(defs.has(g.parent_key));g=defs.get(g.parent_key)}}
     else assert.equal(e.group_key,null);
    }
    visited+=data.entries.length;
   };
   verify(result.data);
   for(let i=1;continuation&&i<6;i++){
    result=await paged('sharedsearch',null,grouped,continuation);m.next.push(Math.round(result.elapsed));verify(result.data);continuation=result.data.nextCursor;
   }
   m.visited=visited;
   if(!scalable){assert.equal(visited,metrics.concepts);assert.deepEqual([...seen].sort(),[...keys].sort())}
  }
 }
 console.log('Grouped vs flat keyword search: '+JSON.stringify({label,total:metrics.concepts,...comparison}));
 const group=await paged('',null,true);assert.equal(group.data.total,metrics.concepts+n);
 assert.ok(group.data.groups.length>0);assert.ok(group.data.entries.every(e=>e.group_key));
 console.log('Native paged Library: '+JSON.stringify({total:first.data.total,visited:keys.size,firstMs:Math.round(timings[0]),nextPageMs:timings.slice(1).map(Math.round),groupedFirstMs:Math.round(group.elapsed)}));
 const late=bundleRows.find(b=>b.name==='Bundle-098'),last=bundleRows.find(b=>b.name==='Bundle-099');
 assert.ok(late&&last);
 for(const q of ['uniquealp','uniqueome']){
  const result=await query(q);assert.equal(result.entries.length,1,q);
  assert.equal(result.entries[0].repo_id,q==='uniquealp'?late.id:last.id);
  assert.ok(result.entries[0].snippet.includes(q));
 }
 const fixtureFile=join(root,'Saved-098','topic-0000.md');
 if(label==='cold'){
  const before=await readFile(fixtureFile,'utf8');
  await writeFile(fixtureFile,before+'\nrefreshcheckunique\n');
  assert.equal((await query('refreshcheckunique')).entries.length,0);
  await page.evaluate(id=>window.__TAURI__.core.invoke('refresh_bundle',{repoId:id}),late.id);
  assert.equal((await query('refreshcheckunique')).entries.length,1);
 }
 const all=[],scoped=[];
 for(let i=0;i<5;i++){all.push((await query('sharedsearch')).elapsed);scoped.push((await query('sharedsearch',last.id)).elapsed)}
 const q=page.locator('#query');await q.fill('uniqueomega');
 await page.locator('.card-title').filter({hasText:'Concept 099-0000'}).click();
 await page.waitForFunction(()=>currentBody.includes('uniqueomega'));
 const body=await page.evaluate(()=>currentBody);assert.ok(body.includes('uniqueomega'));
 await page.locator('#library').click();
 await page.locator('#bundleFilter').fill('Bundle-098');
 assert.equal(await page.locator('#repos button').count(),2);
 await page.locator('#bundleFilter').fill('');
 const sampleMemory=()=>JSON.parse(execFileSync('powershell.exe',['-NoProfile','-Command',
  '$root='+app.pid+'; $ids=@($root); $all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId; '+
  'do {$prev=$ids.Count; $ids=@($ids+@($all|Where-Object {$_.ParentProcessId -in $ids}|ForEach-Object {$_.ProcessId})|Sort-Object -Unique)}while($ids.Count -gt $prev); '+
  '$app=Get-Process -Id $root; $sum=(Get-Process -Id $ids -ErrorAction SilentlyContinue|Measure-Object PrivateMemorySize64 -Sum).Sum; '+
  '@{desktopMiB=[Math]::Round($app.PrivateMemorySize64/1MB);treeMiB=[Math]::Round($sum/1MB)}|ConvertTo-Json -Compress'
 ],{encoding:'utf8',windowsHide:true}).trim());
 const memory=sampleMemory();
 const sustained=[];
 if(label==='warm'&&process.argv.includes('--sustained')){
  sustained.push({iterations:0,...memory});
  for(let i=1;i<=30;i++){
   const queryResult=await query(i%2===0?'sharedsearch':'uniqueomega');
   assert.ok(queryResult.entries.length>0);
   if(i%10===0)sustained.push({iterations:i,...sampleMemory()});
  }
  console.log('Sustained search memory samples: '+JSON.stringify(sustained));
 }
 if(full&&label==='warm'){
  const graph=await page.evaluate(id=>window.__TAURI__.core.invoke('build_bundle_graph',{repoId:id}),last.id);
  assert.equal(graph.schemaVersion,'okfarium-tiled/1');
 }
 const m={label,firstVisibleMs:Math.round(firstVisible),allRestoredMs:Math.round(restored),allSearchMs:all.map(Math.round),scopedSearchMs:scoped.map(Math.round),desktopPrivateMiB:memory.desktopMiB,desktopTreePrivateMiB:memory.treeMiB,sustained,comparison};
 metrics.runs.push(m);console.log(JSON.stringify(m));
 await stop();
}
try{
 await mkdir(settings);await copyFile(resolve(process.env.OKFARIUM_SCALE_EXE||'desktop/src-tauri/target/debug/okfarium-desktop.exe'),exe);
 for(let i=0;i<n;i++){
  const id=String(i).padStart(3,'0'),dir=join(root,'Saved-'+id);await mkdir(dir);
  await writeFile(join(dir,'index.md'),'---\nokf_version: "0.3"\n---\n# Bundle-'+id+'\n');
  roots.push(toNamespacedPath(dir));
  const count=i===99?(large||small):small;
  // Keep the known refresh/reader target at the root; distribute other concepts over nested folders.
  for(let bucket=0;bucket<4;bucket++)await mkdir(join(dir,'section-'+bucket,'detail'),{recursive:true});
  for(let offset=0;offset<count;offset+=32){
   await Promise.all(Array.from({length:Math.min(32,count-offset)},(_,k)=>{
    const j=offset+k,num=String(j).padStart(4,'0');
    return writeFile(j===0?join(dir,'topic-'+num+'.md'):join(dir,'section-'+(j%4),'detail','topic-'+num+'.md'),'---\ntype: Concept\ntags: [fixture]\n---\n# Concept '+id+'-'+num+'\n\nsharedsearch sample body '+(j===0&&i===98?'uniquealpha':j===0&&i===99?'uniqueomega':'')+'\n');
   }));
  }
  if(i%10===9)console.log('Created '+(i+1)+' bundles');
 }
 const original=JSON.stringify({version:1,roots});
 await writeFile(registry,original);
 await launch('cold');
 await launch('warm');
 assert.equal(await readFile(registry,'utf8'),original);
 let bytes=0;for(const f of await readdir(cache))bytes+=(await stat(join(cache,f))).size;
 metrics.cacheMiB=Math.round(bytes/1048576);
 console.log('PASS '+JSON.stringify(metrics));
}finally{await stop();await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:200})}
