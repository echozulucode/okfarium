import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {spawn,execFileSync} from 'node:child_process';
import {appendFile,copyFile,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import net from 'node:net';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {createFixture} from '../scripts/graph-scale-fixtures.mjs';

const root=await mkdtemp(join(resolve(tmpdir()),'okfarium-tiled-qa-'));
const fixture=process.env.OKFARIUM_TILED_DENSE==='1'?'dense-10x':'files-601';
let ui,browser;
try{
 const {root:bundle,manifest:truth}=await createFixture(root,fixture);
 const {root:other,manifest:otherTruth}=await createFixture(root,'links-6501');
 const appDir=join(root,'staged app');await mkdir(appDir);
 const executable=join(appDir,'okfarium-desktop.exe');
 await copyFile(resolve(process.env.OKFARIUM_TILED_EXE??'desktop/src-tauri/target/debug/okfarium-desktop.exe'),executable);
 const socket=await net.createServer().listen(0,'127.0.0.1');
 await new Promise(r=>socket.listening?r():socket.once('listening',r));
 const port=socket.address().port;await new Promise((r,reject)=>socket.close(e=>e?reject(e):r()));
 const env={...process.env,OKFARIUM_UPDATE_DISABLED:"1",OKFARIUM_CONFIG_HOME:join(root,'isolated settings'),OKFARIUM_INDEX_HOME:join(root,'isolated index'),
  OKFARIUM_NO_INDEX:'0',WEBVIEW2_USER_DATA_FOLDER:join(root,'webview'),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-background-networking'};
 for(const name of Object.keys(env))if(name.toLowerCase()==='path')delete env[name];
 env.PATH=join(process.env.SystemRoot,'System32');
 if(fixture==='dense-10x'){
  const cli=resolve(process.env.OKFARIUM_TILED_CLI??'native/target/release/okfarium.exe');
  const data=JSON.parse(execFileSync(cli,['graph-index',bundle,'ensure'],{cwd:root,env,encoding:'utf8',timeout:120000,windowsHide:true}));
  assert.equal(data.manifest.occurrences,truth.occurrences);
 }
 ui=spawn(executable,['--open-bundle',bundle,'--open-bundle',other],{cwd:root,env,stdio:'ignore',windowsHide:true});
 for(let i=0;i<60;i++){
  try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:650});break}
  catch{await new Promise(r=>setTimeout(r,250))}
 }
 assert.ok(browser,'Native WebView2 did not become available.');
 const context=browser.contexts()[0];await context.setOffline(true);
 const page=context.pages()[0]||await context.waitForEvent('page');page.setDefaultTimeout(40000);
 const errors=[],outbound=[];page.on('pageerror',e=>errors.push(String(e)));
 page.on('request',r=>{if(/^https?:/.test(r.url())&&!/^http:\/\/(?:tauri\.localhost|ipc\.localhost)\//.test(r.url()))outbound.push(r.url())});
 await page.locator('#repos button').filter({hasText:fixture}).waitFor();
 await page.locator('#repos button').filter({hasText:'links-6501'}).waitFor();
 const start=performance.now();await page.locator('#graph').click();
 const frame=page.frameLocator('#graphHost iframe');
 await frame.getByText('Category overview', {exact:false}).waitFor();
 const overviewMs=Math.round(performance.now()-start);
 assert.match(await frame.locator('#counts').textContent(),new RegExp(truth.concepts.toLocaleString('en-US')+' concepts'));
 assert.match(await frame.locator('#counts').textContent(),new RegExp(truth.occurrences.toLocaleString('en-US')+' occurrences'));
 if(process.env.OKFARIUM_TILED_CAPTURE)await page.locator('#graphHost iframe').screenshot({path:resolve('dist/tiled-graph-overview.png')});

 const result='Concept '+(truth.concepts-1);
 const search=frame.getByRole('searchbox',{name:'Find concepts'});
 await search.fill(result);
 await frame.getByRole('button',{name:new RegExp('^'+result+' ')}).click();
 await frame.getByRole('heading',{name:result,exact:true}).waitFor();
 await frame.getByText(/visible concepts/).waitFor();
 const tiles=await page.evaluate(async()=>{
  const id=Number(document.querySelector('#graphRepo').value), core=window.__TAURI__.core;
  const graph=await core.invoke('build_bundle_graph',{repoId:id});
  const group=graph.groups.at(-1);
  const keys=Array.from({length:6},(_,i)=>[Math.floor(group.bounds[0]/256)+i%3,Math.floor(group.bounds[1]/256)+Math.floor(i/3)]);
  const query=(keys)=>core.invoke('tiled_graph_query',{repoId:id,generation:graph.generation,request:{op:'tiles',level:0,keys}});
  const start=performance.now(),{tiles}=await query(keys);
  const took=performance.now()-start;
  let refused=false;
  try{await query([...keys,...keys])}catch{refused=true}
  return {took,refused,tiles:tiles.map(t=>({lines:t.lines.length,nodes:t.nodes.length,bytes:new TextEncoder().encode(JSON.stringify(t)).length}))};
 });
 assert.equal(tiles.refused,true);
 assert.ok(tiles.tiles.every(t=>t.lines<=160&&t.nodes<=72&&t.bytes<=96*1024));
 if(process.env.OKFARIUM_TILED_CAPTURE)await page.locator('#graphHost iframe').screenshot({path:resolve('dist/tiled-graph-detail.png')});

 const inspect=frame.locator('#inspect');
 await inspect.getByRole('heading',{name:'Outgoing links'}).waitFor();
 await inspect.locator('section').filter({hasText:'Outgoing links'}).getByRole('button').first().click();
 await inspect.getByText(/Open source line/).first().waitFor();
 assert.match(await inspect.locator('pre').first().textContent(),/\[Related\]/);
 await inspect.getByRole('button',{name:/Open source line/}).first().click();
 await page.locator('#reader:not([hidden])').waitFor();
 await page.locator('#source .source-line.selected').waitFor();
 assert.match(await page.locator('#source .source-line.selected').textContent(),/\[Related\]/);
 await page.locator('#backToBrowse').click();
 await frame.getByRole('heading',{name:'Link evidence'}).waitFor();
 await frame.getByRole('button',{name:'Fit graph'}).click();
 // A true corpus refresh republishes source, and the graph does not need a restart.
 const actual=truth.facts.find(([path])=>path.endsWith('/concept-00000.md'))[0];
 await appendFile(join(bundle,actual),'\n[Added reference](/'+truth.facts[0][1]+')\n');
 await page.evaluate(()=>{
  const original=window.invoke;
  window.__tileQA={held:false,release:null};
  window.invoke=(command,args,...rest)=>{
   const promise=original(command,args,...rest);
   if(command==='tiled_graph_query'&&args.request.op==='find'&&args.request.query==='Concept 12')
    return promise.then(value=>new Promise(resolve=>{
     window.__tileQA.held=true;
     window.__tileQA.release=()=>resolve(value);
    }));
   return promise;
  };
 });
 await search.fill('Concept 12');
 await page.waitForFunction(()=>window.__tileQA.held);
 await frame.getByRole('button',{name:'Refresh graph'}).click();
 await frame.getByText(new RegExp((truth.occurrences+1).toLocaleString('en-US')+' occurrences')).waitFor({timeout:120000});
 await search.fill(result);
 await frame.getByRole('button',{name:new RegExp('^'+result+' ')}).waitFor();
 await page.evaluate(()=>window.__tileQA.release());
 await frame.getByRole('button',{name:new RegExp('^'+result+' ')}).waitFor();
 assert.equal(await frame.getByRole('button',{name:/^Concept 12 /}).count(),0);

 // An invalid new capture must leave the published graph visible.
 await writeFile(join(bundle,'over-limit.md'),'x'.repeat(512*1024+1));
 await frame.getByRole('button',{name:'Refresh graph'}).click();
 await frame.getByText(/Refresh failed.*last good graph/).waitFor();
 assert.match(await frame.locator('#counts').textContent(),new RegExp((truth.occurrences+1).toLocaleString('en-US')+' occurrences'));
 const sel=page.locator('#graphRepo');
 await sel.selectOption({label:'links-6501'});
 await frame.getByText(new RegExp(otherTruth.occurrences.toLocaleString('en-US')+' occurrences')).waitFor();
 assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
 console.log(JSON.stringify({fixture,overviewMs,verified:['overview totals','search and detail tiles','exact link and source line','refresh and failure retention','6,501-link fallback','no network activity'],counts:truth.occurrences,tileProbe:tiles}));
}finally{
 if(ui){const exited=new Promise(r=>{if(ui.exitCode!==null)r();else ui.once('exit',r)});ui.kill();await Promise.race([exited,new Promise(r=>setTimeout(r,1000))])}
 if(browser)await browser.close().catch(()=>{});
 assert.equal(dirname(resolve(root)),resolve(tmpdir()));
 assert.match(basename(root),/^okfarium-tiled-qa-[A-Za-z0-9]+$/);
 await rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:110}).catch(e=>console.error('Temporary test profile cleanup:',e.code));
}
