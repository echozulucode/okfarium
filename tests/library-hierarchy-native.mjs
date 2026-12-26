// Native Windows hierarchy fixture. Uses a disposable profile and only synthetic Markdown.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,writeFile,rm,readFile} from 'node:fs/promises';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join,resolve,toNamespacedPath,relative,isAbsolute,dirname} from 'node:path';
import net from 'node:net';

const home=await mkdtemp(join(tmpdir(),'okfarium-hierarchy-'));
const settings=join(home,'settings'),cache=join(home,'cache'),reg=join(settings,'bundles.json');
const exe=join(home,'okfarium-desktop.exe'),alpha=join(home,'Alpha'),zulu=join(home,'Zulu');
let app,browser;
async function file(root,path,body){const abs=join(root,path);await mkdir(dirname(abs),{recursive:true});await writeFile(abs,body)}
const concept=(title)=>'---\ntype: Concept\n---\n# '+title+'\n\nhierarchyfixture sample text.\n';
const folder=(title)=>'---\ntitle: "'+title+'"\n---\n# '+title+'\n';
const rootIndex=(title)=>'---\nokf_version: "0.3"\ntitle: "'+title+'"\n---\n# '+title+'\n';
try{
 await mkdir(settings);await copyFile(resolve(process.env.OKFARIUM_HIERARCHY_EXE||'desktop/src-tauri/target/release/okfarium-desktop.exe'),exe);
 await file(alpha,'index.md',rootIndex('Alpha Bundle'));await file(alpha,'root-card.md',concept('Alpha root card'));
 await file(alpha,'design/index.md',folder('Design Studio'));await file(alpha,'design/overview.md',concept('Design overview card'));
 await file(alpha,'design/controls/index.md',folder('Control Logic'));await file(alpha,'design/controls/rules.md',concept('Control rules card'));
 await file(alpha,'design/controls/tuning/index.md',folder('Tuning Guidelines'));await file(alpha,'design/controls/tuning/example.md',concept('Tuning example card'));
 await file(alpha,'environment/notes.md',concept('Environment card')); // humanized fallback heading
 await file(zulu,'index.md',rootIndex('Zulu Bundle'));await file(zulu,'notes.md',concept('Zulu root card'));
 const saved=JSON.stringify({version:1,roots:[zulu,alpha].map(toNamespacedPath)});await writeFile(reg,saved);

 const server=net.createServer().listen(0,'127.0.0.1');await once(server,'listening');const port=server.address().port;await new Promise(r=>server.close(r));
 app=spawn(exe,[],{cwd:home,windowsHide:true,stdio:'ignore',env:{...process.env,
  OKFARIUM_UPDATE_DISABLED:'1',OKFARIUM_CONFIG_HOME:settings,OKFARIUM_INDEX_HOME:cache,OKFARIUM_NO_INDEX:'0',
  WEBVIEW2_USER_DATA_FOLDER:join(home,'webview'),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-background-networking'}});
 for(let i=0;i<80;i++){try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:500});break}catch{await new Promise(r=>setTimeout(r,200))}}
 assert.ok(browser,'WebView failed to attach');
 const ctx=browser.contexts()[0];await ctx.setOffline(true);const p=ctx.pages()[0]||await ctx.waitForEvent('page');p.setDefaultTimeout(30000);
 await p.locator('#add:enabled').waitFor();
 await p.waitForFunction(()=>!restoring&&!refreshBatch&&librarySearch?.entries?.length>0);
 const repos=await p.evaluate(()=>window.__TAURI__.core.invoke('list_bundles'));
 const aid=repos.find(r=>r.name==='Alpha Bundle').id,zid=repos.find(r=>r.name==='Zulu Bundle').id;
 // Traverse two-entry IPC pages, proving hierarchy metadata and ancestors survive page boundaries.
 async function query(repoId){
  let cursor=null;const entries=[],groups=new Map();let total;
  do{
   const page=await p.evaluate(input=>window.__TAURI__.core.invoke('search_library_page',input),{query:'',repoId,grouped:true,cursor,limit:2});
   total=page.total;entries.push(...page.entries);for(const g of page.groups){if(g.parent_key)assert.ok(groups.has(g.parent_key)||page.groups.some(x=>x.key===g.parent_key));groups.set(g.key,g)}
   cursor=page.nextCursor;
  }while(cursor);
  assert.equal(entries.length,total);assert.equal(new Set(entries.map(e=>JSON.stringify([e.repo_id,e.path]))).size,total);
  return {entries,groups};
 }
 const all=await query(null);
 const bundle=all.groups.get('bundle:'+aid),design=all.groups.get('folder:'+aid+':design'),controls=all.groups.get('folder:'+aid+':design/controls'),tuning=all.groups.get('folder:'+aid+':design/controls/tuning');
 assert.equal(bundle.label,'Alpha Bundle');assert.equal(bundle.depth,0);assert.equal(design.label,'Design Studio');assert.equal(design.parent_key,bundle.key);assert.equal(design.depth,1);
 assert.equal(controls.label,'Control Logic');assert.equal(controls.parent_key,design.key);assert.equal(controls.depth,2);
 assert.equal(tuning.label,'Tuning Guidelines');assert.equal(tuning.parent_key,controls.key);assert.equal(tuning.depth,3);
 assert.equal(all.entries.find(e=>e.path==='root-card.md').group_key,bundle.key);
 assert.equal(all.groups.get('folder:'+aid+':environment').label,'Environment');assert.ok(all.groups.has('bundle:'+zid));
 const selected=await query(aid);
 assert.equal(selected.groups.has('bundle:'+aid),false);assert.equal(selected.entries.find(e=>e.path==='root-card.md').group_key,null);
 assert.equal(selected.groups.get(design.key).depth,0);assert.equal(selected.groups.get(design.key).parent_key,null);
 assert.equal(selected.groups.get(tuning.key).depth,2);
 // Start a fresh UI grouping session after direct IPC test.
 const grouped=p.getByRole('button',{name:'Grouped results',exact:true}),flat=p.getByRole('button',{name:'Flat results',exact:true}),auto=p.getByRole('button',{name:'Automatic grouping'});
 assert.equal(await grouped.getAttribute('aria-pressed'),'true');await flat.click();await grouped.click();
 await p.locator('.library-group-label').filter({hasText:/^Tuning Guidelines$/}).waitFor();
 const header=title=>p.locator('.library-group-toggle').filter({has:p.locator('.library-group-label',{hasText:title})});
 const card=title=>p.locator('.card').filter({has:p.locator('.card-title',{hasText:title})});
 const widths=await p.evaluate(()=>{
  const find=(cls,text)=>[...document.querySelectorAll(cls)].find(el=>el.textContent===text);
  const x=(cls,text)=>find(cls,text).closest('.library-row').getBoundingClientRect().x;
  return {bundle:x('.library-group-label','Alpha Bundle'),design:x('.library-group-label','Design Studio'),controls:x('.library-group-label','Control Logic'),tuning:x('.library-group-label','Tuning Guidelines'),root:x('.card-title','Alpha root card'),example:x('.card-title','Tuning example card')};
 });
 assert.ok(widths.bundle<widths.design&&widths.design<widths.controls&&widths.controls<widths.tuning);
 assert.ok(widths.root>widths.bundle&&widths.example>widths.tuning);
 assert.equal(await p.locator('.library-group-count').count(),0);
 assert.equal(await header('Design Studio').evaluate(el=>el.closest('.library-group-row').style.getPropertyValue('--category')),'');
 await header('Design Studio').click();
 assert.equal(await header('Design Studio').getAttribute('aria-expanded'),'false');
 assert.equal(await p.locator('.library-group-label').filter({hasText:/^Control Logic$/}).count(),0);
 assert.equal(await card('Tuning example card').count(),0);
 await header('Design Studio').click();await card('Tuning example card').waitFor();
 await p.locator('#repos button').filter({has:p.locator('.repo-name',{hasText:/^Alpha Bundle$/})}).click();
 await p.locator('.library-group-label').filter({hasText:/^Tuning Guidelines$/}).waitFor();
 assert.equal(await p.locator('.library-group-label').filter({hasText:/^Alpha Bundle$/}).count(),0);
 assert.ok(await card('Alpha root card').isVisible());
 await card('Tuning example card').click();await p.locator('#readTitle').filter({hasText:/^Tuning example card$/}).waitFor();
 await p.locator('#backToBrowse').click();await card('Tuning example card').waitFor();
 assert.equal(await card('Tuning example card').evaluate(e=>document.activeElement===e),true);
 await p.locator('#query').fill('hierarchyfixture');await p.locator('.card').first().waitFor();
 await p.waitForFunction(()=>librarySearch?.query==='hierarchyfixture'&&!librarySearch.loading);
 assert.ok(await p.locator('.library-group-row').count()>0,'grouped search preserves matching hierarchy');
 await auto.click();await p.waitForFunction(()=>!librarySearch.grouped&&!librarySearch.loading);
 assert.equal(await p.locator('.library-group-row').count(),0,'keyword query auto grouping must be flat');
 await flat.click();await p.waitForFunction(()=>!librarySearch.grouped&&!librarySearch.loading);
 assert.equal(await flat.getAttribute('aria-pressed'),'true');
 await p.locator('#query').fill('');await p.waitForFunction(()=>librarySearch.query===''&&!librarySearch.loading);
 assert.equal(await p.locator('.library-group-row').count(),0,'flat mode also applies to browse');
 await grouped.click();await p.waitForFunction(()=>librarySearch.grouped&&!librarySearch.loading);
 await p.locator('#query').fill('');await p.locator('.library-group-label').filter({hasText:/^Tuning Guidelines$/}).waitFor();
 if(process.env.OKFARIUM_CAPTURE_HIERARCHY)await p.screenshot({path:process.env.OKFARIUM_CAPTURE_HIERARCHY});
 assert.equal(await readFile(reg,'utf8'),saved);
 console.log('PASS: native hierarchical parent metadata across page boundaries, authored nested and fallback labels, indent geometry, plain disclosure, ancestor collapse, selected scope, reader return, flat relevance, registry unchanged.');
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app&&app.exitCode===null&&app.signalCode===null){const ended=once(app,'exit');app.kill();await ended}
 const r=relative(tmpdir(),home);
 if(r&&!r.startsWith('..')&&!isAbsolute(r)&&r.startsWith('okfarium-hierarchy-'))await rm(home,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
