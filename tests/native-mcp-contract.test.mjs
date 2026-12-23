import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp, cp, appendFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const repo = fileURLToPath(new URL('../', import.meta.url));
const demo = join(repo, 'examples', 'bench-notes');
const exe = join(repo, 'native', 'target', 'debug', process.platform === 'win32' ? 'okfarium.exe' : 'okfarium');
const cold = 'concepts/cold-start.md';
const b = 'bundle-1';
function connection(roots) {
  const client = new Client({name: 'native-contract', version: '1.0.0'});
  const transport = new StdioClientTransport({command: exe, args: ['mcp', ...roots.flatMap(root => ['--bundle', root])],
    cwd: tmpdir(), env: {OKFARIUM_NO_INDEX:'1'}, stderr: 'pipe'});
  return {client, transport};
}
async function using(roots, fn) {
  const {client, transport} = connection(roots);
  try {
    await client.connect(transport);
    return await fn(client);
  } finally {
    await client.close();
  }
}
async function fixture(t, marker = '') {
  const dir = await mkdtemp(join(tmpdir(), 'okfarium contract '));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await cp(demo, dir, {recursive: true});
  if (marker) await appendFile(join(dir, cold), '\n\n' + marker + '\n');
  return dir;
}
const call = (c, name, args = {}) => c.callTool({name, arguments: args});

test('native MCP discovers read-only tools and bundles without revealing host directories', async t => {
  const second = await fixture(t, 'WorkshopOnlyObservation');
  await using([demo, second], async c => {
    const {tools} = await c.listTools();
    assert.deepEqual(tools.map(x => x.name), ['list_bundles','search','read_page','validate','maintenance_issues','page_facts','bundle_health','trace_links','graph']);
    for (const tool of tools) {
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.equal(tool.annotations.readOnlyHint, true);
      assert.equal(tool.annotations.destructiveHint, false);
      assert.equal(tool.annotations.openWorldHint, false);
      if (tool.name !== 'list_bundles') {
        assert.ok(tool.inputSchema.required.includes('bundle'));
        assert.deepEqual(tool.inputSchema.properties.bundle.enum, [b,'bundle-2']);
      }
    }
    const {bundles} = (await call(c, 'list_bundles')).structuredContent;
    assert.deepEqual(bundles.map(x => x.id), [b,'bundle-2']);
    for (const entry of bundles) {
      assert.equal(entry.indexStatus,'disabled');
      assert.equal(typeof entry.label,'string');
      assert.equal(entry.digest,undefined);
    }

    const first = (await call(c, 'search', {bundle:b, query:'WorkshopOnlyObservation'})).structuredContent;
    const last = (await call(c, 'search', {bundle:'bundle-2', query:'WorkshopOnlyObservation'})).structuredContent;
    assert.equal(first.total, 0);
    assert.equal(last.total, 1);
    assert.equal(last.results[0].path, cold);
    assert.notEqual(first.snapshot.digest,last.snapshot.digest);
    assert.equal(last.snapshot.digest,(await call(c,'list_bundles')).structuredContent.bundles[1].digest);
  });
});

test('native MCP rejects invalid calls and the same session remains usable', async () => {
  await using([demo], async c => {
    for (const [name, args] of [
      ['unknown_tool', {}],
      ['list_bundles', {extra: 'not accepted'}],
      ['search', {bundle:b}],
      ['search', {bundle:b, query:'  '}],
      ['search', {bundle:b, query:'Cold Start', limit:'1'}],
      ['read_page', {bundle:'bundle-2', path:cold}],
      ['validate', {bundle:b, offset:-1}],
      ['validate', {bundle:b, limit:0}],
      ['graph', {bundle:b, format:'dot'}],
    ]) {
      const result = await call(c, name, args);
      assert.equal(result.isError, true, name + ' ' + JSON.stringify(args));
      assert.equal(result.content[0].type, 'text');
    }
    const page = (await call(c, 'read_page', {bundle:b, path:cold})).structuredContent;
    assert.equal(page.path, cold);
    assert.match(page.content, /one observation/);
  });
});

test('native MCP diagnostic pages preserve complete order and snapshot identity', async t => {
  const dir = await fixture(t, '[Supply Check](supply-check.md)\n\n[Warm Start](warm-start.md)');
  await using([dir], async c => {
    const all = (await call(c, 'validate', {bundle:b, limit:1000})).structuredContent;
    assert.ok(all.diagnostics.length >= 2);
    assert.equal(all.pagination.total, all.diagnostics.length);
    const seen = [];
    for (let offset = 0; offset < all.pagination.total; offset++) {
      const page = (await call(c, 'validate', {bundle:b, offset, limit:1})).structuredContent;
      assert.equal(page.pagination.total, all.pagination.total);
      assert.equal(page.pagination.nextOffset, offset + 1 < all.pagination.total ? offset + 1 : null);
      assert.deepEqual(page.snapshot, all.snapshot);
      assert.deepEqual(page.counts, all.counts);
      assert.equal(page.diagnostics.length, 1);
      seen.push(...page.diagnostics);
    }
    assert.deepEqual(seen, all.diagnostics);
    const end = (await call(c, 'validate', {bundle:b, offset:all.pagination.total, limit:1})).structuredContent;
    assert.deepEqual(end.diagnostics, []);
  });
});

test('native MCP retains captured content until restart', async t => {
  const dir = await fixture(t);
  let initial;
  await using([dir], async c => {
    initial = (await call(c, 'read_page', {bundle:b, path:cold})).structuredContent;
    await appendFile(join(dir, cold), '\n\nNewWorkshopEntry\n');
    const again = (await call(c, 'read_page', {bundle:b, path:cold})).structuredContent;
    assert.deepEqual(again, initial);
  });
  await using([dir], async c => {
    const after = (await call(c, 'read_page', {bundle:b, path:cold})).structuredContent;
    assert.match(after.content, /NewWorkshopEntry/);
    assert.notEqual(after.snapshot.digest, initial.snapshot.digest);
  });
});

test('native MCP resource links have a matching descriptor and end with their session', async () => {
  let last;
  await using([demo], async c => {
    for (const [format,mime] of [['json','application/json'],['html','text/html']]) {
      const result = await call(c, 'graph', {bundle:b,format});
      const link = result.content.find(x => x.type === 'resource_link');
      assert.equal(link.mimeType, mime);
      const {contents} = await c.readResource({uri:link.uri});
      assert.equal(contents.length, 1);
      assert.equal(contents[0].uri, link.uri);
      assert.equal(contents[0].mimeType, mime);
      assert.ok(contents[0].text.includes(result.structuredContent.snapshot.digest));
      last = link.uri;
    }
  });
  await using([demo], async c => {
    await assert.rejects(c.readResource({uri:last}), /Unknown or expired/);
  });
});

test('native CLI and MCP refuse to mark an incomplete local capture conformant', async t => {
  const dir = await fixture(t);
  await writeFile(join(dir, 'encoding.md'), Buffer.from([0xff,0xfe,0]));
  await writeFile(join(dir, 'oversized.md'), Buffer.alloc(512*1024+1, 65));
  const out = spawnSync(exe, ['validate',dir], {encoding:'utf8',cwd:tmpdir()});
  assert.equal(out.status, 1, out.stderr);
  const review = JSON.parse(out.stdout);
  assert.equal(review.reviewStatus, 'incomplete_capture');
  assert.equal(review.conformant, false);
  assert.equal(review.counts.conformance, 0);
  assert.deepEqual(review.capture, {
    scope:'local-markdown',status:'incomplete',omittedCount:2,omissions:[
      {path:'encoding.md',reason:'invalid-markdown-encoding'},
      {path:'oversized.md',reason:'markdown-size-limit'},
    ],omissionsTruncated:false,
  });
  assert.equal(review.snapshot.fileCount, 3);
  const html = spawnSync(exe, ['validate',dir,'--format','report'], {encoding:'utf8',cwd:tmpdir()});
  assert.equal(html.status, 1, html.stderr);
  assert.match(html.stdout, /Capture omissions \(2\)/);
  assert.match(html.stdout, /encoding\.md/);
  await using([dir], async c => {
    const checked = (await call(c,'validate',{bundle:b})).structuredContent;
    assert.deepEqual(checked.capture, review.capture);
    assert.equal(checked.reviewStatus, review.reviewStatus);
    const bundle = (await call(c,'list_bundles')).structuredContent.bundles[0];
    assert.deepEqual(bundle.capture, review.capture);
    const generated = await call(c, 'graph', {bundle:b});
    const uri = generated.content.find(x=>x.type==='resource_link').uri;
    const graph = JSON.parse((await c.readResource({uri})).contents[0].text);
    assert.equal(graph.conformant, false);
    assert.deepEqual(graph.capture, review.capture);
  });
});

test('explicit index-less root uses the OKF 0.3 profile without inventing a declaration', async t => {
  const dir = await fixture(t);
  await rm(join(dir, 'index.md'));
  const out = spawnSync(exe, ['validate', dir], {encoding:'utf8',cwd:tmpdir()});
  assert.equal(out.status, 0, out.stderr);
  const report = JSON.parse(out.stdout);
  assert.equal(report.spec.version, '0.3');
  assert.equal(report.declaredVersion, null);
  assert.equal(report.versionSource, 'indexless_default');
  assert.equal(report.reviewStatus, 'pass');
  await using([dir], async c => {
    const review = (await call(c,'validate',{bundle:b})).structuredContent;
    assert.equal(review.spec.version, report.spec.version);
    assert.equal(review.reviewStatus, report.reviewStatus);
    assert.deepEqual(review.snapshot, report.snapshot);
  });
});

test('repository discovery respects markers, ambiguity, plain indexes, scope and depth', async t=>{
  const {mkdir,symlink}=await import('node:fs/promises');
  const root=await mkdtemp(join(tmpdir(),'discovery-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const parent=join(root,'project'), inner=join(parent,'knowledge');
  await cp(demo,inner,{recursive:true});
  await cp(demo,join(parent,'node_modules','ignore'),{recursive:true});
  await cp(demo,join(parent,'.hidden'),{recursive:true});
  await symlink(demo,join(parent,'outside'),'junction');
  const check=dir=>spawnSync(exe,['validate',dir],{encoding:'utf8'});
  const list=()=>using([parent],async c=>(await call(c,'list_bundles')).structuredContent.bundles[0]);
  assert.match(check(parent).stderr,/knowledge/);
  assert.deepEqual(JSON.parse(check(parent).stdout),JSON.parse(check(inner).stdout));
  assert.match((await list()).notice,/knowledge/);
  await cp(demo,join(parent,'second'),{recursive:true});
  assert.equal(check(parent).status,2);
  assert.match((await list()).error,/knowledge, second/);
  await writeFile(join(parent,'index.md'),'# Plain');
  assert.match((await list()).notice,/knowledge, second/);
  await writeFile(join(parent,'index.md'),'---\nokf_version: "0.3"\n---\n');
  assert.equal((await list()).notice,null);
  const site=join(root,'site');
  await mkdir(join(site,'web'),{recursive:true});
  await writeFile(join(site,'web','index.md'),'---\ntitle: Home\n---\n');
  assert.match(check(site).stderr,/possible bundle roots: web/);
  await mkdir(join(site,...Array(9).fill('deep')),{recursive:true});
  assert.match(check(site).stderr,/discovery limit/);
  await writeFile(join(root,'a.md'),'# A');
  assert.match(check(join(site,'web')).stderr,/^$/);
  const empty=join(root,'plain');
  await mkdir(empty);
  await writeFile(join(empty,'a.md'),'# A');
  assert.match(check(empty).stderr,/No bundle start/);
});

test('maintenance covers every diagnostic and omission with stable IDs in CLI and MCP', async t=>{
  const {readFile,readdir}=await import('node:fs/promises');
  const dir=await fixture(t,Array.from({length:337},(_,i)=>'[Missing](unknown-'+(i%300)+'.md)').join('\n\n'));
  const cache=await mkdtemp(join(tmpdir(),'maintenance-cache-'));
  t.after(()=>rm(cache,{recursive:true,force:true}));
  for(let i=0;i<123;i++)await writeFile(join(dir,'bad-'+i+'.md'),Buffer.from([255]));
  const contents=async()=>Promise.all((await readdir(dir,{recursive:true})).filter(x=>x.endsWith('.md')).sort()
    .map(async path=>[path,await readFile(join(dir,path))]));
  const before=await contents();
  const flat=r=>Object.values(r.files).flat();
  let reference;
  for(const indexed of [false,true]){
    const env={...process.env,OKFARIUM_NO_INDEX:indexed?'0':'1',OKFARIUM_INDEX_HOME:cache};
    const validate=(...flags)=>{
      const out=spawnSync(exe,['validate',dir,...(indexed?['--indexed']:[]),...flags],{env,encoding:'utf8',maxBuffer:4*1024*1024});
      assert.equal(out.status,1,out.stderr);
      assert.ok(!out.stdout.includes(JSON.stringify(dir).slice(1,-1)));
      return JSON.parse(out.stdout);
    };
    const report=validate('--format','maintenance');
    assert.deepEqual(report,validate('--format','maintenance'));
    const all=flat(report);
    assert.equal(report.reviewStatus,'incomplete_capture');
    assert.equal(report.omittedCount,123);
    assert.ok(report.findingCount>=337);
    assert.equal(all.length,report.findingCount+123);
    assert.equal(new Set(all.map(i=>i.id)).size,all.length);
    assert.equal(report.pagination.nextOffset,null);
    for(const i of all)assert.ok(i.path&&i.ruleId&&i.message&&i.category&&i.remediation&&'line' in i);
    for(let i=0;i<123;i++)assert.equal(report.files['bad-'+i+'.md'][0].reason,'invalid-markdown-encoding');
    if(reference)assert.deepEqual(all,reference);
    reference=all;
    const diagnostics=[];
    const pin=indexed?['--generation',report.snapshot.generation]:[];
    for(let offset=0;offset!==null;){
      const page=validate(...pin,'--limit','77','--offset',String(offset));
      assert.equal(page.snapshot.digest,report.snapshot.digest);
      diagnostics.push(...page.diagnostics);
      offset=page.pagination.nextOffset;
    }
    assert.deepEqual(diagnostics,validate(...pin,'--limit','1000').diagnostics);
    assert.equal(diagnostics.length,report.findingCount);
    assert.deepEqual(flat(validate(...pin,'--format','maintenance','--offset','99','--limit','50')),all.slice(99,149));
    const c=new Client({name:'maintenance-test',version:'1'});
    try{
      await c.connect(new StdioClientTransport({command:exe,args:['mcp','--bundle',dir],env,stderr:'pipe'}));
      const seen=[];
      for(let offset=0;offset!==null;){
        const page=(await call(c,'maintenance_issues',{bundle:b,offset,limit:67,...(indexed?{generation:report.snapshot.generation}:{})})).structuredContent;
        assert.deepEqual(page.snapshot,report.snapshot);
        assert.equal(page.pagination.total,all.length);
        seen.push(...flat(page));
        offset=page.pagination.nextOffset;
      }
      assert.deepEqual(seen,all);
    }finally{await c.close()}
  }
  assert.deepEqual(await contents(),before);
});
