// Local synthetic WebView2 refresh acceptance. Never opens the actual user profile.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,readFile,writeFile,rm,stat,utimes} from 'node:fs/promises';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join,resolve,toNamespacedPath,relative,isAbsolute} from 'node:path';
import net from 'node:net';

const home=await mkdtemp(join(tmpdir(),'okfarium-refresh-all-'));
const settings=join(home,'settings'),cache=join(home,'cache'),registry=join(settings,'bundles.json');
const exe=join(home,'okfarium-desktop.exe'),one=join(home,'B folder'),two=join(home,'A folder'),offline=join(home,'C folder');
const paths=[one,two,offline].map(toNamespacedPath);
const originalRegistry=JSON.stringify({version:1,roots:paths});
let app,browser;
const pageText=value=>'---\ntype: Concept\n---\n# Sample topic\n\n'+value+'\n';
const setupBundle=async(dir,title,text)=>{
 await mkdir(dir);await writeFile(join(dir,'index.md'),'---\nokf_version: "0.3"\n---\n# '+title+'\n');
 await writeFile(join(dir,'sample.md'),pageText(text));
};
async function stop(){
 if(browser){await browser.close().catch(()=>{});browser=null}
 if(app&&app.exitCode===null&&app.signalCode===null){const done=once(app,'exit');app.kill();await done}
 app=null;
}
async function launch(noIndex=false){
 const server=net.createServer().listen(0,'127.0.0.1');await once(server,'listening');const port=server.address().port;
 await new Promise(r=>server.close(r));
 app=spawn(exe,[],{cwd:home,windowsHide:true,stdio:'ignore',env:{...process.env,
  OKFARIUM_UPDATE_DISABLED:'1',OKFARIUM_CONFIG_HOME:settings,OKFARIUM_INDEX_HOME:cache,OKFARIUM_NO_INDEX:noIndex?'1':'0',
  WEBVIEW2_USER_DATA_FOLDER:join(home,'webview'),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-background-networking'}});
 for(let i=0;i<80;i++){try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:500});break}catch{await new Promise(r=>setTimeout(r,200))}}
 assert.ok(browser,'WebView failed to attach');
 const ctx=browser.contexts()[0];await ctx.setOffline(true);const p=ctx.pages()[0]||await ctx.waitForEvent('page');p.setDefaultTimeout(30000);
 await p.locator('#add:enabled').waitFor();
 await p.waitForFunction(()=>!restoring&&!refreshBatch);
 return p;
}
const count=async(p,query)=>p.evaluate(async q=>(await window.__TAURI__.core.invoke('search',{query:q,repoId:null})).length,query);
const info=async p=>p.evaluate(()=>window.__TAURI__.core.invoke('list_bundles'));
async function refreshAll(p){
 await p.getByRole('button',{name:'Refresh all bundles',exact:true}).click();
 await p.waitForFunction(()=>!refreshBatch);
}
try{
 await mkdir(settings);await copyFile(resolve(process.env.OKFARIUM_REFRESH_EXE||'desktop/src-tauri/target/debug/okfarium-desktop.exe'),exe);
 await setupBundle(one,'Zulu Notes','initialalpha');
 await setupBundle(two,'Alpha Notes','initialbeta');
 await writeFile(registry,originalRegistry);

 let p=await launch();
 assert.deepEqual(await p.locator('#repos button .repo-name').allTextContents(),['All bundles','Alpha Notes','Zulu Notes']);
 assert.equal(await count(p,'initialalpha'),1);
 const initial=await info(p);
 await writeFile(join(one,'sample.md'),pageText('manualalpha'));
 await writeFile(join(two,'sample.md'),pageText('manualbeta'));
 assert.equal(await count(p,'manualalpha'),0);
 await refreshAll(p);
 assert.equal(await count(p,'manualalpha'),1);assert.equal(await count(p,'manualbeta'),1);
 assert.notEqual((await info(p)).find(r=>r.name==='Zulu Notes').generation,initial.find(r=>r.name==='Zulu Notes').generation);
 const stale=initial.find(r=>r.name==='Zulu Notes');
 const rejected=await p.evaluate(async r=>{
  const input={repoId:r.id,expectedGeneration:r.generation};
  const results=await Promise.allSettled([
    window.__TAURI__.core.invoke('read_page',{...input,path:'sample.md'}),
    window.__TAURI__.core.invoke('bundle_pages',input)
  ]);
  return results.map(item=>item.status);
 },stale);
 assert.deepEqual(rejected,['rejected','rejected'],'Stale article and reference generation must not be mixed');

 const verified=await info(p);await refreshAll(p);
 assert.deepEqual((await info(p)).map(r=>[r.name,r.generation]),verified.map(r=>[r.name,r.generation]));
 // Force check an edit with original mtime restored. A metadata probe is not a byte proof.
 const file=join(one,'sample.md'),old=await stat(file);
 await writeFile(file,pageText('forcedalpha'));await utimes(file,old.atime,old.mtime);
 await refreshAll(p);assert.equal(await count(p,'forcedalpha'),1);
 // A previously unavailable registration can be retried without re-adding.
 await setupBundle(offline,'Charlie Notes','reconnectedcharlie');
 await refreshAll(p);assert.equal(await count(p,'reconnectedcharlie'),1);
 assert.deepEqual(await p.locator('#repos button .repo-name').allTextContents(),['All bundles','Alpha Notes','Charlie Notes','Zulu Notes']);
 assert.equal(await readFile(registry,'utf8'),originalRegistry);
 // Preserve the last complete snapshot when exact refresh encounters invalid Markdown.
 await writeFile(join(two,'sample.md'),Buffer.from([0xff,0xfe,0xfd]));
 await refreshAll(p);assert.equal(await count(p,'manualbeta'),1);
 await writeFile(join(two,'sample.md'),pageText('repairedbeta'));await refreshAll(p);
 assert.equal(await count(p,'repairedbeta'),1);
 // No new arbitrary path may be supplied by a WebView command.
 const invalid=await p.evaluate(async path=>{try{await window.__TAURI__.core.invoke('check_bundle_refresh',{repoId:null,savedPath:path,force:true});return false}catch{return true}},toNamespacedPath(home));
 assert.equal(invalid,true);
 await stop();
 await writeFile(join(one,'sample.md'),pageText('startupalpha'));
 p=await launch();assert.equal(await count(p,'startupalpha'),1);
 await p.getByRole('button',{name:'Settings',exact:true}).click();
 await p.getByRole('button',{name:'Workspace',exact:true}).click();
 await p.getByRole('switch',{name:'Automatically check bundles at startup'}).uncheck();
 await p.getByRole('button',{name:'Close settings'}).click();
 await stop();
 await writeFile(join(one,'sample.md'),pageText('disabledalpha'));
 p=await launch();assert.equal(await count(p,'disabledalpha'),0);assert.equal(await count(p,'startupalpha'),1);
 await refreshAll(p);assert.equal(await count(p,'disabledalpha'),1);
 assert.equal(await readFile(registry,'utf8'),originalRegistry);
 assert.equal(await readFile(join(one,'sample.md'),'utf8'),pageText('disabledalpha'));
 await stop();
 p=await launch(true);assert.equal(await count(p,'disabledalpha'),1);
 await writeFile(join(one,'sample.md'),Buffer.from([0xff,0xfe,0xfd]));
 await refreshAll(p);assert.equal(await count(p,'disabledalpha'),1,'Direct/no-index prior complete snapshot lost');
 await writeFile(join(one,'sample.md'),pageText('disabledalpha'));
 await refreshAll(p);assert.equal(await readFile(registry,'utf8'),originalRegistry);
 console.log('PASS: alphabetical sidebar, all-root refresh, forced timestamp edit, retry disconnected root, complete snapshot retention, scoped command, startup change detection and persistent opt-out.');
}finally{
 await stop();
 const r=relative(tmpdir(),home);
 if(r&&!r.startsWith('..')&&!isAbsolute(r)&&r.startsWith('okfarium-refresh-all-'))await rm(home,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
