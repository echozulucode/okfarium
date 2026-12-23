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
const full=process.argv.includes('--full'), n=100, small=full?455:3, large=full?5000:0;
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
 const deadline=performance.now()+(full?1200000:120000);
 let lastProgress=0;
 while(!await page.locator('#add').isEnabled()){
  if(performance.now()>deadline)throw Error('Timed out restoring saved bundles');
  if(performance.now()-lastProgress>15000){
   const count=await page.evaluate(()=>repos.size);console.log(label+' restored '+count+'/'+n);lastProgress=performance.now();
  }
  await new Promise(r=>setTimeout(r,500));
 }
 const restored=performance.now()-start;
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
 const m={label,firstVisibleMs:Math.round(firstVisible),allRestoredMs:Math.round(restored),allSearchMs:all.map(Math.round),scopedSearchMs:scoped.map(Math.round),desktopPrivateMiB:memory.desktopMiB,desktopTreePrivateMiB:memory.treeMiB,sustained};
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
  for(let offset=0;offset<count;offset+=32){
   await Promise.all(Array.from({length:Math.min(32,count-offset)},(_,k)=>{
    const j=offset+k,num=String(j).padStart(4,'0');
    return writeFile(join(dir,'topic-'+num+'.md'),'---\ntype: Concept\ntags: [fixture]\n---\n# Concept '+id+'-'+num+'\n\nsharedsearch sample body '+(j===0&&i===98?'uniquealpha':j===0&&i===99?'uniqueomega':'')+'\n');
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
