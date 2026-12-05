// Run from the repo root after building container/Dockerfile. Uses only the baked fictional bundle.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const runtime=process.env.OKFARIUM_CONTAINER_RUNTIME??'docker';
const image=process.argv[2]??'okfarium-cli:local';
const path='/usr/share/okfarium/examples/bench-notes';
const exe='/usr/local/bin/okfarium';
const go=(args)=>{
  const out=spawnSync(runtime,args,{encoding:'utf8',windowsHide:true,timeout:45000});
  if(out.error)throw out.error;
  return out;
};
const checked=(args)=>{
  const out=go(args);
  assert.equal(out.status,0,out.stderr);
  return out.stdout.trim();
};
const id=checked(['run','--detach','--network','none','--entrypoint','/bin/sleep',image,'120']);
assert.match(id,/^[0-9a-f]{12,64}$/);
const clients=[];
try {
  const inside=(...args)=>checked(['exec',id,...args]);
  const ok=(...args)=>JSON.parse(inside(exe,...args));
  assert.equal(inside('id','-u'),'10001');
  assert.equal(ok('validate',path).reviewStatus,'pass');
  const connect=async()=>{
    const c=new Client({name:'ubuntu container smoke',version:'1'});
    clients.push(c);
    await c.connect(new StdioClientTransport({command:runtime,args:['exec','-i',id,exe,'mcp','--bundle',path],stderr:'pipe'}));
    return c;
  };
  const [a,b]=await Promise.all([connect(),connect()]);
  const call=async(c,name,arguments_={})=>{
    const r=await c.callTool({name,arguments:arguments_});
    assert.ok(!r.isError,JSON.stringify(r.content));
    return r;
  };
  const listed=(await call(a,'list_bundles')).structuredContent.bundles[0];
  assert.equal(listed.indexStatus,'not-indexed');
  assert.equal(go(['exec',id,'test','-e','/var/cache/okfarium/index']).status,1);
  const args={bundle:listed.id,query:'one observation'};
  const [x,y]=await Promise.all([call(a,'search',args),call(b,'search',args)]);
  const snap=x.structuredContent.snapshot;
  assert.deepEqual(y.structuredContent.snapshot,snap);
  assert.equal(ok('search',path,'one observation').snapshot.generation,snap.generation);
  assert.equal(x.structuredContent.results[0].path,'concepts/cold-start.md');
  const graph=await call(b,'graph',{bundle:listed.id,format:'json'});
  const link=graph.content.find(x=>x.type==='resource_link');
  const payload=JSON.parse((await b.readResource({uri:link.uri})).contents[0].text);
  assert.equal(payload.snapshot.generation,snap.generation);
  assert.equal(payload.pages.length,3);
  assert.equal(payload.links.length,4);
  console.log('PASS: non-root Ubuntu, offline CLI, lazy stdio, shared indexed search, and graph resource.');
}finally{
  await Promise.allSettled(clients.map(c=>c.close()));
  checked(['rm','-f',id]);
}
