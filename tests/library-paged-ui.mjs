// Browser UI test with a deterministic, synthetic native paging contract.
// This exercises the actual app scripts and DOM, not Rust/Tauri integration.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const edge=process.env.OKFARIUM_TEST_BROWSER||'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const browser=await chromium.launch({executablePath:edge,headless:true,args:['--disable-background-networking','--no-first-run']});
try{
 const context=await browser.newContext({viewport:{width:1120,height:760},offline:true});
 const page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.addInitScript(()=>{
  // Return insertion order opposite to UI display order.
  const bundles=[
   {id:9,name:'Zoo 10',root:'C:/synthetic/zoo',count:430,generation:'z1',categories:{a:'Alpha section',b:'Beta section'},skipped:0,omissions:[]},
   {id:2,name:'Alpha 2',root:'C:/synthetic/alpha',count:430,generation:'a1',categories:{a:'Alpha section',b:'Beta section'},skipped:0,omissions:[]}
  ];
  const documents=bundles.flatMap(repo=>Array.from({length:repo.count},(_,n)=>{
   const folder=n<2?'':n<12?'a/':n<25?'a/deep/':n<215?'a/deep/third-level/':'b/';
   const path=folder+'page-'+String(n).padStart(4,'0')+'.md';
   return {repo_id:repo.id,repo:repo.name,path,title:'Concept '+String(n).padStart(4,'0'),snippet:'Common result '+n,tags:['test'],matched:true,line:3};
  }));
  const calls=[];window.__libraryMockCalls=calls;
  window.__delayNextPage=false;window.__rejectNextPage=false;
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function invoke(cmd,args={}){
   calls.push([cmd,args]);
   switch(cmd){
    case 'saved_bundle_paths':return bundles.map(r=>r.root);
    case 'restore_saved_bundles':return {unavailable:[],reasons:{}};
    case 'list_bundles':return bundles;
    case 'update_availability':return 'Disabled for fixture.';
    case 'check_bundle_refresh':return {state:'metadata_unchanged',repo:null,note:null};
    case 'cancel_bundle_refresh':return null;
    case 'search_library_page':{
     const {query,repoId,grouped,cursor,limit}=args;
     assertFixture(limit>=1&&limit<=100);
     if(cursor&&window.__delayNextPage){window.__delayNextPage=false;await delay(450)}
     if(cursor&&window.__rejectNextPage){window.__rejectNextPage=false;throw 'Search cursor is stale.'}
     const q=query.toLowerCase();
     let rows=documents.filter(e=>(repoId===null||repoId===e.repo_id)&&(!q||e.title.toLowerCase().includes(q)||e.snippet.toLowerCase().includes(q)));
     const folder=e=>e.path.split('/').slice(0,-1);
     const folderLabel=(segment)=>({a:'Alpha section',b:'Beta section',deep:'Authored deep heading','third-level':'Third level'})[segment]||segment;
     const comparePaths=(a,b)=>{
      const aa=folder(a),bb=folder(b);
      for(let i=0;i<Math.min(aa.length,bb.length);i++){const c=folderLabel(aa[i]).localeCompare(folderLabel(bb[i]));if(c)return c}
      return aa.length-bb.length;
     };
     rows.sort((a,b)=>(grouped?((repoId===null?a.repo.localeCompare(b.repo):0)||comparePaths(a,b)):0)||a.title.localeCompare(b.title)||a.repo.localeCompare(b.repo));
     const start=cursor?Number(cursor):0,slice=rows.slice(start,start+limit),groups=new Map();
     const chain=e=>{
      const r=bundles.find(r=>r.id===e.repo_id);let parent=null,depth=0,path='';
      const add=(key,label,category_key)=>{
       if(!groups.has(key))groups.set(key,{key,label,count:rows.filter(x=>x.repo_id===r.id&&(category_key===null||x.path.startsWith(category_key+'/'))).length,repo_id:r.id,category_key,parent_key:parent,depth});
       parent=key;depth++;
      };
      if(repoId===null)add('bundle:'+r.id,r.name,null);
      for(const segment of folder(e)){path+=(path?'/':'')+segment;add('folder:'+r.id+':'+path,folderLabel(segment),path)}
      return parent;
     };
     const entries=slice.map(e=>({...e,group_key:grouped?chain(e):null}));
     return {entries,total:rows.length,nextCursor:start+slice.length<rows.length?String(start+slice.length):null,groups:[...groups.values()]};
    }
    case 'read_page':return '---\ntype: concept\n---\n# Concept\n\nSynthetic article body.';
    case 'bundle_pages':return documents.filter(e=>e.repo_id===args.repoId).map(e=>({path:e.path,title:e.title,id:null}));
    // The refresh implementation can check startup state separately; this test's
    // fixture data is immutable and has no sources on disk.
    default:if(cmd.includes('refresh')||cmd.includes('startup')||cmd.includes('freshness'))return {results:[],changed:0,unchanged:0,failed:0,unavailable:0};
     throw new Error('Unexpected fixture command: '+cmd);
   }
  }
  const assertFixture=condition=>{if(!condition)throw new Error('Invalid page size')};
  window.__TAURI__={core:{invoke},event:{listen:async()=>()=>{}}};
 });
 await page.goto(pathToFileURL(resolve('desktop/ui/index.html')).href);
 await page.getByText('75 of 860 results',{exact:true}).waitFor();
 let sidebar=await page.locator('#repos button .repo-name').allTextContents();
 assert.deepEqual(sidebar,['All bundles','Alpha 2','Zoo 10']);
 const titleButton=title=>page.locator('.library-group-toggle').filter({has:page.locator('.library-group-label',{hasText:new RegExp('^'+title+'$')})});
 const header=titleButton('Alpha 2'),alpha=titleButton('Alpha section'),deep=titleButton('Authored deep heading'),third=titleButton('Third level');
 await header.waitFor();await alpha.waitFor();await deep.waitFor();await third.waitFor();
 assert.equal(await page.locator('.library-group-count').count(),0);
 const chrome=await header.evaluate(el=>{const css=getComputedStyle(el);return [css.backgroundColor,css.borderLeftWidth]});
 assert.deepEqual(chrome,['rgba(0, 0, 0, 0)','0px']);
 async function depthAndOffset(button){
  return button.evaluate(el=>{const row=el.closest('.library-row');return [Number(row.dataset.depth),parseFloat(getComputedStyle(row).getPropertyValue('--library-indent'))]});
 }
 assert.deepEqual(await depthAndOffset(header),[0,0]);
 assert.deepEqual(await depthAndOffset(alpha),[1,18]);
 assert.deepEqual(await depthAndOffset(deep),[2,36]);
 assert.deepEqual(await depthAndOffset(third),[3,54]);
 const nested=page.locator('#results .card').filter({hasText:'Concept 0025'}).first();
 const nestedDepth=await nested.evaluate(el=>{const row=el.closest('.library-row');return [Number(row.dataset.depth),parseFloat(getComputedStyle(row).getPropertyValue('--library-indent'))]});
 assert.deepEqual(nestedDepth,[4,72]);
 assert.deepEqual(await page.locator('#results .card').filter({hasText:'Concept 0000'}).first().evaluate(el=>[Number(el.closest('.library-row').dataset.depth),parseFloat(getComputedStyle(el.closest('.library-row')).getPropertyValue('--library-indent'))]),[1,18]);
 // Collapsing an intermediate ancestor must hide all descendants, not root cards.
 await alpha.click();assert.equal(await alpha.getAttribute('aria-expanded'),'false');
 await page.waitForFunction(()=>!librarySearch.collapseLoading&&!librarySearch.loading);
 assert.equal(await page.locator('.library-group-label').filter({hasText:'Authored deep heading'}).count(),0);
 assert.ok(await page.evaluate(()=>!librarySearch.rows.some(r=>r.group?.label==='Authored deep heading'||r.items.some(e=>e.path.startsWith('a/deep/')&&e.repo_id===2))));
 assert.equal(await page.locator('#results .card').filter({hasText:'Concept 0025'}).count(),0);
 assert.ok(await page.locator('#results .card').filter({hasText:'Concept 0000'}).count());
 await alpha.click();await page.evaluate(()=>{const row=librarySearch.rows.find(r=>r.group?.label==='Third level');document.getElementById('resultScroll').scrollTop=row.y});await third.waitFor();
 await page.evaluate(()=>{document.getElementById('resultScroll').scrollTop=0});await header.waitFor();await header.click();assert.equal(await header.getAttribute('aria-expanded'),'false');
 await page.waitForFunction(()=>!librarySearch.collapseLoading&&!librarySearch.loading);
 const alphaCards=()=>page.evaluate(()=>[...document.querySelectorAll('#results .card')].filter(el=>JSON.parse(el.dataset.key)[0]==='C:/synthetic/alpha').length);
 assert.equal(await alphaCards(),0);
 await header.click();await alpha.waitFor();
 // Width changes retain level-relative indentation and recompute row columns.
 await page.setViewportSize({width:820,height:650});
 await page.waitForFunction(()=>document.getElementById('results').clientWidth===libraryWidth);
 const resized=await depthAndOffset(alpha);assert.equal(resized[0],1);assert.ok(resized[1]>0);
 await page.setViewportSize({width:1120,height:760});
 await page.waitForFunction(()=>document.getElementById('results').clientWidth===libraryWidth);
 async function stats(){return page.evaluate(()=>({loaded:librarySearch.entries.length,unique:librarySearch.seen.size,dom:document.querySelectorAll('#results .card').length,total:librarySearch.total,more:!!librarySearch.cursor}))}
 async function next(){
  const prior=(await stats()).loaded;
  await page.evaluate(()=>{const s=document.getElementById('resultScroll');s.scrollTop=s.scrollHeight;if(librarySearch.pauseAuto){document.getElementById('loadMoreResults').click()}});
  await page.waitForFunction(n=>librarySearch.entries.length>n&&!librarySearch.loading,prior);
 }
 for(let i=0;i<20&&(await stats()).more;i++){await next();const s=await stats();assert.equal(s.unique,s.loaded);assert.ok(s.dom<=300,JSON.stringify(s))}
 assert.deepEqual(await stats().then(({loaded,unique,total,more})=>({loaded,unique,total,more})),{loaded:860,unique:860,total:860,more:false});
 const visible=page.locator('#results .card').last();
 const key=await visible.getAttribute('data-key');
 await visible.click();await page.locator('#preview').waitFor();
 await page.locator('#backToBrowse').click();
 await page.waitForFunction(k=>document.activeElement?.dataset.key===k,key);
 // A selected bundle omits its root header; folder levels start at zero.
 await page.locator('#repos button').filter({hasText:'Alpha 2'}).click();
 await titleButton('Alpha section').waitFor();
 assert.equal(await titleButton('Alpha 2').count(),0);
 assert.deepEqual(await depthAndOffset(titleButton('Alpha section')),[0,0]);
 assert.deepEqual(await depthAndOffset(titleButton('Third level')),[2,36]);
 const rootCard=page.locator('#results .card').filter({hasText:'Concept 0000'}).first();
 assert.equal(await rootCard.evaluate(el=>el.closest('.library-row').dataset.depth),'0');
 const groupedButton=page.getByRole('button',{name:'Grouped results',exact:true});
 const autoButton=page.getByRole('button',{name:'Automatic grouping'});
 const flatButton=page.getByRole('button',{name:'Flat results',exact:true});
 assert.equal(await groupedButton.getAttribute('aria-pressed'),'true','fresh profile defaults to grouping');
 await page.locator('#query').fill('Common');
 await page.waitForFunction(()=>librarySearch.query==='Common'&&librarySearch.entries.length===75&&!librarySearch.loading);
 assert.ok(await page.locator('.library-group-heading').count()>0);
 const controls=await page.locator('.library-tools').evaluate(el=>[...el.querySelectorAll('button:not([hidden])')].map(b=>{const r=b.getBoundingClientRect();return [r.left,r.right,r.top]}));
 assert.ok(controls.every(([left,,top],i)=>i===0||(left-controls[i-1][1]<=12&&Math.abs(top-controls[i-1][2])<=4)),JSON.stringify(controls));
 await autoButton.click();await page.waitForFunction(()=>!librarySearch.grouped&&!librarySearch.loading);
 assert.equal(await page.locator('.library-group-heading').count(),0);
 await flatButton.click();await page.waitForFunction(()=>!librarySearch.grouped&&!librarySearch.loading);
 assert.equal(await flatButton.getAttribute('aria-pressed'),'true');
 assert.equal(await page.evaluate(()=>localStorage.getItem('okfarium.layout.group-results')),'flat');
 await groupedButton.click();await page.waitForFunction(()=>librarySearch.grouped&&!librarySearch.loading);
 assert.ok(await page.locator('.library-group-heading').count()>0);
 await flatButton.click();await page.waitForFunction(()=>!librarySearch.grouped&&!librarySearch.loading);
 // Keyboard can cross a virtual row boundary without requiring a mouse.
 const initial=page.locator('#results .card').first();await initial.focus();
 await page.keyboard.press('ArrowRight');assert.notEqual(await initial.getAttribute('data-key'),await page.evaluate(()=>document.activeElement.dataset.key));
 // Check explicit stale continuation recovery and delayed result rejection.
 await page.evaluate(()=>{window.__rejectNextPage=true;const scroll=document.getElementById('resultScroll');scroll.scrollTop=scroll.scrollHeight});
 await page.getByRole('button',{name:'Restart search'}).waitFor();
 await page.getByRole('button',{name:'Restart search'}).click();
 await page.waitForFunction(()=>librarySearch.entries.length===75&&!librarySearch.error);
 await page.evaluate(()=>{window.__delayNextPage=true;const sc=document.getElementById('resultScroll');sc.scrollTop=sc.scrollHeight});
 await page.waitForFunction(()=>librarySearch.loading);
 await page.locator('#query').fill('Concept 0429');
 await page.getByText('1 result',{exact:true}).waitFor();
 await page.waitForTimeout(600);
 assert.equal((await stats()).loaded,1);
 assert.equal(await page.locator('#results .card-title').textContent(),'Concept 0429');
 await page.reload();await page.getByText('75 of 860 results',{exact:true}).waitFor();
 assert.equal(await flatButton.getAttribute('aria-pressed'),'true','explicit mode survives reload');
 assert.equal(await page.locator('.library-group-row').count(),0);
 assert.ok(errors.length===0,errors.join('\n'));
 console.log('Hierarchical/paged Library UI: alphabetical sidebar, plain nested headers, indentation, ancestor collapse, resize, exact 860 items, bounded DOM, reader return, flat search, keyboard and stale cancellation passed.');
}finally{await browser.close()}
