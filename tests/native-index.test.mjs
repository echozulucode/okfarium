import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cp,mkdtemp,readdir,rm,writeFile,appendFile,access,mkdir,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import test from 'node:test';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const exe=resolve(process.env.OKFARIUM_NATIVE_EXE??'native/target/debug/okfarium.exe');
const demo=resolve(process.env.OKFARIUM_NATIVE_DEMO??'examples/bench-notes');
const bundle='bundle-1',path='concepts/cold-start.md';

test('indexed stdio starts without building and shares a refresh with CLI across eight clients',
  {skip:process.platform!=='win32',timeout:60000}, async t=>{
    const parent=resolve(tmpdir()), root=await mkdtemp(join(parent,'okfarium-integrated-'));
    const home=join(root,'local cache'), source=join(root,'approved bundle');
    await cp(demo,source,{recursive:true});
    const env={...process.env,OKFARIUM_INDEX_HOME:home,OKFARIUM_NO_INDEX:'0'};
    const run=(args,extra={})=>{
      const p=spawnSync(exe,args,{env:{...env,...extra},cwd:root,encoding:'utf8',timeout:20000});
      if(p.error)throw p.error;
      return p;
    };
    const cli=(args,extra)=>{
      const p=run(args,extra);assert.equal(p.status,0,p.stderr);return JSON.parse(p.stdout)
    };
    const clients=[];
    function launch(rootPath=source) {
      const c=new Client({name:'indexed-contract',version:'1.0.0'});
      const transport=new StdioClientTransport({command:exe,args:['mcp','--bundle',rootPath],
        cwd:root,env,stderr:'pipe'});
      clients.push(c);
      return c.connect(transport,{timeout:15000}).then(()=>c);
    }
    const call=async(c,name,args={})=>{
      const out=await c.callTool({name,arguments:args},undefined,{timeout:20000});
      assert.ok(!out.isError,JSON.stringify(out.content));
      return out.structuredContent;
    };
    t.after(async()=>{
      await Promise.allSettled(clients.map(c=>c.close()));
      assert.equal(dirname(root),parent);
      assert.ok(root.startsWith(join(parent,'okfarium-integrated-')));
      await rm(root,{recursive:true,force:true});
    });
    // Discovery succeeds even with an unavailable source (cannot have captured it).
    const absent=await launch(join(root,'not present'));
    assert.equal((await absent.listTools()).tools.length,11);
    assert.equal((await call(absent,'list_bundles')).bundles[0].indexStatus,'unavailable');
    await absent.close();
    const active=await Promise.all(Array.from({length:8},()=>launch()));
    const [toolList,listed]=await Promise.all([active[0].listTools(),call(active[0],'list_bundles')]);
    assert.equal(toolList.tools.find(t=>t.name==='index_refresh').annotations.readOnlyHint,false);
    assert.equal(listed.bundles[0].id,bundle);
    assert.equal(listed.bundles[0].indexStatus,'not-indexed');
    assert.equal(cli(['index-status',source]).indexStatus,'not-indexed');
    const invalid=await active[0].callTool({name:'search',arguments:{bundle,query:'!',limit:200}});
    assert.ok(invalid.isError);
    await assert.rejects(access(home),{code:'ENOENT'});
    const hits=await Promise.all(active.map(c=>call(c,'search',{bundle,query:'one observation'})));
    assert.equal((await call(active[0],'list_bundles')).bundles[0].label,'Bench Notes');
    const gen=hits[0].snapshot.generation;
    assert.match(gen,/^[0-9a-f]{64}$/);
    assert.ok(hits.every(r=>r.results[0].path===path && r.snapshot.generation===gen
      && r.snapshot.indexedAt===hits[0].snapshot.indexedAt));
    assert.equal((await readdir(home)).filter(n=>n.endsWith('.sqlite3')).length,1);
    assert.equal(cli(['search',source,'one observation']).snapshot.generation,gen);
    assert.equal(cli(['graph',source,'--indexed']).snapshot.generation,gen);
    assert.equal(cli(['validate',source,'--indexed']).snapshot.generation,gen);
    assert.equal(cli(['validate',source]).snapshot.generation,undefined);
    assert.equal(run(['validate',source,'--indexed','--as-of','2026-12-05']).status,2);
    await appendFile(join(source,path),'\n\nNew indexed observation.\n');
    const stale=await call(active[7],'read_page',{bundle,path});
    assert.equal(stale.freshness,'not-verified');
    assert.doesNotMatch(stale.content,/New indexed/);
    const refreshed=cli(['index-refresh',source]);
    assert.notEqual(refreshed.snapshot.generation,gen);
    assert.equal(refreshed.freshness,'source-checked');
    const pinned=await call(active[1],'read_page',{bundle,path,generation:gen});
    assert.doesNotMatch(pinned.content,/New indexed/);
    assert.match((await call(active[2],'read_page',{bundle,path})).content,/New indexed/);
    const result=await active[0].callTool({name:'graph',arguments:{bundle,generation:gen}});
    const uri=result.content.find(x=>x.type==='resource_link').uri;
    const graph=JSON.parse((await active[0].readResource({uri})).contents[0].text);
    assert.equal(graph.snapshot.generation,gen);
    assert.equal((await call(active[0],'index_refresh',{bundle})).rebuilt,false);
    await writeFile(join(source,'bad.md'),Buffer.from([0xff]));
    const failed=await active[0].callTool({name:'index_refresh',arguments:{bundle}});
    assert.ok(failed.isError); assert.match(failed.content[0].text,/Incomplete/);
    assert.equal((await call(active[0],'index_status',{bundle})).generation,refreshed.snapshot.generation);

    // Search-as-you-type and full words must both find a known title.
    const animation = join(root, 'animation fixture');
    await mkdir(animation);
    await writeFile(join(animation, 'index.md'), '# Workshop Notes\n');
    await writeFile(join(animation, 'motion.md'), '# Animation\n\nCreate a motion clip.\n');
    await writeFile(join(animation, 'other.md'), '# Rigging\n\nAnimation is used here.\n');
    const animationClient = await launch(animation);
    for (const query of ['anim', 'animation', 'AnImAtIoN', 'anim cli']) {
      const indexed = cli(['search', animation, query]);
      const direct = cli(['search', animation, query], {OKFARIUM_NO_INDEX:'1'});
      const mcp = await call(animationClient, 'search', {bundle,query});
      for (const actual of [indexed, direct, mcp]) {
        assert.equal(actual.results[0]?.path, 'motion.md', query);
        assert.equal(actual.results[0]?.title, 'Animation', query);
        assert.ok(actual.results[0]?.line > 0, query);
      }
    }

    const partial=join(root,'partial');
    await cp(demo,partial,{recursive:true});
    await symlink(source,join(partial,'outside'),'junction');
    await writeFile(join(partial,'bad.md'),Buffer.from([255]));
    await writeFile(join(partial,'huge.md'),Buffer.alloc(524289));
    const first=cli(['search',partial,'Cold Start']);
    assert.equal(first.results[0].path,path);
    assert.deepEqual(first.capture.omissions.map(o=>o.reason),['invalid-markdown-encoding','markdown-size-limit','indirect-entry']);
    const partialClient=await launch(partial);
    assert.deepEqual((await call(partialClient,'read_page',{bundle,path})).capture,first.capture);
    const review=run(['validate',partial,'--indexed']);
    assert.equal(review.status,1);
    assert.equal(JSON.parse(review.stdout).reviewStatus,'incomplete_capture');
    assert.match(failed.content[0].text,/bad.md/);
    const inside=join(source,'do not create this');
    assert.equal(run(['search',source,'Cold Start'],{OKFARIUM_INDEX_HOME:inside}).status,2);
    await assert.rejects(access(inside),{code:'ENOENT'});
    const never=join(root,'no index cache');
    const direct=cli(['search',source,'Cold Start'],{OKFARIUM_NO_INDEX:'1',OKFARIUM_INDEX_HOME:never});
    assert.equal(direct.snapshot.generation,undefined);
    assert.equal(direct.capture.status,'incomplete');
    await assert.rejects(access(never),{code:'ENOENT'});

    // Indexed pagination is derived from all stored findings, not the first direct report page.
    const broken=join(root,'diagnostics');
    await mkdir(broken);
    await writeFile(join(broken,'index.md'),'---\nokf_version: "0.3"\n---\n# Cases\n');
    await writeFile(join(broken,'entry.md'),'---\ntype: Concept\ntitle: Diagnostics\ndescription: Test\n---\n# Diagnostics\n\n'+
      Array.from({length:120},(_,i)=>'[Missing '+i+'](missing-'+i+'.md)').join('\n\n'));
    const client=await launch(broken);
    const page=await call(client,'validate',{bundle,offset:100,limit:10});
    assert.ok(page.pagination.total>=120);
    assert.equal(page.diagnostics.length,10);
    assert.equal(page.pagination.offset,100);
  });
