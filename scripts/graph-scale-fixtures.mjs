import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, writeFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';

export const offsets = [1, 5, 19, 59, 60, 120, 301, 601, 1201, 3001];
export const scaleCases = Object.freeze({
  'files-599': {nodes: 598, occurrences: 598},
  'files-600': {nodes: 599, occurrences: 599},
  'files-601': {nodes: 600, occurrences: 600},
  'links-6499': {nodes: 500, occurrences: 6499},
  'links-6500': {nodes: 500, occurrences: 6500},
  'links-6501': {nodes: 500, occurrences: 6501},
  'dense-10x': {nodes: 6000, occurrences: 65000, navigation: 600, minBytes: 21000, groups: 60},
});
const z = (n, width) => String(n).padStart(width, '0');
function source(name, {nodes, occurrences, navigation=1, groups=6, minBytes=0}) {
  const paths = Array.from({length:nodes}, (_, i) => 'group-' + z(i%groups,2) + '/concept-' + z(i,5) + '.md');
  const facts = []; const files = [];
  files.push(['index.md', '---\nokf_version: "0.3"\n---\n# '+name+'\n']);
  for(let i=1;i<navigation;i++) files.push(['nav-'+z(i,4)+'/index.md','# Navigation '+i+'\n']);
  for(let i=0;i<nodes;i++){
    let page='---\ntype: concept\ntitle: Concept '+i+'\n---\n# Concept '+i+'\n\n';
    const n = Math.floor((occurrences + nodes - 1 - i)/nodes);
    for(let j=0;j<n;j++){
      let target = (i+1+j)%nodes;
      if(name==='dense-10x') target = (i+offsets[j%offsets.length])%nodes;
      facts.push([paths[i], paths[target], 'reference', 7+j]);
      page+='[Related](/'+paths[target]+')'+'\n';
    }
    if(page.length<minBytes) page+='\n<!-- '+ 'x'.repeat(Math.max(0,minBytes-page.length-11))+' -->\n';
    files.push([paths[i],page]);
  }
  return {files,facts};
}

export async function createFixture(parent, name) {
  if(!Object.hasOwn(scaleCases,name)) throw new Error('Unknown fixture: '+name);
  const spec=scaleCases[name], root=join(parent,name);
  const {files,facts}=source(name,spec);
  await mkdir(root);
  const dirs=new Set(files.map(([path])=>path.includes('/')?path.split('/')[0]:null));
  dirs.delete(null);
  for(const dir of dirs) await mkdir(join(root,dir));
  const dig=createHash('sha256');let markdownBytes=0;
  for(let index=0;index<files.length;index+=48) await Promise.all(files.slice(index,index+48).map(([path,contents])=>{
    dig.update(path).update('\0').update(contents).update('\0');
    markdownBytes+=Buffer.byteLength(contents);
    return writeFile(join(root,path),contents,{flag:'wx'});
  }));
  const edges=new Set(facts.map(row=>JSON.stringify(row.slice(0,3))));
  const manifest={name, files:files.length, concepts:spec.nodes, occurrences:facts.length, distinctEdges:edges.size,
    markdownBytes, contentSha256:dig.digest('hex'), facts};
  await writeFile(join(parent,name+'.truth.json'),JSON.stringify(manifest)+'\n',{flag:'wx'});
  return {root,manifest};
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const name=process.argv[2]??'dense-10x';
  const dir=await mkdtemp(join(tmpdir(),'okfarium-graph-fixture-'));
  const {root,manifest:{facts,...summary}}=await createFixture(dir,name);
  console.log(JSON.stringify({root,...summary},null,2));
}
