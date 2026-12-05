import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {copyFile,mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {spawn,execFileSync} from 'node:child_process';
import net from 'node:net';

const home=await mkdtemp(join(tmpdir(),'okfarium native QA '));
const candidate=process.env.OKFARIUM_EXTRACTED_RELEASE;
const appDir=join(home,'staged app'),demo=resolve(candidate??'.','examples/bench-notes');
await mkdir(appDir);
const binary='okfarium-desktop.exe';
const consoleBinary='okfarium.exe';
await copyFile(resolve(candidate?join(candidate,'desktop'):'desktop/src-tauri/target/debug',binary),join(appDir,binary));
await copyFile(resolve(candidate?join(candidate,'tools'):'native/target/debug',consoleBinary),join(appDir,consoleBinary));
const staging=await net.createServer().listen(0,'127.0.0.1');
await new Promise(r=>staging.listening?r():staging.once('listening',r));
const port=staging.address().port;
await new Promise((r,reject)=>staging.close(error=>error?reject(error):r()));
const env={...process.env,WEBVIEW2_USER_DATA_FOLDER:join(home,'webview'),
 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-background-networking'};
for(const key of Object.keys(env))if(key.toLowerCase()==='path')delete env[key];
env.PATH=join(process.env.SystemRoot,'System32');
const g=JSON.parse(execFileSync(join(appDir,consoleBinary),['graph',demo],{cwd:home,encoding:'utf8',env}));
const nav=join(home,'Navigation Notes');await mkdir(nav);await writeFile(join(nav,'index.md'),'# Navigation Notes\n');
const app=spawn(join(appDir,'okfarium-desktop.exe'),['--open-bundle',demo,'--open-bundle',nav],{cwd:home,env,stdio:'ignore',windowsHide:true});
let browser;
try{
 for(let i=0;i<48;i++){
  try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:750});break;}
  catch{await new Promise(r=>setTimeout(r,250))}
 }
 assert.ok(browser,'Native WebView2 did not become available.');
 const ctx=browser.contexts()[0];await ctx.setOffline(true);
 const p=ctx.pages()[0]||await ctx.waitForEvent('page');p.setDefaultTimeout(10000);
 const errors=[],outbound=[];
 p.on('pageerror',e=>errors.push(String(e)));
 p.on('request',r=>{if(/^https?:/.test(r.url())&&!/^http:\/\/(?:tauri\.localhost|ipc\.localhost)\//.test(r.url()))outbound.push(r.url())});
 await p.locator('.wordmark').waitFor();
 assert.equal(await p.title(),'OKF-arium');
 assert.equal(await p.locator('.wordmark').getAttribute('aria-label'),'OKF-arium');
 assert.equal(await p.locator('.wordmark').textContent(),'OKF·arium');
 const colors=await p.locator('.wordmark').evaluate(el=>Array.from(el.children,e=>getComputedStyle(e).color));
 assert.notEqual(colors[0],colors[2]);
 if(process.env.OKFARIUM_CAPTURE_WORDMARK)await p.locator('.brand').screenshot({path:process.env.OKFARIUM_CAPTURE_WORDMARK});
 await p.locator('#results .card-title').filter({hasText:/^Cold Start$/}).click();
 await p.locator('#readTitle').filter({hasText:/^Cold Start$/}).waitFor();
 assert.equal(await p.locator('#preview table').count(),1);
 await p.getByRole('complementary',{name:'Links and references'}).getByRole('link',{name:/^Line Check$/}).click();
 await p.locator('#readTitle').filter({hasText:/^Line Check$/}).waitFor();
 assert.equal(await p.evaluate(()=>document.activeElement.id),'article-first-reading');
 await p.getByRole('button',{name:'Previous article'}).click();
 await p.locator('#readTitle').filter({hasText:/^Cold Start$/}).waitFor();
 await p.getByRole('button',{name:'Full Graph',exact:true}).click();
 const graph=p.frameLocator('iframe');
 await graph.locator('#nodes .n').first().waitFor();
 assert.equal(await graph.locator('#nodes .n').count(),2);
 const liveGraph=await p.evaluate(()=>window.__TAURI__.core.invoke('build_bundle_graph',{repoId:0}));
 assert.equal(liveGraph.snapshot.digest,g.snapshot.digest);
 assert.equal(await p.locator('#graphInfo').getAttribute('title'),null);
 assert.equal(await p.locator('footer').isVisible(),false);
 for(const name of ['Fit graph','Zoom in','Zoom out']){
  const control=graph.getByRole('button',{name,exact:true});
  assert.equal(await control.getAttribute('title'),name);
  assert.equal(await control.locator('svg[aria-hidden=true]').count(),1);
  assert.equal((await control.textContent()).trim(),'');
 }

 const zoom=graph.locator('#status');
 assert.match(await zoom.textContent(),/^100%/);
 await graph.getByRole('button',{name:'Zoom in'}).press('Enter');
 await zoom.filter({hasText:/^130%/}).waitFor();
 await graph.getByRole('button',{name:'Zoom out'}).click();
 await zoom.filter({hasText:/^100%/}).waitFor();
 await graph.getByRole('button',{name:'Curved links'}).click();
 assert.equal(await graph.getByRole('button',{name:'Curved links'}).getAttribute('aria-pressed'),'false');
 await graph.getByRole('button',{name:'Details'}).click();
 await graph.getByRole('button',{name:/Concepts/}).click();
 await graph.getByRole('button',{name:'Fit graph',exact:true}).click();
 await zoom.filter({hasText:/^100%/}).waitFor();
 const viewport=await graph.locator('#viewport').boundingBox();
 const beforePan=await graph.locator('#world').getAttribute('transform');
 await p.mouse.move(viewport.x+30,viewport.y+65);
 await p.mouse.down();
 await p.mouse.move(viewport.x+90,viewport.y+110,{steps:5});
 await p.mouse.up();
 assert.notEqual(await graph.locator('#world').getAttribute('transform'),beforePan);
 await graph.getByRole('button',{name:'Details'}).click();
 assert.equal(await graph.getByRole('button',{name:'Details'}).getAttribute('aria-expanded'),'false');
 await graph.getByRole('searchbox').fill('Cold Start');await graph.getByRole('searchbox').press('Enter');
 await graph.getByRole('button',{name:'Read article'}).click();
 await p.locator('#readTitle').filter({hasText:/^Cold Start$/}).waitFor();
 await p.getByRole('button',{name:'Back to graph'}).click();
 await graph.locator('#nodes .n').first().waitFor();
 // The OS picker itself uses the native dialog plugin. Substitute only its return result
 // so the suite can exercise selection, cancellation and error states non-interactively.
 await p.evaluate(graphData=>{
  const orig=window.invoke;
  window.invoke=(cmd,...args)=>{
   if(cmd==='load_graph')return Promise.resolve({...graphData,name:'Saved Bench Notes',links:[...graphData.links,{...graphData.links[0],kind:'evidence'}]});
   if(cmd==='add_repo'){
    if(window.__qaPick==='cancel')return Promise.resolve(null);
    if(window.__qaPick==='error')return Promise.reject('Choose a folder with Markdown pages.');
    return orig(cmd,...args);
   }
   return orig(cmd,...args);
  };
 },g);
 await p.getByRole('button',{name:'Open saved graph'}).click();
 await graph.getByRole('heading',{name:'Saved Bench Notes'}).waitFor();
 assert.equal(await p.locator('#graphRepo').inputValue(),'import');
 await graph.getByRole('combobox',{name:'Link type'}).selectOption('evidence');
 await graph.locator('#count').filter({hasText:/1 links?$/}).waitFor();
 await graph.getByRole('combobox',{name:'Link type'}).selectOption('');
 await graph.getByRole('searchbox').fill('Cold Start');
 await graph.getByRole('searchbox').press('Enter');
 assert.equal(await graph.getByRole('button',{name:'Read article'}).count(),0);
 await graph.getByRole('button',{name:'Clear selection'}).click();
 assert.equal(await graph.getByRole('searchbox').inputValue(),'');
 await p.locator('#graphRepo').selectOption('1');
 await graph.locator('#emptyGraph').waitFor();
 assert.equal(await graph.getByRole('button',{name:'Zoom in'}).isVisible(),false);
 await p.getByRole('button',{name:'Library',exact:true}).click();
 await p.getByRole('button',{name:'Full Graph',exact:true}).click();
 assert.equal(await p.locator('#graphRepo').inputValue(),'1');
 await p.locator('#graphRepo').selectOption('import');
 await graph.getByRole('heading',{name:'Saved Bench Notes'}).waitFor();
 await p.getByRole('button',{name:'Library',exact:true}).click();
 const bundles=p.getByRole('button',{name:'Bundles panel'});
 await bundles.click();
 assert.equal(await bundles.getAttribute('aria-pressed'),'false');
 await bundles.click();
 assert.equal(await bundles.getAttribute('aria-pressed'),'true');
 await p.locator('#repos button').filter({hasText:'Navigation Notes'}).click();
 await p.locator('#results .card-title').filter({hasText:/^Navigation Notes$/}).waitFor();
 assert.equal(await p.locator('#results .card-title').filter({hasText:/^Cold Start$/}).count(),0);
 await p.locator('#repos button').filter({hasText:'All bundles'}).click();
 const search=p.getByRole('searchbox',{name:'Search knowledge'});
 await p.keyboard.press('Control+k');
 assert.equal(await p.evaluate(()=>document.activeElement.id),'query');
 await search.fill('not in the bundle');
 await p.getByRole('heading',{name:'No matching pages'}).waitFor();
 await search.fill('Cold Start');
 await p.locator('#results .card-title').filter({hasText:/^Cold Start$/}).click();
 await p.getByRole('button',{name:'Source',exact:true}).click();
 assert.match(await p.locator('#source').innerText(),/one observation/);
 await p.getByRole('button',{name:'Article',exact:true}).click();
 assert.equal(await p.locator('#preview').isVisible(),true);
 await p.getByRole('button',{name:'Back to library'}).click();
 await p.getByRole('button',{name:'Read selected article'}).click();
 await p.locator('#readTitle').filter({hasText:/^Cold Start$/}).waitFor();
 await p.getByRole('button',{name:'Back to library'}).click();
 const cardsize=p.getByRole('slider',{name:'Card size'});
 await cardsize.focus();await p.keyboard.press('ArrowRight');
 assert.notEqual(await cardsize.inputValue(),'190');
 const add=p.getByRole('button',{name:'Add bundle'});
 await p.evaluate(()=>window.__qaPick='cancel');
 await add.click();await p.waitForFunction(()=>!document.getElementById('add').disabled);
 assert.equal(await p.locator('footer').isVisible(),false);
 await p.evaluate(()=>window.__qaPick='error');
 await add.click();
 await p.getByText('Choose a folder with Markdown pages.',{exact:true}).waitFor();
 assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
 console.log('PASS: staged offline Windows app with no Node on PATH; Library, Reader, Graph controls, saved-graph selection, dialog outcome handling, and CLI/Desktop snapshot parity.');
}finally{app.kill();if(browser)await browser.close().catch(()=>{});}
