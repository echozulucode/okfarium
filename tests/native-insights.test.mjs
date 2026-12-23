import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import test from 'node:test';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const exe=resolve('native/target/debug',process.platform==='win32'?'okfarium.exe':'okfarium');
async function fixture(t,indexed){
 const home=await mkdtemp(join(tmpdir(),'fictional-guides-'));
 const root=join(home,'notes');
 const env={...process.env,OKFARIUM_INDEX_HOME:join(home,'cache'),OKFARIUM_NO_INDEX:indexed?'0':'1'};
 await mkdir(join(root,'lab'),{recursive:true});
 const put=(path,text)=>writeFile(join(root,path),text);
 await put('index.md','---\nokf_version: "0.3"\n---\n# Guides\n- [A](lab/a.md)\n');
 await put('lab/index.md','# Lab\n- [B](b.md)');
 const note=(meta,body)=>'---\ntype: Note\n'+meta+'\n---\n'+body;
 await put('lab/a.md',note('title: Alpha\ntags: [wire, coil]\nstatus: draft\nstale_after: "2020-01-01"\ngenerated: {by: "process:auto", at: "2025-01-01T00:00:00Z"}\nverified: {by: "human:editor", at: "2024-01-01T00:00:00Z"}','[B](b.md)\n[B](b.md) - for wiring\n[A](a.md) - back'));
 await put('lab/b.md',note('title: Beta\nverified: {by: "process:check", at: "2025-01-02T00:00:00Z"}','[C](c.md) - for voltage'));
 await put('lab/c.md',note('title: Gamma\nverified:\n  - {by: "human:editor", at: "2025-01-02T00:00:00Z"}\n  - {by: "team:lab", at: "2025-01-03T00:00:00Z"}','Details'));
 const client=new Client({name:'insights',version:'1'});
 t.after(async()=>{await client.close();await rm(home,{recursive:true,force:true,maxRetries:3})});
 await client.connect(new StdioClientTransport({command:exe,args:['mcp','--bundle',root],env,stderr:'pipe'}));
 const cli=(name,...args)=>{
  const result=spawnSync(exe,[name,root,...args,...(indexed?['--indexed']:[])],{env,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  return JSON.parse(result.stdout);
 };
 const mcp=async(name,args={})=>{
  const result=await client.callTool({name,arguments:{bundle:'bundle-1',...args}});
  assert.ok(!result.isError,JSON.stringify(result.content));
  assert.ok(!JSON.stringify(result).includes('fictional-guides-'));
  return result.structuredContent;
 };
 return {cli,mcp,put};
}

for(const indexed of [false,true])test('page facts and advisory health, indexed='+indexed,async t=>{
 const {cli,mcp}=await fixture(t,indexed);
 const report=cli('facts');
 const facts=report.results.filter(r=>r.kind==='concept');
 assert.deepEqual(facts.map(r=>r.trustTier),['unverified','machine-confirmed','human-reviewed']);
 assert.deepEqual(facts.map(r=>[r.incoming,r.outgoing]),[[2,3],[3,1],[1,0]]);
 assert.equal(facts[2].reviewDate,'2025-01-02T00:00:00Z');
 assert.deepEqual(facts[0].tags,['wire','coil']);
 assert.equal(facts[0].category,'lab');
 assert.deepEqual((await mcp('page_facts',{offset:1,limit:2})).results,report.results.slice(1,3));
 const base=cli('health');
 assert.deepEqual(base.results.map(r=>r.ruleId),['health.stale','health.unverified','health.draft','health.orphan']);
 assert.equal(base.results.at(-1).path,'lab/a.md');
 const health=cli('health','--small','1','--large','3','--link-reasons','--as-of','2019-01-01');
 assert.ok(!health.results.some(r=>r.ruleId==='health.stale'));
 assert.equal(health.results.filter(r=>r.ruleId==='health.link_reason').length,1);
 assert.ok(health.results.some(r=>r.ruleId==='health.large_category'));
 assert.ok(cli('health','--small','3').results.some(r=>r.ruleId==='health.small_category'));
 assert.deepEqual((await mcp('bundle_health',{small:1,large:3,linkReasons:true,asOf:'2019-01-01'})).results,health.results);
 assert.equal(cli('validate').conformant,true);
});

for(const indexed of [false,true])test('trace both directions, repeated and self references, indexed='+indexed,async t=>{
 const {cli,mcp,put}=await fixture(t,indexed);
 const path='lab/b.md';
 const all=cli('links',path);
 assert.equal(all.pagination.total,4);
 assert.deepEqual(all.results.map(r=>r.direction),['incoming','incoming','outgoing','incoming']);
 assert.equal(all.results[0].from,'lab/a.md');
 assert.equal(all.results[0].line,10);
 assert.equal(all.results[0].excerpt,'[B](b.md)');
 assert.equal(all.results[2].to,'lab/c.md');
 assert.equal(cli('links',path,'--direction','outgoing').results.length,1);
 assert.deepEqual(cli('links',path,'--limit','2','--offset','2').results,all.results.slice(2));
 assert.equal(cli('links','lab/a.md').results.filter(r=>r.direction==='self').length,1);
 const first=await mcp('trace_links',{path,limit:2});
 await put('lab/a.md','# Changed');
 const next=await mcp('trace_links',{path,limit:2,offset:first.pagination.nextOffset,...(indexed?{generation:first.snapshot.generation}:{})});
 assert.deepEqual([...first.results,...next.results],all.results);
 assert.equal(next.pagination.nextOffset,null);
 assert.equal((await mcp('trace_links',{path,direction:'incoming'})).results.length,3);
});

test('trace continues beyond the visualization limit',async t=>{
 const {cli,put}=await fixture(t,false);
 await put('lab/a.md','---\ntype: Note\n---\n'+'[B](b.md)\n'.repeat(25001));
 const tail=cli('links','lab/b.md','--direction','incoming','--offset','25000','--limit','1');
 assert.equal(tail.pagination.total,25002);
 assert.equal(tail.results[0].line,25004);
 assert.equal(tail.pagination.nextOffset,25001);
});
