
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
const native=resolve(process.env.OKFARIUM_NATIVE_EXE??'native/target/debug/okfarium.exe');
const legacy=resolve('dist/okfarium.mjs'),demo=resolve(process.env.OKFARIUM_NATIVE_DEMO??'examples/bench-notes');
const asOf='2026-12-04';
function run(cmd,args,{cwd=tmpdir(),env=process.env}={}){
 const r=spawnSync(cmd,args,{cwd,env,encoding:'utf8',maxBuffer:24*1024*1024,timeout:30000});
 if(r.error)throw r.error;
 assert.notEqual(r.status,null,r.stderr);
 return {status:r.status,stdout:r.stdout,stderr:r.stderr};
}
const execute=args=>run(native,args,{env:{...process.env,OKFARIUM_NO_INDEX:'1'}});
const old=args=>run(process.execPath,[legacy,...args]);
const open=r=>JSON.parse(r.stdout);
const fixtures=[
 {name:'modern links and frontmatter',files:[
  {path:'index.md',content:'---\nokf_version: "0.3"\n---\n# Root\n\n- [Alpha](concepts/alpha.md)\n- [Beta](concepts/beta.md)'},
  {path:'concepts/alpha.md',content:'---\ntype: Concept\ntitle: Alpha\ndescription: One\nsources:\n  - resource: beta.md\nstatus: stable\n---\n# Alpha\n\n[Beta](beta.md#section), [missing](none.md), and [shared][ref].\n\n[ref]: beta.md "Beta"\n\n\`[ignored](never.md)\`\n'},
  {path:'concepts/beta.md',content:'---\ntype: Concept\ntitle: Beta\ndescription: Two\n---\n# Beta\n## Section\n'},
 ]},
 {name:'legacy navigation',files:[
  {path:'index.md',content:'---\nokf_version: "0.2"\n---\n# Root\n\n- [Section](tools/index.md)'},
  {path:'tools/index.md',content:'# Section\n\n- [Concept](gate.md)'},
  {path:'tools/gate.md',content:'---\ntype: Concept\ntitle: Gate\ndescription: Gate\nresource: other.md\n---\n# Gate\n'},
  {path:'other.md',content:'---\ntype: Concept\ntitle: Other\ndescription: The target\n---\n# Other\n'},
 ]},
 {name:'computation metadata is reviewed but never executed',files:[
  {path:'index.md',content:'# Root\n\n- [Procedure](procedure.md)'},
  {path:'procedure.md',content:'---\ntype: Attested Computation\ntitle: Procedure\ndescription: Example only\ncomputation: "invalid path"\nparameters:\n  - name: a\n  - name: a\n  - type: number\n---\n# Computation\n'},
 ]},
 {name:'unknown version is best effort',files:[
  {path:'index.md',content:'---\nokf_version: "9.9"\n---\n# Root\n\n- [Page](a.md)'},
  {path:'a.md',content:'---\ntype: Concept\ntitle: A\ndescription: A\n---\n# A\n'},
 ]},
];
function compare(path, supportsReferenceLink=false){
 for(const cmd of ['validate','graph']){
  const a=old([cmd,path]),b=execute([cmd,path]);assert.equal(b.status,a.status,b.stderr);
  const x=open(a), y=open(b);
  const keys=cmd==='graph'
   ?['snapshot','version','pages','links','omittedOccurrences','conformant']
   :['snapshot','declaredVersion','spec','counts','countsByRule','conformant','pagination'];
  if(cmd==='graph'&&supportsReferenceLink){
   // The former parser did not project reference-style links. The native parser does.
   const expected=x.links.find(e=>e.from==='concepts/alpha.md'&&e.kind==='reference');
   assert.ok(expected,'baseline standard inline edge');
   assert.deepEqual(y.links.filter(e=>e.from==='concepts/alpha.md'&&e.kind==='reference'),[expected,expected]);
   x.links.splice(x.links.indexOf(expected),0,expected);
  }
  for(const k of keys)assert.deepEqual(y[k],x[k],cmd+': '+k);
 }
}
test('native and compatibility engines match on frozen snapshots',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'okfarium parity '));
 try{
  for(const fixture of fixtures){
   const p=join(dir,fixture.name+'.json');
   await writeFile(p,JSON.stringify({files:fixture.files,asOf}));
   compare(p, fixture.name==='modern links and frontmatter');
  }
  compare(demo);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('native CLI reads and searches from an unrelated working directory',()=>{
 const s=open(execute(['search',demo,'Cold Start']));
 assert.equal(s.results[0].path,'concepts/cold-start.md');
 assert.equal(execute(['get',demo,'../outside.md']).status,2);
 assert.equal(execute(['get',demo,'Concepts/cold-start.md']).status,2);
 assert.match(execute(['get',demo,'concepts/cold-start.md','--raw']).stdout,/one observation/);
 assert.match(execute(['graph',demo,'--format','html']).stdout,/Content-Security-Policy/);
 assert.match(execute(['validate',demo,'--format','report']).stdout,/Bundle Review/);
 assert.match(execute(['validate',demo,'--format','explore']).stdout,/Bundle Explorer/);
});
test('native MCP supports real stdio, typed arguments, bounded resources and CLI parity',async()=>{
 const env={...process.env,OKFARIUM_NO_INDEX:"1"};for(const k of Object.keys(env))if(k.toLowerCase()==='path')delete env[k];
 if(process.platform==='win32')env.PATH=join(process.env.SystemRoot,'System32');
 const t=new StdioClientTransport({command:native,args:['mcp','--bundle',demo],cwd:tmpdir(),env,stderr:'pipe'});
 const c=new Client({name:'native-parity',version:'1.0.0'});
 const protocol=[];c.onerror=e=>protocol.push(String(e));
 try{
  await c.connect(t);
  assert.deepEqual((await c.listTools()).tools.map(x=>x.name),['list_bundles','search','read_page','validate','maintenance_issues','page_facts','bundle_health','trace_links','graph']);
  const bundle='bundle-1';
  const hits=await c.callTool({name:'search',arguments:{bundle,query:'Cold Start'}});
  const p=await c.callTool({name:'read_page',arguments:{bundle,path:hits.structuredContent.results[0].path}});
  assert.match(p.structuredContent.content,/one observation/);
  const validated=await c.callTool({name:'validate',arguments:{bundle}});
  const make=async(format='json')=>(await c.callTool({name:'graph',arguments:{bundle,format}})).content.find(b=>b.type==='resource_link');
  const g=await make();
  const graph=JSON.parse((await c.readResource({uri:g.uri})).contents[0].text);
  assert.deepEqual(graph,open(execute(['graph',demo])));
  assert.deepEqual(validated.structuredContent.snapshot,graph.snapshot);
  const h=await make('html');
  assert.match((await c.readResource({uri:h.uri})).contents[0].text,/Content-Security-Policy/);
  const denied=await c.callTool({name:'read_page',arguments:{bundle,path:'../README.md'}});
  assert.equal(denied.isError,true);
  const bad=await c.callTool({name:'search',arguments:{bundle,query:'Cold Start',limit:101}});
  assert.equal(bad.isError,true);
  for(let i=0;i<3;i++)await make();
  await assert.rejects(c.readResource({uri:g.uri}));
  assert.deepEqual(protocol,[]);
 }finally{await c.close();}
});
