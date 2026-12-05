import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir, platform, arch, release, cpus} from 'node:os';
import {join, resolve, dirname, basename} from 'node:path';
import {performance} from 'node:perf_hooks';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

if (process.argv.length !== 3) throw new Error('Usage: node scripts/benchmark-local.mjs <release executable>');
const exe = resolve(process.argv[2]);
const raw = (cmd) => {
  const result = spawnSync(exe, cmd, {encoding:'utf8', maxBuffer:32*1024*1024, timeout:30000, cwd:tmpdir()});
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};
const sha = x => createHash('sha256').update(x).digest('hex');
const stats = xs => {
  const sorted = [...xs].sort((a,b)=>a-b);
  const at = p => Number(sorted[Math.ceil(sorted.length*p)-1].toFixed(2));
  return {n:xs.length, p50Ms:at(.5), p95Ms:at(.95)};
};
const size = [[16,'small',8],[400,'medium',36],[3600,'near-limit',64]];
async function run(root, n, fixture, repeats) {
  const dir = join(root, fixture);
  await mkdir(join(dir,'concepts'),{recursive:true});
  const hash = createHash('sha256');
  let bytes = 0;
  async function put(path, content) {
    await writeFile(join(dir,path),content);
    hash.update(JSON.stringify([path,content]));
    bytes += Buffer.byteLength(content);
  }
  await put('index.md','---\nokf_version: "0.3"\n---\n# Benchmark notes\n\n- [Entry](concepts/page-0.md)\n');
  for(let i=0;i<n;i++) await put('concepts/page-'+i+'.md',
    '---\ntype: Concept\ntitle: Bench page '+i+'\ndescription: Synthetic fixture\n---\n# Bench page '+i+
    '\n\n'+('Synthetic workshop measurement and recorded cycle.\n'.repeat(repeats))+
    '\n[Next](page-'+((i+1)%n)+'.md)\n');
  const cold = [];
  let coldTimeout = false;
  for(let i=0;i<30;i++){
    const t=performance.now();
    let stdout;
    try { stdout=raw(['validate',dir,'--as-of','2026-12-05']); }
    catch (e) { if (e.code !== 'ETIMEDOUT') throw e; coldTimeout = true; break; }
    cold.push(performance.now()-t);
    assert.equal(JSON.parse(stdout).snapshot.fileCount,n+1);
  }
  if (coldTimeout) return {fixture,files:n+1,markdownBytes:bytes,
    fixtureSha256:hash.digest('hex'),coldValidate:{status:'timeout',completed:cold.length,
      attempted:cold.length+1,timeoutMs:30000},warmMcp:{status:'not-run-after-cold-timeout'}};
  const client = new Client({name:'OKFarium benchmark',version:'1.0.0'});
  const transport = new StdioClientTransport({command:exe,args:['mcp','--bundle',dir],cwd:tmpdir(),env:{OKFARIUM_INDEX_HOME:join(root,'isolated index'),OKFARIUM_NO_INDEX:'0'},stderr:'pipe'});
  const warm = {};
  try{
    await client.connect(transport);
    for(const [name,args] of [
      ['search',{bundle:'bundle-1',query:'Bench page '+(n-1),limit:5}],
      ['read_page',{bundle:'bundle-1',path:'concepts/page-0.md'}],
    ]){
      const xs=[];
      for(let i=0;i<105;i++){
        const t=performance.now();
        const result=await client.callTool({name,arguments:args},undefined,{timeout:30000});
        const elapsed=performance.now()-t;
        assert.equal(result.isError === true,false);
        if(name==='read_page') assert.equal(result.structuredContent.path,args.path);
        else assert.equal(result.structuredContent.results[0].path,'concepts/page-'+(n-1)+'.md');
        if(i>=5) xs.push(elapsed);
      }
      warm[name]=stats(xs);
    }
  } finally {await client.close();}
  return {fixture,files:n+1,markdownBytes:bytes,fixtureSha256:hash.digest('hex'),
    coldValidate:stats(cold),warmMcp:warm};
}
const parent=resolve(tmpdir());
const root=await mkdtemp(join(parent,'okfarium-bench-'));
try {
  const out={benchmark:'okfarium-local/1',host:{platform:platform(),arch:arch(),release:release(),cpu:cpus()[0]?.model},
    executableSha256:sha(await readFile(exe)),version:raw(['--version']).trim(),
    notes:'Process-cold with OS-cache state uncontrolled; warm stdio round trip; no peak RSS in this harness.',
    runs:[]};
  const only = process.env.OKFARIUM_BENCH_FIXTURE;
  if (only && !size.some(([,label]) => label === only)) throw new Error('Unknown benchmark fixture');
  for(const [n,label,repeats] of size.filter(([,label]) => !only || label === only)) out.runs.push(await run(root,n,label,repeats));
  console.log(JSON.stringify(out,null,2));
} finally {
  if(dirname(root)!==parent || !basename(root).startsWith('okfarium-bench-')) throw new Error('Unexpected benchmark path');
  await rm(root,{recursive:true,force:true});
}
