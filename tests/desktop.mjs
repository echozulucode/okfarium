import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {join,resolve,toNamespacedPath} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {tmpdir} from 'node:os';
import {copyFile,mkdtemp,mkdir,writeFile,cp,appendFile} from 'node:fs/promises';
import {spawn,execFileSync} from 'node:child_process';
import net from 'node:net';

const home=await mkdtemp(join(tmpdir(),'okfarium native QA '));
const candidate=process.env.OKFARIUM_EXTRACTED_RELEASE;
const help=process.env.OKFARIUM_INSTALLED_HELP;
const appDir=join(home,'staged app'),project=join(home,'fictional project'),demo=join(project,'knowledge');
await cp(resolve(candidate??'.','examples/bench-notes'),demo,{recursive:true});
if(!candidate){
 await writeFile(join(demo,'concepts/index.md'),'## AI and **CLI**\n\n- [Start](cold-start.md)\n');
 const path=join(demo,'concepts/cold-start.md');
 const {readFile}=await import('node:fs/promises');
 const draft=await readFile(path,'utf8');
 await writeFile(path,draft.replace(/^---\r?\n/,'---\ntags: [bench, diagnostics, Simulator, Bench, controls]\n')
  .replace('Keep **one observation** per run before changing settings.','Watch the display first. Keep **one observation** per run before changing settings.'));
}
await mkdir(appDir);
if(help)await cp(resolve(help),join(appDir,'help'),{recursive:true});
const binary='okfarium-desktop.exe';
const consoleBinary='okfarium.exe';
await copyFile(resolve(candidate?join(candidate,'desktop'):'desktop/src-tauri/target/debug',binary),join(appDir,binary));
await copyFile(resolve(candidate?join(candidate,'tools'):'native/target/debug',consoleBinary),join(appDir,consoleBinary));
const staging=await net.createServer().listen(0,'127.0.0.1');
await new Promise(r=>staging.listening?r():staging.once('listening',r));
const port=staging.address().port;
await new Promise((r,reject)=>staging.close(error=>error?reject(error):r()));
const env={...process.env,OKFARIUM_UPDATE_DISABLED:"1",OKFARIUM_CONFIG_HOME:join(home,'isolated settings'),OKFARIUM_INDEX_HOME:join(home,'isolated index'),OKFARIUM_NO_INDEX:'0',WEBVIEW2_USER_DATA_FOLDER:join(home,'webview'),
 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-background-networking'};
for(const key of Object.keys(env))if(key.toLowerCase()==='path')delete env[key];
env.PATH=join(process.env.SystemRoot,'System32');
const indexedCli=JSON.parse(execFileSync(join(appDir,consoleBinary),['search',demo,'Cold Start'],{cwd:home,encoding:'utf8',env}));
const g=JSON.parse(execFileSync(join(appDir,consoleBinary),['graph',demo],{cwd:home,encoding:'utf8',env}));
const nav=join(home,'Navigation Notes');await mkdir(nav);await writeFile(join(nav,'index.md'),'# Navigation Notes\n\nAnimation is covered in another workshop.\n');
const motion=join(home,'motion');await mkdir(motion);await writeFile(join(motion,'index.md'),'# Animation\n\nCreate a motion clip.\n');
if(!candidate){
 // A nested marker used to block startup with a folder replacement prompt.
 await mkdir(join(nav,'nested'));
 await writeFile(join(nav,'nested','index.md'),'---\nokf_version: "0.3"\n---\n# Nested example\n');
 await writeFile(join(nav,'unreadable.md'),Buffer.from([255]));
 const refused=join(home,'empty');
 await mkdir(refused);
 await mkdir(env.OKFARIUM_CONFIG_HOME);
 await writeFile(join(env.OKFARIUM_CONFIG_HOME,'bundles.json'),JSON.stringify({version:1,roots:[toNamespacedPath(nav),refused,join(home,'absent')]}));
}
const app=spawn(join(appDir,'okfarium-desktop.exe'),['--open-bundle',candidate?demo:project,'--open-bundle',nav,'--open-bundle',motion],{cwd:home,env,stdio:'ignore',windowsHide:true});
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
 if(!candidate){
  await p.getByText('Opened bundle in knowledge.',{exact:true}).waitFor();
  await p.getByText('Folder unavailable',{exact:true}).waitFor();
  assert.equal(await p.locator('#repos input').count(),0);
  await p.getByRole('button',{name:'Settings',exact:true}).click();
  const switches=p.locator('#accessRows').getByRole('switch');
  const navigation=p.getByRole('switch',{name:'Available to assistants: Navigation Notes'});
  await navigation.waitFor();
  assert.equal(await switches.count(),3,'Session-only bundles do not join the saved library');
  await p.locator('#accessFilter').fill('navigation');
  assert.equal(await switches.count(),1);
  await p.locator('#accessFilter').fill('');
  const sharing=async()=>p.evaluate(()=>window.__TAURI__.core.invoke('assistant_access'));
  const before=await sharing();
  const assistant=new Client({name:'desktop-sharing',version:'1'});
  try{
   await assistant.connect(new StdioClientTransport({command:join(appDir,consoleBinary),args:['mcp','--saved'],env,stderr:'pipe'}));
   const list=async()=>(await assistant.callTool({name:'list_bundles',arguments:{}})).structuredContent.bundles;
   const [shared,...unavailable]=await list();
   assert.equal(shared.label,'Navigation Notes');
   assert.ok(unavailable.every(row=>row.indexStatus==='unavailable'));
   const read=()=>assistant.callTool({name:'read_page',arguments:{bundle:shared.id,path:'index.md'}});
   assert.equal((await read()).structuredContent.title,shared.label);
   await navigation.click();
   await p.waitForFunction(async()=>Object.values(await window.__TAURI__.core.invoke('assistant_access')).includes(false));
   assert.ok((await read()).isError);
   assert.equal((await list()).length,2);
   await p.keyboard.press('Escape');
   await p.keyboard.press('Control+,');
   await navigation.waitFor();
   assert.equal(await navigation.isChecked(),false);
   await navigation.click();
   await p.waitForFunction(async()=>Object.values(await window.__TAURI__.core.invoke('assistant_access')).every(Boolean));
   assert.equal((await read()).structuredContent.title,shared.label);
  }finally{await assistant.close()}
  assert.deepEqual(await sharing(),before);
  await p.locator('#layoutTab').click();
  await p.locator('#settingsPanel').click();
  assert.equal(await p.locator('#showBundles').getAttribute('aria-pressed'),'false');
  await p.locator('#settingsSize').press('ArrowRight');
  assert.equal(await p.locator('#density').inputValue(),'205');
  await p.locator('#restoreLayout').click();
  await p.getByRole('button',{name:'Close settings'}).click();
  await p.getByText(/Bundle refused.*no eligible Markdown/i).waitFor();
  await p.getByText(/Incomplete capture · 1 omitted/).click();
  await p.getByText('unreadable.md · invalid-markdown-encoding',{exact:true}).waitFor();
 }
 assert.equal(await p.title(),'OKF-arium');
 assert.equal(await p.locator('.wordmark').getAttribute('aria-label'),'OKF-arium');
 assert.equal(await p.locator('.wordmark').textContent(),'OKF·arium');
 const setupButton=p.getByRole('button',{name:'About & Setup',exact:true});
 await setupButton.click();
 const setup=p.getByRole('dialog',{name:'About & Setup'});
 await setup.waitFor();
 if (await setup.locator('#setupUpdates').count()) {
  await p.waitForFunction(()=>document.querySelector('#updateStatus').textContent.includes('disabled for this session'));
  assert.equal(await setup.locator('#checkUpdates').isDisabled(),true);
  assert.equal(await setup.locator('#installUpdate').isHidden(),true);
 }
 // The modal opens before get_setup_info returns. Wait for its completion,
 // not just the visible dialog; keep the exact version and cache assertions.
 await p.waitForFunction(()=>{const status=document.querySelector('#setupStatus');return status.hidden||status.classList.contains('setup-error')});
 assert.equal(await p.locator('#setupStatus').isHidden(),true,await p.locator('#setupStatus').textContent());
 const versionShown=await setup.locator('#desktopVersion').textContent();
 assert.match(versionShown,/^\d+\.\d+\.\d+/);
 if(process.env.OKFARIUM_EXPECTED_DESKTOP_VERSION)assert.equal(versionShown,process.env.OKFARIUM_EXPECTED_DESKTOP_VERSION);
 assert.equal(await setup.locator('#toolsVersion').textContent(),execFileSync(join(appDir,consoleBinary),['--version'],{cwd:home,encoding:'utf8',env}).trim());
 assert.equal(await setup.locator('#setupCacheMode').textContent(),'Shared local index');
 assert.equal(await setup.locator('#setupCachePath').textContent(),join(home,'isolated index'));
 assert.equal(await setup.getByRole('button',{name:'Open getting started PDF'}).isEnabled(),Boolean(help));
 assert.equal(await setup.getByRole('button',{name:'Open MCP examples'}).isEnabled(),Boolean(help));
 const arbitraryPath=await p.evaluate(async()=>{
  try{await window.__TAURI__.core.invoke('open_setup_document',{document:'../private.txt'});return false;}catch{return true;}
 });
 assert.equal(arbitraryPath,true);
 await p.keyboard.press('Escape');
 await setup.waitFor({state:'hidden'});
 await p.getByRole('button',{name:'Bundles panel'}).click();
 for(let i=0;i<3;i++)await p.locator('#density').press('ArrowRight');
 assert.equal(await p.locator('#density').inputValue(),'235');
 await p.reload();
 assert.equal(await p.locator('#density').inputValue(),'235');
 assert.equal(await p.getByRole('button',{name:'Bundles panel'}).getAttribute('aria-pressed'),'false');
 await setupButton.click();
 await setup.getByRole('button',{name:'Reset layout'}).click();
 await p.keyboard.press('Escape');
 await setup.waitFor({state:'hidden'});
 assert.equal(await p.locator('#density').inputValue(),'190');
 assert.equal(await p.getByRole('button',{name:'Bundles panel'}).getAttribute('aria-pressed'),'true');
 assert.equal(await p.evaluate(()=>document.activeElement.id),'showSetup');
 const colors=await p.locator('.wordmark').evaluate(el=>Array.from(el.children,e=>getComputedStyle(e).color));
 assert.notEqual(colors[0],colors[2]);
 if(process.env.OKFARIUM_CAPTURE_WORDMARK)await p.locator('.brand').screenshot({path:process.env.OKFARIUM_CAPTURE_WORDMARK});
 const coldCard=p.locator('.card').filter({has:p.locator('.card-title',{hasText:/^Cold Start$/})});
 let coldCategoryColor;
 if(!candidate){
  await coldCard.waitFor();
  assert.equal(await coldCard.locator('.card-category').textContent(),'AI and CLI');
  assert.deepEqual(await coldCard.locator('.card-tag').allTextContents(),['bench','diagnostics','Simulator']);
  assert.equal(await coldCard.locator('.card-extra').textContent(),'+1');
  coldCategoryColor=await coldCard.evaluate(el=>getComputedStyle(el).borderInlineStartColor);
  const search=p.getByRole('searchbox',{name:'Search knowledge'});
  await search.fill('observation');
  await coldCard.locator('.card-snippet mark').filter({hasText:'observation'}).waitFor();
  assert.equal(await coldCard.locator('.card-snippet').textContent(),'Keep one observation per run before changing settings.');
  if(process.env.OKFARIUM_CAPTURE_CARDS)await coldCard.screenshot({path:process.env.OKFARIUM_CAPTURE_CARDS});
  await search.fill('');
 }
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
 if(!candidate)assert.equal(await graph.locator('#nodes .mark').first().evaluate(el=>getComputedStyle(el).fill),coldCategoryColor);
 const liveGraph=await p.evaluate(()=>window.__TAURI__.core.invoke('build_bundle_graph',{repoId:0}));
 assert.equal(liveGraph.snapshot.digest,g.snapshot.digest);
 assert.equal(liveGraph.snapshot.generation,indexedCli.snapshot.generation);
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
 await graph.getByRole('button',{name:candidate?/Concepts/:/AI and CLI/}).click();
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
    if(window.__qaPick==='saved')return orig('list_bundles').then(rows=>rows.find(r=>r.name==='Navigation Notes'));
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
 // Navigation Notes is already present in All bundles. Wait for the full filtered result.
 await p.waitForFunction(()=>{
  const names=[...document.querySelectorAll('#results .card-title')].map(card=>card.textContent.trim());
  return names.includes('Navigation Notes')&&!names.includes('Cold Start');
 });
 await p.locator('#repos button').filter({hasText:'All bundles'}).click();
 const search=p.getByRole('searchbox',{name:'Search knowledge'});
 await p.keyboard.press('Control+k');
 assert.equal(await p.evaluate(()=>document.activeElement.id),'query');
 // Wait for each distinct result set; retaining stale cards cannot pass this.
 await search.fill('zzzz-no-such-page');
 await p.getByRole('heading',{name:'No matching pages'}).waitFor();
 await search.fill('anim');
 await p.locator('#results .card-title').first().filter({hasText:/^Animation$/}).waitFor();
 await search.pressSequentially('ation');
 assert.equal(await search.inputValue(),'animation');
 // Independently verify the full word is rendered after an empty result.
 await search.fill('zzzz-no-such-page');
 await p.getByRole('heading',{name:'No matching pages'}).waitFor();
 await search.fill('animation');
 await p.locator('#results .card-title').first().filter({hasText:/^Animation$/}).waitFor();
 await search.fill('animation cli');
 await p.locator('#resultsCount').filter({hasText:/^1 result$/}).waitFor();
 assert.equal(await p.locator('#results .card-title').first().textContent(),'Animation');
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
 await p.getByRole('button',{name:'Library',exact:true}).click();
 if(!candidate){
  await p.locator('#bundleFilter').fill('unrelated');
  await p.getByRole('button',{name:'Bundles panel'}).click();
  await p.evaluate(()=>window.__qaPick='saved');
  await add.click();
  await p.locator('#add:enabled').waitFor();
  assert.equal(await p.locator('#settingsDialog').isVisible(),false);
  await p.locator('#showSettings').click();
  const activeSharing=p.getByRole('switch',{name:'Available to assistants: Navigation Notes'});
  await activeSharing.waitFor();
  assert.ok(await activeSharing.isChecked());
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#bundleFilter').inputValue(),'');
 }
 const scope = p.locator('#repos button').filter({hasText:'Bench Notes'}).first();
 await scope.click();
 await appendFile(join(demo,'concepts/cold-start.md'),'\n\nCalibration marker from the Desktop refresh test.\n');
 await p.getByRole('button',{name:'Refresh selected bundle'}).click();
 await p.locator('#state').filter({hasText:'Bundle refreshed.'}).waitFor();
 const after=JSON.parse(execFileSync(join(appDir,consoleBinary),['get',demo,'concepts/cold-start.md'],{cwd:home,encoding:'utf8',env}));
 assert.notEqual(after.snapshot.generation,indexedCli.snapshot.generation);
 assert.match(after.content,/Calibration marker/);
 console.log('PASS: staged offline Windows app with no Node on PATH; Library, Reader, Graph controls, saved-graph selection, dialog outcome handling, and CLI/Desktop snapshot parity.');
}finally{app.kill();if(browser)await browser.close().catch(()=>{});}
