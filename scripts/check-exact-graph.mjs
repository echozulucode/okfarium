// Exact storage acceptance: release CLI plus a verifier independent of its query code.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,readdir,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {createFixture} from './graph-scale-fixtures.mjs';

const [binary, preset='links-6501', repeatsArg='1'] = process.argv.slice(2);
const repeats = Number(repeatsArg);
assert.ok(binary && Number.isInteger(repeats) && repeats >= 1 && repeats <= 20,
  'Usage: node scripts/check-exact-graph.mjs <binary> [links-6501|dense-10x] [repeats 1-20]');
assert.ok(['links-6501','dense-10x'].includes(preset));
const tmp=await mkdtemp(join(resolve(tmpdir()),'okfarium-exact-check-'));
const samples=[];
const verifier = String.raw`
import collections, hashlib, json, pathlib, sqlite3, sys
db, truth, root = map(pathlib.Path,sys.argv[1:])
expected = json.loads(truth.read_text(encoding='utf-8'))
key = lambda row: tuple(row[:3])
assert expected['name'] == root.name
edges = collections.Counter(map(key,expected['facts']))
want = collections.Counter(map(tuple,expected['facts']))
with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as conn:
    conn.execute('PRAGMA query_only=ON')
    assert conn.execute('PRAGMA quick_check').fetchone()[0]=='ok'
    assert conn.execute("SELECT count(*) FROM revision").fetchone()[0]==1
    assert conn.execute("SELECT count(*) FROM source").fetchone()[0]==expected['files']
    assert dict(conn.execute("SELECT kind,count(*) FROM page GROUP BY kind"))=={
      'concept':expected['concepts'],'index':expected['files']-expected['concepts']}
    indexed = collections.Counter({(a,b,k):n for a,b,k,n in conn.execute(
      "SELECT src,dst,kind,occurrences FROM edge")})
    assert indexed==edges
    got = collections.Counter()
    by_source = {}
    for a,b,k,l,field,excerpt,truncated,sha in conn.execute("""
        SELECT o.src,o.dst,o.kind,o.line,o.field,o.excerpt,o.truncated,s.sha
        FROM occurrence o JOIN source s ON s.rev=o.rev AND s.path=o.src
    """):
        if a not in by_source:
            payload = (root/a).read_bytes()
            by_source[a] = (hashlib.sha256(payload).hexdigest(), payload.decode().splitlines())
        sh, lines = by_source[a]
        assert field is None and truncated == 0 and sh == sha
        assert excerpt==lines[l-1]=='[Related](/'+b+')', (a,b,k,l,excerpt)
        got[(a,b,k,l)] += 1
    assert got == want, (len(got), len(want))
    assert not conn.execute("""
        SELECT 1 FROM source WHERE sha = '' LIMIT 1
    """).fetchone()
    print(json.dumps({'verifiedOccurrences':sum(got.values()),'verifiedEdges':len(indexed)}))
`;
try {
  const {root,manifest:truth}=await createFixture(tmp,preset);
  const binaryPath = resolve(binary);
  const sha256=createHash('sha256').update(await readFile(binaryPath)).digest('hex');
  let verified;
  for(let i=0;i<repeats;i++){
    const index=join(tmp,'cache-'+i);
    await mkdir(index,{mode:0o700});
    const env={...process.env,OKFARIUM_INDEX_HOME:index};
    delete env.OKFARIUM_NO_INDEX;
    const cli=(...args)=>{
      const start=performance.now();
      const r=spawnSync(binaryPath,['graph-index',root,...args],{
        env,encoding:'utf8',timeout:120_000,windowsHide:true,maxBuffer:8*1024*1024,
      });
      const ms=performance.now()-start;
      assert.ifError(r.error);
      assert.equal(r.status,0,r.stderr);
      return {value:JSON.parse(r.stdout), ms:Number(ms.toFixed(1))};
    };
    assert.equal(cli('status').value,null);
    const cold=cli('ensure'), {manifest}=cold.value;
    assert.equal(cold.value.built,true);
    assert.equal(cold.value.sourceChecked,true);
    assert.equal(manifest.markdownFiles,truth.files);
    assert.equal(manifest.markdownBytes,truth.markdownBytes);
    assert.equal(manifest.concepts,truth.concepts);
    assert.equal(manifest.navigationPages,truth.files-truth.concepts);
    assert.equal(manifest.directedEdges,truth.distinctEdges);
    assert.equal(manifest.conceptEdges,truth.distinctEdges);
    assert.equal(manifest.occurrences,truth.occurrences);
    assert.equal(manifest.invalidLocalReferences,0);
    assert.equal(manifest.resolvedToUnprojected,0);
    assert.equal(manifest.complete,true);
    const {generation}=manifest;
    const warm=cli('ensure');
    assert.equal(warm.value.built,false);
    assert.equal(warm.value.sourceChecked,false);
    assert.deepEqual(warm.value.manifest,manifest);
    const first=cli('edges',generation,'--limit','10');
    assert.equal(first.value.rows.length,10);
    const second=cli('edges',generation,'--limit','10','--cursor',first.value.nextCursor);
    assert.ok(second.value.rows[0].id>first.value.rows.at(-1).id);
    const edge=first.value.rows[0];
    const links=cli('evidence',generation,String(edge.id));
    const flags=cli('outgoing',generation,edge.from);
    assert.ok(flags.value.rows.some(row=>row.id===edge.id));
    const incoming=cli('incoming',generation,edge.to);
    assert.ok(incoming.value.rows.some(row=>row.id===edge.id));
    assert.equal(links.value.rows.length,edge.occurrences);
    const article=cli('article',generation,edge.from);
    for(const e of links.value.rows){
      assert.equal(article.value.content.split('\n')[e.line-1],e.excerpt);
      assert.equal(article.value.sourceSha256,e.sourceSha256);
    }
    const db = (await readdir(index)).find(name=>name.endsWith('.graph-v1.sqlite3'));
    assert.ok(db);
    assert.ok(!(await readdir(index)).some(name=>!name.includes('.graph-v1.')));
    const dbPath=join(index,db);
    if(i===0){
      const v=spawnSync(process.env.OKFARIUM_PYTHON ?? 'python',
        ['-c',verifier,dbPath,join(tmp,preset+'.truth.json'),root],
        {encoding:'utf8',timeout:120_000,windowsHide:true});
      assert.ifError(v.error);
      assert.equal(v.status,0,v.stderr);
      verified=JSON.parse(v.stdout);
    }
    samples.push({coldMs:cold.ms,warmMs:warm.ms,firstEdgesPageMs:first.ms,evidenceMs:links.ms,
      phasesMs:cold.value.phaseMs,databaseBytes:(await stat(dbPath)).size,sqliteSourceId:manifest.sqliteSourceId});
    // Each cold trial starts without any graph cache. OS file cache not flushed.
    assert.equal(dirname(index),tmp);
    await rm(index,{recursive:true,force:true,maxRetries:8,retryDelay:75});
  }
  const {facts,...fixture}=truth;
  console.log(JSON.stringify({fixture,binarySha256:sha256,verified,samples},null,2));
} finally {
  assert.equal(dirname(resolve(tmp)),resolve(tmpdir()));
  assert.ok(/^okfarium-exact-check-[A-Za-z0-9]+$/.test(basename(tmp)));
  await rm(tmp,{recursive:true,force:true,maxRetries:8,retryDelay:75});
}
