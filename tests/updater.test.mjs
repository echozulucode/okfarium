import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const source = await readFile(new URL('../desktop/ui/updater.js', import.meta.url),'utf8');
const tick = () => new Promise(resolve=>setImmediate(resolve));
async function harness({reason='',offer=null,checkError=false,installResult=false,installError=false}={}){
  const nodes=new Map(), calls=[], later=[];
  let progress;
  const context={
    document:{getElementById:id=>{if(!nodes.has(id))nodes.set(id,{hidden:true,disabled:true,textContent:''});return nodes.get(id);}},
    window:{__TAURI__:{core:{invoke:async cmd=>{
      calls.push(cmd);
      if(cmd==='update_availability')return reason;
      if(cmd==='check_for_updates'){if(checkError)throw Error('offline');return offer;}
      if(cmd==='install_update'){if(installError)throw Error('signature failure');return installResult;}
    }},event:{listen:async(name,cb)=>{progress=cb;}}}},
    setTimeout:fn=>later.push(fn),
  };
  vm.runInNewContext(source,context);await tick();
  return {nodes,calls,later,progress};
}
test('disabled/non-Windows never checks or downloads',async()=>{
 const h=await harness({reason:'Use package manager'});
 assert.deepEqual(h.calls,['update_availability']);assert.equal(h.later.length,0);
 assert.equal(h.nodes.get('checkUpdates').disabled,true);
 assert.equal(h.nodes.get('updateStatus').textContent,'Use package manager');
});
test('startup checks only; offer lights badge; notes stay plain text; cancel restores offer', async()=>{
 const h=await harness({offer:{version:'0.1.10',notes:'<script>unsafe</script>'}});
 assert.equal(h.later.length,1);
 h.later[0]();await tick();
 assert.deepEqual(h.calls,['update_availability','check_for_updates']);
 assert.equal(h.nodes.get('updateBadge').hidden,false);
 assert.equal(h.nodes.get('updateNotes').textContent,'<script>unsafe</script>');
 await h.nodes.get('installUpdate').onclick();
 assert.equal(h.calls.at(-1),'install_update');assert.equal(h.nodes.get('installUpdate').hidden,false);
});
test('manual check handles no update and offline; failure never installs',async()=>{
 for(const checkError of [false,true]){
  const h=await harness({checkError}); await h.nodes.get('checkUpdates').onclick();await tick();
  assert.equal(h.nodes.get('updateBadge').hidden,true);
  assert.equal(h.nodes.get('checkUpdates').disabled,false);
  assert.match(h.nodes.get('updateStatus').textContent,checkError?/offline/:/up to date/);
  assert.ok(!h.calls.includes('install_update'));
 }
});
test('failed signature/download returns user to retry without stale offer',async()=>{
 const h=await harness({offer:{version:'0.1.10'},installError:true});
 h.later[0]();await tick();
 await h.nodes.get('installUpdate').onclick();
 assert.equal(h.nodes.get('installUpdate').hidden,true);
 assert.equal(h.nodes.get('checkUpdates').disabled,false);
 assert.match(h.nodes.get('updateStatus').textContent,/signature failure/);
});
test('production configuration enforces version-bound signature and stable official feed',async()=>{
 const conf=JSON.parse(await readFile(new URL('../desktop/src-tauri/tauri.conf.json',import.meta.url),'utf8'));
 assert.deepEqual(conf.plugins.updater.endpoints,['https://github.com/echozulucode/okfarium/releases/latest/download/latest.json']);
 assert.equal(conf.plugins.updater.requireSignedVersion,true);
 assert.notEqual(conf.plugins.updater.allowDowngrades,true);
 assert.notEqual(conf.plugins.updater.dangerousInsecureTransportProtocol,true);
 assert.equal(conf.identifier,'com.echozed.okfarium');
});
