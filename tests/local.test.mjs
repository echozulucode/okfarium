import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {copyFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const cli=resolve('dist/okfarium.mjs'), demo=resolve('examples/bench-notes');
const run=(args,options={})=>execFileSync(process.execPath,[cli,...args],{encoding:'utf8',...options});
const parse=(args,options)=>JSON.parse(run(args,options));
test('CLI works from another working directory and reports snapshot-consistent results',()=>{
 const options={cwd:tmpdir()};
 const v=parse(['validate',demo],options);
 const g=parse(['graph',demo],options);
 const s=parse(['search',demo,'Cold Start'],options);
 assert.equal(v.conformant,true);
 assert.equal(v.declaredVersion,'0.3');
 assert.equal(g.schemaVersion,'okfarium-graph/1');
 assert.deepEqual(v.snapshot,g.snapshot);
 assert.deepEqual(v.snapshot,s.snapshot);
 assert.equal(g.pages.filter(x=>x.kind==='concept').length,2);
 assert.ok(g.links.some(x=>x.from==='concepts/cold-start.md'&&x.to==='concepts/line-check.md'&&x.line>0));
 assert.equal(s.results[0].path,'concepts/cold-start.md');
 assert.match(run(['get',demo,'concepts/cold-start.md','--raw'],options),/one observation/);
 assert.match(run(['graph',demo,'--format','html'],options),/Content-Security-Policy/);
});
test('Full Graph CSP authorizes exactly the emitted program and keeps graph JSON separate',()=>{
 const html=run(['graph',demo,'--format','html']);
 const marker='<script id="payload" type="application/json">';
 const parts=html.split(marker);
 assert.equal(parts.length,2);
 const [payload,program,tail]=parts[1].split('</script>');
 assert.equal(tail.trim(),'</html>');
 const graph=JSON.parse(payload);
 assert.equal(graph.schemaVersion,'okfarium-graph/1');
 assert.equal(graph.pages.filter(p=>p.kind==='concept').length,2);
 assert.ok(program.trimStart().startsWith('<script>'));
 const body=program.trimStart().slice('<script>'.length);
 assert.ok(body.trim().length>0);
 const hash=createHash('sha256').update(body).digest('base64');
 assert.ok(parts[0].includes("script-src 'sha256-"+hash+"';"));
});
test('broken references are findings and unsafe or invalid inputs are not accepted',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'okfarium broken '));
 try{
  await writeFile(join(dir,'index.md'),'---\nokf_version: "0.3"\n---\n# Example\n\n- [Missing](missing.md)\n');
  const report=parse(['validate',dir]);
  assert.equal(report.conformant,true);
  assert.equal(report.countsByRule['link.unresolved'],1);
  assert.throws(()=>run(['get',dir,'../not-a-page.md'],{stdio:'pipe'}),error=>error.status===2);
  const snap=join(dir,'snapshot.json');
  await writeFile(snap,JSON.stringify({asOf:'2026-12-04',files:[{path:'../outside.md',content:'external'}]}));
  assert.throws(()=>run(['validate',snap],{stdio:'pipe'}),error=>error.status===2);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('unsupported versions can graph, without claiming conformance',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'okfarium version '));
 try{
  const snap=join(directory,'snapshot.json');
  await writeFile(snap,JSON.stringify({asOf:'2026-12-04',files:[
   {path:'index.md',content:'---\nokf_version: "9.9"\n---\n# Test\n\n- [Concept](a.md)'},
   {path:'a.md',content:'---\ntype: Concept\n---\n# Example'}]}));
  assert.throws(()=>run(['graph',snap]),error=>error.status===1&&JSON.parse(error.stdout).version==='9.9');
 }finally{await rm(directory,{recursive:true,force:true});}
});
test('actual stdio MCP client validates, searches, reads and fetches offline graphs',async()=>{
 const transport=new StdioClientTransport({command:process.execPath,args:[cli,'mcp','--bundle',demo],cwd:tmpdir(),stderr:'pipe'});
 const client=new Client({name:'okfarium-smoke',version:'1.0.0'});const protocolErrors=[];
 client.onerror=error=>protocolErrors.push(String(error));
 try{
  await client.connect(transport);
  const t=await client.listTools();
  assert.deepEqual(t.tools.map(x=>x.name),['list_bundles','search','read_page','validate','graph']);
  const bundle='bundle-1';
  const v=await client.callTool({name:'validate',arguments:{bundle}});
  const s=await client.callTool({name:'search',arguments:{bundle,query:'Cold Start'}});
  const h=await client.callTool({name:'read_page',arguments:{bundle,path:s.structuredContent.results[0].path}});
  const g=await client.callTool({name:'graph',arguments:{bundle}});
  const link=g.content.find(x=>x.type==='resource_link');
  const res=await client.readResource({uri:link.uri});
  const proj=JSON.parse(res.contents[0].text);
  assert.deepEqual(v.structuredContent.snapshot,proj.snapshot);
  assert.deepEqual(proj.snapshot,parse(['graph',demo]).snapshot);
  assert.match(h.structuredContent.content,/one observation/);
  const html=await client.callTool({name:'graph',arguments:{bundle,format:'html'}});
  const htmlResource=await client.readResource({uri:html.content.find(x=>x.type==='resource_link').uri});
  assert.match(htmlResource.contents[0].text,/Content-Security-Policy/);
  const deny=await client.callTool({name:'read_page',arguments:{bundle,path:'../README.md'}});
  assert.equal(deny.isError,true);
  assert.deepEqual(protocolErrors,[]);
 }finally{await client.close();}
});



// This runs an unpacked CLI entry without a checkout or a node_modules tree.
test('standalone CLI bundle runs from a staged path with spaces',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'okfarium release stage '));
 try{
  const entry=join(dir,'okfarium.mjs');
  await copyFile(cli,entry);
  const result=JSON.parse(execFileSync(process.execPath,[entry,'graph',demo],{cwd:dir,encoding:'utf8'}));
  assert.equal(result.schemaVersion,'okfarium-graph/1');
  assert.deepEqual(result.snapshot,parse(['graph',demo]).snapshot);
  const transport=new StdioClientTransport({command:process.execPath,args:[entry,'mcp','--bundle',demo],cwd:dir,stderr:'pipe'});
  const client=new Client({name:'staged-smoke',version:'1.0.0'});
  try{
   await client.connect(transport);
   const info=await client.callTool({name:'list_bundles',arguments:{}});
   assert.equal(info.structuredContent.bundles[0].digest,result.snapshot.digest);
  }finally{await client.close()}
 }finally{await rm(dir,{recursive:true,force:true});}
});
