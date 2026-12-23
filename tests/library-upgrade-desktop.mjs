import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join,resolve,toNamespacedPath} from 'node:path';
import {tmpdir} from 'node:os';
import net from 'node:net';

// Extracted desktop payloads, not Setup or the real folder picker.
// All settings, index and source files are fictional and isolated.
assert.equal(process.argv.length,4,'Usage: node tests/library-upgrade-desktop.mjs OLD.exe NEW.exe');
const [oldExe,newExe]=process.argv.slice(2).map(x=>resolve(x));
const home=await mkdtemp(join(tmpdir(),'okfarium-upgrade-'));
const profile=join(home,'profile'),file=join(profile,'bundles.json');
const roots=Array.from({length:9},(_,i)=>toNamespacedPath(join(home,'Bundle-'+i)));
const eight=JSON.stringify({version:1,roots:roots.slice(0,8)});
const nine=JSON.stringify({version:1,roots});
let app,browser;
async function stop(){
 if(browser){await browser.close().catch(()=>{});browser=null}
 if(app&&app.exitCode===null&&app.signalCode===null){const end=once(app,'exit');app.kill();await end}
 app=null;
}
async function launch(exe){
 const socket=net.createServer().listen(0,'127.0.0.1');await once(socket,'listening');
 const port=socket.address().port;await new Promise(r=>socket.close(r));
 app=spawn(exe,[],{cwd:home,windowsHide:true,stdio:'ignore',env:{
  ...process.env,OKFARIUM_UPDATE_DISABLED:"1",OKFARIUM_CONFIG_HOME:profile,OKFARIUM_INDEX_HOME:join(home,'cache'),
  OKFARIUM_NO_INDEX:'0',WEBVIEW2_USER_DATA_FOLDER:join(home,'webview'),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-background-networking'
 }});
 for(let i=0;i<100;i++){try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:500});break}catch{await new Promise(r=>setTimeout(r,200))}}
 assert.ok(browser,'WebView connection failed');
 const context=browser.contexts()[0];await context.setOffline(true);
 const page=context.pages()[0]||await context.waitForEvent('page');
 page.setDefaultTimeout(30000);
 await page.locator('#add:enabled').waitFor();
 return page;
}
const list=p=>p.evaluate(()=>window.__TAURI__.core.invoke('list_bundles'));
const search=(p,query)=>p.evaluate(query=>window.__TAURI__.core.invoke('search',{query,repoId:null}),query);
try{
 await mkdir(profile);
 for(let i=0;i<9;i++){
  const dir=join(home,'Bundle-'+i);await mkdir(dir);
  await writeFile(join(dir,'index.md'),'# Fixture '+i+'\n');
  await writeFile(join(dir,'topic.md'),i===8?'# Animation\n\nExact title, late root.\n':'# Topic '+i+'\n\nAnimation appears only in the body.\n');
 }
 await writeFile(file,eight);
 const old=await launch(oldExe);assert.equal((await list(old)).length,8);await stop();
 assert.equal(await readFile(file,'utf8'),eight);
 // Keep an unavailable registration across the old/new boundary.
 await rename(join(home,'Bundle-7'),join(home,'disconnected'));
 const current=await launch(newExe);assert.equal((await list(current)).length,7);
 await current.getByText('Folder unavailable',{exact:true}).waitFor();
 assert.equal(await readFile(file,'utf8'),eight);await stop();
 await rename(join(home,'disconnected'),join(home,'Bundle-7'));
 // The new registry's actual remember path has separate Rust unit coverage;
 // seed nine here to test the exact persisted format independent of picker automation.
 await writeFile(file,nine);
 const expanded=await launch(newExe);assert.equal((await list(expanded)).length,9);
 const results=await search(expanded,'animation');
 assert.equal(results.length,9);assert.equal(results[0].title,'Animation');
 for(const q of ['anim','animation'])assert.equal((await search(expanded,q))[0].title,'Animation');
 await stop();assert.equal(await readFile(file,'utf8'),nine);
 // The previous application must not silently truncate the expanded registry.
 const downgraded=await launch(oldExe);assert.equal((await list(downgraded)).length,0);
 assert.equal(await readFile(file,'utf8'),nine);await stop();
 await writeFile(file,eight);
 const recovered=await launch(oldExe);assert.equal((await list(recovered)).length,8);await stop();
 assert.equal(await readFile(file,'utf8'),eight);
 await writeFile(file,nine);
 const upgraded=await launch(newExe);assert.equal((await list(upgraded)).length,9);
 assert.equal((await search(upgraded,'animation'))[0].title,'Animation');await stop();
 assert.equal(await readFile(file,'utf8'),nine);
 for(let i=0;i<9;i++)assert.equal(await readFile(join(home,'Bundle-'+i,'index.md'),'utf8'),'# Fixture '+i+'\n');
 console.log('PASS: exact payloads, 8 roots, unavailable registration, 9-root restart, cross-bundle title relevance, downgrade rejection without registry rewrite, eight-root recovery and nine-root re-upgrade. Setup and folder picker NOT exercised.');
}finally{await stop();await rm(home,{recursive:true,force:true,maxRetries:5,retryDelay:200})}
