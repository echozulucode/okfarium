import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
import net from 'node:net';
import {access,copyFile,mkdir,mkdtemp,readFile,readdir,rename,writeFile} from 'node:fs/promises';
import {join,resolve,toNamespacedPath} from 'node:path';
import {verifyChecksum} from '../scripts/release-contract.mjs';

// This test runs actual per-user NSIS installers. Never run it on an ordinary workstation.
assert.equal(process.platform,'win32');
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.ok(process.env.RUNNER_TEMP&&process.env.LOCALAPPDATA);
assert.equal(process.argv.length,4);
const [oldTag,newTag]=process.argv.slice(2);
for(const tag of [oldTag,newTag])assert.match(tag,/^v\d+\.\d+\.\d+$/);
const root=await mkdtemp(join(resolve(process.env.RUNNER_TEMP),'okfarium-installed-qa-'));
const artifacts=join(process.env.RUNNER_TEMP,'okf-qa-artifacts');
const appDir=join(root,'application');
const profile=join(process.env.LOCALAPPDATA,'com.echozed.okfarium');
const registry=join(profile,'bundles.json');
const shell=(exe,args,timeout=180000)=>{
 const r=spawnSync(exe,args,{encoding:'utf8',timeout,windowsHide:true});
 if(r.error)throw r.error;
 assert.equal(r.status,0,r.stderr+'\n'+r.stdout);
 return r.stdout.trim();
};
async function absent(path){
 try{await access(path);assert.fail('Expected clean runner path: '+path)}
 catch(err){if(err.code!=='ENOENT')throw err}
}
await absent(profile);
await absent(appDir);
async function setup(tag){
 const name='OKFarium_'+tag.slice(1)+'_x64-online-setup.exe',path=join(artifacts,name);
 console.log('Verifying '+name+': '+await verifyChecksum(path,name));
 const installer=spawnSync(path,['/S','/D='+appDir],{windowsHide:true,timeout:180000,stdio:'inherit',windowsVerbatimArguments:true});
 if(installer.error)throw installer.error;
 assert.equal(installer.status,0,'Setup failed: '+name);
 assert.equal(shell(join(appDir,'okfarium.exe'),['--version']),tag.slice(1));
 await access(join(appDir,'okfarium-desktop.exe'));
 console.log('Setup and version passed: '+tag);
}
await setup(oldTag);
const oldDesktop=join(root,'previous-desktop.exe');
await copyFile(join(appDir,'okfarium-desktop.exe'),oldDesktop);
const fixtures=[];
for(let i=0;i<8;i++){
 const folder=join(root,'Fixture-'+i);await mkdir(folder);
 await writeFile(join(folder,'index.md'),'# Fixture '+i+'\n');
 fixtures.push(toNamespacedPath(folder));
}
await mkdir(profile,{recursive:true});
const baseline=JSON.stringify({version:1,roots:fixtures});
await writeFile(registry,baseline);
async function verifyDefaultProfile(expected, unavailable=false) {
 const listener=net.createServer().listen(0,'127.0.0.1');await once(listener,'listening');
 const port=listener.address().port;await new Promise(r=>listener.close(r));
 const env={...process.env,OKFARIUM_INDEX_HOME:join(root,'default-index'),OKFARIUM_NO_INDEX:'0',
   WEBVIEW2_USER_DATA_FOLDER:join(root,'default-webview'),
   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-background-networking'};
 delete env.OKFARIUM_CONFIG_HOME;
 const app=spawn(join(appDir,'okfarium-desktop.exe'),[],{env,cwd:root,windowsHide:true,stdio:'ignore'});
 let browser;
 try {
  for(let i=0;i<100;i++){try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:500});break}catch{await new Promise(r=>setTimeout(r,200))}}
  assert.ok(browser,'Installed Desktop did not expose its isolated WebView');
  const context=browser.contexts()[0];await context.setOffline(true);
  const page=context.pages()[0]||await context.waitForEvent('page');
  page.setDefaultTimeout(30000);
  await page.locator('#add:enabled').waitFor();
  await page.waitForFunction(async n=>(await window.__TAURI__.core.invoke('list_bundles')).length===n,expected);
  if(unavailable) await page.getByText('Folder unavailable',{exact:true}).waitFor();
  assert.equal(await readFile(registry,'utf8'),baseline);
  console.log('Installed Desktop restored '+expected+' default-profile roots'+(unavailable?' plus unavailable registration':''));
 } finally {
  if(browser)await browser.close().catch(()=>{});
  if(app.exitCode===null&&app.signalCode===null){const done=once(app,'exit');app.kill();await done}
 }
}
await verifyDefaultProfile(8);
await rename(join(root,'Fixture-7'),join(root,'offline-root'));
await setup(newTag);
await verifyDefaultProfile(7,true);
await rename(join(root,'offline-root'),join(root,'Fixture-7'));
await verifyDefaultProfile(8);
assert.equal(await readFile(registry,'utf8'),baseline,'Actual Setup changed the saved registry');
shell(process.execPath,['scripts/test-installed-cli.mjs',join(appDir,'okfarium.exe')]);
console.log('PASS: real Setup upgrade preserved the eight-root default-profile registry and installed CLI/MCP.');
// Supplement the installer preservation check with exact old and currently installed desktop payloads.
if(oldTag==='v0.1.7')console.log(shell(process.execPath,['tests/library-upgrade-desktop.mjs',oldDesktop,join(appDir,'okfarium-desktop.exe')],300000));
else console.log(shell(process.execPath,['tests/desktop-bundle-persistence.mjs',join(appDir,'okfarium-desktop.exe'),oldDesktop],300000));
console.log('PASS: installed payload compatibility, expanded registry and relevance.');
const uninstallers=(await readdir(appDir)).filter(x=>/^uninstall\.exe$/i.test(x));
assert.equal(uninstallers.length,1);
const result=spawnSync(join(appDir,uninstallers[0]),['/S'],{windowsHide:true,timeout:120000,stdio:'inherit'});
if(result.error)throw result.error;
assert.equal(result.status,0,'Uninstall failed');
const deadline=Date.now()+30000;
for(;;){
 try{await absent(join(appDir,'okfarium.exe'));await absent(join(appDir,'okfarium-desktop.exe'));break}
 catch(err){if(Date.now()>=deadline)throw err;await new Promise(r=>setTimeout(r,250))}
}
assert.equal(await readFile(registry,'utf8'),baseline);
for(let i=0;i<8;i++)assert.equal(await readFile(join(root,'Fixture-'+i,'index.md'),'utf8'),'# Fixture '+i+'\n');
console.log('PASS: actual uninstall preserved the seeded registry and source files.');
console.log('Scope: hosted runner, silent Setup, seeded registry; real folder picker, Start menu, standard-user and WebView2 provisioning scenarios still require separate clean-VM receipts.');
