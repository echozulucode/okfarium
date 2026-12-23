import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import net from 'node:net';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {performance} from 'node:perf_hooks';

const root=await mkdtemp(join(resolve(tmpdir()),'okfarium-map-qa-'));
const real=process.env.OKFARIUM_MAP_REAL==='1';
const savedProfile=real?process.env.OKFARIUM_MAP_SAVED_PROFILE:null;
let ui,browser;
try{
 if(real) assert.ok(process.env.OKFARIUM_MAP_TOOLBOX_BUNDLE && process.env.OKFARIUM_MAP_GAME_BUNDLE,
  'Set OKFARIUM_MAP_TOOLBOX_BUNDLE and OKFARIUM_MAP_GAME_BUNDLE to the real fixture directories.');
 const bundle=real?resolve(process.env.OKFARIUM_MAP_TOOLBOX_BUNDLE):join(root,'toolbox-map-fixture');
 const other=real?resolve(process.env.OKFARIUM_MAP_GAME_BUNDLE):resolve('examples/bench-notes');
 if(!real){
  await mkdir(bundle);
  await writeFile(join(bundle,'index.md'),'---\nokf_version: "0.3"\n---\n# Fixture\n');
  for(let group=0;group<146;group++){
   const dir=join(bundle,'toolbox-'+String(group).padStart(3,'0'));await mkdir(dir);
   for(let n=0;n<(group===145?50:4);n++){
    const id=String(n).padStart(2,'0');
    await writeFile(join(dir,'category-'+id+'.md'),'---\ntype: Category\n---\n# Category '+id+'\n\nA readable category article.\n');
   }
  }
 }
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
 if(savedProfile){
  await mkdir(env.OKFARIUM_CONFIG_HOME);
  await writeFile(join(env.OKFARIUM_CONFIG_HOME,'bundles.json'),await readFile(savedProfile));
 }
 ui=spawn(executable,savedProfile?['--open-bundle',bundle]:['--open-bundle',bundle,'--open-bundle',other],
  {cwd:root,env,stdio:'ignore',windowsHide:true});
 for(let i=0;i<60;i++){
  try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:650});break}
  catch{await new Promise(r=>setTimeout(r,250))}
 }
 assert.ok(browser,'Native WebView2 did not become available.');
 const context=browser.contexts()[0];await context.setOffline(true);
 const page=context.pages()[0]||await context.waitForEvent('page');page.setDefaultTimeout(40000);
 const errors=[],outbound=[];page.on('pageerror',e=>errors.push(String(e)));
 page.on('request',r=>{if(/^https?:/.test(r.url())&&!/^http:\/\/(?:tauri\.localhost|ipc\.localhost)\//.test(r.url()))outbound.push(r.url())});
 const prior=performance.now();
 if(real)await page.locator('#repos button').filter({hasText:'toolbox-kb'}).first().waitFor();
 else await page.locator('#repos button').filter({hasText:'Fixture'}).first().waitFor();
 await page.locator('#graph').click();
 const frame=page.frameLocator('#graphHost iframe');
 if(savedProfile){
  const toolboxOption=page.locator('#graphRepo option').filter({hasText:'toolbox-kb'}).first();
  await page.locator('#graphRepo').selectOption(await toolboxOption.getAttribute('value'));
 }
 await frame.getByText(/Category overview/).waitFor();
 assert.equal(await frame.locator('#group-map').isVisible(),false);
 assert.equal(await frame.locator('#canvas').evaluate(canvas=>canvas.getContext('2d')
  .getImageData(0,0,canvas.width,canvas.height).data.some((channel,i)=>i%4===3&&channel>0)),true);
 if(real){
  await page.emulateMedia({reducedMotion:'no-preference'});
  const {graph,hit}=await page.evaluate(async()=>{
   const repoId=Number(document.querySelector('#graphRepo').value);
   const graph=await window.invoke('build_bundle_graph',{repoId});
   const found=await window.invoke('tiled_graph_query',{repoId,generation:graph.generation,request:{op:'find',query:'motor-control-blockset controllers'}});
   return {graph,hit:found.hits.find(x=>x.title==='Controllers'&&x.path.startsWith('motor-control-blockset/'))};
  });
  assert.equal(graph.layout,'circular-clusters/1');
  assert.equal(graph.counts.conceptEdges,0);
  assert.ok(hit);
  const canvas=frame.locator('#canvas');
  await canvas.evaluate(c=>{
   const ctx=c.getContext('2d'), arc=ctx.arc.bind(ctx), clear=ctx.clearRect.bind(ctx), fill=ctx.fillText.bind(ctx);
   c.__qa=[];
   ctx.clearRect=(...args)=>{c.__qa.push({arcs:[],labels:[]});if(c.__qa.length>180)c.__qa.shift();return clear(...args)};
   ctx.arc=(x,y,r,...args)=>{c.__qa.at(-1)?.arcs.push([x,y,r]);return arc(x,y,r,...args)};
   ctx.fillText=(title,...args)=>{c.__qa.at(-1)?.labels.push(title);return fill(title,...args)};
  });
  const snapshot=async()=>canvas.evaluate(c=>c.__qa);
  await frame.getByRole('button',{name:'Fit graph'}).click();
  const view=await canvas.boundingBox();
  const [, , bw,bh]=graph.bounds;
  const fit=Math.min(1,Math.max(.005,Math.min((view.width-20)/bw,(view.height-20)/bh)));
  const [gx,gy,diameter]=graph.groups.find(g=>g.key==='motor-control-blockset').bounds;
  const mx=gx+diameter/2, my=gy+diameter/2;
  const x=view.x+view.width/2+(mx-bw/2)*fit,y=view.y+view.height/2+(my-bh/2)*fit;
  await page.mouse.move(x,y);
  await frame.getByRole('tooltip').getByText(/Motor Control Blockset · 10 concepts/).waitFor();
  const overview=(await snapshot()).at(-1);
  assert.ok(overview.arcs.length>=100);
  assert.ok(overview.labels.length>=20);
  assert.ok(overview.labels.includes('Motor Control Blockset'));
  if(process.env.OKFARIUM_MAP_CAPTURE)await page.locator('#graphHost iframe').screenshot({path:resolve('dist/circular-graph-overview.png')});
  await page.mouse.click(x,y);
  await frame.getByText(/[1-9][0-9]* visible concepts/).waitFor();
  await canvas.evaluate(c=>new Promise(resolve=>setTimeout(resolve,375)));
  const frames=await snapshot();
  assert.ok(frames.length>=4);
  const final=frames.at(-1);
  const [px,py]=hit.point;
  const target=Math.max(Math.min(6,fit*1.15),Math.min(2.25,Math.min(view.width,view.height)/diameter*.58));
  assert.ok(final.arcs.some(([cx,cy,r])=>Math.abs(cx-view.width/2)<1&&Math.abs(cy-view.height/2)<1&&Math.abs(r-diameter*target/2)<1));
  assert.ok(frames.some(f=>f.arcs.some(([, , radius])=>radius>diameter*fit/2+5&&radius<diameter*target/2-12)));
  const dx=view.x+view.width/2+(px-mx)*target,dy=view.y+view.height/2+(py-my)*target;
  await page.mouse.move(dx,dy);
  await frame.getByRole('tooltip').getByText('Controllers · Motor Control Blockset',{exact:true}).waitFor();
  if(process.env.OKFARIUM_MAP_CAPTURE)await page.locator('#graphHost iframe').screenshot({path:resolve('dist/circular-graph-detail.png')});
  await page.mouse.click(dx,dy);
  await frame.getByRole('heading',{name:'Controllers',exact:true}).waitFor();
  await frame.getByRole('button',{name:'Close details'}).click();
  await frame.getByRole('button',{name:'Fit graph'}).click();
  await frame.getByText(/Category overview/).waitFor();
  assert.ok((await snapshot()).at(-1).arcs.some(([cx,cy,r])=>Math.abs(cx-(x-view.x))<1&&Math.abs(cy-(y-view.y))<1&&Math.abs(r-diameter*fit/2)<1));
 }
 await frame.getByRole('button',{name:'Group map',exact:true}).click();
 const map=frame.getByRole('region',{name:'Group map'});
 const group=map.getByRole('button',{name:real?/^Motor Control Blockset 10 concepts$/:/^Toolbox 145 50 concepts$/});
 await map.getByRole('heading',{name:'Bundle groups'}).waitFor();
 if(!real)await map.getByRole('button',{name:'Show more'}).click();
 await group.waitFor();
 const milliseconds=Math.round(performance.now()-prior);
 assert.equal(await frame.locator('#map-groups button').count(),real?124:146);
 assert.match(await frame.locator('#map-intro').textContent(),real?/124 groups · 556 concepts/:/146 groups · 630 concepts/);
 assert.match(await frame.locator('#map-intro').textContent(),/No links between concepts/);
 if(process.env.OKFARIUM_MAP_CAPTURE)await page.locator('#graphHost iframe').screenshot({path:resolve('dist/group-map-overview.png')});
 await group.click();
 await map.getByRole('heading',{name:real?'Motor Control Blockset':'Toolbox 145'}).waitFor();
 if(!real){
  await map.getByRole('button',{name:'Show more'}).click();
  await map.getByRole('button',{name:'Category 49'}).waitFor();
 }
 assert.equal(await frame.locator('#map-pages button').count(),real?10:50);
 await map.getByRole('button',{name:real?'Controllers':'Category 49',exact:true}).click();
 await page.locator('#reader:not([hidden])').waitFor();
 assert.match(await page.locator('#reader').textContent(),real?/Controllers/:/A readable category article/);
 await page.locator('#backToBrowse').click();
 await map.getByRole('heading',{name:real?'Motor Control Blockset':'Toolbox 145'}).waitFor();
 await map.getByRole('button',{name:'All groups'}).click();
 assert.equal(await group.evaluate(el=>el.ownerDocument.activeElement===el),true);

 const search=frame.getByRole('searchbox',{name:'Find concepts'});
 await search.fill(real?'motor-control-blockset controllers':'toolbox-145 category 49');
 const hit=frame.locator('#inspectBody .results button').filter({hasText:real?'Controllers':'Category 49'}).first();
 await hit.click();
 await frame.getByRole('heading',{name:real?'Controllers':'Category 49',exact:true}).waitFor();
 await map.getByRole('heading',{name:real?'Motor Control Blockset':'Toolbox 145'}).waitFor();
 await frame.getByRole('button',{name:'Open article',exact:true}).waitFor();
 await frame.getByRole('button',{name:'Back to full graph',exact:true}).click();
 await frame.getByText(/Category overview/).waitFor();
 await frame.getByRole('button',{name:'Group map',exact:true}).click();
 await map.getByRole('heading',{name:real?'Motor Control Blockset':'Toolbox 145'}).waitFor();

 await page.locator('#graph').click();
 await frame.getByText(/Category overview/).waitFor();
 assert.equal(await map.isVisible(),false);
 if(real){
  const games=await page.locator('#graphRepo option').filter({hasText:/game development|game-dev/i}).first().getAttribute('value');
  await page.locator('#graphRepo').selectOption(games);
  await frame.locator('#heading').filter({hasText:/game/i}).waitFor();
  const cross=await frame.locator('#nodes .n').count();
  assert.equal(cross,315);
  const gameEdge=await page.evaluate(async()=>{
   const repoId=Number(document.querySelector('#graphRepo').value);
   const graph=await window.invoke('build_bundle_graph',{repoId});
   const pages=new Map(graph.pages.filter(p=>p.kind==='concept').map(p=>[p.path,p.title]));
   const names=[...pages.values()];
   const e=graph.links.find(e=>e.kind!=='contents'&&e.from.split('/')[0]!==e.to.split('/')[0]&&
    pages.has(e.from)&&pages.has(e.to)&&names.filter(t=>t===pages.get(e.from)).length===1&&
    names.filter(t=>t===pages.get(e.to)).length===1);
   return {from:pages.get(e.from),to:pages.get(e.to)};
  });
  const gameSearch=frame.getByRole('searchbox',{name:'Find concepts'});
  await gameSearch.fill(gameEdge.from);
  await frame.locator('#inspector').getByRole('button',{name:gameEdge.from,exact:true}).click();
  await frame.locator('#inspector details summary').getByText(gameEdge.to,{exact:true}).click();
  await frame.locator('#inspector details[open]').getByRole('button',{name:'Center on concept'}).click();
  await frame.locator('#inspector h2').getByText(gameEdge.to,{exact:true}).waitFor();
 }
 assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
 console.log(JSON.stringify({real,openedMs:milliseconds,verified:['group counts and paging','article and back','search and jump','Full graph toggle',...(real?['MATLAB drawn circles, label readability, animated focus, Controllers hover and click, restored overview','Game Dev existing graph and authored link']:[])]}));
}finally{
 if(ui){const exited=new Promise(r=>{if(ui.exitCode!==null)r();else ui.once('exit',r)});ui.kill();await Promise.race([exited,new Promise(r=>setTimeout(r,1000))])}
 if(browser)await browser.close().catch(()=>{});
 assert.equal(dirname(resolve(root)),resolve(tmpdir()));
 assert.match(basename(root),/^okfarium-map-qa-[A-Za-z0-9]+$/);
 await rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:110}).catch(e=>console.error('Temporary test profile cleanup:',e.code));
}
