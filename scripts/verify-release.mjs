import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {cases, verifyChecksum, verifyScenarioMap, verifyWindowsReceipt} from './release-contract.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const flags = new Map();
const known = new Set(['--artifacts','--receipts','--report','--seven-zip','--runtime','--ubuntu-image']);
for (let i = 2; i < process.argv.length; i += 2) {
  const [key, val] = process.argv.slice(i, i + 2);
  if (!known.has(key) || !val || val.startsWith('--') || flags.has(key)) throw Error('Invalid option: ' + key);
  flags.set(key, val);
}
const config = JSON.parse(await readFile(join(root, 'desktop/src-tauri/tauri.conf.json'), 'utf8'));
const version = config.version;
assert.match(version, /^\d+\.\d+\.\d+$/);
const artifacts = resolve(flags.get('--artifacts') ?? join(root, 'dist/installers'));
const receipts = resolve(flags.get('--receipts') ?? join(root, 'dist/release-qa'));
const output = resolve(flags.get('--report') ?? join(root, 'dist/release-qa/report.json'));
const exe = flags.get('--seven-zip') ?? (process.platform === 'win32'
  ? join(process.env.ProgramFiles ?? 'C:/Program Files', '7-Zip', '7z.exe') : '7z');
const runtime = flags.get('--runtime') ?? 'podman';
assert.ok(['podman','docker'].includes(runtime), 'Use podman or docker');
const image = flags.get('--ubuntu-image') ?? 'localhost/okfarium-ubuntu-installer-qa:local';
const scratch = await mkdtemp(join(tmpdir(), 'okfarium-release-'));
const report = {version, generatedUtc:new Date().toISOString(), checks:[], warnings:[]};
const fixture = join(root, 'examples/bench-notes');
const [major,minor,patch] = version.split('.').map(Number);
const baseline = ({'0.2.0':'0.1.9','0.3.0':'0.2.0'})[version] ?? (patch > 0 ? [major,minor,patch-1].join('.') : null);
const packages = [
  ['windows-small', 'OKFarium_' + version + '_x64-online-setup.exe'],
  ['ubuntu', 'OKFarium_' + version + '_amd64.deb']
];
const hashes = new Map();
const run = (command, args, options = {}) => execFileSync(command, args,
  {cwd:root, encoding:'utf8', timeout:120000, maxBuffer:4*1024*1024, windowsHide:true, ...options});
const add = (id, status, detail) => report.checks.push({id,status,detail});
async function check(id, operation) {
  try {add(id, 'pass', await operation());}
  catch (err) {add(id, 'fail', String(err.message).slice(0, 800));}
}
function one(entries, name) {
  const found = entries.filter(p => basename(p) === name);
  assert.equal(found.length, 1, 'Expected exactly one ' + name);
  return found[0];
}
async function windowsPayload(id, file) {
  const dir = join(scratch, id);
  await mkdir(dir);
  run(exe, ['x','-y','-o' + dir,file]);
  const entries = (await readdir(dir, {recursive:true, withFileTypes:true}))
    .filter(e=>e.isFile()).map(e=>join(e.parentPath, e.name));
  const cli = one(entries, 'okfarium.exe');
  const app = one(entries, 'okfarium-desktop.exe');
  const help = dirname(one(entries, 'OKFarium-Getting-Started.pdf'));
  for (const name of ['LICENSE.txt','NOTICE.txt','javascript-build-and-webview.txt','rust-dependency-notices.txt',
    'SOURCE-PROVENANCE.md']) one(entries, name);
  assert.match((await readFile(one(entries,'OKFarium-Getting-Started.pdf'))).subarray(0,8).toString(), /^%PDF-/);
  const configs = entries.filter(p=>p.endsWith('.example.json'));
  assert.equal(configs.length,8);
  for (const path of configs) assert.ok(JSON.parse(await readFile(path,'utf8')));
  assert.ok(!entries.some(p=>/(\.md$|\.sqlite3?$|\.db$|\.log$|(^|[\\/])(?:bundles\.json|node\.exe)$)/i.test(p)
    && !['README.md','SOURCE-PROVENANCE.md'].includes(basename(p))), 'Unexpected private data or runtime');
  const webview = entries.filter(p=>/webview2.*\.exe$/i.test(p));
  assert.equal(webview.length, 0, "Setup must not embed WebView2");

  assert.equal(run(cli,['--version']).trim(), version);
  run(process.execPath, ['scripts/test-installed-cli.mjs',cli]);
  const qa = join(dir,'smoke');
  for (const part of ['desktop','tools','examples']) await mkdir(join(qa,part),{recursive:true});
  await copyFile(app,join(qa,'desktop','okfarium-desktop.exe'));
  await copyFile(cli,join(qa,'tools','okfarium.exe'));
  await cp(fixture,join(qa,'examples','bench-notes'),{recursive:true});
  run(process.execPath,['tests/desktop.mjs'],{env:{...process.env,OKFARIUM_EXTRACTED_RELEASE:qa,
    OKFARIUM_INSTALLED_HELP:help, OKFARIUM_EXPECTED_DESKTOP_VERSION:version}});
  if (id === 'windows-small') {
    const env = {...process.env, OKFARIUM_TILED_EXE: app, OKFARIUM_TILED_CLI: cli,
      OKFARIUM_TILED_DENSE: '1', OKFARIUM_MAP_REAL: '0', OKFARIUM_TILED_CAPTURE: ''};
    run(process.execPath, ['tests/tiled-desktop.mjs'], {env, timeout: 300000});
    run(process.execPath, ['tests/group-map-desktop.mjs'], {env, timeout: 120000});
    if (version === '0.3.0') {
      // Qualify the new Library and Reader workflows through the exact extracted release.
      const exact = {...env, OKFARIUM_HIERARCHY_EXE: app, OKFARIUM_READER_EXE: app, OKFARIUM_REFRESH_EXE: app};
      for (const fixture of ['library-hierarchy-native','reader-evidence-native','refresh-all-desktop'])
        run(process.execPath, ['tests/'+fixture+'.mjs'], {env:exact, timeout:300000});
    }
    // Compare the exact prior payload when available. This is not a Windows Setup receipt.
    if (baseline) {
      const oldName = 'OKFarium_'+baseline+'_x64-online-setup.exe';
      const oldFile = join(artifacts,oldName);
      await verifyChecksum(oldFile,oldName);
      const oldDir = join(scratch,'windows-prior');
      await mkdir(oldDir);
      run(exe,['x','-y','-o'+oldDir,oldFile]);
      const oldEntries = (await readdir(oldDir,{recursive:true,withFileTypes:true}))
        .filter(e=>e.isFile()).map(e=>join(e.parentPath,e.name));
      // The eight-to-nine migration transition is specific to the last release with the eight-root cap.
      if (version === '0.1.8') {
        run(process.execPath,['tests/library-upgrade-desktop.mjs',one(oldEntries,'okfarium-desktop.exe'),app],{timeout:300000});
      } else {
        run(process.execPath,['tests/desktop-bundle-persistence.mjs',app,one(oldEntries,'okfarium-desktop.exe')],{timeout:300000});
      }
    }
    return 'Extracted Desktop and CLI/MCP passed, including the 6,000-concept Full Graph, Group map and previous-version payload compatibility. Setup was not run.';
  }
  return 'Extracted payload passed Desktop and CLI/MCP checks. Setup was not run.';
}
async function ubuntuLifecycle(file) {
  const pod = (...args) => run(runtime,args);
  const id = pod('run','-d','--pull=never','--network','none','--entrypoint','/bin/sleep',image,'150').trim();
  assert.match(id,/^[a-f0-9]{64}$/);
  const client = new Client({name:'OKFarium release verifier',version:'1'});
  const inside = (...args) => pod('exec',id,...args);
  const fix = '/tmp/okf-qa/bench-notes';
  const deb = '/tmp/okf-qa/candidate.deb';
  const cli = '/usr/bin/okfarium';
  try {
    inside('mkdir','/tmp/okf-qa');
    pod('cp',file,id+':'+deb);
    pod('cp',fixture,id+':'+fix);
    for (const [field,value] of [['Package','ok-farium'],['Architecture','amd64'],['Version',version]])
      assert.equal(inside('dpkg-deb','-f',deb,field).trim(),value);
    const entries = inside('dpkg-deb','-c',deb);
    for (const entry of ['usr/bin/okfarium','usr/bin/okfarium-desktop','OKFarium-Getting-Started.pdf',
      'rust-dependency-notices.txt','LICENSE.txt','NOTICE.txt','SOURCE-PROVENANCE.md','.desktop'])
      assert.ok(entries.includes(entry),'Missing DEB content: '+entry);
    const before = inside('sh','-ec','sha256sum /tmp/okf-qa/bench-notes/index.md /tmp/okf-qa/bench-notes/concepts/*.md');
    const prior = baseline ? join(artifacts,'OKFarium_'+baseline+'_amd64.deb') : '';
    let registry = null;
    if (prior) {
      try { await stat(prior); registry = ''; } catch(err) { if (err.code !== 'ENOENT') throw err; }
    }
    if (version === '0.3.0') assert.equal(registry, '', 'Published 0.2.0 DEB is required for upgrade qualification');
    if (registry === '') {
      await verifyChecksum(prior,basename(prior));
      pod('cp',prior,id+':/tmp/okf-qa/previous.deb');
      inside('dpkg','-i','/tmp/okf-qa/previous.deb');
      inside('sh','-ec','install -d -o qa -g qa /home/qa/.config/com.echozed.okfarium; '+
        'printf "%s\\n" "$1" > /home/qa/.config/com.echozed.okfarium/bundles.json; '+
        'chown qa:qa /home/qa/.config/com.echozed.okfarium/bundles.json', 'qa',
        JSON.stringify({version:1,roots:[fix]}));
      registry = inside('sha256sum','/home/qa/.config/com.echozed.okfarium/bundles.json');
    }
    inside('dpkg','-i',deb);
    const cliArgs = ['runuser','-u','qa','--','env','OKFARIUM_INDEX_HOME=/home/qa/release-test-index',cli];
    assert.equal(inside(...cliArgs,'--version').trim(),version);
    assert.equal(JSON.parse(inside(...cliArgs,'validate',fix)).reviewStatus,'pass');
    await client.connect(new StdioClientTransport({command:runtime,
      args:['exec','-i',id,...cliArgs,'mcp','--bundle',fix],stderr:'pipe'}),{timeout:10000});
    const call = async (name, args={}) => {
      const result = await client.callTool({name,arguments:args},undefined,{timeout:10000});
      assert.ok(!result.isError,JSON.stringify(result.content));
      return result;
    };
    const [bundle] = (await call('list_bundles')).structuredContent.bundles;
    for (const query of ['cold sta','cold start']) {
      const indexed = JSON.parse(inside(...cliArgs,'search',fix,query));
      const searched = (await call('search',{bundle:bundle.id,query})).structuredContent;
      assert.equal(indexed.results[0].path,'concepts/cold-start.md');
      assert.deepEqual(searched.results,indexed.results);
    }
    const graph = await call('graph',{bundle:bundle.id,format:'json'});
    const uri = graph.content.find(x=>x.type==='resource_link')?.uri;
    assert.ok(uri);
    assert.equal(JSON.parse((await client.readResource({uri})).contents[0].text).links.length,4);
    await client.close();
    inside('timeout','30','runuser','-u','qa','--','dbus-run-session','--','xvfb-run','-a','sh','-ec',
      'GDK_BACKEND=x11 /usr/bin/okfarium-desktop "$@" >/tmp/okf-qa-desktop.log 2>&1 & p=$!; '+
      'trap "kill $p 2>/dev/null || true" EXIT; for _ in 1 2 3 4 5 6 7 8 9 10; do '+
      'sleep 1; if xwininfo -root -tree | grep -q "OKF-arium"; then kill -0 "$p"; exit; fi; done; '+
      'cat /tmp/okf-qa-desktop.log >&2; exit 1','qa',...(registry?[]:['--open-bundle',fix]));
    inside('dpkg','-r','ok-farium');
    inside('sh','-ec','test ! -e /usr/bin/okfarium && test ! -e /usr/bin/okfarium-desktop');
    assert.equal(inside('sh','-ec','sha256sum /tmp/okf-qa/bench-notes/index.md /tmp/okf-qa/bench-notes/concepts/*.md'),before);
    if (registry) assert.equal(inside('sha256sum','/home/qa/.config/com.echozed.okfarium/bundles.json'),registry);
    return registry ? 'Offline DEB upgraded, launched Desktop, passed CLI/MCP, and uninstalled with test data unchanged.'
      : 'Offline DEB installed and uninstalled. Desktop, CLI and MCP passed. No previous patch DEB was available.';
  } finally {
    await client.close().catch(()=>{});
    pod('rm','-f',id);
  }
}
try {
  await check('gherkin-release-mapping',async()=>{
    verifyScenarioMap(await readFile(join(root,'features/install_desktop_and_local_tools.feature'),'utf8'));
    return 'Windows lifecycle scenario IDs match the required evidence.';
  });
  for (const [id,name] of packages) {
    const file = join(artifacts,name);
    await check(id+'-checksum',async()=>{
      const digest = await verifyChecksum(file,name);
      hashes.set(id,digest);
      return digest;
    });
    if (!hashes.has(id)) {
      add(id+'-checks','blocked','Artifact checksum did not verify.');
    } else if (id === 'ubuntu') {
      try {run(runtime,['image','inspect',image]);}
      catch { add(id+'-checks','blocked','Local Ubuntu QA image is unavailable: '+image); continue; }
      await check(id+'-checks',()=>ubuntuLifecycle(file));
    } else if (process.platform !== 'win32') {
      add(id+'-checks','blocked','Windows required for the extracted Desktop and CLI checks.');
    } else {
      await check(id+'-checks',()=>windowsPayload(id,file));
    }
  }
  for (const spec of cases) {
    let content;
    try {content=await readFile(join(receipts,spec.id+'.json'),'utf8');}
    catch(err) {
      if(err.code!=='ENOENT') throw err;
      add(spec.id,'blocked','No clean-VM receipt for this scenario.');
      continue;
    }
    await check(spec.id,()=> {
      verifyWindowsReceipt(JSON.parse(content.replace(/^\uFEFF/,'')),spec,hashes.get(spec.artifact),version);
      return 'Operator receipt matches this scenario and installer checksum.';
    });
  }
  for(const {id,status,detail} of report.checks) console.log(status.toUpperCase()+': '+id+' ('+detail+')');
  report.installerGatePassed=report.checks.every(c=>c.status==='pass');
  report.scope='Installer gate only; named MCP client, cold performance, source and distribution approval are separate.';
  await mkdir(dirname(output),{recursive:true});
  await writeFile(output,JSON.stringify(report,null,2)+'\n');
  console.log('Report: '+output);
  process.exitCode=report.checks.some(c=>c.status==='fail') ? 1 : report.installerGatePassed ? 0 : 2;
} finally {
  if (dirname(scratch)===resolve(tmpdir()) && basename(scratch).startsWith('okfarium-release-'))
    await rm(scratch,{recursive:true,force:true});
}

