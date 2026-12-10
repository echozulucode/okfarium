import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import net from 'node:net';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {createFixture, offsets} from './graph-scale-fixtures.mjs';

const [mode, executable, arg='20'] = process.argv.slice(2);
if(!['baseline','spike'].includes(mode)||!executable) throw Error('Usage: node scripts/bench-graph-scale.mjs baseline|spike Desktop.exe [iterations]');
const iterations = Number(arg);
assert.ok(Number.isInteger(iterations)&&iterations>=2&&iterations<=200);
const digest = createHash('sha256');
for await(const block of createReadStream(resolve(executable))) digest.update(block);
console.log(JSON.stringify({mode,sha256:digest.digest('hex'),iterations,platform:process.platform,arch:process.arch}));
const root = await mkdtemp(join(resolve(tmpdir()),'okfarium-scale-run-'));
const server=net.createServer();
await new Promise((done,reject)=>server.once('error',reject).listen(0,'127.0.0.1',done));
const port=server.address().port;
await new Promise(done=>server.close(done));
let app, browser;
try {
  const bundles=[];
  if(mode==='baseline') {
    for(const name of ['files-599','files-600','files-601','links-6499','links-6500','links-6501']) {
      bundles.push(await createFixture(root,name));
    }
  }
  app = spawn(resolve(executable),bundles.flatMap(b=>['--open-bundle',b.root]),{
    cwd:root, windowsHide:true, stdio:['ignore','ignore','pipe'],
    env:{...process.env,OKFARIUM_CONFIG_HOME:join(root,'settings'),OKFARIUM_INDEX_HOME:join(root,'index'),
      OKFARIUM_NO_INDEX:'1',WEBVIEW2_USER_DATA_FOLDER:join(root,'webview'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-background-networking'}
  });
  let stopped=null, stderr='';
  app.stderr.setEncoding('utf8').on('data',s=>{stderr=(stderr+s).slice(-4000);});
  const exited = new Promise(done=>{
    app.once('exit',(code,signal)=>{stopped='exit '+(code??signal);done();});
    app.once('error',error=>{stopped=String(error);done();});
  });
  try {
    for(let retry=0; retry<60 && !stopped; retry++){
      try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:1000}); break;}
      catch{await new Promise(done=>setTimeout(done,250));}
    }
    assert.ok(browser,'Isolated WebView2 did not start: '+(stopped??'timeout')+' '+stderr);
    const context=browser.contexts()[0]; await context.setOffline(true);
    const page=context.pages()[0]??await context.waitForEvent('page');
    await page.locator('.wordmark').waitFor({timeout:12000});
    console.log(JSON.stringify({browser: browser.version(), viewport:await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio])}));
    if(mode==='baseline') {
      await page.getByRole('button',{name:'Full Graph',exact:true}).click();
      await page.waitForFunction(n=>document.querySelector('#graphRepo').options.length===n,bundles.length);
      const choices=await page.locator('#graphRepo option').evaluateAll(os=>os.map(x=>[x.textContent,Number(x.value)]));
      for(const [name,id] of choices){
        const fixture=bundles.find(b=>b.manifest.name===name);
        assert.ok(fixture,'Unexpected bundle '+name);
        const native=await page.evaluate(async repoId=>{
          const start=performance.now();
          try {
            const g=await window.__TAURI__.core.invoke('build_bundle_graph',{repoId});
            const invokeMs=performance.now()-start;
            return {pages:g.pages.length, occurrenceCount:g.links.length, jsonBytes:new TextEncoder().encode(JSON.stringify(g)).byteLength, invokeMs,
              facts:g.links.map(l=>[l.from,l.to,l.kind,l.line])};
          } catch(e) {return {error:String(e),invokeMs:performance.now()-start};}
        },id);
        const {files,occurrences}=fixture.manifest;
        if(files<=600&&occurrences<=6500){
          assert.equal(native.pages,files);
          assert.equal(native.occurrenceCount,occurrences);
          await page.locator('#graphRepo').selectOption(String(id));
          const count=page.frameLocator('iframe[title="Full Graph"]').locator('#count');
          await count.waitFor({timeout:10000});
          assert.match(await count.textContent(),new RegExp('^'+(files-1)+' concepts .+ '+occurrences+' links$'));
        }else if(files>600) assert.match(native.error,/too large for Desktop/);
        else assert.match(native.error,/too large or has an unsupported format/);
        const {facts,...metrics}=native;
        if(facts) {
          const canonical=rows=>rows.map(row=>JSON.stringify(row)).sort();
          assert.deepEqual(canonical(facts),canonical(fixture.manifest.facts),'Exact link and line identity changed');
        }
        console.log(JSON.stringify({name,files,expectedOccurrences:occurrences,...metrics}));
      }
    } else {
      const result=await page.evaluate(async ({iterations,offsets})=>{
        const invoke=window.__TAURI__.core.invoke;
        const start=performance.now();
        const m=await invoke('spike_manifest');
        const manifestMs=performance.now()-start;
        const oldScope=document.createElement('div');
        oldScope.style.cssText='position:fixed; inset:0; z-index:10000; background:#141b26; display:grid; place-items:center';
        const canvas=document.createElement('canvas');
        canvas.width=960;canvas.height=576;
        oldScope.append(canvas);
        document.body.append(oldScope);
        const c=canvas.getContext('2d',{alpha:false});
        const rgb=['#5bd9bd','#83a9ff','#ffbe80','#d796ee','#f085ad','#b6dc71'];
        function origin(k){return [(k%m.columns)*m.tile_size,Math.floor(k/m.columns)*m.tile_size];}
        function line(x1,y1,x2,y2){c.moveTo(x1,y1);c.lineTo(x2,y2);}
        let at=0, keys=new Map(), inFlight={key:0,epoch:0}, ignored=0, peakTiles=0, painted=0;
        const clientStats={};
        for(const codec of ['json','raw']) clientStats[codec]={readDecodeMs:[],batchMs:[],payloadBytes:[],checksum:0};
        async function read(k, codec){
          const start=performance.now();
          const data=await invoke('spike_tile_'+codec,{key:k});
          const flat = codec==='json'?Uint32Array.from(data.flat()):new Uint32Array(data);
          if(codec==='raw' && !(data instanceof ArrayBuffer)) throw Error('Raw response was not an ArrayBuffer');
          if(flat.length!==300) throw Error('Unexpected tile length');
          for(let i=0;i<100;i++){
            if(flat[3*i]!==60*i+k||flat[3*i+1]!==20+13*(i%10)||flat[3*i+2]!==20+13*Math.floor(i/10)){
              throw Error('Unexpected tile contents');
            }
          }
          let metric=clientStats[codec];metric.readDecodeMs.push(performance.now()-start);
          metric.payloadBytes.push(codec==='json'?new TextEncoder().encode(JSON.stringify(data)).byteLength:data.byteLength);
          for(let i=0;i<flat.length;i++) metric.checksum+=flat[i];
          return flat;
        }
        function overview(){
          c.fillStyle='#141b26';c.fillRect(0,0,960,576);
          c.save();c.scale(.6,.6);
          for(const [a,b,count] of m.connections){
            const [x,y]=origin(a),[X,Y]=origin(b);
            if(a===b)continue;
            c.strokeStyle='rgba(148,174,210,.27)';c.lineWidth=Math.min(6,count/100);
            c.beginPath();line(x+80,y+80,X+80,Y+80);c.stroke();
          }
          for(let k=0;k<m.groups;k++){
            const [x,y]=origin(k);
            c.fillStyle=rgb[k%rgb.length];c.beginPath();c.arc(x+80,y+80,28,0,Math.PI*2);c.fill();
            c.fillStyle='#121826';c.font='bold 16px sans-serif';c.fillText(String(k),x+74,y+85);
          }
          c.restore();
        }
        const ready=performance.now();
        overview();
        const raf=()=>new Promise(done=>requestAnimationFrame(done));
        await raf();await raf();
        const firstOverviewAfterTransportMs=performance.now()-ready;
        const manifestThroughOverviewMs=performance.now()-start;
        // Alternate order, pre-warm the bridge without counting setup, then use identical keys.
        await read(0,'json');await read(0,'raw');
        for(const v of Object.values(clientStats)){v.readDecodeMs=[];v.payloadBytes=[];v.checksum=0;}
        for(let i=0;i<iterations;i++){
          for(const codec of i%2===0?['json','raw']:['raw','json']){
            const begin=performance.now();
            await Promise.all([0,1,2,3].map(j=>read((i*4+j)%m.groups,codec)));
            clientStats[codec].batchMs.push(performance.now()-begin);
          }
        }
        if(clientStats.json.checksum!==clientStats.raw.checksum) throw Error('Codec results differ');
        async function view(from,hold=null){
          const epoch=++at;
          const desired=[from,from+1,from+10,from+11];
          const next=await Promise.all(desired.map(async k=>[k,keys.get(k)??await read(k,'json')]));
          if(hold) await hold;
          if(epoch!==at){ignored++;return;}
          keys=new Map(next);inFlight={key:from,epoch};peakTiles=Math.max(keys.size,peakTiles);
        }
        // Hold a real old response until after a new view has been applied.
        let release;
        const old=view(0,new Promise(done=>{release=done;}));
        await view(1);release();await old;
        if(inFlight.key!==1||ignored!==1) throw Error('A stale tile batch replaced the latest viewport');
        function detail(xShift, yShift){
          c.fillStyle='#141b26';c.fillRect(0,0,960,576);
          c.save();c.translate(xShift,yShift);c.scale(2,2);
          const [X,Y]=origin(inFlight.key);c.translate(-X,-Y);
          c.strokeStyle='rgba(154,180,221,.21)';c.lineWidth=.5;c.beginPath();
          for(const [k,tile] of keys){
            const [x,y]=origin(k);
            for(let i=0;i<tile.length;i+=3) for(const off of offsets){
              const target=(tile[i]+off)%m.concepts; const other=target%m.groups;
              const row=keys.get(other);
              if(!row)continue;
              const j=Math.floor(target/m.groups)*3,[a,b]=origin(other);
              line(x+tile[i+1],y+tile[i+2],a+row[j+1],b+row[j+2]);
            }
          }
          c.stroke();
          for(const [k,tile] of keys){
            const [x,y]=origin(k);
            c.fillStyle=rgb[k%rgb.length];
            for(let i=0;i<tile.length;i+=3) c.fillRect(x+tile[i+1]-1,y+tile[i+2]-1,3,3);
          }
          c.restore();
          painted++;
        }
        const frameIntervals=[];let tracked=null;
        const viewportLoadMs=[];
        for(let frame=0;frame<96;frame++){
          const t=await raf();
          if(tracked!==null)frameIntervals.push(t-tracked);
          tracked=t;
          if(frame%16===0){const begin=performance.now();await view((frame/16)%8);viewportLoadMs.push(performance.now()-begin);}
          detail(frame%32,frame%12);
        }
        const q=(series,p)=>{const sorted=series.slice().sort((a,b)=>a-b);return +sorted[Math.max(0,Math.ceil(p*sorted.length)-1)].toFixed(2);};
        const summary=values=>({samples:values.length,p50:q(values,.5),p95:q(values,.95),max:q(values,1)});
        // Snapshot transport observations separately from extra UI test requests.
        return {concepts:m.concepts, distinctEdges:m.distinct_edges, occurrences:m.occurrences,
          manifestMs:+manifestMs.toFixed(2), overviewPaintMs:+firstOverviewAfterTransportMs.toFixed(2),
          manifestThroughOverviewMs:+manifestThroughOverviewMs.toFixed(2),
          transport:Object.fromEntries(Object.entries(clientStats).map(([k,v])=>[k,{
            fourTileBatchMs:summary(v.batchMs), firstBatchesTileInvokeDecodeMs:summary(v.readDecodeMs.slice(0,iterations*4)),
            firstBatchesTileApplicationBytes:summary(v.payloadBytes.slice(0,iterations*4))}])),
          frameIntervalMs:summary(frameIntervals), viewportLoadMs:summary(viewportLoadMs),
          ignoredLateBatches:ignored, peakDetailTiles:peakTiles, paintedFrames:painted};
      },{iterations,offsets});
      assert.equal(result.concepts,6000);
      assert.equal(result.distinctEdges,60000);
      assert.equal(result.occurrences,65000);
      assert.equal(result.peakDetailTiles,4);
      assert.equal(result.ignoredLateBatches,1);
      console.log(JSON.stringify(result,null,2));
    }
  } finally {
    if(browser) await browser.close().catch(()=>{});
    if(app.exitCode===null&&!app.killed) app.kill();
    let timer; await Promise.race([exited,new Promise(done=>{timer=setTimeout(done,3000);})]);clearTimeout(timer);
  }
} finally {
  assert.equal(dirname(resolve(root)),resolve(tmpdir()));
  assert.ok(/^okfarium-scale-run-[A-Za-z0-9]+$/.test(basename(root)));
  await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
