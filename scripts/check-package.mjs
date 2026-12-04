
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const repo=process.cwd(), tmpRoot=resolve('.tmp');
await mkdir(tmpRoot,{recursive:true});
const scratch=await mkdtemp(join(tmpRoot,'package check '));
const npm=process.env.npm_execpath||join(dirname(process.execPath),'node_modules','npm','bin','npm-cli.js');
const raw=execFileSync(process.execPath,[npm,'pack','--json','--ignore-scripts','--pack-destination',scratch],{cwd:repo,encoding:'utf8'});
const [pkg]=JSON.parse(raw);
assert.match(pkg.filename,/^okfarium-[\w.-]+\.tgz$/);
const bundleFiles=['examples/bench-notes/index.md','examples/bench-notes/concepts/cold-start.md','examples/bench-notes/concepts/line-check.md'];
assert.deepEqual(pkg.files.map(f=>f.path).sort(),['LICENSE','NOTICE','README.md','dist/THIRD_PARTY_LICENSES.txt','dist/okfarium.mjs','docs/source-provenance.md','package.json',...bundleFiles].sort());
const archive=join(scratch,pkg.filename);
execFileSync('tar',['-xf',archive,'-C',scratch]);
const staged=join(scratch,'package'), entry=join(staged,'dist','okfarium.mjs'), demo=join(staged,'examples','bench-notes');
const meta=JSON.parse(await readFile(join(staged,'package.json'),'utf8'));
assert.equal(Object.keys(meta.dependencies??{}).length,0);
const g=JSON.parse(execFileSync(process.execPath,[entry,'graph',demo],{cwd:scratch,encoding:'utf8'}));
assert.equal(g.schemaVersion,'okfarium-graph/1');
assert.equal(g.pages.filter(x=>x.kind==='concept').length,2);
const transport=new StdioClientTransport({command:process.execPath,args:[entry,'mcp','--bundle',demo],cwd:scratch,stderr:'pipe'});
const c=new Client({name:'tarball-smoke',version:'1.0.0'});
const errors=[];c.onerror=e=>errors.push(String(e));
try{
 await c.connect(transport);
 const r=await c.callTool({name:'graph',arguments:{bundle:'bundle-1',format:'json'}});
 const link=r.content.find(x=>x.type==='resource_link');
 const response=await c.readResource({uri:link.uri});
 assert.deepEqual(JSON.parse(response.contents[0].text),g);
 assert.deepEqual(errors,[]);
}finally{await c.close()}
console.log('PASS: actual npm tarball, exact file allowlist, no runtime dependency install, CLI and stdio MCP graph parity.');
console.log(archive);
