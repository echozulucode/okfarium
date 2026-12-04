import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
const client=new Client({name:'native-probe-client',version:'1.0.0'});
const errors=[];client.onerror=e=>errors.push(String(e));
const path=resolve(process.env.CARGO_TARGET_DIR??'experiments/native-mcp/target','debug/okfarium-native-mcp-probe.exe');
const env={...process.env};
for(const key of Object.keys(env))if(key.toLowerCase()==='path')delete env[key];
env.PATH=process.env.SystemRoot+'\\System32';
try{
 await client.connect(new StdioClientTransport({command:path,
  args:['--bundle',resolve('examples/bench-notes')],cwd:tmpdir(),env,stderr:'pipe'}));
 assert.deepEqual((await client.listTools()).tools.map(t=>t.name),['list_bundles']);
 const r=await client.callTool({name:'list_bundles'});
 assert.deepEqual(r.structuredContent,{bundles:[{id:'bundle-1'}]});
 assert.deepEqual(errors,[]);
 console.log('PASS: actual stdio initialize, tools/list and list_bundles against a native Rust process with no Node on PATH.');
}finally{await client.close()}
