import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

if (!process.argv[2]) throw new Error('Usage: node scripts/test-installed-cli.mjs <installed CLI> [fixture path]');
const cli = resolve(process.argv[2]);
const bundle = resolve(process.argv[3] ?? 'examples/bench-notes');
const scratch = await mkdtemp(join(tmpdir(), 'okfarium-installer-smoke-'));
const env = { ...process.env, OKFARIUM_INDEX_HOME: join(scratch, 'index'), OKFARIUM_NO_INDEX: '0' };
const client = new Client({ name: 'OKFarium installer smoke', version: '1.0.0' });
try {
  const run = (...args) => execFileSync(cli, args, { env, encoding: 'utf8', timeout: 15000 });
  const version = run('--version').trim();
  assert.match(version, /^\d+\.\d+\.\d+/);
  assert.equal(JSON.parse(run('validate', bundle)).reviewStatus, 'pass');
  await client.connect(new StdioClientTransport({ command: cli, args: ['mcp', '--bundle', bundle], env, stderr: 'pipe' }));
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 15000 });
    assert.ok(!result.isError, JSON.stringify(result.content));
    return result;
  };
  const list = (await call('list_bundles')).structuredContent.bundles;
  assert.equal(list.length, 1);
  assert.equal(list[0].indexStatus, 'not-indexed');
  const id = list[0].id;
  const search = (await call('search', { bundle: id, query: 'one observation' })).structuredContent;
  assert.equal(search.results[0].path, 'concepts/cold-start.md');
  assert.equal(JSON.parse(run('search', bundle, 'one observation')).snapshot.generation, search.snapshot.generation);
  for (const query of ['cold sta', 'cold start']) {
    const indexed = JSON.parse(run('search', bundle, query));
    const assistant = (await call('search', {bundle:id, query})).structuredContent;
    assert.equal(indexed.results[0].path, 'concepts/cold-start.md', query);
    assert.deepEqual(assistant.results, indexed.results, query);
  }
  const graph = await call('graph', { bundle: id, format: 'json' });
  const uri = graph.content.find(x => x.type === 'resource_link')?.uri;
  assert.ok(uri);
  const payload = JSON.parse((await client.readResource({ uri })).contents[0].text);
  assert.equal(payload.pages.length, 3);
  assert.equal(payload.links.length, 4);
  assert.equal(payload.snapshot.generation, search.snapshot.generation);
  console.log('PASS: packaged CLI ' + version + ', shared index, and stdio MCP graph body.');
} finally {
  await client.close();
  await rm(scratch, { recursive: true, force: true });
}
