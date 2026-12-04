// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
'use strict';
const $=id=>document.getElementById(id), invoke=(command,input)=>window.__TAURI__.core.invoke(command,input);
const repos=new Map();
let repoId=null,request=0,readRequest=0,debounce=0,graphRequest=0,current=null, currentBody='', view='library';
let panels={bundles:true};
let graphRepoId=null, shownGraph=null;
const graphCache=new Map();

const cardKey=e=>JSON.stringify([e.repo_id,e.path]);
const labelType=path=>/(^|\/)index\.md$/i.test(path)?'Index':'Markdown';

function put(tag,value,host,cls){const el=document.createElement(tag);if(cls)el.className=cls;el.textContent=value;host.append(el);return el}
function status(value,error=false){$('state').textContent=value;$('state').classList.toggle('error',error)}
function show(which){if(which!==view&&which!=='reader')readRequest++;view=which;$('reader').hidden=which!=='reader';document.body.dataset.view=view;$('workspace').hidden=which!=='library';$('graphPane').hidden=which!=='graph';for(const key of ['library','graph'])$(key).setAttribute('aria-pressed',String(key===which));}
function applyPanels(){
 for(const [key,id] of [['bundles','showBundles']]){
  $('workspace').classList.toggle('no-'+key,!panels[key]);$(key==='reader'?'reader':'bundles').inert=!panels[key];$(id).setAttribute('aria-pressed',String(panels[key]));
 }
}
function nav(){
 const n=$('repos'),f=document.createDocumentFragment();
 function row(id,label,count,hint){
  const b=put('button','',f);
  const icon=put('span',id===null?'▦':'▱',b,'repo-icon');icon.setAttribute('aria-hidden','true');
  put('span',label,b,'repo-name');put('span',count.toLocaleString(),b,'repo-count');b.title=hint;
  b.setAttribute('aria-pressed',String(repoId===id));
  b.onclick=()=>{repoId=id;nav();find()};
  return b;
 }
 row(null,'All bundles',[...repos.values()].reduce((total,r)=>total+r.count,0),'Search all open bundles');
 for(const r of repos.values())row(r.id,r.name,r.count,r.root+(r.skipped?' · '+r.skipped+' skipped':''));
 n.replaceChildren(f);
 $('scope').textContent=repos.get(repoId)?.name||'All bundles';
 $('brandScope').textContent=repos.size?repos.size+(repos.size===1?' bundle':' bundles'):'Local library';
}
function empty(host,icon,title,description){const cell=put('div','',host,'empty-state');put('span',icon,cell,'empty-glyph').setAttribute('aria-hidden','true');put('h2',title,cell);put('p',description,cell);return cell}
async function find(){
 const id=++request,query=$('query').value;
 try{
  const entries=await invoke('search',{query,repoId});if(id!==request)return;
  $('resultsCount').textContent=entries.length===100?'First 100 results':entries.length+' results';
  const f=document.createDocumentFragment();
  if(!repos.size){const e=empty(f,'▤','No bundles yet','Add a local OKF bundle to browse and search its pages.');const b=put('button','Add your first bundle',e,'add');b.onclick=()=>$('add').click()}
  else if(!entries.length)empty(f,'⌕','No matching pages','Try another search or choose All bundles.');
  for(const e of entries){
   const b=put('button','',f,'card');b.dataset.key=cardKey(e);b.setAttribute('aria-pressed',String(current&&cardKey(current)===cardKey(e)||false));
   const display=put('div','',b,'card-window');put('span',labelType(e.path)==='Index'?'IDX':'MD',display,'card-icon').setAttribute('aria-hidden','true');
   put('span',textMd(e.snippet)||e.path,display,'card-snippet');
   const meta=put('div','',b,'card-body');put('span',e.title,meta,'card-title');
   put('span',e.repo+' / '+e.path+(e.line?':'+e.line:''),meta,'card-path');
   b.title=e.repo+' / '+e.path;b.onclick=()=>open(e);
  }
  $('results').replaceChildren(f);$('resultScroll').scrollTop=0;
 }catch(err){if(id===request)status(String(err),true)}
}
function readMode(source){$('source').hidden=!source;$('preview').hidden=source;
 $('sourceMode').setAttribute('aria-pressed',String(source));$('previewMode').setAttribute('aria-pressed',String(!source));
 if(source&&$('source').querySelector('.selected'))$('source').querySelector('.selected').scrollIntoView({block:'nearest'});
 else $('readerScroll').scrollTop=0;
}
const textMd=value=>value.replace(/!?\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/^[*+-]\s+/,'');
function source(body,e){
 const f=document.createDocumentFragment(),lines=body.split(/\r?\n/),before=Math.max(0,(e.line||1)-201),after=Math.min(lines.length,before+1200);
 if(before||after<lines.length)put('p','Showing source lines '+(before+1)+'–'+after+' of '+lines.length+'.',f);
 for(let i=before;i<after;i++){const n=put('div','',f,'source-line'+(i+1===e.line?' selected':''));
   put('mark',String(i+1),n);n.append(document.createTextNode(lines[i]));}
 $('source').replaceChildren(f);
}
async function open(e, options={}){
 const id=++readRequest;
 try{
  const [body,index]=await Promise.all([invoke('read_page',{repoId:e.repo_id,path:e.path}),catalogIndex(e.repo_id)]);
  if(id!==readRequest)return false;
  if(options.follow&&current)trail.push({entry:current,scroll:$('readerScroll').scrollTop,source:!$('source').hidden});
  if(!options.follow&&!options.restore&&view!=='reader'){trail.length=0;readerOrigin=view;}
  current=e;currentBody=body;
  $('readTitle').textContent=e.title;$('readPath').textContent=e.repo+' / '+e.path;
  for(const card of $('results').querySelectorAll('.card'))card.setAttribute('aria-pressed',String(card.dataset.key===cardKey(e)));
  renderArticle(currentBody,e,index);source(currentBody,e);
  show('reader');syncReaderControls();readMode(options.restore?.source||false);
  $('referenceRail').scrollTop=0;$('references').scrollTop=0;
  $('readTitle').focus({preventScroll:true});status('Ready');
  if(options.restore)$('readerScroll').scrollTop=options.restore.scroll;
  if(options.anchor)jumpHeading(options.anchor);
  return true;
 }catch(err){if(id===readRequest)status(String(err),true);return false}
}
$('add').onclick=async()=>{$('add').disabled=true;status('Choose an OKF bundle folder.');
 try{const r=await invoke('add_repo');if(r){
  readRequest++;repos.set(r.id,r);bundleIndexes.delete(r.id);graphCache.delete(r.id);
  if(shownGraph===r.id)shownGraph=null;repoId=r.id;
  trail.length=0;
  if(current?.repo_id===r.id){current=null;currentBody=''}
  show('library');syncReaderControls();nav();await find();
 }status('Ready')}catch(err){status(String(err),true)}finally{$('add').disabled=false}};
$('query').oninput=()=>{request++;clearTimeout(debounce);debounce=setTimeout(find,100)};
$('library').onclick=()=>show('library');$('graph').onclick=()=>{show('graph');void openGraphView()};
$('showBundles').onclick=()=>{panels.bundles=!panels.bundles;applyPanels()};
$('showReader').onclick=()=>{if(current)void open(current)};
$('backArticle').onclick=()=>void goBackArticle();
$('backToBrowse').onclick=()=>{
 show(readerOrigin);(readerOrigin==='graph'?$('graph'):$('results').querySelector('.card[aria-pressed=true]')||$('query')).focus();
};

$('previewMode').onclick=()=>readMode(false);$('sourceMode').onclick=()=>readMode(true);
$('density').oninput=e=>document.documentElement.style.setProperty('--cell',e.currentTarget.value+'px');
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();show('library');$('query').focus()}});
function syncGraphChoices(){
 const choice=$('graphRepo'), fragment=document.createDocumentFragment();
 if(!repos.size){fragment.append(new Option('No bundles open',''));choice.disabled=true}
 else {for(const r of repos.values())fragment.append(new Option(r.name,String(r.id)));choice.disabled=false}
 choice.replaceChildren(fragment);
 if(graphRepoId!==null)choice.value=String(graphRepoId);
}
function renderGraph(data,label,localId=null){
 const frame=document.createElement('iframe');frame.title='Full Graph';frame.sandbox='allow-scripts';frame.src='graph.html';
 frame.onload=()=>frame.contentWindow.postMessage({type:'okfarium-graph-projection',data,allowOpen:localId!==null},'*');$('graphHost').replaceChildren(frame);
 const warning=data.conformant===false?' · Best effort, not validated':'';
 $('graphInfo').textContent=label+' · '+data.name+warning;
 const digest=data.snapshot?.digest;
 $('graphInfo').title=digest?'Snapshot SHA-256: '+digest:'';
}
function graphMessage(title,description){shownGraph=null;const h=$('graphHost');h.replaceChildren();empty(h,'◇',title,description)}
async function openGraphView(){
 const next=repoId??graphRepoId??repos.keys().next().value??null;
 graphRepoId=next;syncGraphChoices();
 if(next===null){if(shownGraph!=='import'){graphMessage('No bundle open','Add a bundle to generate its graph automatically.');$('graphInfo').textContent='Graphs are built from the same snapshot as the library.'}return;}
 if(shownGraph===next)return;
 await showBundleGraph(next);
}
async function showBundleGraph(id){
 const token=++graphRequest;
 graphRepoId=id;$('graphRepo').value=String(id);
 $('graphInfo').textContent='Building graph…';$('graphInfo').title='';
 graphMessage('Building graph…','Reading relationships from the open bundle snapshot.');
 try{
  if(!graphCache.has(id)){
   const pending=invoke('build_bundle_graph',{repoId:id});
   graphCache.set(id,pending);
   pending.catch(()=>{if(graphCache.get(id)===pending)graphCache.delete(id)});
  }
  const data=await graphCache.get(id);
  if(token!==graphRequest)return;
  renderGraph(data,'Open bundle snapshot',id);shownGraph=id;
 }catch(err){
  if(token!==graphRequest)return;
  graphMessage('Could not build graph',String(err));$('graphInfo').textContent='Graph unavailable';
 }
}
$('graphRepo').onchange=e=>{if(e.target.value!=='')void showBundleGraph(Number(e.target.value))};
$('import').onclick=async()=>{
 $('import').disabled=true;
 const prior=graphRequest;
 try{const data=await invoke('load_graph');if(!data||prior!==graphRequest)return;
  graphRequest++;renderGraph(data,'Imported snapshot');shownGraph='import';
 }catch(err){$('graphInfo').textContent=String(err)}finally{$('import').disabled=false}
};
window.addEventListener('message',async event=>{
 const frame=$('graphHost').querySelector('iframe'), id=shownGraph;
 if(view!=='graph'||!frame||event.source!==frame.contentWindow||typeof id!=='number'||
    event.data?.type!=='okf-open-article'||typeof event.data.path!=='string')return;
 const path=event.data.path;
 try{
  const index=await catalogIndex(id), page=index.byPath.get(path);
  if(view==='graph'&&shownGraph===id&&frame===$('graphHost').querySelector('iframe')&&page)
   await open({repo_id:id,repo:repos.get(id).name,path,title:page.title});
 }catch(err){status(String(err),true)}
});
show('library');applyPanels();nav();syncReaderControls();
invoke('list_bundles').then(items=>{for(const r of items)if(!repos.has(r.id))repos.set(r.id,r);nav();return find()}).catch(err=>{status(String(err),true);return find()});
