// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
'use strict';
const $=id=>document.getElementById(id);
function invoke(command,input){return window.__TAURI__.core.invoke(command,input)}
const repos=new Map(),restoreReasons=new Map();
let repoId=null,request=0,readRequest=0,debounce=0,graphRequest=0,current=null, currentBody='', view='library';
let panels={bundles:true};
let refreshing=false,forgetting=false,unavailable=[],pendingRoots=[],restoring=true;
let bundleMenuTarget=null,openingBundleMenu=false;
let stopBundleMenuListener;
let graphRepoId=null, shownGraph=null, savedGraph=null;
const graphCache=new Map();
let tiledSession=null;
const graphIPC=new Set(['tiles','find','neighbors','evidence','mapGroups','mapPages','refresh']);

const cardKey=e=>JSON.stringify([repos.get(e.repo_id)?.root??e.repo_id,e.path]);
const labelType=path=>/(^|\/)index\.md$/i.test(path)?'Index':'Markdown';

function put(tag,value,host,cls){const el=document.createElement(tag);if(cls)el.className=cls;el.textContent=value;host.append(el);return el}
function status(value='',error=false){const state=$('state');state.textContent=value;state.classList.toggle('error',error);state.parentElement.hidden=!value}
function show(which){if(which!==view&&which!=='reader')readRequest++;view=which;$('reader').hidden=which!=='reader';document.body.dataset.view=view;$('workspace').hidden=which!=='library';$('graphPane').hidden=which!=='graph';for(const key of ['library','graph'])$(key).setAttribute('aria-pressed',String(key===which));}
function applyPanels(){
 for(const [key,id] of [['bundles','showBundles']]){
  $('workspace').classList.toggle('no-'+key,!panels[key]);$(key==='reader'?'reader':'bundles').inert=!panels[key];$(id).setAttribute('aria-pressed',String(panels[key]));
 }
}
const naturalNames=new Intl.Collator('en',{numeric:true,sensitivity:'base'});
const exactCompare=(a,b)=>a<b?-1:a>b?1:0;
const folderLabel=path=>path.split(/[\\/]/).filter(Boolean).at(-1)||path;
function compareBundleRows(a,b){return naturalNames.compare(a.name,b.name)||exactCompare(a.path.normalize('NFC').toLowerCase(),b.path.normalize('NFC').toLowerCase())||exactCompare(a.path,b.path)||(a.repo?.id??-1)-(b.repo?.id??-1)}
function nav(){
 const n=$('repos'),f=document.createDocumentFragment();
 const navScroll=n.scrollTop,navKey=n.contains(document.activeElement)?document.activeElement.dataset.navKey:null;
 function row(id,label,count,hint){
  const b=put('button','',f);
  b.dataset.navKey='repo:'+String(id);
  const icon=put('span',id===null?'▦':'▸',b,'repo-icon');icon.setAttribute('aria-hidden','true');
  put('span',label,b,'repo-name');put('span',count.toLocaleString(),b,'repo-count');b.title=hint;
  b.setAttribute('aria-pressed',String(repoId===id));
  b.onclick=()=>{repoId=id;nav();find()};
  if(id!==null)bindBundleMenu(b,{id});
  return b;
 }
 row(null,'All bundles',[...repos.values()].reduce((total,r)=>total+r.count,0),'Search all open bundles');
 const filter=$('bundleFilter').value.toLowerCase();
 const rows=[...repos.values()].map(repo=>({kind:'open',repo,name:repo.name,path:repo.root}));
 rows.push(...pendingRoots.map(path=>({kind:'pending',path,name:folderLabel(path)})));
 rows.push(...unavailable.map(path=>({kind:'unavailable',path,name:folderLabel(path)})));
 const openedPaths=new Set(rows.filter(r=>r.kind==='open').map(r=>r.path));
 const pendingPaths=new Set(pendingRoots);
 for(const item of rows.sort(compareBundleRows)){
  if(item.kind!=='open'&&(openedPaths.has(item.path)||(item.kind==='unavailable'&&pendingPaths.has(item.path))))continue;
  if(filter&&!item.name.toLowerCase().includes(filter)&&!item.path.toLowerCase().includes(filter))continue;
  if(item.kind==='open'){
   const r=item.repo;
   row(r.id,r.name,r.count,r.root+' | '+freshnessLabel(r.root,r.generation)+(r.skipped?' · '+r.skipped+' entries could not be included':''));
   const freshness=bundleFreshness.get(r.root);
   if(freshness?.key==='failed')put('small',freshness.label,f,'bundle-notice refresh-check-error');
   if(r.notice)put('small',r.notice,f,'bundle-notice');
   if(r.skipped){
    const details=put('details','',f,'bundle-notice');
    put('summary','Incomplete capture · '+r.skipped+' omitted',details);
    for(const omission of r.omissions)put('div',omission.path+' · '+omission.reason,details);
   }
  }else{
   const block=put('div','',f,'unavailable-bundle');
   const text=put('span',item.name,block,'repo-name');text.title=item.path;
   if(item.kind==='pending')put('small','Opening saved bundle.',block);
   else{
    put('small',restoreReasons.get(item.path)||'Folder unavailable',block);
    const button=put('button','Forget',block);
    button.dataset.navKey='unavailable:'+item.path;
    const freshness=bundleFreshness.get(item.path);if(freshness?.note)block.title=freshness.note;
    button.setAttribute('aria-label','Forget unavailable bundle '+text.textContent);
    button.disabled=restoring||forgetting||refreshing;
    button.onclick=()=>void forgetBundle({path:item.path});
    bindBundleMenu(block,{path:item.path});
   }
  }
 }
 n.replaceChildren(f);
 n.scrollTop=navScroll;if(navKey)[...n.querySelectorAll('[data-nav-key]')].find(el=>el.dataset.navKey===navKey)?.focus({preventScroll:true});
 document.querySelector('#bundles .panel-note').hidden=!!(repos.size||unavailable.length||pendingRoots.length);
 $('scope').textContent=repos.get(repoId)?.name||'All bundles';
 $('refreshBundle').hidden=repoId===null;
 syncRefreshControls();
}
function empty(host,icon,title,description){const cell=put('div','',host,'empty-state');put('span',icon,cell,'empty-glyph').setAttribute('aria-hidden','true');put('h2',title,cell);put('p',description,cell);return cell}
const cardSentences=globalThis.Intl?.Segmenter?new Intl.Segmenter(undefined,{granularity:'sentence'}):null;
function cardPreview(value, query){
 const clean=textMd(value).replace(/(\*\*|__|~~|[*_\x60])(\S(?:.*?\S)?)\1/g,'$2').replace(/^\s*>\s*/,'').trim();
 if(!query||!clean||!cardSentences)return clean;
 const terms=query.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
 if(!terms.length)return clean;
 let best='',score=0;
 for(const {segment} of cardSentences.segment(clean)){
  const lower=segment.toLowerCase();
  const weight=terms.filter(term=>lower.includes(term)).length+(lower.includes(query.toLowerCase())?terms.length+1:0);
  if(weight>score){best=segment.trim();score=weight}
 }
 return best||clean;
}
function markCardText(node, text, query){
 const terms=[...new Set((query.match(/[\p{L}\p{N}]+/gu)||[]).slice(0,12))].sort((a,b)=>b.length-a.length);
 if(!terms.length){node.textContent=text;return}
 let last=0;
 for(const match of text.matchAll(new RegExp(terms.join('|'),'giu'))){
  node.append(document.createTextNode(text.slice(last,match.index)));
  put('mark',match[0],node);
  last=match.index+match[0].length;
 }
 node.append(document.createTextNode(text.slice(last)));
}
// The paging cursor belongs to one backend query snapshot. Only lightweight card data
// and group metadata are retained here; the WebView mounts a bounded row window.
const pageLimit=75, cardHeight=158, groupHeight=30, rowGap=10, sidePadding=14, groupIndent=18;
const groupedSetting='okfarium.layout.group-results';
let librarySearch=null,libraryFrame=0,libraryBack=null,libraryWidth=0;
const collapsedLibraryGroups=new Set();
let groupingMode='grouped';
function groupedResults(query){return groupingMode==='grouped'||(groupingMode==='auto'&&!query.trim())}
function makeCard(e,query){
 const frag=document.createDocumentFragment(),b=put('button','',frag,'card');
 b.dataset.key=cardKey(e);b.setAttribute('aria-pressed',String(current&&cardKey(current)===cardKey(e)||false));
 const key=bundleCategory.key(e.path);
 b.style.setProperty('--category',bundleCategory.color(key));
 const body=put('div','',b,'card-body');
 const category=put('span',bundleCategory.name(key,repos.get(e.repo_id)?.categories),body,'card-category');
 category.title=category.textContent;
 const title=put('span','',body,'card-title');markCardText(title,e.title,query);
 const tags=e.tags||[];
 if(tags.length){
  const list=put('div','',body,'card-tags');list.title=tags.join(', ');
  for(const tag of tags.slice(0,3)){const chip=put('span','',list,'card-tag');markCardText(chip,tag,query)}
  if(tags.length>3)put('span','+'+(tags.length-3),list,'card-extra');
 }
 const excerpt=cardPreview(e.snippet,e.matched?query.trim():'');
 if(excerpt){const snip=put('span','',body,'card-snippet');snip.title=excerpt;markCardText(snip,excerpt,e.matched?query:'')}
 const location=repoId===null?e.repo:e.path.split('/').at(-1);
 put('span',location,body,'card-path');
 b.title=e.repo+' / '+e.path+(e.line?':'+e.line:'');b.onclick=()=>void open(e);
 return b;
}
function libraryGroupKey(state,key){return (state.scope===null?'all':repos.get(state.scope)?.root||String(state.scope))+'\0'+key}
function firstVisibleLibraryAnchor(){
 const s=librarySearch,scroll=$('resultScroll');
 if(!s?.rows?.length)return null;
 const row=s.rows.find(r=>r.y+r.height>=scroll.scrollTop);
 if(!row)return null;
 return {key:row.key,offset:scroll.scrollTop-row.y};
}
function libraryScrollToAnchor(anchor){
 if(!anchor||!librarySearch)return false;
 const row=librarySearch.rows.find(r=>r.key===anchor.key);
 if(!row)return false;
 $('resultScroll').scrollTop=Math.max(0,row.y+anchor.offset);
 return true;
}
function makeLibraryRows(s){
 const width=$('results').clientWidth||$('resultScroll').clientWidth||libraryWidth||600;
 libraryWidth=width;
 const min=Number($('density').value)||190;
 const rows=[],keys=new Map(),focusKeys=[];
 let y=sidePadding;
 // On narrow viewports or unusually deep paths, preserve at least one readable card.
 const indentFor=depth=>Math.min(depth*groupIndent,Math.max(0,width-2*sidePadding-Math.min(min,Math.max(1,width-2*sidePadding))));
 const columnsFor=depth=>Math.max(1,Math.min(24,Math.floor((Math.max(1,width-2*sidePadding-indentFor(depth))+rowGap)/(min+rowGap))));
 function row(key,type,items,group,depth){
  const height=type==='group'?groupHeight:cardHeight;
  const r={key,type,items,group,height,y,index:rows.length,depth,indent:indentFor(depth),cols:columnsFor(depth)};rows.push(r);y+=height+rowGap;
  if(type==='group'){keys.set(key,{row:r,column:0});focusKeys.push(key)}
  else items.forEach((entry,column)=>{const k=cardKey(entry);keys.set(k,{row:r,column});focusKeys.push(k)});
 }
 function cards(items,depth=0){const cols=columnsFor(depth);for(let i=0;i<items.length;i+=cols){const chunk=items.slice(i,i+cols);row('row:'+cardKey(chunk[0]),'cards',chunk,null,depth)}}
 if(s.grouped){
  const emitted=new Set();
  let groupKey=null,items=[];
  const flush=()=>{
   if(!items.length)return;
   const chain=[];
   let group=s.groups.get(groupKey);
   while(group){chain.push(group);group=group.parent_key===null?undefined:s.groups.get(group.parent_key)}
   let visible=true;
   for(const g of chain.reverse()){
    const k=libraryGroupKey(s,g.key);
    if(!emitted.has(k)){row('header:'+k,'group',[],g,g.depth);emitted.add(k)}
    if(collapsedLibraryGroups.has(k)){visible=false;break}
   }
   if(visible)cards(items,chain.length?chain.at(-1).depth+1:0);
   items=[];
  };
  // The backend orders direct folder hits first, then sibling subtrees, so a
  // continuation may add another child of a header emitted on a previous page.
  for(const entry of s.entries){
   if(items.length&&groupKey!==entry.group_key)flush();
   groupKey=entry.group_key;items.push(entry);
  }
  flush();
 }else cards(s.entries);
 s.rows=rows;s.keys=keys;s.focusKeys=focusKeys;s.cols=columnsFor(0);
 $('results').style.height=rows.length?Math.max(0,y-rowGap+sidePadding)+'px':'auto';
}

function libraryNodeKey(node){return node?.dataset?.key||node?.dataset?.groupKey}
function makeLibraryRow(s,row){
 const node=document.createElement('div');node.className='library-row';node.dataset.rowKey=row.key;node.dataset.depth=String(row.depth);
 node.style.top=row.y+'px';node.style.height=row.height+'px';
 node.style.setProperty('--library-indent',row.indent+'px');node.style.setProperty('--library-columns',String(row.cols));
 if(row.type==='cards'){for(const entry of row.items)node.append(makeCard(entry,s.query))}
 else{
  const group=row.group,key=libraryGroupKey(s,group.key),collapsed=collapsedLibraryGroups.has(key);
  node.classList.add('library-group-row');
  const heading=document.createElement('h2');heading.className='library-group-heading';heading.setAttribute('aria-level',String(group.depth+2));
  const button=put('button','',heading,'library-group-toggle');button.dataset.groupKey=row.key;button.setAttribute('aria-expanded',String(!collapsed));
  put('span',collapsed?'▸':'▾',button,'library-chevron').setAttribute('aria-hidden','true');
  const label=put('span',group.label,button,'library-group-label');label.title=group.label;
  button.onclick=()=>{if(librarySearch!==s)return;const anchor={key:row.key,offset:$('resultScroll').scrollTop-row.y};
   if(collapsedLibraryGroups.has(key)){collapsedLibraryGroups.delete(key);s.pauseAuto=false;rebuildLibraryLayout(s,anchor,row.key)}
   else{collapsedLibraryGroups.add(key);rebuildLibraryLayout(s,anchor,row.key);void continuePastCollapse(s)}
  };
  node.append(heading);
 }
 return node;
}
async function continuePastCollapse(s){
 if(s.collapseLoading||s.loading||librarySearch!==s)return;
 s.collapseLoading=true;
 const scroll=$('resultScroll'),nearEnd=()=>scroll.scrollTop+scroll.clientHeight>=scroll.scrollHeight-300;
 try{
  // A collapsed subtree may still own the next cursor. Advance at most three
  // ordinary pages automatically, never skip data that expansion needs.
  for(let i=0;i<3&&librarySearch===s&&s.id===request&&s.cursor&&!s.error&&view==='library'&&nearEnd();i++){
   if(!await loadLibraryPage(s))break;
  }
 }finally{if(librarySearch===s){s.pauseAuto=nearEnd();s.collapseLoading=false}}
}

function renderLibraryWindow(){
 const s=librarySearch,grid=$('results'),scroll=$('resultScroll');if(!s||!s.rows?.length||view!=='library')return;
 const top=scroll.scrollTop,bottom=top+Math.max(scroll.clientHeight,180),over=cardHeight*2;
 const focusedKey=libraryNodeKey(document.activeElement),focused=s.keys.get(focusedKey)?.row;
 const wanted=[];
 // The initial small view keeps all items reachable by typical keyboard automation.
 // After the first page, mount a viewport slice plus bounded overscan.
 if(s.entries.length<=pageLimit)wanted.push(...s.rows);
 else{
  let lo=0,hi=s.rows.length;
  while(lo<hi){const m=(lo+hi)>>1;if(s.rows[m].y+s.rows[m].height<top-over)lo=m+1;else hi=m}
  let cards=0;
  for(let i=lo;i<s.rows.length&&s.rows[i].y<=bottom+over;i++){
   const row=s.rows[i];if(cards+row.items.length>276&&row.y>bottom)break;
   cards+=row.items.length;wanted.push(row);
  }
  if(focused&&!wanted.includes(focused))wanted.push(focused);
 }
 wanted.sort((a,b)=>a.index-b.index);
 const keep=new Set(wanted.map(r=>r.key));
 for(const [k,node] of s.nodes)if(!keep.has(k)){node.remove();s.nodes.delete(k)}
 for(const row of wanted){
  let node=s.nodes.get(row.key);
  if(!node){node=makeLibraryRow(s,row);s.nodes.set(row.key,node)}
  // DOM order follows display order, including a retained focused offscreen row.
  const prior=grid.children[wanted.indexOf(row)];
  if(node!==prior)grid.insertBefore(node,prior||null);
 }
}
function rebuildLibraryLayout(s,anchor=firstVisibleLibraryAnchor(),focusKey=libraryNodeKey(document.activeElement)){
 if(librarySearch!==s)return;
 // Width changes, new pages, and group toggles can alter row boundaries.
 // Reuse the semantic anchor (first card or header) rather than a raw pixel offset.
 const oldRow=s.rows?.find(r=>r.key===anchor?.key);
 const anchorCard=oldRow?.items[0]?cardKey(oldRow.items[0]):null;
 s.nodes.clear();$('results').replaceChildren();makeLibraryRows(s);
 if(anchor&&!libraryScrollToAnchor(anchor)&&anchorCard&&s.keys.has(anchorCard)){
  $('resultScroll').scrollTop=Math.max(0,s.keys.get(anchorCard).row.y+anchor.offset);
 }
 renderLibraryWindow();
 if(focusKey&&s.keys.has(focusKey))focusLibraryKey(focusKey,false);
}
function focusLibraryKey(key,scrollInto=true){
 const s=librarySearch,place=s?.keys.get(key);if(!place)return;
 const scroll=$('resultScroll'),r=place.row;
 if(scrollInto){
  if(r.y<scroll.scrollTop)scroll.scrollTop=r.y-sidePadding;
  else if(r.y+r.height>scroll.scrollTop+scroll.clientHeight)scroll.scrollTop=r.y+r.height-scroll.clientHeight+sidePadding;
 }
 renderLibraryWindow();
 const row=s.nodes.get(r.key);const node=r.type==='group'?row?.querySelector('button'):row?.children[place.column];node?.focus({preventScroll:true});
}
function libraryPageControls(s){
 if(librarySearch!==s)return;
 const loaded=s.entries.length,total=s.total;
 $('resultsCount').textContent=s.total===null?'Searching…':loaded<total?loaded.toLocaleString()+' of '+total.toLocaleString()+' results':total.toLocaleString()+(total===1?' result':' results');
 if(restoring&&repoId===null&&pendingRoots.length)$('resultsCount').textContent+=' · '+pendingRoots.length+' opening';
 const actions=$('libraryPageActions'),button=$('loadMoreResults'),note=$('libraryPageStatus');
 if(!actions||!button||!note)return;
 actions.hidden=!s.loading&&!s.cursor&&!s.error&&!(loaded&&loaded===total&&total>pageLimit);
 button.hidden=!s.cursor&&!s.error;button.disabled=s.loading;
 button.textContent=s.error?'Restart search':'Load more';
 note.textContent=s.error?'Results could not be continued. Restart to use the current library.':s.loading?'Loading more results…':s.cursor?loaded.toLocaleString()+' of '+total.toLocaleString()+' loaded':'End of results';
}
function showEmptyLibrary(s){
 $('results').style.height='auto';const f=document.createDocumentFragment();
 if(restoring&&!repos.size&&pendingRoots.length)empty(f,'.','Opening saved bundles','Available bundles will appear as their indexes are opened.');
 else if(!repos.size){const e=empty(f,'▦','No bundles yet','Add a local OKF bundle to browse and search its pages.');const b=put('button','Add your first bundle',e,'add');b.onclick=()=>$('add').click()}
 else if(s.error)empty(f,'!','Could not load results','Restart the search to use the current library.');
 else empty(f,'?','No matching pages','Try another search or choose All bundles.');
 $('results').replaceChildren(f);
}
async function loadLibraryPage(s,first=false){
 if(librarySearch!==s||s.loading||(!first&&!s.cursor)||s.error)return false;
 s.loading=true;libraryPageControls(s);
 try{
  const page=await invoke('search_library_page',{query:s.query,repoId:s.scope,grouped:s.grouped,cursor:first?null:s.cursor,limit:pageLimit});
  if(librarySearch!==s||s.id!==request)return false;
  if(!Array.isArray(page.entries)||!Array.isArray(page.groups)||!Number.isSafeInteger(page.total)||page.total<0)throw new Error('Invalid library page.');
  if(!first&&page.total!==s.total)throw new Error('Search snapshot changed.');
  for(const group of page.groups){
   if(typeof group.key!=='string'||typeof group.label!=='string'||!Number.isSafeInteger(group.depth)||group.depth<0||!(group.parent_key===null||typeof group.parent_key==='string'))throw new Error('Invalid Library folder group.');
   s.groups.set(group.key,group);
  }
  for(const group of page.groups){
   if(group.parent_key===null?group.depth!==0:s.groups.get(group.parent_key)?.depth!==group.depth-1)throw new Error('Incomplete Library group hierarchy.');
  }
  for(const e of page.entries){
   if(s.grouped&&e.group_key!==null&&!s.groups.has(e.group_key))throw new Error('Missing Library folder group.');
   const key=cardKey(e);if(s.seen.has(key))throw new Error('Search result repeated.');s.seen.add(key);s.entries.push(e)
  }
  if(s.entries.length>page.total||(!page.nextCursor&&s.entries.length!==page.total)||(page.nextCursor&&(!page.entries.length||page.nextCursor===s.cursor)))throw new Error('Incomplete library page.');
  s.total=page.total;s.cursor=page.nextCursor??null;
  if(s.entries.length)rebuildLibraryLayout(s,s.anchor??firstVisibleLibraryAnchor());else showEmptyLibrary(s);
  s.anchor=null;
  return true;
 }catch(err){
  if(librarySearch===s&&s.id===request){s.error=true;s.cursor=null;if(!s.entries.length)showEmptyLibrary(s);status('Library results: '+String(err),true)}
  return false;
 }finally{if(librarySearch===s&&s.id===request){s.loading=false;libraryPageControls(s)}}
}
async function find(options={}){
 const id=++request,query=$('query').value,anchor=options?.preserveAnchor?firstVisibleLibraryAnchor():null;
 if($('state').textContent.startsWith('Library results: '))status();
 const grid=$('results'),s={id,query,scope:repoId,grouped:groupedResults(query),entries:[],groups:new Map(),seen:new Set(),rows:[],keys:new Map(),nodes:new Map(),focusKeys:[],total:null,cursor:null,loading:false,error:false,anchor};
 librarySearch=s;grid.classList.add('virtual-library');grid.style.height='auto';grid.replaceChildren();$('resultScroll').scrollTop=0;
 if(!repos.size){s.total=0;showEmptyLibrary(s);libraryPageControls(s);return}
 await loadLibraryPage(s,true);
}
function libraryWindowSoon(){
 if(libraryFrame)return;
 libraryFrame=requestAnimationFrame(()=>{libraryFrame=0;renderLibraryWindow()});
}
function libraryScrollChanged(){
 libraryWindowSoon();
 const s=librarySearch,scroll=$('resultScroll');
 const nearEnd=scroll.scrollTop+scroll.clientHeight>=scroll.scrollHeight-300;
 if(s&&!nearEnd)s.pauseAuto=false;
 if(s&&s.id===request&&view==='library'&&s.cursor&&!s.loading&&!s.error&&!s.collapseLoading&&!s.pauseAuto&&nearEnd)void loadLibraryPage(s);
}
function libraryResize(){
 const s=librarySearch;
 if(!s||view!=='library'||!s.entries.length)return;
 const width=$('results').clientWidth;
 if(width&&width!==libraryWidth)rebuildLibraryLayout(s);
 else libraryWindowSoon();
}
$('resultScroll').addEventListener('scroll',libraryScrollChanged,{passive:true});
new ResizeObserver(libraryResize).observe($('resultScroll'));
if($('libraryGrouping')){
 const buttons=[...$('libraryGrouping').querySelectorAll('[data-group-mode]')];
 const remembered=preference(groupedSetting);
 if(['auto','grouped','flat'].includes(remembered))groupingMode=remembered;
 const sync=()=>{for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.groupMode===groupingMode))};
 sync();
 for(const b of buttons)b.onclick=()=>{if(groupingMode===b.dataset.groupMode)return;groupingMode=b.dataset.groupMode;sync();savePreference(groupedSetting,groupingMode);clearTimeout(debounce);void find()};
}
if($('loadMoreResults'))$('loadMoreResults').onclick=()=>{const s=librarySearch;if(s?.error)void find();else if(s){s.pauseAuto=false;void loadLibraryPage(s)}};
$('results').addEventListener('keydown',async event=>{
 const s=librarySearch,key=libraryNodeKey(event.target);if(!s||!s.keys.has(key))return;
 const place=s.keys.get(key),i=s.focusKeys.indexOf(key);
 let next=null;
 if(event.key==='Tab'){next=i+(event.shiftKey?-1:1)}
 else if(event.key==='ArrowRight')next=i+1;
 else if(event.key==='ArrowLeft')next=i-1;
 else if(event.key==='ArrowDown'||event.key==='ArrowUp'){
  const row=s.rows[place.row.index+(event.key==='ArrowDown'?1:-1)];
  if(row)next=s.focusKeys.indexOf(row.type==='group'?row.key:cardKey(row.items[Math.min(place.column,row.items.length-1)]));
  else next=event.key==='ArrowDown'?s.focusKeys.length:-1;
 }else return;
 if(next>=0&&next<s.focusKeys.length){event.preventDefault();focusLibraryKey(s.focusKeys[next]);return}
 if(next===s.focusKeys.length&&s.cursor&&!s.loading&&!s.error){event.preventDefault();const oldKey=key;
  if(await loadLibraryPage(s)&&librarySearch===s){const k=s.focusKeys.indexOf(oldKey)+1;if(s.focusKeys[k])focusLibraryKey(s.focusKeys[k]);else $('loadMoreResults')?.focus()}
 }
});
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
  const call={repoId:e.repo_id,path:e.path};
  const expectedGeneration=repos.get(e.repo_id)?.generation??null;
  if(e.graphGeneration)call.generation=e.graphGeneration;else call.expectedGeneration=expectedGeneration;
  const [article,index]=await Promise.all([invoke(e.graphGeneration?'read_tiled_article':'read_page',call),
   catalogIndex(e.repo_id,e.graphGeneration,expectedGeneration)]);

  if(id!==readRequest)return false;
  const body=e.graphGeneration?article.content:article;
  const resolvedTitle=e.graphGeneration?article.metadata?.title:index.byPath.get(e.path)?.title;
  if(resolvedTitle||repos.get(e.repo_id)?.name)e={...e,title:resolvedTitle||e.title,repo:repos.get(e.repo_id)?.name||e.repo};
  if(options.follow&&current)trail.push({entry:current,scroll:$('readerScroll').scrollTop,source:!$('source').hidden});
  if(!options.follow&&!options.restore&&view!=='reader'){trail.length=0;readerOrigin=view;if(view==='library')libraryBack={scroll:$('resultScroll').scrollTop,key:cardKey(e),anchor:firstVisibleLibraryAnchor()};}
  current=e;currentBody=body;
  const skipped=repos.get(e.repo_id)?.skipped;
  $('readTitle').textContent=e.title;$('readPath').textContent=e.repo+' / '+e.path+(skipped?' · Incomplete capture · '+skipped+' omitted':'');
  for(const card of $('results').querySelectorAll('.card'))card.setAttribute('aria-pressed',String(card.dataset.key===cardKey(e)));
  renderArticle(currentBody,e,index);source(currentBody,e);
  show('reader');syncReaderControls();readMode(options.restore?.source||options.source||false);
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
  status(r.skipped?'Some items could not be included.':'');
  $('bundleFilter').value='';
  panels.bundles=true;
  show('library');applyPanels();syncReaderControls();nav();
  $('repos').querySelector('button[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
  await find();
 }else status()}catch(err){status(String(err),true)}finally{$('add').disabled=false}};
wireRefreshControls();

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
 if(restoring||openingBundleMenu||refreshing||forgetting)return;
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
 if(restoring||refreshing||forgetting||(path===undefined?!repos.has(id):!unavailable.includes(path)))return;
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
$('library').onclick=()=>{show('library');libraryResize()};$('graph').onclick=()=>{
 show('graph');
 if(tiledSession&&shownGraph===graphRepoId)postTiled(tiledSession,{type:'show-full'});
 void openGraphView()
};
function setBundlePanel(visible){
 panels.bundles=visible;
 savePreference(panelSetting,visible);
 applyPanels();
}
$('showBundles').onclick=()=>setBundlePanel(!panels.bundles);
$('showReader').onclick=()=>{if(current)void open(current)};
$('backArticle').onclick=()=>void goBackArticle();
$('backToBrowse').onclick=()=>{
 show(readerOrigin);
 if(readerOrigin==='graph'){$('graph').focus();return}
 if(libraryBack){
  if(!libraryScrollToAnchor(libraryBack.anchor))$('resultScroll').scrollTop=libraryBack.scroll;
  renderLibraryWindow();
  if(librarySearch?.keys.has(libraryBack.key)){focusLibraryKey(libraryBack.key,true);return}
 }
 $('query').focus();
};

$('previewMode').onclick=()=>readMode(false);$('sourceMode').onclick=()=>readMode(true);
const panelSetting='okfarium.layout.bundles';
const densitySetting='okfarium.layout.card-size';
function preference(key){try{return localStorage.getItem(key)}catch{return null}}
function savePreference(key,value){try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,String(value))}catch{}}
function setCardSize(size){
 $('density').value=String(size);
 document.documentElement.style.setProperty('--cell',$('density').value+'px');
 if(librarySearch?.entries.length&&view==='library')rebuildLibraryLayout(librarySearch);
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
function resetLayout(){
 panels.bundles=true;applyPanels();setCardSize(190);
 savePreference(panelSetting,null);savePreference(densitySetting,null);
}
$('resetLayout').onclick=()=>{resetLayout();setupStatus('Default layout restored.')};
$('density').oninput=e=>{setCardSize(e.currentTarget.value);savePreference(densitySetting,$('density').value)};
document.addEventListener('keydown',e=>{if(e.target.closest?.('dialog'))return;if((e.ctrlKey||e.metaKey)&&e.key===','){e.preventDefault();openSettings();return}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();show('library');$('query').focus()}});
function syncGraphChoices(){
 const choice=$('graphRepo'), fragment=document.createDocumentFragment();
 for(const r of [...repos.values()].sort((a,b)=>compareBundleRows({repo:a,name:a.name,path:a.root},{repo:b,name:b.name,path:b.root})))fragment.append(new Option(r.name,String(r.id)));
 if(savedGraph)fragment.append(new Option('Saved: '+savedGraph.name,'import'));
 if(!fragment.childNodes.length)fragment.append(new Option('No bundles open',''));
 choice.disabled=!repos.size&&!savedGraph;
 choice.replaceChildren(fragment);
 if(graphRepoId!==null)choice.value=String(graphRepoId);
}
function renderGraph(data,label,localId=null){
 const frame=document.createElement('iframe');frame.title='Full Graph';frame.sandbox='allow-scripts';
 if(data.schemaVersion==='okfarium-tiled/1'&&localId!==null){
  const session={frame,id:localId,data,pending:new Set()};
  tiledSession=session;frame.src='tiled-graph.html';
  frame.onload=()=>postTiled(session,{type:'manifest',value:session.data});
  $('graphHost').replaceChildren(frame);$('graphInfo').textContent='';return;
 }
 tiledSession=null;frame.src='graph.html';
 frame.onload=()=>frame.contentWindow.postMessage({type:'okfarium-graph-projection',data,categories:repos.get(localId)?.categories,allowOpen:localId!==null},'*');$('graphHost').replaceChildren(frame);
 const warnings=[];
 if(data.capture?.status==='incomplete')warnings.push('Some bundle items were not included.');
 else if(data.conformant===false)warnings.push('Bundle checks did not pass.');
 if(data.omittedOccurrences>0)warnings.push('Some links were omitted.');
 $('graphInfo').textContent=[label,...warnings].filter(Boolean).join(' · ');
}
function graphMessage(title,description){tiledSession=null;shownGraph=null;const h=$('graphHost');h.replaceChildren();empty(h,'◇',title,description)}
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
   while(graphCache.size>2)graphCache.delete(graphCache.keys().next().value);
   pending.catch(()=>{if(graphCache.get(id)===pending)graphCache.delete(id)});
  }
  const data=await graphCache.get(id);
  if(token!==graphRequest)return;
  if(data.schemaVersion==='okfarium-tiled/1')graphCache.delete(id);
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
function postTiled(session,message){
 if(tiledSession===session&&session.frame.isConnected)session.frame.contentWindow.postMessage({...message,channel:'okf-tiled'},'*');
}
async function handleTiled(session,message){
 const current=()=>session===tiledSession&&session.frame.isConnected&&shownGraph===session.id&&repos.has(session.id);
 if(!current()||view!=='graph')return;
 const generation=session.data.generation;
 if(message.type==='open'&&typeof message.path==='string'&&message.path.length<=512){
  const line=Number.isSafeInteger(message.line)&&message.line>0?message.line:undefined;
  const title=typeof message.title==='string'?message.title.slice(0,200):message.path;
  await open({repo_id:session.id,repo:repos.get(session.id).name,path:message.path,title,line,
   graphGeneration:generation},{source:line!==undefined});
  return;
 }
 const request=message.data,id=message.id;
 if(message.type!=='query'||!Number.isSafeInteger(id)||!graphIPC.has(request?.op)||session.pending.size>=6||session.pending.has(id))return;
 session.pending.add(id);
 try{
  if(request.op==='refresh'){
   const data=await invoke('refresh_tiled_graph',{repoId:session.id});
   if(!current()||generation!==session.data.generation)return;
   session.data=data;graphCache.delete(session.id);
   postTiled(session,{type:'reply',id,value:null});
   postTiled(session,{type:'manifest',value:data});
  }else{
   const value=await invoke('tiled_graph_query',{repoId:session.id,generation,request});
   if(current()&&generation===session.data.generation)postTiled(session,{type:'reply',id,value});
  }
 }catch(err){
  if(current()&&generation===session.data.generation)postTiled(session,{type:'reply',id,error:String(err)});
 }finally{session.pending.delete(id)}
}
window.addEventListener('message',async event=>{
 const frame=$('graphHost').querySelector('iframe'), id=shownGraph;
 if(tiledSession&&event.source===tiledSession.frame.contentWindow&&event.data?.channel==='okf-tiled'){
  await handleTiled(tiledSession,event.data);return;
 }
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
void window.__TAURI__.event.listen('bundle-indexing',()=>status('Opening the bundle. A large bundle may take a moment.')).catch(()=>{});
$('bundleFilter').addEventListener('input',nav);
let restoreTimer;
(async()=>{
 const finish=(path)=>{pendingRoots=pendingRoots.filter(p=>p!==path)};
 const ready=await window.__TAURI__.event.listen('bundle-restored',({payload})=>{
  const wasEmpty=!repos.size;finish(payload.path);repos.set(payload.repo.id,payload.repo);nav();
  if(wasEmpty&&view==='library')void find();
 });
 const missing=await window.__TAURI__.event.listen('bundle-unavailable',({payload})=>{
  finish(payload.path);restoreReasons.set(payload.path,payload.reason);unavailable.push(payload.path);nav();
 });
 try{
  pendingRoots=await invoke('saved_bundle_paths');nav();
 }catch(err){status(String(err),true)}
 try{
  const report=await invoke('restore_saved_bundles');
  unavailable=report.unavailable;
  for(const [path,reason] of Object.entries(report.reasons||{}))restoreReasons.set(path,reason);
  for(const r of await invoke('list_bundles'))if(!repos.has(r.id))repos.set(r.id,r);
  if(report.warning)status(report.warning,true);
 }catch(err){status(String(err),true)}
 finally{
  clearTimeout(restoreTimer);ready();missing();restoring=false;pendingRoots=[];$('add').disabled=false;nav();if(view==='library')void find();startStartupRefresh();
 }
})().catch(err=>{restoring=false;$('add').disabled=false;status(String(err),true);nav()});

// Settings read the saved registry on demand, independently of library filtering.
const settings=$('settingsDialog');
let accessRequest=0;
const displayFolder=path=>path.replace(/^\\\\\?\\UNC\\/i,'\\\\').replace(/^\\\\\?\\/,'');
function filterAccess(){
 const needle=$('accessFilter').value.trim().toLowerCase();
 let visible=0;
 for(const row of $('accessRows').querySelectorAll('label')){
  row.hidden=!row.textContent.toLowerCase().includes(needle);
  if(!row.hidden)visible++;
 }
 $('accessEmpty').hidden=visible>0;
}
function settingsPage(layout){
 $('accessPage').hidden=layout;
 $('layoutPage').hidden=!layout;
 $('accessTab').setAttribute('aria-pressed',String(!layout));
 $('layoutTab').setAttribute('aria-pressed',String(layout));
 $('settingsPanel').checked=panels.bundles;
 $('settingsAutoRefresh').checked=startupRefreshEnabled();
 $('settingsSize').value=$('density').value;
 $('sizeValue').value=$('density').value+' px';
}
async function openSettings(){
 const request=++accessRequest;
 settingsPage(false);
 const list=$('accessRows'),message=$('accessStatus'),filter=$('accessFilter');
 list.replaceChildren();
 filter.value='';filter.disabled=true;
 $('accessCount').textContent='';
 message.textContent='Loading saved bundles…';
 settings.showModal();
 try{
  const access=await invoke('assistant_access');
  if(request!==accessRequest||!settings.open)return;
  const names=new Map([...repos.values()].map(r=>[displayFolder(r.root),r.name]));
  const offline=new Set(unavailable.map(displayFolder));
  const entries=Object.entries(access);
  const count=()=>{
   const enabled=Object.values(access).filter(Boolean).length;
   $('accessCount').textContent=enabled+' of '+entries.length+' shared';
  };
  message.textContent='';
  for(const [path,enabled] of entries){
   const folder=displayFolder(path),name=names.get(folder)??folder.split(/[\\/]/).pop();
   const row=put('label','',list,'setting-row');
   const details=put('span','',row);
   put('strong',offline.has(folder)?name+' · Unavailable':name,details);
   put('small',folder,details).title=folder;
   const toggle=put('input','',row);
   toggle.type='checkbox';toggle.checked=enabled;
   toggle.setAttribute('role','switch');
   toggle.setAttribute('aria-label','Available to assistants: '+name);
   toggle.title=folder;
   details.lastChild.id='accessPath'+list.childElementCount;
   toggle.setAttribute('aria-describedby',details.lastChild.id);
   toggle.onchange=async()=>{
    const value=toggle.checked;
    toggle.disabled=true;
    try{
     await invoke('set_assistant_access',{path,enabled:value});
     if(request!==accessRequest)return;
     access[path]=value;count();
     message.textContent=name+(value?' shared.':' hidden from saved-library assistants.');
    }catch(err){
     toggle.checked=access[path];
     if(request===accessRequest)message.textContent='Could not save access. '+String(err);
    }finally{toggle.disabled=false}
   };
  }
  put('p',entries.length?'No matching bundles.':'Add a bundle to your library to manage access here.',list).id='accessEmpty';
  count();filterAccess();filter.disabled=!entries.length;
  if(!filter.disabled&&!$('accessPage').hidden)filter.focus();
 }catch(err){if(request===accessRequest)message.textContent='Assistant access unavailable. '+String(err)}
}
$('showSettings').onclick=openSettings;
$('accessFilter').oninput=filterAccess;
$('accessTab').onclick=()=>settingsPage(false);
$('layoutTab').onclick=()=>settingsPage(true);
$('settingsPanel').onchange=event=>setBundlePanel(event.target.checked);
$('settingsSize').oninput=event=>{
 setCardSize(event.target.value);
 savePreference(densitySetting,$('density').value);
 $('sizeValue').value=$('density').value+' px';
};
$('restoreLayout').onclick=()=>{
 resetLayout();
 settingsPage(true);
};
