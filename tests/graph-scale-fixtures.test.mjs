import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {basename, dirname, join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createFixture} from '../scripts/graph-scale-fixtures.mjs';

test('threshold fixture declares an independent line-level truth manifest', async()=>{
  const tmp=await mkdtemp(join(resolve(tmpdir()),'okfarium-scale-fixture-test-'));
  try{
    if(process.env.OKFARIUM_TEST_DENSE_GRAPH==='1'){
      const {manifest:large}=await createFixture(tmp,'dense-10x');
      assert.equal(large.files,6600);
      assert.equal(large.concepts,6000);
      assert.equal(large.occurrences,65000);
      assert.equal(large.distinctEdges,60000);
      assert.ok(large.markdownBytes>=120*1024*1024);
      console.log('Dense fixture: '+large.markdownBytes+' Markdown bytes; source SHA-256 '+large.contentSha256);
    }
    const one=await createFixture(tmp,'links-6501');
    const {manifest:m}=one;
    assert.equal(m.files,501);
    assert.equal(m.concepts,500);
    assert.equal(m.occurrences,6501);
    assert.equal(m.distinctEdges,6501);
    for(const [src,dst,kind,line] of m.facts.slice(0,15)){
      assert.equal(kind,'reference');
      const content=await readFile(join(one.root,src),'utf8');
      assert.equal(content.split('\n')[line-1],'[Related](/'+dst+')');
    }
    assert.deepEqual(JSON.parse(await readFile(join(tmp,'links-6501.truth.json'),'utf8')),m);
    await assert.rejects(createFixture(tmp,'links-6501'),{code:'EEXIST'});
  } finally {
    assert.equal(dirname(resolve(tmp)),resolve(tmpdir()));
    assert.ok(/^okfarium-scale-fixture-test-[A-Za-z0-9]+$/.test(basename(tmp)));
    await rm(tmp,{recursive:true,force:true,maxRetries:5});
  }
});
