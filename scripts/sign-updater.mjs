// Sign an already-qualified online installer. No network upload or Git mutation.
import { readFile, writeFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { verifyChecksum } from './release-contract.mjs';
import assert from 'node:assert/strict';

const config=JSON.parse(await readFile('desktop/src-tauri/tauri.conf.json','utf8'));
const {version}=config;
assert.match(version,/^\d+\.\d+\.\d+$/);
const clean=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^TAURI_.*(?:KEY|PASS|PASSWORD)/i.test(name)));
function run(program,args,env=clean,quiet=false) {
  const result=spawnSync(program,args,{env,stdio:quiet?['ignore','ignore','pipe']:'inherit',windowsHide:true});
  if(result.status!==0)throw Error(quiet?'Installer signing failed. Check key, passphrase and CLI version.':program+' failed.');
}
run(process.execPath,['scripts/updater-key.mjs','--check']);
const dir=resolve('dist/installers');
const name='OKFarium_'+version+'_x64-online-setup.exe';
const file=join(dir,name);
assert.ok((await stat(file)).isFile());
const digest=await verifyChecksum(file,name);
const literal=process.env.TAURI_OKFARIUM_KEY, path=process.env.TAURI_OKFARIUM_KEY_PATH;
if(literal&&path)throw Error('Choose TAURI_OKFARIUM_KEY or TAURI_OKFARIUM_KEY_PATH, not both.');
if(process.env.TAURI_OKFARIUM_PASS===undefined)throw Error('Set TAURI_OKFARIUM_PASS in the signing environment.');
const env={...clean,TAURI_SIGNING_PRIVATE_KEY_PASSWORD:process.env.TAURI_OKFARIUM_PASS};
if(literal)env.TAURI_SIGNING_PRIVATE_KEY=literal;
else env.TAURI_SIGNING_PRIVATE_KEY_PATH=path||join(homedir(),'.tauri','okfarium-updater.key');
const bundledCli=resolve('.tmp/okfarium-updater-tool/node_modules/@tauri-apps/cli/tauri.js');
const cli=process.env.OKFARIUM_TAURI_CLI || (existsSync(bundledCli)?bundledCli:null);
run(cli?process.execPath:'cargo',[...(cli?[cli]:['tauri']),'signer','sign','--app-version',version,file],env,true);
const signature=(await readFile(file+'.sig','utf8')).trim();
const trusted=Buffer.from(signature,'base64').toString('utf8').split(/\r?\n/).find(x=>x.startsWith('trusted comment:'));
assert.ok(trusted?.split('\t').includes('version:'+version),'Use Tauri CLI 2.12+; signature must bind app version.');
assert.equal(await verifyChecksum(file,name),digest);
// Independently verify the artifact against the embedded public key before emitting any feed.
run('cargo',['test','--locked','--manifest-path','desktop/src-tauri/Cargo.toml','--bin','okfarium-desktop','updater::signature_tests::verify_release_signature','--','--ignored','--exact'],{...clean,OKFARIUM_VERIFY_SIGNED_ARTIFACT:file});
const manifest={version,platforms:{'windows-x86_64-nsis':{url:'https://github.com/echozulucode/okfarium/releases/download/v'+version+'/'+name,signature}}};
await writeFile(join(dir,'latest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log('Verified signed installer and latest.json; no release created.');
