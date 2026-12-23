
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {cp,copyFile,mkdir,mkdtemp,readFile,writeFile,readdir} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import assert from 'node:assert/strict';

if(process.platform!=='win32'||process.arch!=='x64')throw Error('This candidate package targets Windows x64.');
const consoleBinary=resolve('native/target/debug/okfarium.exe');
const version=execFileSync(consoleBinary,['--version'],{encoding:'utf8'}).trim();
assert.match(version,/^\d+\.\d+\.\d+-rc\.\d+$/);
const id='okfarium-'+version+'-windows-x64-native-local';
const scratch=resolve('.tmp/releases');await mkdir(scratch,{recursive:true});
const working=await mkdtemp(join(scratch,id+' '));
const stage=join(working,id);
for(const p of ['desktop','tools','licenses'])await mkdir(join(stage,p),{recursive:true});
await copyFile('desktop/src-tauri/target/debug/okfarium-desktop.exe',join(stage,'desktop','okfarium-desktop.exe'));
await copyFile(consoleBinary,join(stage,'tools','okfarium.exe'));
for(const name of ['LICENSE','NOTICE'])await copyFile(name,join(stage,name));
await copyFile('dist/THIRD_PARTY_LICENSES.txt',join(stage,'licenses','javascript-build-and-webview.txt'));
let notices=[],seen=new Set();
for(const path of ['native/Cargo.toml','desktop/src-tauri/Cargo.toml']){
 const data=JSON.parse(execFileSync('cargo',['metadata','--format-version','1','--locked','--offline','--filter-platform','x86_64-pc-windows-msvc','--manifest-path',path],{encoding:'utf8',maxBuffer:40*1024*1024}));
 for(const p of data.packages){
  const key=p.name+' '+p.version;if(!p.source||seen.has(key))continue;seen.add(key);
  const dir=dirname(p.manifest_path);
  const files=(await readdir(dir,{withFileTypes:true})).filter(x=>x.isFile()&&/^(licen[cs]e|copying|notice)(?:[-_.].*)?$/i.test(x.name)).map(x=>x.name);
  if(p.license_file&&!files.includes(p.license_file))files.push(p.license_file);
  const texts=await Promise.all(files.map(async f=>f+'\n'+await readFile(join(dir,f),'utf8')));
  notices.push(key+' ('+(p.license??'see source')+')\n\n'+(texts.join('\n\n')||'No standalone notice file found; consult the declared license and upstream package.'));
 }
}
await writeFile(join(stage,'licenses','rust-dependency-notices.txt'),notices.sort().join('\n\n'+'-'.repeat(72)+'\n\n'));
await copyFile('docs/source-provenance.md',join(stage,'SOURCE-PROVENANCE.md'));
await cp('examples/bench-notes',join(stage,'examples','bench-notes'),{recursive:true});
await writeFile(join(stage,'okfarium.cmd'),'@echo off\r\n"%~dp0tools\\okfarium.exe" %*\r\n');
await writeFile(join(stage,'open-demo.cmd'),'@echo off\r\nstart "" "%~dp0desktop\\okfarium-desktop.exe" --open-bundle "%~dp0examples\\bench-notes"\r\n');
await writeFile(join(stage,'README.txt'),
 'OKFarium '+version+' - native Windows x64 local candidate\r\n\r\n'+
 'Extract the entire ZIP. Open open-demo.cmd or desktop\\okfarium-desktop.exe.\r\n'+
 'Desktop requires Microsoft Edge WebView2. No Node installation is needed.\r\n'+
 'CLI: .\\okfarium.cmd validate .\\examples\\bench-notes\r\n'+
 'MCP stdio: set command to the full path to tools/okfarium.exe and args\r\n'+
 'to mcp, --saved for the Desktop library. To restrict a client use mcp, --bundle, and an absolute folder. See mcp.example.json.\r\n\r\n'+
 'This is a local debug candidate, not a signed installer or a public release.\r\n');
await writeFile(join(stage,'mcp.example.json'),JSON.stringify({mcpServers:{okfarium:{
 command:'C:/path/to/extracted/tools/okfarium.exe',args:['mcp','--saved']
}}},null,2)+'\n');
const payload=['desktop','tools','licenses','examples','LICENSE','NOTICE','SOURCE-PROVENANCE.md','README.txt','okfarium.cmd','open-demo.cmd','mcp.example.json'];
const zip=join(working,id+'.zip');
execFileSync('tar',['-a','-cf',zip,'-C',stage,...payload]);
const extracted=join(working,'unpacked and verified');await mkdir(extracted);
execFileSync('tar',['-xf',zip,'-C',extracted]);
assert.deepEqual((await readdir(join(extracted,'desktop'))).sort(),['okfarium-desktop.exe']);
assert.deepEqual((await readdir(join(extracted,'tools'))).sort(),['okfarium.exe']);
const env={...process.env, OKFARIUM_EXTRACTED_RELEASE:extracted,
 OKFARIUM_NATIVE_EXE:join(extracted,'tools','okfarium.exe'),
 OKFARIUM_NATIVE_DEMO:join(extracted,'examples','bench-notes')};
execFileSync(process.execPath,['--test','tests/native-parity.test.mjs','tests/native-index.test.mjs'],{stdio:'inherit',env});
execFileSync(process.execPath,['tests/desktop.mjs'],{stdio:'inherit',env});
const sha=createHash('sha256');for await(const c of createReadStream(zip))sha.update(c);
const output=resolve('dist/releases');await mkdir(output,{recursive:true});
const final=join(output,id+'.zip');await copyFile(zip,final);
await writeFile(final+'.sha256',sha.digest('hex')+'  '+id+'.zip\n');
console.log(final);
