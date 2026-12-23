import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const conf = resolve('desktop/src-tauri/tauri.conf.json');
const config = JSON.parse(readFileSync(conf, 'utf8'));
const key = join(homedir(), '.tauri', 'okfarium-updater.key');
export function validPublicKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  const decoded = Buffer.from(value, 'base64').toString('utf8').trim().split(/\r?\n/);
  return decoded.length === 2 && decoded[0].startsWith('untrusted comment: minisign public key:') &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(decoded[1]) && Buffer.from(decoded[1], 'base64').length === 42 &&
    Buffer.from(decoded[1], 'base64').subarray(0,2).toString() === 'Ed';
}
if (process.argv[2] === '--check') {
  if (!validPublicKey(config.plugins.updater.pubkey)) throw Error('Run just updater-key before signing a release.');
  console.log('OKFarium updater public key is configured.');
} else {
  if (!process.stdin.isTTY && !existsSync(key)) throw Error('Run just updater-key interactively to choose a passphrase.');
  mkdirSync(join(homedir(), '.tauri'), {recursive:true, mode:0o700});
  if (!existsSync(key)) {
    if (existsSync(key+'.pub') || config.plugins.updater.pubkey) throw Error('Existing public key without private key. Recover original key; do not rotate automatically.');
    const env = Object.fromEntries(Object.entries(process.env).filter(([n])=>!/^TAURI_SIGNING_PRIVATE_KEY/i.test(n)));
    const r=spawnSync('cargo',['tauri','signer','generate','-w',key],{stdio:'inherit',env});
    if(r.status !== 0) throw Error('Key generation failed.');
  }
  const pub = readFileSync(key+'.pub','utf8').trim();
  if (!validPublicKey(pub)) throw Error('Invalid public key; refusing to edit config.');
  if (config.plugins.updater.pubkey && config.plugins.updater.pubkey !== pub) throw Error('Configured key differs. Restore matching key or plan an explicit rotation.');
  config.plugins.updater.pubkey = pub;
  writeFileSync(conf, JSON.stringify(config,null,2)+'\n');
  console.log('Public key configured. Back up ~/.tauri/okfarium-updater.key and passphrase separately.');
}
