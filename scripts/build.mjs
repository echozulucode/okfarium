import { build } from 'esbuild';
import { mkdir, readFile, readdir, writeFile, chmod } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const options = { bundle:true, legalComments:'eof', metafile:true, logLevel:'warning' };
const node = { ...options, platform:'node', format:'esm', target:'node22',
 banner:{js:"import {createRequire as okfCreateRequire} from 'node:module'; const require=okfCreateRequire(import.meta.url);"},
 plugins:[{name:'html',setup(b){b.onResolve({filter:/\.html\?raw$/},a=>({path:resolve(a.resolveDir,a.path.slice(0,-4))}));}}],
 loader:{'.html':'text'} };
const version=JSON.parse(await readFile('package.json','utf8')).version;
const outputs = await Promise.all([
 build({...node,entryPoints:['src/cli.mjs'],define:{__OKFARIUM_VERSION__:JSON.stringify(version)},outfile:'dist/okfarium.mjs',banner:{js:'#!/usr/bin/env node\n'+node.banner.js}}),
 build({...node,entryPoints:['src/worker.mjs'],outfile:'dist/okfarium-projector.mjs'}),
 build({...options,platform:'browser',format:'iife',minify:true,globalName:'OKFReaderVendor',
   stdin:{contents:'export { default as MarkdownIt } from "markdown-it"; export { parse as parseYaml } from "yaml";',resolveDir:process.cwd()},
   outfile:'desktop/ui/reader-vendor.js'})
]);
if(process.platform!=='win32')await chmod('dist/okfarium.mjs',0o755);
const pkgs=new Map();
for(const result of outputs)for(const p of Object.keys(result.metafile.inputs)){
 const parts=p.replaceAll('\\','/').split('/'), at=parts.lastIndexOf('node_modules');
 if(at<0)continue;
 const count=parts[at+1].startsWith('@')?2:1;
 const dir=parts.slice(0,at+count+1).join('/');
 const meta=JSON.parse(await readFile(join(dir,'package.json'),'utf8'));
 if(pkgs.has(meta.name+'@'+meta.version))continue;
 const files=(await readdir(dir)).filter(x=>/^(license|licence|notice|copying)([-.].*)?$/i.test(x));
 const notice=await Promise.all(files.map(async f=>f+'\n'+await readFile(join(dir,f),'utf8')));
 pkgs.set(meta.name+'@'+meta.version,[meta.license||'unspecified',notice.join('\n\n')||'(no license file at package root; review before distribution)']);
}
await mkdir('dist',{recursive:true});
await writeFile('dist/THIRD_PARTY_LICENSES.txt',[...pkgs.entries()].sort().map(([name,[license,notice]])=>name+' ('+license+')\n\n'+notice).join('\n\n'+('-'.repeat(72))+'\n\n'));
console.log('Built OKFarium CLI, graph projector, and offline reader assets.');
