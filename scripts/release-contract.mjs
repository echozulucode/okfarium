import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile} from 'node:fs/promises';

export const cases = [
  { id: 'OKF-REL-WIN-01', artifact: 'windows-offline', network: 'off', webview: 'absent' },
  { id: 'OKF-REL-WIN-02', artifact: 'windows-small', network: 'off', webview: 'present' },
  { id: 'OKF-REL-WIN-03', artifact: 'windows-small', network: 'on', webview: 'absent' },
  { id: 'OKF-REL-WIN-04', artifact: 'windows-small', lifecycle: 'upgrade' }
];
export const sha = async file => {
  const hash = createHash('sha256');
  for await (const data of createReadStream(file)) hash.update(data);
  return hash.digest('hex');
};
export const validSha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export async function verifyChecksum(file, name) {
  const check = (await readFile(file + '.sha256', 'utf8')).trim();
  const digest = await sha(file);
  assert.equal(check, digest + '  ' + name, 'SHA-256 or checksum filename does not match');
  return digest;
}

function webview(state) {
  assert.ok(state && Object.hasOwn(state, 'machine') && Object.hasOwn(state, 'user'), 'Need both WebView2 registrations');
  return ['machine', 'user'].map(key => {
    const value = state[key];
    if (value === null || value === '0.0.0.0') return null;
    assert.ok(typeof value === 'string' && /^\d+\.\d+\.\d+\.\d+$/.test(value), 'Invalid WebView2 registration');
    return value;
  });
}

export function verifyWindowsReceipt(receipt, spec, digest, version) {
  assert.equal(receipt.schema, 'okfarium-windows-qa/1');
  assert.equal(receipt.caseId, spec.id, 'Receipt is for another release scenario');
  assert.ok(validSha(digest), 'Installer was not verified');
  assert.equal(receipt.artifactSha256, digest, 'Receipt belongs to a different installer');
  assert.equal(receipt.platform, 'Windows x64');
  assert.match(receipt.osBuild ?? '', /^\d+\.\d+\.\d+(?:\.\d+)?$/);
  assert.equal(receipt.environment, 'disposable-vm');
  assert.equal(receipt.account, 'standard-user');
  assert.ok(typeof receipt.recordedUtc === 'string' && receipt.recordedUtc.endsWith('Z') &&
    Number.isFinite(Date.parse(receipt.recordedUtc)), 'Record the run time in UTC');
  assert.equal(receipt.setupExitCode, 0);
  assert.equal(receipt.startedFromMenu, true);
  assert.equal(receipt.openedFictionalBundle, true);
  assert.equal(receipt.installedDesktopVersion, version);
  assert.equal(receipt.installedCliVersion, version);
  assert.equal(receipt.installedCliMcpSmokePassed, true);
  if (spec.lifecycle === 'upgrade') {
    assert.ok(typeof receipt.previousDesktopVersion === 'string' &&
      /^\d+\.\d+\.\d+$/.test(receipt.previousDesktopVersion) && receipt.previousDesktopVersion !== version);
    assert.equal(receipt.addedWithRealPickerBeforeUpgrade, true);
    assert.equal(receipt.restoredWithoutAdding, true);
    assert.equal(receipt.uninstallExitCode, 0);
    assert.equal(receipt.installedBinariesRemoved, true);
    for (const [key, length] of [['savedListHashes', 3], ['externalBundleHashes', 4]]) {
      const values = receipt[key];
      assert.ok(Array.isArray(values) && values.length === length && values.every(validSha),
        'Missing checkpoint hashes: ' + key);
      assert.equal(new Set(values).size, 1, 'Changed data: ' + key);
    }
  } else {
    assert.equal(receipt.networkDuringSetup, spec.network, 'Wrong network state');
    const before = webview(receipt.webviewBefore);
    const after = webview(receipt.webviewAfter);
    assert.equal(before.some(Boolean), spec.webview === 'present', 'Wrong starting WebView2 state');
    assert.ok(after.some(Boolean), 'WebView2 was not registered after setup');
    if (spec.webview === 'present') assert.deepEqual(after, before, 'WebView2 registration changed during reuse test');
    if (spec.network === 'on') assert.equal(receipt.openedAfterDisconnect, true);
  }
}

export function verifyScenarioMap(source) {
  const tags = [...source.matchAll(/^[ \t]*@manual[ \t]+@release[ \t]+@(OKF-REL-WIN-\d+)[ \t]*\r?\n[ \t]*Scenario:/gm)]
    .map(match => match[1]).sort();
  assert.deepEqual(tags, cases.map(c => c.id).sort(), 'Missing, duplicated, or unmapped Windows release scenario');
}

