import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {copyFile,mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import net from 'node:net';

if(process.platform!=='win32')throw Error('Native reader qualification requires Windows/WebView2');
const home=await mkdtemp(join(tmpdir(),'okfarium reader QA '));
const staged=join(home,'okfarium-desktop.exe'),bundle=join(home,'synthetic bundle');
const exe=resolve(process.env.OKFARIUM_READER_EXE||'desktop/src-tauri/target/debug/okfarium-desktop.exe');
await copyFile(exe,staged);
await mkdir(bundle);
await writeFile(join(bundle,'index.md'),'---\nokf_version: "0.3"\ntitle: Synthetic Reader\n---\n# Synthetic Reader\n');
await writeFile(join(bundle,'neighbor.md'),'---\ntype: concept\ntitle: Neighbor\n---\n# Neighbor\n\nA synthetic referenced concept.\n');
const fixture=[
 '---','type: research','title: Evidence Reader','status: draft','sources:',
 '  - {id: local, resource: neighbor.md, title: Technical reference}',
 '  - {id: scope, resource: all sample trials, title: Trial population}',
 'x-research-claims: [{id: synthetic-id, source_id: local, source_ref: neighbor.md, kind: report-attribution}]',
 '---','','# Evidence Reader','','- claim:synthetic-id - The measured value is 7.[^local][^scope]','',
 '[^local]: Authored local reference','[^scope]: Inert population evidence',''
].join('\n');
const source=join(bundle,'evidence.md');await writeFile(source,fixture);
const server=await net.createServer().listen(0,'127.0.0.1');
await new Promise(r=>server.listening?r():server.once('listening',r));
const port=server.address().port;
await new Promise((r,reject)=>server.close(e=>e?reject(e):r()));
const env={...process.env,OKFARIUM_UPDATE_DISABLED:'1',OKFARIUM_CONFIG_HOME:join(home,'settings'),OKFARIUM_INDEX_HOME:join(home,'index'),OKFARIUM_NO_INDEX:'0',WEBVIEW2_USER_DATA_FOLDER:join(home,'webview'),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-background-networking'};
const app=spawn(staged,['--open-bundle',bundle],{cwd:home,env,stdio:'ignore',windowsHide:true});
let browser;
try{
 for(let i=0;i<48;i++){
  try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:750});break}
  catch{await new Promise(r=>setTimeout(r,250))}
 }
 assert.ok(browser,'Native WebView2 did not become available');
 const ctx=browser.contexts()[0];await ctx.setOffline(true);
 const p=ctx.pages()[0]||await ctx.waitForEvent('page');p.setDefaultTimeout(12000);
 const errors=[],outbound=[];
 p.on('pageerror',e=>errors.push(String(e)));p.on('request',r=>{if(/^https?:/.test(r.url())&&!/^http:\/\/(?:tauri\.localhost|ipc\.localhost)\//.test(r.url()))outbound.push(r.url())});
 await p.locator('.card-title').filter({hasText:/^Evidence Reader$/}).click();
 await p.locator('#preview').getByText('The measured value is 7.',{exact:false}).waitFor();
 assert.match(await p.locator('#preview').innerText(),/The measured value is 7/);
 assert.ok(!(await p.locator('#preview').innerText()).includes('claim:synthetic-id'));
 assert.equal(await p.locator('.evidence-citation').count(),2);
 assert.match(await p.locator('#readerEvidenceSummary').innerText(),/Draft.*Unverified/s);
 assert.equal(await p.locator('#evidence-details').evaluate(e=>e.open),false);
 await p.locator('#citation-1').click();
 assert.equal(await p.evaluate(()=>document.activeElement.id),'evidence-source-1');
 await p.locator('#sourceMode').click();
 assert.match(await p.locator('#source').innerText(),/claim:synthetic-id/);
 const returned=await p.evaluate(async()=>{const repo=(await window.__TAURI__.core.invoke('list_bundles'))[0];return window.__TAURI__.core.invoke('read_page',{repoId:repo.id,path:'evidence.md'})});
 assert.equal(returned,fixture);
 await p.locator('#previewMode').click();
 await p.locator('#evidence-source-1 a').click();
 await p.locator('#readTitle').filter({hasText:/^Neighbor$/}).waitFor();
 await p.locator('#backArticle').click();
 await p.locator('#readTitle').filter({hasText:/^Evidence Reader$/}).waitFor();
 assert.equal(await readFile(source,'utf8'),fixture);
 assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
 console.log('PASS: native Windows reader source attribution, safe source navigation, and raw source fidelity.');
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.exitCode===null&&app.signalCode===null){const ended=once(app,'exit');app.kill();await ended}
 const r=relative(tmpdir(),home);
 if(r&&!r.startsWith('..')&&!isAbsolute(r)&&r.startsWith('okfarium reader QA '))await rm(home,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
