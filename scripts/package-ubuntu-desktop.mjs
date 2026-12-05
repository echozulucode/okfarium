import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

const runtime = process.argv[2] ?? process.env.OKFARIUM_CONTAINER_RUNTIME ?? 'docker';
if (!['docker', 'podman'].includes(runtime)) throw Error('Choose docker or podman.');
const root = await realpath('.');
const scratchRoot = resolve('.tmp');
await mkdir(scratchRoot, { recursive: true });
const scratch = await mkdtemp(join(scratchRoot, 'deb-installer-context-'));
const out = resolve('dist/installers');
await mkdir(out, { recursive: true });
const recipe = 'container/Dockerfile.desktop-linux';
const run = (exe, args, capture = false) => execFileSync(exe, args, { cwd: root, encoding: 'utf8',
  stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
let container;
try {
  // Read the working copy (including non-ignored new source files), never the whole repo.
  const paths = run('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
    'package.json', 'package-lock.json', 'LICENSE', 'NOTICE', 'docs/source-provenance.md',
    'native/Cargo.toml', 'native/Cargo.lock', 'native/src/',
    'desktop/src-tauri/Cargo.toml', 'desktop/src-tauri/Cargo.lock', 'desktop/src-tauri/build.rs',
    'desktop/src-tauri/*.json', 'desktop/src-tauri/src/', 'desktop/src-tauri/icons/',
    'desktop/src-tauri/capabilities/', 'desktop/ui/', 'scripts/build-installers.mjs',
    'scripts/build.mjs', 'scripts/build-help.mjs', 'docs/quick-start.typ', 'examples/mcp-configs/', 'src/', recipe, recipe + '.dockerignore'], true).split('\0').filter(Boolean);
  for (const file of new Set(paths)) {
    const src = resolve(root, file), dest = resolve(scratch, file);
    if (!src.startsWith(root + sep) || !dest.startsWith(scratch + sep)) throw Error('Unexpected build input');
    await mkdir(dirname(dest), { recursive: true });
    const physical = await realpath(src);
    if (!physical.startsWith(root + sep) || physical !== src) throw Error('Indirect build input: ' + file);
    await copyFile(src, dest);
  }
  const common = ['-f', join(scratch, recipe), '--target', 'artifacts'];
  if (runtime === 'docker') {
    run(runtime, ['buildx', 'build', ...common, '--output', 'type=local,dest=' + out, scratch]);
  } else {
    const tag = 'localhost/okfarium-deb-artifacts:local';
    run(runtime, ['build', '--ignorefile', join(scratch, recipe + '.dockerignore'), ...common, '-t', tag, scratch]);
    container = run(runtime, ['create', '--entrypoint', '/unused', tag], true).trim();
    if (!/^[a-f0-9]{12,64}$/.test(container)) throw Error('Invalid export container ID');
    run(runtime, ['cp', container + ':/.', out]);
  }
  console.log(out);
} finally {
  try {
    if (container && /^[a-f0-9]{12,64}$/.test(container)) run(runtime, ['rm', container]);
  } finally {
    if (dirname(scratch) === scratchRoot) await rm(scratch, { recursive: true, force: true });
  }
}
