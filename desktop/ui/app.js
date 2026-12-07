// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
'use strict';
const $=id=>document.getElementById(id);
function invoke(command,input){return window.__TAURI__.core.invoke(command,input)}
const repos=new Map();
let repoId=null,request=0,readRequest=0,debounce=0,graphRequest=0,current=null, currentBody='', view='library';
let panels={bundles:true};
let refreshing=false,forgetting=false,unavailable=[];
let bundleMenuTarget=null,openingBundleMenu=false;
let stopBundleMenuListener;
let graphRepoId=null, shownGraph=null, savedGraph=null;
const graphCache=new Map();

const cardKey=e=>JSON.stringify([e.repo_id,e.path]);
const labelType=path=>/(^|\/)index\.md$/i.test(path)?'Index':'Markdown';

function put(tag,value,host,cls){const el=document.createElement(tag);if(cls)el.className=cls;el.textContent=value;host.append(el);return el}
function status(value='',error=false){const state=$('state');state.textContent=value;state.classList.toggle('error',error);state.parentElement.hidden=!value}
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
  if(id!==null)bindBundleMenu(b,{id});
  return b;
 }
 row(null,'All bundles',[...repos.values()].reduce((total,r)=>total+r.count,0),'Search all open bundles');
 for(const r of repos.values())row(r.id,r.name,r.count,r.root+(r.generation?" | Cached snapshot. Refresh to check disk.":"")+(r.skipped?' · '+r.skipped+' entries could not be included':''));
 let forget=$('forgetBundle');forget.hidden=repoId===null;forget.disabled=refreshing||forgetting;
 for(const path of unavailable){
  const item=put('div','',f,'unavailable-bundle');
  const parts=path.split(/[\\/]/).filter(Boolean);
  const text=put('span',parts.at(-1)||path,item,'repo-name');text.title=path;
  put('small','Folder unavailable',item);
  const button=put('button','Forget',item);
  button.setAttribute('aria-label','Forget unavailable bundle '+text.textContent);
  button.disabled=forgetting||refreshing;
  button.onclick=()=>void forgetBundle({path});
  bindBundleMenu(item,{path});
 }
 n.replaceChildren(f);
 $('scope').textContent=repos.get(repoId)?.name||'All bundles';
 $('refreshBundle').hidden=repoId===null;
 $('refreshBundle').disabled=refreshing||forgetting;
}
function empty(host,icon,title,description){const cell=put('div','',host,'empty-state');put('span',icon,cell,'empty-glyph').setAttribute('aria-hidden','true');put('h2',title,cell);put('p',description,cell);return cell}
async function find(){
 const id=++request,query=$('query').value;
 try{
  const entries=await invoke('search',{query,repoId});if(id!==request)return;
  $('resultsCount').textContent=entries.length===100?'First 100 results':entries.length+(entries.length===1?' result':' results');
  const f=document.createDocumentFragment();
  if(!repos.size){const e=empty(f,'▤','No bundles yet','Add a local OKF bundle to browse and search its pages.');const b=put('button','Add your first bundle',e,'add');b.onclick=()=>$('add').click()}
  else if(!entries.length)empty(f,'⌕','No matching pages','Try another search or choose All bundles.');
  for(const e of entries){
   const b=put('button','',f,'card');b.dataset.key=cardKey(e);b.setAttribute('aria-pressed',String(current&&cardKey(current)===cardKey(e)||false));
   const display=put('div','',b,'card-window');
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
  $('readTitle').focus({preventScroll:true});status();
  if(options.restore)$('readerScroll').scrollTop=options.restore.scroll;
  if(options.anchor)jumpHeading(options.anchor);
  return true;
 }catch(err){if(id===readRequest)status(String(err),true);return false}
}
$('add').onclick=async()=>{$('add').disabled=true;status('Choose an OKF bundle folder.');
 try{const r=await invoke('add_repo');if(r){
  readRequest++;repos.set(r.id,r);bundleIndexes.delete(r.id);graphCache.delete(r.id);
  graphRequest++;if(shownGraph===r.id)shownGraph=null;repoId=r.id;graphRepoId=r.id;
  trail.length=0;
  if(current?.repo_id===r.id){current=null;currentBody=''}
  unavailable=unavailable.filter(path=>path!==r.root);
  show('library');syncReaderControls();nav();status(r.skipped?'Some items could not be included.':'');await find();
 }else status()}catch(err){status(String(err),true)}finally{$('add').disabled=false}};
$('refreshBundle').onclick=async()=>{
 const id=repoId;if(id===null||refreshing||forgetting)return;
 refreshing=true;nav();status('Checking the source bundle for changes…');
 try{
  const r=await invoke('refresh_bundle',{repoId:id});
  readRequest++;request++;graphRequest++;repos.set(r.id,r);bundleIndexes.delete(r.id);graphCache.delete(r.id);
  if(shownGraph===r.id)shownGraph=null;
  if(current?.repo_id===r.id){current=null;currentBody='';trail.length=0;if(view==='reader')show('library')}
  syncReaderControls();nav();status(r.skipped?'Some items could not be included.':'Bundle refreshed.');
  if(view==='graph')await openGraphView();else await find();
 }catch(err){status('Refresh failed. Previous bundle view kept. '+String(err),true)}
 finally{refreshing=false;nav()}
};
function bindBundleMenu(row,target){
 row.addEventListener('contextmenu',event=>{
  event.preventDefault();
  void showBundleMenu(target,event.clientX,event.clientY);
 });
 const button=row.matches('button')?row:row.querySelector('button');
 button.addEventListener('keydown',event=>{
  if(event.key!=='ContextMenu'&&!(event.key==='F10'&&event.shiftKey))return;
  event.preventDefault();
  const bounds=row.getBoundingClientRect();
  void showBundleMenu(target,bounds.left+8,bounds.bottom);
 });
}
document.addEventListener('contextmenu',event=>{
 // Keep editing actions for text inputs, not browser controls on app items.
 const editable=event.target.closest?.('textarea, input:not([type]), input[type="text"], input[type="search"], [contenteditable="true"]');
 if(!editable)event.preventDefault();
});
async function showBundleMenu(target,x,y){
 if(openingBundleMenu||refreshing||forgetting)return;
 openingBundleMenu=true;
 try{
  stopBundleMenuListener??=await window.__TAURI__.event.listen('bundle-menu-remove',()=>{
   const chosen=bundleMenuTarget;
   bundleMenuTarget=null;
   if(chosen)void forgetBundle(chosen);
  });
  bundleMenuTarget=target;
  await invoke('show_bundle_menu',{x,y});
 }catch(err){
  bundleMenuTarget=null;
  status('Could not open the bundle menu. Use Forget instead. '+String(err),true);
 }finally{openingBundleMenu=false}
}
async function forgetBundle({id,path}){
 if(refreshing||forgetting||(path===undefined?!repos.has(id):!unavailable.includes(path)))return;
 forgetting=true;nav();
 try{
  if(path!==undefined){
   await invoke('forget_unavailable',{path});
   unavailable=unavailable.filter(p=>p!==path);
  }else{
   await invoke('forget_repo',{repoId:id});
   repos.delete(id);bundleIndexes.delete(id);graphCache.delete(id);
   request++;readRequest++;graphRequest++;
   if(graphRepoId===id)graphRepoId=null;
   if(shownGraph===id)shownGraph=null;
   if(current?.repo_id===id){current=null;currentBody='';trail.length=0;}
   if(repoId===id)repoId=null;
   show('library');syncReaderControls();await find();
  }
  status('Bundle removed from the library. Its files were not changed.');
 }catch(err){status(String(err),true)}finally{forgetting=false;nav()}
}
$('forgetBundle').onclick=()=>void forgetBundle({id:repoId});
$('query').oninput=()=>{show('library');request++;clearTimeout(debounce);debounce=setTimeout(find,100)};
$('library').onclick=()=>show('library');$('graph').onclick=()=>{show('graph');void openGraphView()};
$('showBundles').onclick=()=>{panels.bundles=!panels.bundles;savePreference(panelSetting,panels.bundles);applyPanels()};
$('showReader').onclick=()=>{if(current)void open(current)};
$('backArticle').onclick=()=>void goBackArticle();
$('backToBrowse').onclick=()=>{
 show(readerOrigin);(readerOrigin==='graph'?$('graph'):$('results').querySelector('.card[aria-pressed=true]')||$('query')).focus();
};

$('previewMode').onclick=()=>readMode(false);$('sourceMode').onclick=()=>readMode(true);
const panelSetting='okfarium.layout.bundles';
const densitySetting='okfarium.layout.card-size';
function preference(key){try{return localStorage.getItem(key)}catch{return null}}
function savePreference(key,value){try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,String(value))}catch{}}
function setCardSize(size){
 $('density').value=String(size);
 document.documentElement.style.setProperty('--cell',$('density').value+'px');
}
function setupStatus(info='',error=false){
 const out=$('setupStatus');out.textContent=info;out.hidden=!info;out.classList.toggle('setup-error',error);
}
async function showSetup(){
 const dialog=$('setupDialog');
 if(dialog.open)return;
 for(const id of ['openQuickStart','openMcpExamples'])$(id).disabled=true;
 for(const id of ['desktopVersion','toolsVersion','setupCacheMode','setupCachePath','setupCacheError'])$(id).textContent='';
 $('setupCacheError').hidden=true;$('setupAvailability').hidden=true;
 setupStatus('Loading setup information.');
 dialog.showModal();
 try{
  const info=await invoke('get_setup_info');
  if(!dialog.open)return;
  $('desktopVersion').textContent=info.desktopVersion;
  $('toolsVersion').textContent=info.toolsVersion;
  $('setupCacheMode').textContent=info.cacheMode;
  $('setupCachePath').textContent=info.cachePath??'';
  $('setupCacheError').textContent=info.cacheError??'';
  $('setupCacheError').hidden=!info.cacheError;
  $('openQuickStart').disabled=!info.quickStartAvailable;
  $('openMcpExamples').disabled=!info.examplesAvailable;
  $('setupAvailability').hidden=info.quickStartAvailable&&info.examplesAvailable;
  setupStatus();
 }catch(err){if(dialog.open)setupStatus(String(err),true)}
}
async function openSetupDocument(document, id){
 const button=$(id);
 button.disabled=true;
 try{await invoke('open_setup_document',{document});setupStatus('')}
 catch(err){setupStatus(String(err),true)}
 finally{button.disabled=false}
}
$('showSetup').onclick=()=>void showSetup();
$('setupDialog').addEventListener('close',()=>$('showSetup').focus());
$('openQuickStart').onclick=()=>void openSetupDocument('quickStart','openQuickStart');
$('openMcpExamples').onclick=()=>void openSetupDocument('mcpExamples','openMcpExamples');
$('resetLayout').onclick=()=>{
 panels.bundles=true;applyPanels();setCardSize(190);
 savePreference(panelSetting,null);savePreference(densitySetting,null);
 setupStatus('Default layout restored.');
};
$('density').oninput=e=>{setCardSize(e.currentTarget.value);savePreference(densitySetting,$('density').value)};
document.addEventListener('keydown',e=>{if(e.target.closest?.('#setupDialog'))return;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();show('library');$('query').focus()}});
function syncGraphChoices(){
 const choice=$('graphRepo'), fragment=document.createDocumentFragment();
 for(const r of repos.values())fragment.append(new Option(r.name,String(r.id)));
 if(savedGraph)fragment.append(new Option('Saved: '+savedGraph.name,'import'));
 if(!fragment.childNodes.length)fragment.append(new Option('No bundles open',''));
 choice.disabled=!repos.size&&!savedGraph;
 choice.replaceChildren(fragment);
 if(graphRepoId!==null)choice.value=String(graphRepoId);
}
function renderGraph(data,label,localId=null){
 const frame=document.createElement('iframe');frame.title='Full Graph';frame.sandbox='allow-scripts';frame.src='graph.html';
 frame.onload=()=>frame.contentWindow.postMessage({type:'okfarium-graph-projection',data,allowOpen:localId!==null},'*');$('graphHost').replaceChildren(frame);
 const warnings=[];
 if(data.capture?.status==='incomplete')warnings.push('Some bundle items were not included.');
 else if(data.conformant===false)warnings.push('Bundle checks did not pass.');
 if(data.omittedOccurrences>0)warnings.push('Some links were omitted.');
 $('graphInfo').textContent=[label,...warnings].filter(Boolean).join(' · ');
}
function graphMessage(title,description){shownGraph=null;const h=$('graphHost');h.replaceChildren();empty(h,'◇',title,description)}
async function openGraphView(){
 const next=graphRepoId??repoId??repos.keys().next().value??null;
 graphRepoId=next;syncGraphChoices();
 if(next===null){graphMessage('No bundle open','Add a bundle or open a saved graph.');$('graphInfo').textContent='';return;}
 if(next==='import'){if(shownGraph!=='import')showSavedGraph();return;}
 if(shownGraph===next)return;
 await showBundleGraph(next);
}
async function showBundleGraph(id){
 const token=++graphRequest;
 graphRepoId=id;$('graphRepo').value=String(id);
 $('graphInfo').textContent='';
 graphMessage('Building graph','Finding relationships between pages…');
 try{
  if(!graphCache.has(id)){
   const pending=invoke('build_bundle_graph',{repoId:id});
   graphCache.set(id,pending);
   pending.catch(()=>{if(graphCache.get(id)===pending)graphCache.delete(id)});
  }
  const data=await graphCache.get(id);
  if(token!==graphRequest)return;
  renderGraph(data,'',id);shownGraph=id;
 }catch(err){
  if(token!==graphRequest)return;
  graphMessage('Could not build graph',String(err));$('graphInfo').textContent='';
 }
}
function showSavedGraph(){
 graphRequest++;graphRepoId='import';syncGraphChoices();renderGraph(savedGraph,'Saved graph');shownGraph='import';
}
$('graphRepo').onchange=e=>{const value=e.target.value;if(value==='import')showSavedGraph();else if(value!=='')void showBundleGraph(Number(value));};
$('import').onclick=async()=>{
 $('import').disabled=true;
 const prior=graphRequest;
 try{const data=await invoke('load_graph');if(!data||prior!==graphRequest)return;
  savedGraph=data;showSavedGraph();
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
panels.bundles=preference(panelSetting)!=='false';
const savedDensity=Number(preference(densitySetting));
setCardSize(savedDensity>=145&&savedDensity<=280?savedDensity:190);
show('library');applyPanels();nav();syncReaderControls();
$('add').disabled=true;
invoke('restore_saved_bundles').then(async report=>{
 unavailable=report.unavailable;
 for(const r of await invoke('list_bundles'))if(!repos.has(r.id))repos.set(r.id,r);
 nav();if(report.warning)status(report.warning,true);return find();
}).catch(err=>{status(String(err),true);return find()}).finally(()=>{$('add').disabled=false});
