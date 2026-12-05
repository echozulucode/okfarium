import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const output = resolve(process.argv[2] ?? 'dist/help');
const docs = join(output, 'mcp-examples');
const source = resolve('examples/mcp-configs');
await mkdir(docs, { recursive: true });
const { version: desktopVersion } = JSON.parse(await readFile('desktop/src-tauri/tauri.conf.json', 'utf8'));
const native = JSON.parse(execFileSync('cargo', ['metadata', '--no-deps', '--format-version', '1',
  '--offline', '--locked', '--manifest-path', 'native/Cargo.toml'], { encoding: 'utf8' }));
const { version: cliVersion } = native.packages.find(p => p.name === 'okfarium-native');
const names = ['README.md', 'claude-code.example.txt',
  ...['claude-desktop', 'antigravity', 'opencode-v1', 'opencode-v2']
    .flatMap(client => ['windows', 'linux'].map(os => client + '.' + os + '.example.json'))];
for (const entry of await readdir(output, { withFileTypes: true })) {
  if (!(entry.name === 'mcp-examples' && entry.isDirectory()) &&
      !(entry.name === 'OKFarium-Getting-Started.pdf' && entry.isFile())) {
    throw Error('Unexpected entry in the generated help folder: ' + entry.name);
  }
}
for (const entry of await readdir(docs, { withFileTypes: true })) {
  if (!names.includes(entry.name) || !entry.isFile()) {
    throw Error('Unexpected entry in the generated MCP example folder: ' + entry.name);
  }
}
execFileSync('typst', ['compile', '--ignore-system-fonts', '--input', 'desktop-version=' + desktopVersion,
  '--input', 'cli-version=' + cliVersion, 'docs/quick-start.typ', join(output, 'OKFarium-Getting-Started.pdf')],
  { stdio: 'inherit' });
const examples = await readdir(source, { withFileTypes: true });
for (const name of names) {
  if (!examples.some(f => f.name === name && f.isFile())) throw Error('Missing MCP setup example: ' + name);
  const path = join(source, name);
  if (name.endsWith('.json')) JSON.parse(await readFile(path, 'utf8'));
  await copyFile(path, join(docs, name));
}
console.log('Built versioned PDF and MCP examples: ' + output);

