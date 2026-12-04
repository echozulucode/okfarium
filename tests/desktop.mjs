import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {copyFile,mkdtemp,mkdir} from 'node:fs/promises';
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
const app=spawn(join(appDir,'okfarium-desktop.exe'),['--open-bundle',demo],{cwd:home,env,stdio:'ignore',windowsHide:true});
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
 assert.equal(await p.locator('#graphInfo').getAttribute('title'),'Snapshot SHA-256: '+g.snapshot.digest);
 await graph.getByRole('searchbox').fill('Cold Start');await graph.getByRole('searchbox').press('Enter');
 await graph.getByRole('button',{name:'Read article'}).click();
 await p.locator('#readTitle').filter({hasText:/^Cold Start$/}).waitFor();
 await p.getByRole('button',{name:'Back to graph'}).click();
 await graph.locator('#nodes .n').first().waitFor();
 assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
 console.log('PASS: staged Windows app, unrelated cwd, only the two native executables staged and no Node on PATH, offline Reader and automatic Full Graph, CLI/Desktop snapshot parity.');
}finally{app.kill();if(browser)await browser.close().catch(()=>{});}
