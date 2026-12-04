import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';

if(process.platform!=='win32')throw Error('This local desktop build targets Windows.');
const run=(program,args,options={})=>{
 const r=spawnSync(program,args,{stdio:'inherit',...options});
 if(r.error)throw r.error;if(r.status!==0)process.exit(r.status??1);
};
// Node is a build tool for the reader assets and regression baseline only.
run(process.execPath,['scripts/build.mjs']);
for(const root of ['native','desktop/src-tauri']){
 const opts=['build','--locked','--manifest-path',resolve(root,'Cargo.toml')];
 if(process.argv.includes('--offline'))opts.push('--offline');
 run('cargo',opts,{env:{...process.env,CARGO_TARGET_DIR:resolve(root,'target')}});
}
console.log(resolve('desktop/src-tauri/target/debug/okfarium-desktop.exe'));
console.log(resolve('native/target/debug/okfarium.exe'));
