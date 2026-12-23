// Adapted for OKFarium. Copyright 2026 EchoZed Labs.

'use strict';
const bundleIndexes=new Map(), trail=[];
let readerOrigin='library';
const byId=id=>document.getElementById(id);
const md=new OKFReaderVendor.MarkdownIt({html:false, linkify:true, maxNesting:20});
const refNames=/^(?:(?:primary|external|related|further|source) )?(?:references?|citations?|sources?|further reading|see also|related(?: concepts| pages| links| topics| mechanics)?|links(?: and references)?|bibliography)$/i;
const slug=text=>text.normalize('NFC').toLowerCase().trim().replace(/[^\p{L}\p{N}_\s-]/gu,'').replace(/\s+/g,'-');
const inlineText=token=>(token?.children||[]).map(t=>t.content||'').join('');
const decode=value=>{try{return decodeURIComponent(value)}catch{return null}};
const cleanTitle=value=>typeof value==='string'?value.trim():'';
function splitPage(raw){
 const match=raw.match(/^---[ \t]*\r?\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m);
 if(!match||match.index!==0)return [{},raw];
 let data;try{data=OKFReaderVendor.parseYaml(match[1],{maxAliasCount:0,customTags:[]})}catch{}
 return [data&&typeof data==='object'?data:{}, raw.slice(match[0].length)];
}
function resolveRef(href,entry,index){
 if(!href||href.length>4096||/[\u0000-\u001f\u007f\\]/.test(href))return null;
 const [withoutHash,frag]=href.split(/#(.*)/s), anchor=frag?decode(frag):null;
 if(frag&&anchor===null)return null;
 if(/^https?:\/\//i.test(href)){
  try{const u=new URL(href);if(u.username||u.password||!u.hostname)return null;return {url:u.href,host:u.hostname}}catch{return null}
 }
 if(/^okf:\/\//.test(withoutHash)) {
  const target=index.byId.get(withoutHash);return target?{...target,anchor}:null;
 }
 if(/^[\w+.-]+:|^\/\//.test(withoutHash)||withoutHash.includes('?'))return null;
 if(!withoutHash)return anchor?{path:entry.path,title:entry.title,anchor}:null;
 const parts=withoutHash.startsWith('/')?[]:entry.path.split('/').slice(0,-1);
 for(const raw of withoutHash.split('/')){
  if(!raw)continue;
  const part=decode(raw);
  if(part===null||/[/\\:\u0000-\u001f]/.test(part))return null;
  if(part==='.')continue;
  if(part==='..'){if(!parts.length)return null;parts.pop()}else parts.push(part);
 }
 const path=parts.join('/'), target=index.byPath.get(path)||(!/\.md$/i.test(path)?index.byPath.get(path+'.md')||index.byPath.get(path?path+'/index.md':'index.md'):undefined);
 return target?{...target,anchor}:null;
}
let tiledIndex=null;
async function catalogIndex(id,generation){
 if(generation){
  const key=JSON.stringify([id,generation]);
  if(tiledIndex?.key!==key){
   const saved={key,promise:invoke('tiled_reader_pages',{repoId:id,generation}).then(pages=>({
    byPath:new Map(pages.map(p=>[p.path,p])),byId:new Map(),
   }))};
   tiledIndex=saved;
   saved.promise.catch(()=>{if(tiledIndex===saved)tiledIndex=null});
  }
  return tiledIndex.promise;
 }
 if(!bundleIndexes.has(id)){
  const promise=invoke('bundle_pages',{repoId:id}).then(pages=>{
   const byPath=new Map(),byId=new Map();
   for(const p of pages){byPath.set(p.path,p);if(p.id)byId.set(p.id,byId.has(p.id)?null:p)}
   return {byPath,byId};
  });
  bundleIndexes.set(id,promise);
  while(bundleIndexes.size>3)bundleIndexes.delete(bundleIndexes.keys().next().value);
  promise.catch(()=>{if(bundleIndexes.get(id)===promise)bundleIndexes.delete(id)});
 }
 return bundleIndexes.get(id);
}
// Repo text never supplies raw HTML, navigable hrefs, or image request URLs to the renderer.
md.renderer.rules.link_open=(tokens,i,_o,_e,self)=>{
 const href=tokens[i].attrGet('href')||'';
 tokens[i].attrSet('href','#');
 tokens[i].attrSet('data-okf-ref',href);
 const markup=self.renderToken(tokens,i,_o);
 tokens[i].attrSet('href',href);
 return markup;
};
md.renderer.rules.image=(tokens,i,_o,_e,self)=>{
 const alt=self.renderInlineAsText(tokens[i].children||[],_o,_e);
 return '<span class="reader-image">'+md.utils.escapeHtml(alt?'[Image: '+alt+']':'[Image]')+'</span>';
};
function recordLinks(tokens, found){
 for(const node of tokens){
  if(node.type!=='inline')continue;
  for(let i=0;i<node.children.length;i++){
   const t=node.children[i];
   if(t.type!=='link_open')continue;
   const label=[];
   while(i+1<node.children.length&&node.children[++i].type!=='link_close'){
    label.push(node.children[i].content||'');
   }
   const href=t.attrGet('href');if(href)found(href,label.join('').trim());
  }
 }
}
function renderArticle(raw,entry,index){
 const [data,body]=splitPage(raw), env={}, tokens=md.parse(body,env), groups=[], article=[], referenced=new Map(), anchors=new Set();
 let inRefs=null;
 const collect=(href,label)=>{if(!referenced.has(href))referenced.set(href,label)};
 recordLinks(tokens,collect);
 for(let i=0;i<tokens.length;i++){
  const token=tokens[i];
  if(token.type==='heading_open'&&token.level===0){
   const title=inlineText(tokens[i+1]), level=Number(token.tag.slice(1));
   if(inRefs&&level<=inRefs.level)inRefs=null;
   if(!inRefs&&refNames.test(title.trim())){
    inRefs={level,title,tokens:[]};groups.push(inRefs);i+=2;continue;
   }
   if(!inRefs&&level===1&&title.trim()===entry.title&&(article.length===0)){i+=2;continue}
   const base=slug(title)||'section';let anchor=base,counter=1;
   while(anchors.has(anchor))anchor=base+'-'+counter++;
   anchors.add(anchor);token.attrSet('id','article-'+anchor);
  }
  (inRefs?inRefs.tokens:article).push(token);
 }
 const content=byId('preview'), panel=byId('references');
 content.innerHTML=md.renderer.render(article,md.options,env);
 if(!content.textContent.trim())put('p','This page has no article body. Its links are listed separately.',content);
 panel.replaceChildren();
 for(const group of groups){
  const block=put('section','',panel,'reference-block');
  put('h3',group.title,block);
  const details=put('div','',block,'reference-notes');
  // Render section prose as written, including evidence caveats and citation annotations.
  details.innerHTML=md.renderer.render(group.tokens,md.options,env);
 }
 const groupLinks=new Set();for(const group of groups)recordLinks(group.tokens,href=>groupLinks.add(href));
 const metadataLinks=(rows,get,label)=>{if(Array.isArray(rows))for(const row of rows){
  const href=typeof row==='string'?row:get(row);
  if(typeof href==='string'&&href.length<=4096)collect(href,label(row));
 }};
 metadataLinks(data.relations,r=>r?.target,r=>cleanTitle(r?.title));
 metadataLinks(data.citations,r=>r?.source_ref||r?.url||r?.resource,r=>cleanTitle(r?.title));
 metadataLinks(data.sources,r=>r?.resource||r?.url||r?.source_ref,r=>cleanTitle(r?.title));
 const related=[], external=[], unavailable=[], seen=new Set();
 const keyFor=(href,target)=>target?.path?target.path+'#'+(target.anchor||''):target?.url||href;
 for(const href of groupLinks)seen.add(keyFor(href,resolveRef(href,entry,index)));
 for(const [href,label] of referenced){
  const target=resolveRef(href,entry,index);
  const key=keyFor(href,target);if(seen.has(key))continue;seen.add(key);
  if(target?.url)external.push([href,label||target.host]);
  else if(target)related.push([href,target.path===entry.path&&target.anchor?(label||target.anchor):target.title]);
  else unavailable.push([href,label||href]);
 }
 function list(title,links){
  if(!links.length)return;
  const block=put('section','',panel,'reference-block');
  put('h3',title,block);const ul=put('ul','',block);
  for(const [href,label] of links){
   const node=put('a',label,put('li','',ul));node.dataset.okfRef=href;node.href='#';
  }
 }
 list('Related pages & sections',related);list('Web sources',external);list('Not in this bundle',unavailable);
 if(!panel.childElementCount)put('p','No links or references in this article.',panel,'reference-empty');
 for(const a of [...content.querySelectorAll('[data-okf-ref]'),...panel.querySelectorAll('[data-okf-ref]')]){
  const target=resolveRef(a.dataset.okfRef,entry,index);
  if(!target){
   const replacement=put('span',a.textContent,document.createDocumentFragment(),'unavailable-ref');
   replacement.title=a.dataset.okfRef+' (not available in this snapshot)';a.replaceWith(replacement);continue;
  }
  a.title=target.url?'Open in default browser: '+target.url:target.path+(target.anchor?'#'+target.anchor:'');
  if(target.url){a.classList.add('external-ref');a.setAttribute('aria-label',a.textContent+' (opens in browser)');}
  a.onclick=async ev=>{
   ev.preventDefault();
   if(target.url){try{await invoke('open_reference',{url:target.url})}catch(error){status(String(error),true)}return}
   const local=target.path===entry.path;
   if(local&&target.anchor){jumpHeading(target.anchor);return;}
   if(local)return;
   await open({repo_id:entry.repo_id,repo:entry.repo,title:target.title,path:target.path,graphGeneration:entry.graphGeneration},{anchor:target.anchor,follow:true});
  };
 }
 byId('readDescription').textContent=cleanTitle(data.description);
 byId('readDescription').hidden=!byId('readDescription').textContent;
 byId('readType').textContent=cleanTitle(data.type)||labelType(entry.path);
}
function jumpHeading(anchor){
 const destination=byId('article-'+anchor)||byId('article-'+slug(anchor));
 if(!destination){status('Section not found in this article.',true);return}
 destination.tabIndex=-1;destination.focus({preventScroll:true});destination.scrollIntoView({block:'start'});
}
function syncReaderControls(){
 byId('showReader').hidden=!current;
 byId('backArticle').hidden=!trail.length;
 byId('backToBrowse').querySelector('.action-label').textContent=readerOrigin==='graph'?'Back to graph':'Back to library';
}
async function goBackArticle(){
 const previous=trail.at(-1);if(!previous)return;
 if(await open(previous.entry,{restore:previous}))trail.pop();
 syncReaderControls();
}
