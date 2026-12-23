import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {cases, sha, verifyChecksum, verifyScenarioMap, verifyWindowsReceipt} from '../scripts/release-contract.mjs';

const [reuse, download, upgrade] = cases;
const hash = 'a'.repeat(64);
const other = 'b'.repeat(64);
const version = '0.1.5';
const receipt = spec => ({schema:'okfarium-windows-qa/1',caseId:spec.id,artifactSha256:hash,
  platform:'Windows x64',osBuild:'10.0.22631',environment:'disposable-vm',account:'standard-user',
  recordedUtc:'2026-12-06T12:00:00Z',setupExitCode:0,startedFromMenu:true, openedFictionalBundle:true,
  installedDesktopVersion:version, installedCliVersion:version, installedCliMcpSmokePassed:true,
  networkDuringSetup:spec.network,webviewBefore:{machine:spec.webview==='present'?'142.1.0.0':null,user:null},
  webviewAfter:{machine:'142.1.0.0',user:null},openedAfterDisconnect:true,
  previousDesktopVersion:'0.1.4',addedWithRealPickerBeforeUpgrade:true,restoredWithoutAdding:true,
  uninstallExitCode:0,installedBinariesRemoved:true,savedListHashes:Array(3).fill(other),
  externalBundleHashes:Array(4).fill(other)
});

test('each properly recorded release case has its own valid evidence shape', () => {
  for (const spec of cases) verifyWindowsReceipt(receipt(spec),spec,hash,version);
});

test('reuse cannot qualify as download, and wrong WebView2 or artifact blocks an otherwise successful run', () => {
  assert.throws(()=>verifyWindowsReceipt(receipt(reuse),download,hash,version),/another release scenario/);
  const mislabeled = {...receipt(reuse),caseId:download.id,networkDuringSetup:'on'};
  assert.throws(()=>verifyWindowsReceipt(mislabeled,download,hash,version),/starting WebView2/);
  assert.throws(()=>verifyWindowsReceipt(receipt(download),download,other,version),/different installer/);
  const absent = {...receipt(download),webviewBefore:{machine:null,user:'142.1.0.0'}};
  assert.throws(()=>verifyWindowsReceipt(absent,download,hash,version),/starting WebView2/);
  assert.throws(()=>verifyWindowsReceipt({...receipt(download),webviewAfter:{machine:null}},download,hash,version),/both WebView2/);
});

test('upgrade receipt cannot hide changed settings or changed bundle files', () => {
  const r=receipt(upgrade);
  r.savedListHashes[1]=hash;
  assert.throws(()=>verifyWindowsReceipt(r,upgrade,hash,version),/Changed data: savedListHashes/);
  r.savedListHashes[1]=other;
  r.externalBundleHashes.pop();
  assert.throws(()=>verifyWindowsReceipt(r,upgrade,hash,version),/Missing checkpoint hashes: externalBundleHashes/);
});

test('required Gherkin scenario IDs are mapped exactly once', async () => {
  const text=await readFile(new URL('../features/install_desktop_and_local_tools.feature',import.meta.url),'utf8');
  verifyScenarioMap(text);
  assert.throws(()=>verifyScenarioMap(text.replace(download.id,reuse.id)),/unmapped Windows release scenario/);
});

test('filename and actual bytes must match a release checksum', async () => {
  const tmp=await mkdtemp(join(tmpdir(),'okfarium-checksum-'));
  try {
    const file=join(tmp,'sample.exe');
    await writeFile(file,'test');
    const digest=await sha(file);
    await writeFile(file+'.sha256',digest+'  wrong.exe\n');
    await assert.rejects(verifyChecksum(file,'sample.exe'),/checksum filename/);
    await writeFile(file+'.sha256',digest+'  sample.exe\n');
    assert.equal(await verifyChecksum(file,'sample.exe'),digest);
    await writeFile(file,'changed');
    await assert.rejects(verifyChecksum(file,'sample.exe'),/does not match/);
  } finally {await rm(tmp,{recursive:true,force:true});}
});


test('Windows builds and release evidence use only download-on-demand WebView2', async () => {
  const config = JSON.parse(await readFile(new URL('../desktop/src-tauri/installer-windows.conf.json',import.meta.url),'utf8'));
  assert.equal(config.bundle.windows.webviewInstallMode.type,'downloadBootstrapper');
  assert.deepEqual([...new Set(cases.map(c=>c.artifact))],['windows-small']);
});
