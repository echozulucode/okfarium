import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import test from 'node:test';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const exe=resolve('native/target/debug',process.platform==='win32'?'okfarium.exe':'okfarium');
test('assistant authorization mode must be chosen explicitly',()=>{
  for(const args of [[],['--saved','--bundle','.'],['--saved','--saved'],Array(9).fill(['--bundle','.']).flat()]){
    const result=spawnSync(exe,['mcp',...args],{encoding:'utf8',timeout:3000});
    assert.equal(result.status,2);
    if(!args.length){assert.match(result.stderr,/--saved/);assert.match(result.stderr,/--bundle/)}
  }
});

for(const indexed of [false,true])test('saved library follows live Desktop authorization, indexed='+indexed,async t=>{
  const home=await mkdtemp(join(tmpdir(),'fictional-library-'));
  t.after(()=>rm(home,{recursive:true,force:true,maxRetries:3}));
  const settings=join(home,'profile'),registry=join(settings,'bundles.json'),access=join(settings,'assistant-access.json');
  const env={...process.env,OKFARIUM_CONFIG_HOME:settings,OKFARIUM_INDEX_HOME:join(home,'cache'),OKFARIUM_NO_INDEX:indexed?'0':'1'};
  const client=new Client({name:'saved-contract',version:'1'});
  const call=async(name,args={})=>{
    const out=await client.callTool({name,arguments:args});
    assert.ok(!JSON.stringify(out).includes('fictional-library-'),'absolute path leaked');
    return out;
  };
  const list=async(args={})=>(await call('list_bundles',args)).structuredContent;
  const read=bundle=>call('read_page',{bundle,path:'index.md'});
  const save=roots=>writeFile(registry,JSON.stringify({version:1,roots}));
  const roots=Array.from({length:12},(_,i)=>join(home,'folder-'+i));
  for(const [i,path] of roots.entries()){
    const inner=i===0?join(path,'knowledge'):path;
    await mkdir(inner,{recursive:true});
    await writeFile(join(inner,'index.md'),'---\nokf_version: "0.3"\n---\n# Workshop '+i+'\n');
  }
  try{
    await client.connect(new StdioClientTransport({command:exe,args:['mcp','--saved'],env,stderr:'pipe'}));
    const tools=(await client.listTools()).tools;
    assert.equal(tools.find(t=>t.name==='read_page').inputSchema.properties.bundle.enum,undefined);
    assert.equal((await list()).status,'empty');
    assert.ok(!(await readdir(home)).includes('profile'));
    await mkdir(settings);
    await save([]);
    assert.equal((await list()).status,'empty');
    const empty=join(home,'refused');
    await mkdir(empty);
    await save([...roots.slice(0,11),join(home,'missing'),empty]);
    const a=await list({limit:5}),b=await list({offset:a.pagination.nextOffset});
    const rows=[...a.bundles,...b.bundles];
    assert.equal(rows.length,13);
    assert.equal(b.pagination.nextOffset,null);
    assert.equal(rows[0].label,'Workshop 0');
    assert.match(rows[0].notice,/knowledge/);
    for(const row of rows.slice(-2)){assert.equal(row.indexStatus,'unavailable');assert.ok(row.error)}
    const [one,two]=rows.map(x=>x.id);
    assert.match(one,/^saved-[0-9a-f]{64}$/);
    for(const [i,row] of rows.slice(0,11).entries())assert.equal((await read(row.id)).structuredContent.title,'Workshop '+i);
    if(!indexed){
      const cached=(await list()).bundles.filter(r=>r.digest);
      assert.equal(cached.length,4);
      assert.ok(!cached.some(r=>r.id===one));
    }
    const graph=await call('graph',{bundle:one});
    const uri=graph.content.find(c=>c.type==='resource_link').uri;
    await client.readResource({uri});
    await save(roots.slice(1).reverse());
    await assert.rejects(client.readResource({uri}));
    assert.ok((await read(one)).isError);
    const moved=await list();
    assert.equal(moved.bundles.at(-1).id,two);
    assert.equal((await read(moved.bundles[0].id)).structuredContent.title,'Workshop 11');
    assert.equal((await read(two)).structuredContent.title,'Workshop 1');
    const secondGraph=await call('graph',{bundle:two});
    const secondUri=secondGraph.content.find(c=>c.type==='resource_link').uri;
    await writeFile(access,JSON.stringify({version:1,overrides:{[two]:false}}));
    await assert.rejects(client.readResource({uri:secondUri}));
    assert.ok((await read(two)).isError);
    assert.ok(!(await list()).bundles.some(r=>r.id===two));
    // An explicitly restricted client gets exactly its two configured folders.
    const fixed=new Client({name:'restricted-contract',version:'1'});
    try{
      await fixed.connect(new StdioClientTransport({command:exe,args:['mcp','--bundle',roots[1],'--bundle',roots[4]],env,stderr:'pipe'}));
      const fixedList=await fixed.callTool({name:'list_bundles',arguments:{}});
      assert.deepEqual(fixedList.structuredContent.bundles.map(x=>x.id),['bundle-1','bundle-2']);
      const fixedRead=bundle=>fixed.callTool({name:'read_page',arguments:{bundle,path:'index.md'}});
      assert.equal((await fixedRead('bundle-1')).structuredContent.title,'Workshop 1');
      assert.equal((await fixedRead('bundle-2')).structuredContent.title,'Workshop 4');
      assert.ok((await fixedRead(moved.bundles[0].id)).isError);
      assert.ok((await fixedRead('bundle-3')).isError);
    }finally{await fixed.close()}
    await writeFile(access,'{');
    assert.equal((await list()).status,'unavailable');
    assert.ok((await read(moved.bundles[0].id)).isError);
    assert.equal(await readFile(access,'utf8'),'{');
    await writeFile(access,JSON.stringify({version:1,overrides:{}}));
    await save(roots);
    assert.equal((await list()).bundles[0].id,one);
    assert.equal((await read(one)).structuredContent.title,'Workshop 0');
    await writeFile(registry,'broken');
    assert.ok((await read(one)).isError);
    assert.equal((await list()).status,'unavailable');
    assert.equal(await readFile(registry,'utf8'),'broken');
    assert.deepEqual((await readdir(settings)).sort(),['assistant-access.json','bundles.json']);
  }finally{await client.close()}
});
