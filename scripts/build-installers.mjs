import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';

const host = {
  win32: { triple: 'x86_64-pc-windows-msvc', config: 'windows', bundle: 'nsis', ext: '.exe' },
  linux: { triple: 'x86_64-unknown-linux-gnu', config: 'linux', bundle: 'deb', ext: '.deb' },
}[process.platform];
if (!host || process.arch !== 'x64') throw Error('Build the installer on native Windows x64 or Linux x86-64.');
const here = resolve('desktop/src-tauri');
const target = resolve('target/installer', host.triple);
const out = resolve('dist/installers');
const stage = join(here, 'binaries');
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^TAURI_.*(?:KEY|PASS|PASSWORD)/i.test(name))), CARGO_TARGET_DIR: target };
const offline = process.argv.includes('--offline') ? ['--offline'] : [];
const onlineWebview = process.argv.includes('--online-webview');
if (onlineWebview && process.platform !== 'win32') throw Error('--online-webview is Windows-only.');
// "Offline" above controls Cargo. Windows runtime provisioning is a separate choice.
const webviewConfig = onlineWebview ? ['--config', 'installer-windows-online.conf.json'] : [];
const run = (program, args, cwd = process.cwd(), runEnv = env) => {
  const result = spawnSync(program, args, { cwd, env: runEnv, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(program + ' exited with status ' + result.status);
};

run(process.execPath, ['scripts/build-help.mjs']);
run(process.execPath, ['scripts/build.mjs']);
const nativeEnv = { ...env };
if (process.platform === 'win32') {
  // Rust and the bundled SQLite C code use the static VC runtime for the console sidecar.
  const flags = env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ??
    (env.RUSTFLAGS ?? env.CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS ?? '').split(/\s+/).filter(Boolean);
  nativeEnv.CARGO_ENCODED_RUSTFLAGS = [...flags, '-Ctarget-feature=+crt-static'].join('\x1f');
}
run('cargo', ['build', '--release', '--locked', ...offline, '--target', host.triple, '--manifest-path', 'native/Cargo.toml'], process.cwd(), nativeEnv);
await mkdir(stage, { recursive: true });
const exe = process.platform === 'win32' ? '.exe' : '';
const release = join(target, host.triple, 'release');
const sidecar = join(release, 'okfarium' + exe);
await copyFile(sidecar, join(stage, 'okfarium-' + host.triple + exe));
const unique = new Map();
for (const manifest of ['native/Cargo.toml', 'desktop/src-tauri/Cargo.toml']) {
  const metadata = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked',
    ...offline, '--filter-platform', host.triple, '--manifest-path', manifest],
    { env, encoding: 'utf8', maxBuffer: 45 * 1024 * 1024 }));
  for (const pkg of metadata.packages) {
    const id = pkg.name + ' ' + pkg.version;
    if (!pkg.source || unique.has(id)) continue;
    const dir = dirname(pkg.manifest_path);
    const files = (await readdir(dir, { withFileTypes: true })).filter(f =>
      f.isFile() && /^(licen[cs]e|copying|notice)(?:[-_.].*)?$/i.test(f.name)).map(f => f.name);
    if (pkg.license_file && !files.includes(pkg.license_file)) files.push(pkg.license_file);
    const notices = await Promise.all(files.sort().map(async f => f + '\n' + await readFile(join(dir, f), 'utf8')));
    unique.set(id, id + ' (' + (pkg.license ?? 'see source') + ')\n\n' +
      (notices.join('\n\n') || 'No standalone notice file found; review the upstream package.'));
  }
}
await writeFile(join(stage, 'rust-dependency-notices.txt'), [...unique].sort().map(([, text]) => text).join('\n\n--------\n\n'));
// Local candidates are unsigned. The Tauri build and package use the same effective configuration.
const cli = process.env.OKFARIUM_TAURI_CLI;
run(cli ? process.execPath : 'cargo', [...(cli ? [resolve(cli)] : ['tauri']), 'build', '--ci', '--no-sign', '--target', host.triple, '--bundles', host.bundle,
  '--config', 'installer.conf.json', '--config', 'installer-' + host.config + '.conf.json',
  ...webviewConfig, '--', '--locked', ...offline], here);
const built = join(release, 'bundle', host.bundle);
const { productName, version } = JSON.parse(await readFile(join(here, 'tauri.conf.json'), 'utf8'));
const prefix = (productName + '_' + version + '_').toLowerCase();
const files = (await readdir(built)).filter(f => extname(f) === host.ext && f.toLowerCase().startsWith(prefix));
if (files.length !== 1) throw Error('Expected exactly one installer in ' + built);
await mkdir(out, { recursive: true });
const fileName = onlineWebview ? files[0].replace(/-setup\.exe$/i, '-online-setup.exe') : files[0];
if (onlineWebview && fileName === files[0]) throw Error('Unexpected NSIS filename; refusing to overwrite the offline installer.');
const output = join(out, fileName);
await copyFile(join(built, files[0]), output);
const hash = createHash('sha256');
for await (const data of createReadStream(output)) hash.update(data);
await writeFile(output + '.sha256', hash.digest('hex') + '  ' + fileName + '\n');
console.log(output);
