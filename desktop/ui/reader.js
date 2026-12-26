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

// The v0.3 citation key is the stable sources[].id. Parse only Markdown tokens,
// never rewrite source bytes or search a rendered string for citation markers.
// The block rule handles ordinary top-level definitions and indented continuations;
// unsupported syntax stays visible rather than being silently discarded.
const footnoteLabel=/^[^\s\[\]\\]{1,160}$/u;
md.block.ruler.before('reference','okf_footnote_definition',(state,start,end,silent)=>{
 if(state.sCount[start]-state.blkIndent>=4)return false;
 const line=state.src.slice(state.bMarks[start]+state.tShift[start],state.eMarks[start]);
 const match=line.match(/^\[\^([^\]\r\n]+)\]:[ \t]*(.*)$/u);
 if(!match||!footnoteLabel.test(match[1]))return false;
 // Do not recognize definitions inside a list/quote, where stripping one could
 // remove actual list contents. The conventional top-level form is supported.
 if(state.parentType!=='root')return false;
 if(silent)return true;
 let next=start+1,parts=[match[2]];
 while(next<end){
  if(state.isEmpty(next)){
   if(next+1>=end||state.isEmpty(next+1)||state.sCount[next+1]-state.blkIndent<4)break;
   parts.push('');next++;continue;
  }
  if(state.sCount[next]-state.blkIndent<4)break;
  parts.push(state.getLines(next,next+1,state.blkIndent+4,false));next++;
 }
 const defs=state.env.okfFootnotes??=new Map();
 const texts=defs.get(match[1])||[];
 texts.push(parts.join('\n'));defs.set(match[1],texts);
 state.line=next;return true;
},{alt:['paragraph','reference','blockquote']});
md.inline.ruler.before('link','okf_footnote_reference',(state,silent)=>{
 if(state.src[state.pos]!=='['||state.src[state.pos+1]!=='^'||state.linkLevel>0)return false;
 const match=state.src.slice(state.pos,state.posMax).match(/^\[\^([^\]\r\n]+)\]/u);
 if(!match||!footnoteLabel.test(match[1])||state.src[state.pos+match[0].length]==='('||(state.src[state.pos+match[0].length]==='['&&state.src[state.pos+match[0].length+1]!=='^'))return false;
 if(!silent){
  const token=state.push('okf_footnote_reference','',0);
  token.meta={label:match[1]};token.content=match[0];
 }
 state.pos+=match[0].length;return true;
});
md.renderer.rules.okf_footnote_reference=(tokens,i)=>{
 const t=tokens[i],m=t.meta;
 if(!Number.isInteger(m.occurrence))return md.utils.escapeHtml(t.content);
 const label=m.kind==='source'?String(m.number):m.kind==='note'?'n'+m.number:'?';
 return '<button type="button" class="evidence-citation'+(m.kind==='unresolved'?' unresolved-citation':'')+'" id="citation-'+m.occurrence+'" data-evidence-citation="'+m.occurrence+'" aria-label="'+md.utils.escapeHtml(m.accessible)+'">['+label+']</button>';
};
function sourceRecords(data){
 if(!Array.isArray(data.sources))return [];
 return data.sources.map((row,i)=>{
  const item=row&&typeof row==='object'&&!Array.isArray(row)?row:{};
  const resource=cleanTitle(typeof row==='string'?row:item.resource||item.url||item.source_ref);
  return {number:i+1,id:typeof item.id==='string'?item.id:'',resource,title:cleanTitle(item.title)||resource||'Unnamed source',item};
 });
}
function exactInstant(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/i.test(value))return null;
 const d=new Date(value.slice(0,10)+'T00:00:00Z');
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==value.slice(0,10))return null;
 const n=Date.parse(value);return Number.isFinite(n)?n:null;
}
function readerTrust(data){
 const generation=data.generated===undefined?null:exactInstant(data.generated?.at);
 const current=(Array.isArray(data.verified)?data.verified:data.verified?[data.verified]:[]).filter(v=>{
  const at=exactInstant(v?.at);
  return typeof v?.by==='string'&&v.by.trim()&&at!==null&&(data.generated===undefined||(generation!==null&&at>=generation));
 });
 return current.some(v=>/^human:.+/.test(v.by))?'Human-reviewed':current.length?'Machine-confirmed':'Unverified';
}
function evidenceContext(tokens,env,data){
 const sources=sourceRecords(data),sourceIds=new Map(),defs=env.okfFootnotes||new Map(),notes=new Map(),occurrences=[],claims=[],bySource=new Map(),firstByLabel=new Map();
 const claimed=new Map(),duplicateClaims=new Set(),profileRows=Array.isArray(data['x-research-claims'])?data['x-research-claims']:[];
 for(const row of profileRows){
  const id=typeof row?.id==='string'?row.id:'';
  if(!id||!footnoteLabel.test(id))continue;
  if(claimed.has(id))duplicateClaims.add(id);else claimed.set(id,row);
 }
 for(const src of sources)if(src.id){
  if(!sourceIds.has(src.id))sourceIds.set(src.id,[]);
  sourceIds.get(src.id).push(src);
 }
 // Count exact markers before hiding anything. Unknown/duplicate/inconsistent
 // claims remain as authored; only a clearly mapped technical prefix disappears.
 const markerCounts=new Map();
 function marker(node){return node.type==='inline'?node.content.match(/^claim:([^\s]+)\s+-\s+/u):null}
 for(const node of tokens){const m=marker(node);if(m)markerCounts.set(m[1],(markerCounts.get(m[1])||0)+1)}
 for(const node of tokens){
  if(node.type!=='inline')continue;
  let claim=null;
  const match=marker(node),decl=match&&claimed.get(match[1]);
  const refs=(node.children||[]).filter(t=>t.type==='okf_footnote_reference');
  const rows=decl&&sourceIds.get(decl.source_id)||[];
  const first=node.children?.[0];
  if(decl&&markerCounts.get(match[1])===1&&!duplicateClaims.has(match[1])&&rows.length===1&&
     (decl.source_ref===undefined||(typeof decl.source_ref==='string'&&decl.source_ref===rows[0].resource))&&refs.some(t=>t.meta.label===rows[0].id)&&
     first?.type==='text'&&first.content.startsWith(match[0])){
   first.content=first.content.slice(match[0].length);
   claim={id:match[1],kind:cleanTitle(decl.kind),source:rows[0],occurrences:[]};claims.push(claim);
  }
  const context=(node.children||[]).map(c=>c.type==='okf_footnote_reference'?'':c.content||'').join('').trim().slice(0,600);
  for(const t of refs){
   const label=t.meta.label,rows=sourceIds.get(label)||[],definitions=defs.get(label)||[];
   const occurrence=occurrences.length+1;
   let kind='unresolved',number=occurrence,target='evidence-unresolved',accessible='Unresolved citation: '+label,reason='';
   if(rows.length>1)reason='Several sources use this ID';
   else if(definitions.length>1)reason='Several footnote definitions use this label';
   else if(rows.length===1&&!rows[0].resource)reason='The source resource is missing';
   else if(rows.length===1){
    kind='source';number=rows[0].number;target='evidence-source-'+number;accessible='Source '+number+': '+rows[0].title+(definitions.length?'':' (footnote definition missing)');
   }else if(definitions.length===1){
    if(!notes.has(label))notes.set(label,{number:notes.size+1,label,text:definitions[0],occurrences:[]});
    const n=notes.get(label);kind='note';number=n.number;target='evidence-note-'+number;accessible='Note '+number;n.occurrences.push(occurrence);
   }else reason='No matching source or note';
   Object.assign(t.meta,{occurrence,kind,number,target,accessible,reason});
   const record={...t.meta,context};occurrences.push(record);
   if(!firstByLabel.has(label))firstByLabel.set(label,record);
   if(kind==='source'){if(!bySource.has(number))bySource.set(number,[]);bySource.get(number).push(record)}
   if(claim)claim.occurrences.push(record);
  }
 }
 return {sources,sourceIds,defs,notes,occurrences,claims,bySource,firstByLabel};
}
function focusEvidence(id){
 const el=byId(id);if(!el)return;
 const details=el.closest('details');if(details)details.open=true;
 if(!el.matches('button,a[href],input,select,textarea,summary,[tabindex]'))el.tabIndex=-1;el.focus({preventScroll:true});el.scrollIntoView({block:'nearest'});
}
function evidenceButton(host,text,label,target,cls='evidence-action'){
 const b=put('button',text,host,cls);b.type='button';b.setAttribute('aria-label',label);
 b.onclick=()=>focusEvidence(target);return b;
}
function sourcePresentation(src,entry,index){
 const r=src.resource,target=r&&resolveRef(r,entry,index);
 if(target?.url)return {label:'Web',target};
 if(target)return {label:'Local page',target};
 if(!r)return {label:'Missing resource'};
 // We cannot determine existence of non-Markdown assets from the reader catalog.
 // Do not grant generic filesystem or opaque URI access.
 if(/^doc:/i.test(r))return {label:'Source locator · not directly openable'};
 if(/^[\w+.-]+:|^\/\//u.test(r))return {label:'Resource · not directly openable'};
 if(/^(?:\.\/|\.\.\/|\/)|[\\/]|\.[a-z0-9]{1,10}(?:#.*)?$/i.test(r))
  return {label:/\.md(?:#.*)?$/i.test(r)?'Local page unavailable':'Local locator · not directly openable'};
 return {label:'Scope / source description'};
}
function renderEvidence(data,evidence,entry,index,panel){
 const {sources,sourceIds,defs,notes,occurrences,claims,bySource,firstByLabel}=evidence;
 const summary=byId('readerEvidenceSummary')||put('div','',byId('readDescription').parentElement,'reader-evidence-summary');
 summary.id='readerEvidenceSummary';summary.replaceChildren();
 const lifecycle=cleanTitle(data.status)||'stable';
 put('span',lifecycle[0].toUpperCase()+lifecycle.slice(1),summary,'evidence-chip');
 put('span',readerTrust(data),summary,'evidence-chip');
 const stale=exactInstant(data.stale_after);
 if(stale!==null&&Date.now()>=stale)put('span','Stale',summary,'evidence-chip evidence-warning');
 if(sources.length)put('span',sources.length+' '+(sources.length===1?'source':'sources'),summary,'evidence-chip');
 if(sources.length){
  const block=put('section','',panel,'reference-block');
  put('h3','Sources',block);
  for(const src of sources){
   const card=put('div','',block,'evidence-source');
   card.id='evidence-source-'+src.number;card.tabIndex=-1;
   const presentation=sourcePresentation(src,entry,index);
   const title=put('div','',card,'evidence-source-heading');
   put('span','['+src.number+']',title,'evidence-source-number');
   if(presentation.target){const a=put('a',src.title,title);a.dataset.okfRef=src.resource;a.href='#'}
   else put('span',src.title,title);
   put('div',presentation.label,card,'evidence-source-kind');
   if(src.resource&&src.resource!==src.title)put('div',src.resource,card,'evidence-resource');
   const author=cleanTitle(src.item.author),modified=cleanTitle(src.item.last_modified);
   if(author)put('div','Author: '+author,card,'evidence-meta');
   if(modified)put('div','Updated: '+modified,card,'evidence-meta');
   if(typeof src.item.usage_count==='number'&&Number.isFinite(src.item.usage_count)&&src.item.usage_count>=0){
    const window=src.item.usage_window||data.usage_window,from=cleanTitle(window?.from),to=cleanTitle(window?.to);
    put('div','Usage: '+src.item.usage_count+(from&&to?' ('+from+' – '+to+')':' (window not supplied)'),card,'evidence-meta');
   }
   if(src.id&&(sourceIds.get(src.id)||[]).length>1)put('div','Duplicate source ID: '+src.id,card,'evidence-warning');
   if(!src.resource)put('div','A source resource is required.',card,'evidence-warning');
   const cites=bySource.get(src.number)||[];
   if(cites.length){
    const nav=put('div','',card,'evidence-backlinks');
    for(const o of cites)evidenceButton(nav,'↩ '+o.occurrence,'Return to citation '+o.occurrence,'citation-'+o.occurrence);
   }
  }
 }
 if(notes.size){
  const block=put('section','',panel,'reference-block');
  put('h3','Notes',block);
  for(const n of notes.values()){
   const card=put('div','',block,'evidence-source');card.id='evidence-note-'+n.number;card.tabIndex=-1;
   put('strong','Note '+n.number,card);
   // Render the author's note as inert text; arbitrary resource links are never opened.
   put('div',n.text,card,'evidence-note-text');
   for(const o of n.occurrences)evidenceButton(card,'↩ '+o,'Return to note reference '+o,'citation-'+o);
  }
 }
 const unmapped=occurrences.filter(o=>o.kind==='unresolved');
 const missingDefinitions=occurrences.filter(o=>o.kind==='source'&&!defs.has(o.label));
 const orphanDefs=[...defs].filter(([label])=>!firstByLabel.has(label));
 if(unmapped.length)put('span',unmapped.length+' unresolved',summary,'evidence-chip evidence-warning');
 if(missingDefinitions.length)put('span','Missing note definitions',summary,'evidence-chip evidence-warning');
 if(sources.length||occurrences.length||orphanDefs.length||claims.length||data.verified||data.generated){
  const details=put('details','',panel,'reference-block evidence-details');
  details.id='evidence-details';
  const title='Evidence details'+(occurrences.length?' ('+occurrences.length+')':'');
  put('summary',title,details);
  if(unmapped.length||missingDefinitions.length){
   const warnings=put('div','',details,'evidence-warning');warnings.id='evidence-unresolved';warnings.tabIndex=-1;
   for(const o of unmapped)put('p',o.label+': '+o.reason+'.',warnings);
   for(const o of missingDefinitions)put('p',o.label+': Footnote definition missing.',warnings);
  }
  if(data.generated){const at=cleanTitle(data.generated?.at),by=cleanTitle(data.generated?.by);if(at||by)put('p','Generated: '+[by,at].filter(Boolean).join(' · '),details)}
  const events=Array.isArray(data.verified)?data.verified:data.verified?[data.verified]:[];
  for(const event of events){const by=cleanTitle(event?.by),at=cleanTitle(event?.at);if(by||at)put('p','Verification record: '+[by,at].filter(Boolean).join(' · '),details)}
  if(sources.some(src=>src.id)){const ids=put('div','',details,'evidence-claim');put('strong','Source identifiers',ids);for(const src of sources)if(src.id)put('div','['+src.number+'] '+src.id,ids,'evidence-meta')}
  for(const claim of claims){
   const item=put('div','',details,'evidence-claim');
   put('strong',claim.id,item);
   if(claim.kind)put('div','Authored kind: '+claim.kind,item,'evidence-meta');
   put('div','Source '+claim.source.number+' · '+claim.source.id,item);
  }
  for(const o of occurrences){
   const item=put('div','',details,'evidence-claim');
   put('strong',(o.kind==='source'?'Source '+o.number:o.kind==='note'?'Note '+o.number:'Unresolved')+' · '+o.label,item);
   if(o.context)put('p',o.context.slice(0,600),item);
   if(o.reason)put('div',o.reason,item,'evidence-warning');
   // Retain authored definition text once as provenance detail, not another
   // literal footnote in the reading flow. Duplicate/unmapped definitions visible.
   const definition=defs.get(o.label)||[];
   if(firstByLabel.get(o.label)===o&&o.kind!=='note')for(const text of definition)put('div',text,item,'evidence-note-text');
   evidenceButton(item,'↩ Return to text','Return to citation '+o.occurrence,'citation-'+o.occurrence);
  }
  for(const [label,texts] of orphanDefs){
   put('strong','Unreferenced note: '+label,details);
   for(const text of texts)put('div',text,details,'evidence-note-text');
  }
  const show=evidenceButton(summary,title,title,'evidence-details');show.setAttribute('aria-controls','evidence-details');show.setAttribute('aria-expanded','false');show.onclick=()=>{if(details.open)details.open=false;else focusEvidence('evidence-details')};
  details.addEventListener('toggle',()=>show.setAttribute('aria-expanded',String(details.open)));
 }
}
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
  const target=index.byId.get(withoutHash);return target&&!target.path.split('/').some(part=>part.startsWith('.'))?{...target,anchor}:null;
 }
 if(/^[\w+.-]+:|^\/\//.test(withoutHash)||withoutHash.includes('?'))return null;
 if(!withoutHash)return anchor?{path:entry.path,title:entry.title,anchor}:null;
 const parts=withoutHash.startsWith('/')?[]:entry.path.split('/').slice(0,-1);
 for(const raw of withoutHash.split('/')){
  if(!raw)continue;
  const part=decode(raw);
  if(part===null||/[/\\:\u0000-\u001f]/.test(part))return null;
  if(part==='.')continue;
  if(part==='..'){if(!parts.length)return null;parts.pop()}else {if(part.startsWith('.'))return null;parts.push(part)}
 }
 const path=parts.join('/'), target=index.byPath.get(path)||(!/\.md$/i.test(path)?index.byPath.get(path+'.md')||index.byPath.get(path?path+'/index.md':'index.md'):undefined);
 return target?{...target,anchor}:null;
}
let tiledIndex=null;
async function catalogIndex(id,generation,expectedGeneration=null){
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
  const promise=invoke('bundle_pages',{repoId:id,expectedGeneration}).then(pages=>{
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
 const evidence=evidenceContext(tokens,env,data);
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
 renderEvidence(data,evidence,entry,index,panel);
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
 const related=[], external=[], unavailable=[], seen=new Set();
 const keyFor=(href,target)=>target?.path?target.path+'#'+(target.anchor||''):target?.url||href;
 for(const href of groupLinks)seen.add(keyFor(href,resolveRef(href,entry,index)));
 for(const src of evidence.sources)if(src.resource)seen.add(keyFor(src.resource,resolveRef(src.resource,entry,index)));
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
 for(const b of [...content.querySelectorAll('[data-evidence-citation]'),...panel.querySelectorAll('[data-evidence-citation]')]){
  const occurrence=evidence.occurrences[Number(b.dataset.evidenceCitation)-1];
  b.onclick=()=>focusEvidence(occurrence.target);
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
