import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {access,mkdir,mkdtemp,readFile,readdir,rename,writeFile} from 'node:fs/promises';
import {join,resolve,toNamespacedPath} from 'node:path';
import {sha,verifyChecksum} from '../scripts/release-contract.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

// Runs actual per-user NSIS installers, only on a disposable GitHub-hosted Windows VM.
// GUI restore and real-picker tests are independent checks, not inferred from silent Setup.
assert.equal(process.platform,'win32');
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.ok(process.env.RUNNER_TEMP&&process.env.LOCALAPPDATA&&process.env.ProgramFiles);
assert.equal(process.argv.length,4);
const [oldTag,newTag]=process.argv.slice(2);
for(const tag of [oldTag,newTag])assert.match(tag,/^v\d+\.\d+\.\d+$/);
const root=await mkdtemp(join(resolve(process.env.RUNNER_TEMP),'okfarium-installed-qa-'));
const artifacts=join(process.env.RUNNER_TEMP,'okf-qa-artifacts');
const appDir=join(root,'application');
const profile=join(process.env.LOCALAPPDATA,'com.echozed.okfarium');
const registry=join(profile,'bundles.json');
const sevenZip=join(process.env.ProgramFiles,'7-Zip','7z.exe');
const shell=(exe,args,timeout=180000,env=process.env)=>{
 const r=spawnSync(exe,args,{encoding:'utf8',timeout,windowsHide:true,env});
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
await access(sevenZip);
async function setup(tag,update=false){
 const name='OKFarium_'+tag.slice(1)+'_x64-online-setup.exe',path=join(artifacts,name);
 console.log('Verifying '+name+': '+await verifyChecksum(path,name));
 const extracted=join(root,'extracted-'+tag);await mkdir(extracted);
 shell(sevenZip,['x','-y','-o'+extracted,path]);
 const entries=(await readdir(extracted,{recursive:true,withFileTypes:true})).filter(e=>e.isFile());
 const installer=spawnSync(path,['/S',...(update?['/UPDATE']:[]),'/D='+appDir],{windowsHide:true,timeout:180000,stdio:'inherit',windowsVerbatimArguments:true});
 if(installer.error)throw installer.error;
 assert.equal(installer.status,0,'Setup failed: '+name);
 for(const binary of ['okfarium.exe','okfarium-desktop.exe']){
  const matching=entries.filter(e=>e.name===binary);assert.equal(matching.length,1,'Expected one '+binary+' in installer');
  const installed=join(appDir,binary);
  assert.equal(await sha(installed),await sha(join(matching[0].parentPath,binary)),'Installed binary differs from exact package: '+binary);
 }
 assert.equal(shell(join(appDir,'okfarium.exe'),['--version']),tag.slice(1));
 const desktopVersion=shell('powershell.exe',['-NoProfile','-NonInteractive','-Command',
  '(Get-Item -LiteralPath $env:OKFARIUM_QA_EXE).VersionInfo.ProductVersion'],180000,
  {...process.env,OKFARIUM_QA_EXE:join(appDir,'okfarium-desktop.exe')});
 assert.equal(desktopVersion,tag.slice(1));
 console.log('PASS: Setup, exact Desktop/CLI binary digests and versions: '+tag);
}
await setup(oldTag);
const fixtures=[];
for(let i=0;i<8;i++){
 const folder=join(root,'Fixture-'+i);await mkdir(folder);
 await writeFile(join(folder,'index.md'),'# Fixture '+i+'\n');
 fixtures.push(toNamespacedPath(folder));
}
await mkdir(profile,{recursive:true});
const baseline=JSON.stringify({version:1,roots:fixtures});
await writeFile(registry,baseline);
await rename(join(root,'Fixture-7'),join(root,'offline-root'));
// v0.1.9 introduces an explicit sidecar guard. Test the updater's /UPDATE mode
// with a genuinely connected stdio MCP host, then close the host normally.
const [major,minor,patch]=newTag.slice(1).split('.').map(Number);
if (major>0 || minor>=2 || (minor===1 && patch>=9)) {
 const binary=join(appDir,'okfarium.exe'), desktop=join(appDir,'okfarium-desktop.exe');
 const before=[await sha(binary),await sha(desktop)];
 const client=new Client({name:'installed-upgrade-qa',version:'1.0.0'});
 const transport=new StdioClientTransport({command:binary,args:['mcp','--bundle',join(root,'Fixture-0')]});
 try {
  await client.connect(transport);
  assert.ok((await client.listTools()).tools.length>0);
  const name='OKFarium_'+newTag.slice(1)+'_x64-online-setup.exe';
  const setupFile=join(artifacts,name);await verifyChecksum(setupFile,name);
  const blocked=spawnSync(setupFile,['/S','/UPDATE','/D='+appDir],{
   windowsHide:true,timeout:180000,stdio:'inherit',windowsVerbatimArguments:true});
  if(blocked.error)throw blocked.error;
  assert.notEqual(blocked.status,0,'Setup must refuse a connected MCP host');
  assert.deepEqual([await sha(binary),await sha(desktop)],before,'Refusal changed installed binaries');
  assert.equal(await readFile(registry,'utf8'),baseline);
  assert.ok((await client.listTools()).tools.length>0,'Existing MCP session did not survive refusal');
  console.log('PASS: connected MCP host blocked update before replacement; both binaries and registry unchanged.');
 } finally {await client.close();}
 await setup(newTag,true);
} else {
 await setup(newTag);
}
assert.equal(await readFile(registry,'utf8'),baseline,'Actual Setup changed the saved registry including an unavailable root');
await rename(join(root,'offline-root'),join(root,'Fixture-7'));
console.log(shell(process.execPath,['scripts/test-installed-cli.mjs',join(appDir,'okfarium.exe')]));
console.log('PASS: real Setup upgrade preserved the eight-root default-profile registry and installed CLI/MCP.');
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
console.log('Scope: hosted runner, silent Setup, exact binary digests and seeded registry. Desktop UI restoration including ninth-root search is verified separately by the extracted-payload test; real picker, standard-user and WebView2 provisioning require separate clean-VM receipts.');
