// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
import type { OkfExplorerSnapshot } from './review-validation.js';

const CSS = `
:root{font:15px system-ui,sans-serif;color:#172b40;background:#f2f6fa;--line:#d6e0ea;--ink:#172b40;--blue:#125766}
*{box-sizing:border-box}body{margin:0}header{background:#12293c;color:#fff;padding:1.3rem clamp(1rem,3vw,2.5rem)}
header p{color:#c6d9e6;margin:.2rem 0}header h1{margin:.15rem 0 .25rem;font-size:1.8rem}.eyebrow{font-size:.76rem;text-transform:uppercase;letter-spacing:.12em}
main{display:grid;grid-template-columns:minmax(14rem,1fr) minmax(0,2.4fr) minmax(16rem,1.1fr);gap:1rem;padding:1rem;max-width:100rem;margin:auto;align-items:start}
.panel{background:white;border:1px solid var(--line);border-radius:.8rem;padding:1rem;min-width:0}
h2{font-size:1.18rem;margin:.1rem 0 .7rem}h3{margin:1rem 0 .5rem;font-size:1rem}p{margin:.5rem 0;overflow-wrap:anywhere}small,.quiet{color:#466070}
#snapshot{font-size:.82rem}.status{font-size:.88rem;color:#e1eff7}ul{list-style:none;margin:.25rem 0;padding-left:.9rem;border-left:1px solid var(--line)}
summary{cursor:pointer;font-weight:650;overflow-wrap:anywhere}button,input{font:inherit}
button{cursor:pointer;color:var(--ink);background:#f2f7fa;border:1px solid var(--line);border-radius:.44rem;padding:.42rem .65rem;text-align:left}
button:hover{background:#daeef3}button:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #a55204;outline-offset:2px}
button[aria-current=true]{background:#d7f0ea;border-color:#408477;font-weight:650}
#tree button{width:100%;margin:.12rem 0;overflow-wrap:anywhere}input{width:100%;padding:.53rem;border:1px solid #829bad;border-radius:.4rem;margin:.35rem 0 .65rem}
#focus{background:#125766;color:white;border-radius:.6rem;padding:.9rem;text-align:center;margin:.75rem auto;max-width:28rem;overflow-wrap:anywhere}
#neighbors{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(11rem,100%),1fr));gap:.75rem;padding-top:.75rem;border-top:2px solid #7dafaf}
.node{background:#edf7f6;border-color:#8fb9b5;min-width:0;overflow-wrap:anywhere}.node small{display:block;margin-top:.25rem}.contents{background:#f5f2ff;border-color:#c6bce3}
#paging{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;margin:.6rem 0}.finding{border-left:3px solid #b45b19;padding-left:.55rem;margin:.55rem 0}
pre{padding:.55rem;background:#eef4f8;overflow-wrap:anywhere;white-space:pre-wrap;margin:.35rem 0;font-size:.83rem}code{overflow-wrap:anywhere}#info button{margin:.4rem 0}
@media(max-width:1080px){main{grid-template-columns:minmax(12rem,1fr) minmax(0,2fr)}#info{grid-column:2}}@media(max-width:680px){main{display:flex;flex-direction:column}main>*{width:100%}#tree{max-height:14rem;overflow:auto}}
`;

const CLIENT = `
(() => {
const input = JSON.parse(document.getElementById('data').textContent);
const $ = id => document.getElementById(id);
const pages = new Map(input.pages.map(page => [page.path,page]));
const byPath = new Map();
for (const link of input.links) {
  const ends = link.from === link.to ? [link.from] : [link.from,link.to];
  for (const path of ends) {
    if (!byPath.has(path)) byPath.set(path,[]);
    byPath.get(path).push(link);
  }
}
const size = 12;
let focus = pages.has('index.md') ? 'index.md' : input.pages[0]?.path, offset = 0;
const human = { contents:'Contents', reference:'Reference', evidence:'Evidence', replacement:'Replacement' };
const el = (tag, value, css) => {
  const e = document.createElement(tag);
  if (value != null) e.textContent = value;
  if (css) e.className = css;
  return e;
};
function button(label, action, css) {
  const b = el('button',label,css);
  b.type = 'button';
  b.addEventListener('click',action);
  return b;
}
function select(path) { if (!pages.has(path)) return; focus=path; offset=0; draw(); $('view-title').focus(); }
function pageButton(page) {
  const b=button(page.title,()=>select(page.path));
  b.title=page.path;
  if(page.path===focus) b.setAttribute('aria-current','true');
  return b;
}
const treeRoot = { dirs:new Map(), entries:[] };
for (const page of input.pages) {
  const parts=page.path.split('/');
  let cursor=treeRoot;
  for (const name of parts.slice(0,-1)) {
    if(!cursor.dirs.has(name)) cursor.dirs.set(name,{dirs:new Map(),entries:[]});
    cursor=cursor.dirs.get(name);
  }
  cursor.entries.push(page);
}
function tree(folder,prefix='') {
  const ul=el('ul');
  for (const page of folder.entries) {const li=el('li');li.append(pageButton(page));ul.append(li);}
  for (const [name,branch] of folder.dirs) {
    const li=el('li'), section=el('details');
    section.open=!!focus?.startsWith(prefix+name+'/');
    section.append(el('summary',name),tree(branch,prefix+name+'/'));li.append(section);ul.append(li);
  }
  return ul;
}
function renderTree() {
  const container=$('tree'), q=$('filter').value.trim().toLowerCase();
  if(!q){container.replaceChildren(tree(treeRoot));return;}
  const matches=input.pages.filter(p=>(p.title+' '+p.path+' '+p.type).toLowerCase().includes(q));
  container.replaceChildren(el('p',matches.length+' matches','quiet'),...matches.map(pageButton));
}
function showEvidence(group) {
  const info=$('context-body');
  info.replaceChildren(el('h3', pages.get(group.path).title));
  info.append(button('Open concept or index',()=>select(group.path)));
  info.append(el('p',group.links.length+' source occurrence'+(group.links.length===1?'':'s'),'quiet'));
  for(const l of group.links.slice(0,100)) {
    const block=el('section',null,'finding');
    block.append(el('strong',human[l.kind]+' · '+l.from+':'+l.line));
    if(l.field)block.append(el('p',l.field,'quiet'));
    block.append(el('pre',l.excerpt+(l.excerptTruncated?' [excerpt shortened]':'')));
    const detail=el('details');detail.append(el('summary','Source SHA-256'),el('code',l.sourceSha256));block.append(detail);
    info.append(block);
  }
  if(group.links.length>100)info.append(el('p','Showing the first 100 occurrences.'));
  $('info').open=true;
  $('context-title').focus();
}
function draw() {
  renderTree();
  const page=pages.get(focus), title=$('view-title'), ctx=$('context-body');
  $('focus').replaceChildren(); $('neighbors').replaceChildren(); $('paging').replaceChildren(); $('issues').replaceChildren();
  if(!page){title.textContent='No pages in this snapshot';return;}
  const navigation=page.kind==='index';
  title.textContent=navigation?'Index navigation':'Concept neighborhood';
  $('focus').append(el('strong',page.title),el('div',page.path),el('div',page.type));
  const groups=new Map(), links=byPath.get(page.path)||[];
  let indexCount=0;
  for(const l of links) {
    if(l.kind==='contents') indexCount++;
    if(navigation ? l.kind!=='contents'||l.from!==focus : l.kind==='contents')continue;
    const path=l.from===focus?l.to:l.from;
    if(path===focus)continue;
    if(!groups.has(path))groups.set(path,{path,links:[]});
    groups.get(path).links.push(l);
  }
  const all=[...groups.values()];
  if(!navigation)all.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  $('counts').textContent=navigation
    ? all.length+' linked entries. Contents links are not concept edges.'
    : all.length+' direct neighbors · '+indexCount+' separate index occurrences';
  ctx.replaceChildren(el('p','Select a connected card to see the exact source line and hash.','quiet'));
  if(!all.length)$('neighbors').append(el('p',navigation?'No linked entries in this index. Browse inventoried files in Contents.':'No direct concept links in this snapshot. Browse Contents for other pages.'));
  for(const group of all.slice(offset,offset+size)) {
    const card=button(pages.get(group.path).title,()=>showEvidence(group),'node'+(navigation?' contents':''));
    const summary=[...new Set(group.links.map(l=>human[l.kind]))].join(', ');
    const incoming=group.links.some(l=>l.to===focus), outgoing=group.links.some(l=>l.from===focus);
    card.append(el('small',(incoming&&outgoing?'Both directions':incoming?'Incoming':'Outgoing')+' · '+summary));
    $('neighbors').append(card);
  }
  if(all.length>size) {
    const prev=button('Previous',()=>{offset-=size;draw();$('view-title').focus();});
    const next=button('Next',()=>{offset+=size;draw();$('view-title').focus();});
    prev.disabled=offset===0;next.disabled=offset+size>=all.length;
    $('paging').append(prev,el('span',(offset+1)+'–'+Math.min(offset+size,all.length)+' of '+all.length),next);
  }
  const findings=input.report.diagnostics.filter(x=>x.path===page.path&&x.ruleId.startsWith('link.'));
  $('issues').append(el('h3','Link review'));
  if(!findings.length)$('issues').append(el('p','No link findings for this page in the included diagnostics.','quiet'));
  for(const f of findings)$('issues').append(el('p',(f.line?'Line '+f.line+' · ':'')+f.message,'finding'));
}
const snapshot=input.report.snapshot;
$('snapshot').textContent=snapshot.declaredRevision
  ? 'Declared revision: '+snapshot.declaredRevision+' · snapshot '+snapshot.digest.slice(0,12)
  : 'Supplied snapshot '+snapshot.digest.slice(0,12)+' · not a verified Git revision';
const info = input.report.declaredVersion||'undeclared';
$('status').textContent='OKF '+info+' · '+input.pages.length+' pages · '+input.links.length+' resolved link occurrences'+(input.omittedOccurrences?' · '+input.omittedOccurrences+' occurrences not collected':'')+(input.report.pagination.total>input.report.diagnostics.length?' · diagnostic slice '+input.report.diagnostics.length+'/'+input.report.pagination.total:'');
$('summary').textContent=input.report.summary;
$('filter').addEventListener('input',renderTree);
draw();
})();
`;

/** Snapshot-only local artifact. Bundle markup is never interpreted as HTML or script. */
export function renderExplorerHtml(snapshot: OkfExplorerSnapshot): string {
  const payload = JSON.stringify(snapshot).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>OKFarium | Bundle Explorer</title><style>${CSS}</style></head>
<body><header><p class="eyebrow">OKFarium • local snapshot</p><h1>Bundle Explorer</h1><p id="snapshot"></p><p id="status" class="status"></p></header>
<main><nav class="panel" aria-label="Contents"><h2>Contents</h2><label for="filter">Find a page</label><input id="filter" type="search" placeholder="Title or path"><div id="tree"></div></nav>
<section class="panel" aria-labelledby="view-title"><h2 id="view-title" tabindex="-1">Bundle view</h2><p id="counts" class="quiet" aria-live="polite"></p><div id="focus"></div><div id="neighbors"></div><div id="paging"></div><section id="issues"></section></section>
<details class="panel" id="info" open><summary id="context-title" tabindex="-1">Context and source lines</summary><div id="context-body"></div><p id="summary" class="quiet"></p></details></main>
<noscript>Enable local JavaScript to use the interactive explorer. No network access is required.</noscript>
<script id="data" type="application/json">${payload}</script><script>${CLIENT}</script></body></html>
`;
}
