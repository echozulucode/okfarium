import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir, arch, release, cpus} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const [file, selection='medium', trials='12', mode='shared'] = process.argv.slice(2);
if (!['shared','fresh'].includes(mode) || process.argv.length > 6) throw Error('Choose shared or fresh cache mode.');
if (process.platform!=='win32' || !file || !['medium','near-limit'].includes(selection) ||
    !/^[1-9]\d?$/.test(trials)) throw new Error('Usage (Windows): node scripts/benchmark-mcp-sessions.mjs <release exe> [medium|near-limit] [trials] [shared|fresh]');
const exe = resolve(file);
const sha = x => createHash('sha256').update(x).digest('hex');
const [n,repeats] = selection==='medium' ? [400,36] : [3600,64];
const stats = a => {
  const v=[...a].sort((a,b)=>a-b);
  return v.length ? {n:v.length,p50:+v[Math.ceil(v.length*.5)-1].toFixed(2),p95:+v[Math.ceil(v.length*.95)-1].toFixed(2)} : {n:0};
};
const parent=resolve(tmpdir()), root=await mkdtemp(join(parent,'okfarium-sessions-'));
const bundle=join(root,'fictional bundle');
const output={benchmark:'okfarium-mcp-sessions/1',host:{arch:arch(),release:release(),cpu:cpus()[0].model},
  executableSha256:sha(await readFile(exe)), fixture:selection, wavesPerCount:Number(trials),startedUtc:new Date().toISOString(),
  notes:'Process-cold; OS cache uncontrolled. Timings are whole concurrent-wave elapsed ms. Memory is summed process-private bytes sampled after attach and after first search, not peak. Source reads not instrumented. Indexed executables share an isolated disk cache across waves; only the first content request starts without a saved index.',
  cacheMode:mode,waves:[]};
if(mode==='fresh') output.notes='Each wave starts with a new index folder. Timings are whole concurrent-wave elapsed ms; OS cache uncontrolled.';
const powershell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
function privateBytes(pids) {
  assert.ok(pids.every(x=>Number.isSafeInteger(x)&&x>0));
  assert.equal(new Set(pids).size,pids.length);
  const result=spawnSync(powershell,['-NoProfile','-NonInteractive','-Command',
    '$p=@(Get-Process -Id '+pids.join(',')+' -ErrorAction Stop); [Int64](($p | Measure-Object -Property PrivateMemorySize64 -Sum).Sum)'],
    {encoding:'utf8',windowsHide:true,timeout:10000});
  if(result.error) throw result.error;
  assert.equal(result.status,0,result.stderr);
  const bytes=Number(result.stdout.trim());
  assert.ok(Number.isSafeInteger(bytes)&&bytes>0);
  return bytes;
}
async function wave(count, index) {
  const cache = join(root, mode==='fresh' ? 'index-wave-'+index : 'isolated index');
  const clients=Array.from({length:count},()=>({
    c:new Client({name:'OKFarium multi-process benchmark',version:'1.0.0'}),
    t:new StdioClientTransport({command:exe,args:['mcp','--bundle',bundle],cwd:root,env:{OKFARIUM_INDEX_HOME:cache,OKFARIUM_NO_INDEX:'0'},stderr:'pipe'}),
  }));
  const result={count}; let phase='attach';
  try {
    const start=performance.now();
    const attach=Promise.all(clients.map(({c,t})=>c.connect(t,{timeout:15000})));
    let timer;
    try { await Promise.race([attach,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Attach deadline (20 s)')),20000);})]); }
    finally{clearTimeout(timer);}
    result.attachMs=performance.now()-start;
    phase='measure idle memory';
    result.idlePrivateBytes=privateBytes(clients.map(({t})=>t.pid));
    const search=async()=>{
      const start=performance.now();
      const answers=await Promise.all(clients.map(({c})=>c.callTool({name:'search',
        arguments:{bundle:'bundle-1',query:'Bench page '+(n-1),limit:5}},undefined,{timeout:20000})));
      const elapsed=performance.now()-start;
      for(const answer of answers){
        assert.equal(answer.isError===true,false,JSON.stringify(answer.content));
        assert.equal(answer.structuredContent.results[0].path,'concepts/page-'+(n-1)+'.md');
        assert.equal(answer.structuredContent.snapshot.fileCount,n+1);
      }
      assert.equal(new Set(answers.map(a=>a.structuredContent.snapshot.digest)).size,1);
      result.snapshotDigest=answers[0].structuredContent.snapshot.digest;
      return elapsed;
    };
    phase='first search'; result.firstSearchMs=await search();
    phase='measure post-search memory'; result.postSearchPrivateBytes=privateBytes(clients.map(({t})=>t.pid));
    phase='warm search'; result.warmSearchMs=await search();
    result.status='pass';
  } catch(e) {
    result.status='fail'; result.failedPhase=phase; result.error=e.message;
  } finally {await Promise.allSettled(clients.map(({c,t})=>c.close().finally(()=>t.close())));}
  return result;
}
try {
  await mkdir(join(bundle,'concepts'),{recursive:true});
  const hash=createHash('sha256');let bytes=0;
  async function add(p,s){await writeFile(join(bundle,p),s);hash.update(JSON.stringify([p,s]));bytes+=Buffer.byteLength(s);}
  await add('index.md','---\nokf_version: "0.3"\n---\n# Benchmark notes\n\n- [Entry](concepts/page-0.md)\n');
  for(let i=0;i<n;i++) await add('concepts/page-'+i+'.md',
    '---\ntype: Concept\ntitle: Bench page '+i+'\ndescription: Synthetic fixture\n---\n# Bench page '+i+
    '\n\n'+('Synthetic workshop measurement and recorded cycle.\n'.repeat(repeats))+
    '\n[Next](page-'+((i+1)%n)+'.md)\n');
  Object.assign(output,{files:n+1,markdownBytes:bytes,fixtureSha256:hash.digest('hex')});
  const counts=[1,4,8];
  for(let i=0;i<Number(trials);i++) for(let j=0;j<3;j++) output.waves.push(await wave(counts[(i+j)%3],output.waves.length));
  output.summary=counts.map(count=>{
    const waves=output.waves.filter(w=>w.count===count), valid=waves.filter(w=>w.status==='pass');
    const metric=(key,scale=1)=>stats(valid.map(v=>v[key]/scale));
    return {count,passed:valid.length,failed:waves.length-valid.length,attachMs:metric('attachMs'),
      firstSearchMs:metric('firstSearchMs'),warmSearchMs:metric('warmSearchMs'),
      idlePrivateMiB:metric('idlePrivateBytes',1048576),postSearchPrivateMiB:metric('postSearchPrivateBytes',1048576)};
  });
  console.log(JSON.stringify(output,null,2));
  if(output.summary.some(r=>r.failed))process.exitCode=1;
}finally{
  if(dirname(root)!==parent || !basename(root).startsWith('okfarium-sessions-'))throw new Error('Unexpected fixture path');
  await rm(root,{recursive:true,force:true});
}
