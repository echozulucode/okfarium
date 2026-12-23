'use strict';
const $=id=>document.getElementById(id), canvas=$('canvas'), ctx=canvas.getContext('2d');
const store=new Map(), pending=new Map();
const kinds=['Reference','Evidence','Replacement','Navigation'];
let manifest=null,w=1,h=1,dpr=1,cx=0,cy=0,scale=1,fitScale=1,followingFit=true;
let serial=0, frame=0, busy=false, selected=null, pickedEdge=null, kind=null;
let timer=0, searchToken=0, inspectorToken=0, wanted={stamp:'',keys:[],level:0};
let mapMode=false, mapChoice=null, mapGroup=null, mapToken=0, mapScroll=0, mapNext=null;
let hoverGroup=null, hoverNode=null, focusGroup=null, pointer=null, motion=null, pan=null;
let liveNodes=[], liveLines=[], liveGroups=[], labelHits=[], tileFailure='', lastTiles=[];
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const maxStore=48, fileFormat=new Intl.NumberFormat();
const number=n=>fileFormat.format(n);
const parentSend=payload=>parent.postMessage({...payload,channel:'okf-tiled'},'*');
function request(data){
 const id=++serial;
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{pending.delete(id);reject(new Error('The graph request timed out.'))},90000);
  pending.set(id,{resolve,reject,timer});parentSend({type:'query',id,data});
 });
}
window.addEventListener('message',ev=>{
 if(ev.source!==parent||ev.data?.channel!=='okf-tiled')return;
 const d=ev.data;
 if(d.type==='manifest'&&d.value?.schemaVersion==='okfarium-tiled/1'){
  for(const wait of pending.values()){clearTimeout(wait.timer);wait.reject(new Error('Graph refreshed.'))}
  pending.clear();
  manifest=d.value;store.clear();wanted={stamp:'',keys:[],level:0};lastTiles=[];pickedEdge=null;selected=null;tileFailure='';
  hoverGroup=null;hoverNode=null;focusGroup=null;pointer=null;hideTip();++searchToken;++inspectorToken;$('search').value='';closeInspect();
  $('counts').textContent=number(manifest.counts.concepts)+' concepts · '+number(manifest.counts.conceptEdges)+' concept links · '+number(manifest.counts.occurrences)+' occurrences';
  $('counts').title='Occurrences include navigation and repeated links.';
  $('refresh').disabled=false;note(manifest.counts.concepts?'':'No concepts in this bundle.');
  resetMap();
  setMapMode(mapChoice??false);
  return;
 }
 if(d.type==='show-full'&&manifest){if(mapMode)selectFullGraph();return}
 if(d.type==='reply'&&Number.isSafeInteger(d.id)){
  const wait=pending.get(d.id);if(!wait)return;
  clearTimeout(wait.timer);pending.delete(d.id);
  if(d.error)wait.reject(new Error(d.error));else wait.resolve(d.value);
 }
});
function el(tag,text,host,cls){const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;host.append(n);return n}
const note=text=>{$('notice').textContent=text;$('notice').hidden=!text};
function drawSoon(){if(!frame)frame=requestAnimationFrame(draw)}
const color=key=>{
 let v=colorCache.get(key);
 if(!v){v=bundleCategory.color(key);colorCache.set(key,v)}
 return v;
};
const colorCache=new Map();
const screen=([x,y])=>[(x-cx)*scale+w/2,(y-cy)*scale+h/2];
const world=(x,y)=>[(x-w/2)/scale+cx,(y-h/2)/scale+cy];
function clampCamera(){
 const [, ,bw,bh]=manifest.bounds;
 cx=Math.min(bw,Math.max(0,cx));cy=Math.min(bh,Math.max(0,cy));
}
function fit(){
 if(!manifest)return;
 motion=null;focusGroup=null;hoverGroup=null;hoverNode=null;hideTip();
 const [, ,bw,bh]=manifest.bounds;
 fitScale=Math.min(1,Math.max(.005,Math.min((w-20)/bw,(h-20)/bh)));
 scale=fitScale;cx=bw/2;cy=bh/2;followingFit=true;drawSoon();
}
function resize(){
 const box=canvas.getBoundingClientRect();
 w=Math.max(1,box.width);h=Math.max(1,box.height);dpr=Math.min(2,devicePixelRatio||1);
 canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
 if(!manifest)return;
 const [, ,bw,bh]=manifest.bounds;
 fitScale=Math.min(1,Math.max(.005,Math.min((w-20)/bw,(h-20)/bh)));
 if(followingFit)fit();else{clampCamera();drawSoon()}
}
new ResizeObserver(resize).observe(canvas);
function zoom(factor,x=w/2,y=h/2){
 if(!manifest)return;
 motion=null;
 const [wx,wy]=world(x,y);
 scale=Math.max(fitScale,Math.min(6,scale*factor));followingFit=Math.abs(scale-fitScale)<1e-6;
 if(followingFit){fit();return}
 cx=wx-(x-w/2)/scale;cy=wy-(y-h/2)/scale;
 clampCamera();drawSoon();
}
function tilesWanted(){
 const level=scale>=1.17?0:scale>=.57?1:2,size=manifest.tileSizes[level];
 const [x0,y0]=world(0,0),[x1,y1]=world(w,h),[, ,bw,bh]=manifest.bounds;
 const keys=[];
 for (let y=Math.max(0,Math.floor(y0/size));y<=Math.floor(Math.min(bh,y1)/size);y++)
  for(let x=Math.max(0,Math.floor(x0/size));x<=Math.floor(Math.min(bw,x1)/size);x++)keys.push([x,y]);
 keys.sort((a,b)=>Math.hypot((a[0]+.5)*size-cx,(a[1]+.5)*size-cy)-Math.hypot((b[0]+.5)*size-cx,(b[1]+.5)*size-cy));
 return {level,keys:keys.slice(0,32),trimmed:keys.length>32,stamp:[manifest.generation,level,kind??'-',pickedEdge??'-',selected?.path??'-'].join('/')};
}
function keyOf(view,key){return view.stamp+'/'+key.join(',')}
function tileGet(view,key){
 const k=keyOf(view,key),v=store.get(k);
 if(v){store.delete(k);store.set(k,v)}
 return v;
}
async function fetchTiles(){
 if(busy||!wanted.keys.length||tileFailure)return;
 const view=wanted, keys=view.keys.filter(k=>!store.has(keyOf(view,k))).slice(0,8);
 if(!keys.length)return;
 const g=manifest.generation;busy=true;
 try{
  const {tiles}=await request({op:'tiles',level:view.level,keys,kind,selected:pickedEdge,focus:selected?.path??null});
  if(g!==manifest?.generation||view.stamp!==wanted.stamp)return;
  for(const tile of tiles)store.set(keyOf(view,tile.key),tile);
  while(store.size>maxStore)store.delete(store.keys().next().value);
 }catch(e){if(g===manifest?.generation&&wanted.stamp===view.stamp){tileFailure=e.message;note(tileFailure)}}
 finally{busy=false;drawSoon()}
}
const mix=(a,b,t)=>a+(b-a)*t;
function smooth(a,b,v){
 const t=Math.max(0,Math.min(1,(v-a)/(b-a)));return t*t*(3-2*t);
}
function centerOf({bounds:[x,y,ww,hh]}){return [x+ww/2,y+hh/2]}
function groupShape(group){
 const [x,y]=screen(centerOf(group)), radius=Math.max(6,group.bounds[2]*scale/2);
 if(x+radius<0||y+radius<0||x-radius>w||y-radius>h)return null;
 const active=hoverGroup===group.key||focusGroup===group.key;
 ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);
 ctx.fillStyle=color(group.key);ctx.globalAlpha=active?.20:.12;ctx.fill();
 ctx.strokeStyle=color(group.key);ctx.globalAlpha=active?.94:.48;ctx.lineWidth=active?1.6:1;ctx.stroke();
 ctx.globalAlpha=1;
 return {group,x,y,radius,active};
}
function drawLine(segment,stroke,width,alpha,curve=false){
 const a=screen(segment.slice(0,2)),b=screen(segment.slice(2));
 ctx.beginPath();ctx.moveTo(...a);
 if(curve){
  const dx=b[0]-a[0],dy=b[1]-a[1];
  ctx.quadraticCurveTo((a[0]+b[0])/2-dy*.12,(a[1]+b[1])/2+dx*.12,...b);
 }else ctx.lineTo(...b);
 ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.globalAlpha=alpha;ctx.stroke();ctx.globalAlpha=1;
 return [...a,...b];
}
function animateTo(group){
 focusGroup=group.key;
 const to=centerOf(group), d=group.bounds[2];
 const target=Math.max(Math.min(6,fitScale*1.15),Math.min(2.25,Math.min(w,h)/d*.58));
 followingFit=false;
 if(reducedMotion.matches){[cx,cy]=to;scale=target;motion=null}
 else motion={from:[cx,cy,scale],to:[...to,target],start:performance.now()};
 drawSoon();
}
function groupLabels(groups,blend){
 const list=[];
 for(const g of groups){
  const {group,x,y,radius,active}=g;
  const label=groupName(group.key);
  if(radius<8&&!active)continue;
  const multi=radius>=56&&blend<.75;
  list.push({group,x,y:y-mix(0,Math.max(0,radius-18),blend),label,
   meta:multi?number(group.count)+(group.count===1?' concept':' concepts'):'',
   tint:color(group.key),priority:active?4:2,weight:group.count,alpha:1,
   limit:active?340:Math.max(150,Math.min(250,radius*2.7))});
 }
 return list;
}
const labelWidths=new Map();
function labelWidth(label,font){
 const key=font+'\u0000'+label;
 if(!labelWidths.has(key)){
  if(labelWidths.size>=2500)labelWidths.clear();
  ctx.font=font;labelWidths.set(key,Math.ceil(ctx.measureText(label).width));
 }
 return labelWidths.get(key);
}
const shortenedLabels=new Map();
function shortenLabel(label,font,limit){
 if(!limit||labelWidth(label,font)<=limit)return label;
 const key=font+'\u0000'+limit+'\u0000'+label;
 if(shortenedLabels.has(key))return shortenedLabels.get(key);
 const tokens=Array.from(label);
 let low=0,high=tokens.length;
 while(low<high){
  const mid=Math.ceil((low+high)/2);
  if(labelWidth(tokens.slice(0,mid).join('')+'…',font)<=limit)low=mid;
  else high=mid-1;
 }
 const value=tokens.slice(0,low).join('').trimEnd()+'…';
 if(shortenedLabels.size>=2500)shortenedLabels.clear();
 shortenedLabels.set(key,value);return value;
}
function paintLabels(candidates){
 labelHits=[];
 candidates.sort((a,b)=>b.priority-a.priority||b.weight-a.weight);
 const placed=[];
 for(const l of candidates){
  if(placed.length>=120)break;
  const font=l.group?'600 12px system-ui':'11px system-ui';
  const display=shortenLabel(l.label,font,l.limit&&Math.floor(l.limit/12)*12);
  const ww=Math.max(labelWidth(display,font),l.meta?labelWidth(l.meta,'11px system-ui'):0)+12;
  const hh=l.meta?34:19;
  for(const delta of l.group?[0,-20,20]:[0]){
   const x=Math.max(5,Math.min(w-ww-5,l.x-(l.group?ww/2:0))), y=l.y-hh/2+delta;
   if(y<5||y+hh>h-7||ww>w-10||placed.some(b=>x<b.x+b.w+3&&b.x<x+ww+3&&y<b.y+b.h+2&&b.y<y+hh+2))continue;
   const box={x,y,w:ww,h:hh,group:l.group};placed.push(box);
   if(l.group)labelHits.push(box);
   ctx.fillStyle='#0e1723';ctx.globalAlpha=l.alpha*.86;
   ctx.beginPath();ctx.roundRect(x,y,ww,hh,5);ctx.fill();
   ctx.font=font;ctx.textBaseline='middle';ctx.globalAlpha=l.alpha;ctx.fillStyle=l.tint;
   ctx.fillText(display,x+6,y+(l.meta?10:hh/2));
   if(l.meta){ctx.font='11px system-ui';ctx.fillStyle='#c1cddd';ctx.fillText(l.meta,x+6,y+24)}
   ctx.globalAlpha=1;
   break;
  }
 }
}
function draw(now){
 frame=0;if(!manifest||mapMode)return;
 if(motion){
  const t=Math.max(0,Math.min(1,(now-motion.start)/320)), ease=1-Math.pow(1-t,3);
  cx=mix(motion.from[0],motion.to[0],ease);cy=mix(motion.from[1],motion.to[1],ease);
  scale=motion.from[2]*Math.pow(motion.to[2]/motion.from[2],ease);
  if(t===1)motion=null;else drawSoon();
 }
 ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
 const start=Math.max(.22,fitScale*1.06), end=Math.max(.60,fitScale*1.60);
 const blend=followingFit?0:selected||pickedEdge!==null?1:smooth(start,end,scale);
 const prefetch=!followingFit&&(scale>=start*.82||!!motion||blend>0);
 const next=prefetch?tilesWanted():{keys:[],stamp:''};
 wanted=next;
 const tiles=prefetch?wanted.keys.map(k=>tileGet(wanted,k)).filter(Boolean):[];
 const current=tiles.length>0, complete=current&&tiles.length===wanted.keys.length;
 if(complete)lastTiles=tiles;
 const shown=!prefetch?[]:current?[...tiles,...(complete?[]:lastTiles)]:lastTiles;
 const ink=blend;
 liveNodes=[];liveLines=[];liveGroups=[];
 const groups=manifest.groups;
 for(const [a,b,k,n] of manifest.summaries){
  if(kind!==null&&k!==kind||complete&&blend>=1)continue;
  const from=groups[a],to=groups[b];
  const focus=hoverGroup===from.key||hoverGroup===to.key;
  drawLine([...centerOf(from),...centerOf(to)],color(from.key),Math.min(2.4,.65+Math.log10(n)*.7),
   (hoverGroup?(focus?.68:.045):.16)*(complete?1-blend:1-blend*.65),true);
 }
 const visibleGroups=new Map(groups.map(g=>[g.key,g]));
 for(const tile of shown)for(const g of tile.groups)visibleGroups.set(g.key,g);
 for(const g of visibleGroups.values()){
  const geometry=groupShape(g);if(geometry)liveGroups.push(geometry);
 }
 const labels=groupLabels(liveGroups,blend);
 const exactTiles=new Set(tiles), nodeSet=new Set(), edgeIds=new Set(), highlighted=[], related=[];
 if(ink>.005){
  for(const tile of shown)for(const [id,k,line,isRelated] of tile.lines){
   if(kind!==null&&k!==kind&&id!==pickedEdge)continue;
   const exact=exactTiles.has(tile);
   const projected=drawLine(line,k===1?'#8ec6e9':k===2?'#f7af80':'#86a5c8',.75,(selected?.15:.27)*ink*(exact?1:.55));
   if(id===pickedEdge&&exact)highlighted.push(line);
   else if(exact&&isRelated&&selected&&pickedEdge===null)related.push(line);
   if(exact&&ink>.16){
    const [x,y,x2,y2]=projected;
    if(Math.max(x,x2)>=0&&Math.min(x,x2)<=w&&Math.max(y,y2)>=0&&Math.min(y,y2)<=h){
     liveLines.push({id,coords:projected});edgeIds.add(id);
    }
   }
  }
  for(const line of related)drawLine(line,'#b1dbe7',1.3,.68);
  for(const line of highlighted)drawLine(line,'#fff1a2',2.6,1);
  for(const tile of shown)for(const n of tile.nodes){
   if(!nodeSet.has(n.path)){nodeSet.add(n.path);drawNode(n,exactTiles.has(tile)&&ink>.16,ink,labels)}
  }
 }
 if(selected&&!nodeSet.has(selected.path))drawNode(selected,true,1,labels);
 paintLabels(labels);
 refreshTip();
 const hasLimits=tiles.some(t=>t.limited)||wanted.trimmed;
 $('mode').textContent=blend<.38?
  'Category overview · click a circle or zoom to see concepts'+(groups.length<manifest.totalGroups||manifest.overviewDrawn<manifest.overviewEdgeCount?' · some groups or connections summarized':''):
  number(liveNodes.length)+' visible concepts · '+number(edgeIds.size)+' visible links'+
   (hasLimits?' · zoom or inspect exact links':!complete&&!tileFailure?' · loading detail':'');
 void fetchTiles();
}
function drawNode(n,pickable,alpha,labels){
 const [x,y]=screen(n.point);if(x<-9||y<-9||x>w+9||y>h+9)return;
 const active=selected?.path===n.path, hovered=hoverNode===n.path;
 ctx.beginPath();ctx.arc(x,y,active||hovered?5.5:Math.min(4.2,1.8+scale),0,Math.PI*2);
 ctx.fillStyle=color(bundleCategory.key(n.path));ctx.globalAlpha=active||hovered?1:alpha;ctx.fill();
 if(active||hovered){ctx.lineWidth=1.5;ctx.strokeStyle='#fff3a8';ctx.stroke()}
 ctx.globalAlpha=1;
 const names=smooth(1.06,1.85,scale)*alpha;
 if(active||hovered||names>.05)labels.push({label:n.title,x:x+7,y,tint:'#e4edf6',
  priority:active||hovered?5:1,weight:0,alpha:active||hovered?1:names});
 if(pickable)liveNodes.push({node:n,x,y});
}
function nodeAt(x,y){
 let best=null,distance=8;
 for(const n of liveNodes){
  const d=Math.hypot(n.x-x,n.y-y);
  if(d<distance){best=n.node;distance=d}
 }
 return best;
}
function groupAt(x,y){
 const label=labelHits.find(b=>x>=b.x&&x<=b.x+b.w&&y>=b.y&&y<=b.y+b.h);
 return label?.group??liveGroups.find(g=>Math.hypot(x-g.x,y-g.y)<=g.radius)?.group;
}
function hideTip(){$('cluster-tip').hidden=true}
function refreshTip(){
 if(!pointer||pan||motion||mapMode){hideTip();return}
 const [x,y]=pointer, n=nodeAt(x,y), g=groupAt(x,y);
 const tip=$('cluster-tip');
 if(!n&&!g){hideTip();return}
 const label=n?n.title+' · '+groupName(bundleCategory.key(n.path)):groupName(g.key)+' · '+number(g.count)+(g.count===1?' concept':' concepts');
 if(tip.textContent!==label)tip.textContent=label;
 tip.hidden=false;tip.style.left=Math.max(5,Math.min(w-tip.offsetWidth-7,x+14))+'px';
 tip.style.top=Math.max(5,y>h-44?y-38:y+15)+'px';
}
function distTo(x,y,[a,b,c,d]){
 const dx=c-a,dy=d-b,len=dx*dx+dy*dy;
 const t=len?Math.min(1,Math.max(0,((x-a)*dx+(y-b)*dy)/len)):0;
 return Math.hypot(x-(a+t*dx),y-(b+t*dy));
}
function clicked(x,y){
 const node=nodeAt(x,y);
 if(node){choose(node,false);return}
 const edge=liveLines.map(e=>[distTo(x,y,e.coords),e.id]).filter(r=>r[0]<=5).sort((a,b)=>a[0]-b[0])[0];
 if(edge){inspectEdge({id:edge[1]});return}
 const group=groupAt(x,y);if(group)animateTo(group);
}
canvas.addEventListener('pointerdown',e=>{
 if(!manifest||e.button!==0)return;
 motion=null;canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId);
 pan={id:e.pointerId,x:e.offsetX,y:e.offsetY,cx,cy,moved:false};hideTip();
});
canvas.addEventListener('pointermove',e=>{
 if(!manifest)return;
 pointer=[e.offsetX,e.offsetY];
 if(pan?.id!==e.pointerId){
  const n=nodeAt(...pointer)?.path??null, g=groupAt(...pointer)?.key??null;
  if(n!==hoverNode||g!==hoverGroup){hoverNode=n;hoverGroup=g;drawSoon()}
  refreshTip();return;
 }
 const dx=e.offsetX-pan.x,dy=e.offsetY-pan.y;
 if(Math.abs(dx)+Math.abs(dy)>4)pan.moved=true;
 if(pan.moved){canvas.classList.add('dragging');followingFit=false;cx=pan.cx-dx/scale;cy=pan.cy-dy/scale;clampCamera();drawSoon()}
});
function endPan(e,cancel){
 if(pan?.id!==e.pointerId)return;
 if(!cancel&&!pan.moved)clicked(e.offsetX,e.offsetY);
 pan=null;canvas.classList.remove('dragging')
}
canvas.addEventListener('pointerleave',()=>{pointer=null;hoverGroup=null;hoverNode=null;hideTip();drawSoon()});
canvas.addEventListener('pointerup',e=>endPan(e,false));
canvas.addEventListener('pointercancel',e=>endPan(e,true));
canvas.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(-Math.max(-350,Math.min(350,e.deltaY))*.002),e.offsetX,e.offsetY)},{passive:false});
canvas.addEventListener('keydown',e=>{
 if(!manifest)return;
 const step=(e.shiftKey?200:70)/scale;
 if(e.key==='+'||e.key==='=')zoom(1.35);
 else if(e.key==='-')zoom(1/1.35);
 else if(e.key==='Home')fit();
 else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){
  motion=null;
  if(e.key==='ArrowLeft')cx-=step;if(e.key==='ArrowRight')cx+=step;if(e.key==='ArrowUp')cy-=step;if(e.key==='ArrowDown')cy+=step;
  followingFit=false;clampCamera();drawSoon()
 }else return;
 e.preventDefault();
});
$('fit').onclick=fit;$('plus').onclick=()=>zoom(1.35);$('minus').onclick=()=>zoom(1/1.35);
$('filter').onchange=()=>{kind=$('filter').value===''?null:Number($('filter').value);tileFailure='';note('');drawSoon()};
const map=$('group-map'), groupCards=$('map-groups'), pageCards=$('map-pages'), mapStatus=$('map-status');
function groupName(key){
 if(manifest?.categories&&Object.hasOwn(manifest.categories,key))return bundleCategory.name(key,manifest.categories);
 if(key==='(root)')return bundleCategory.name(key);
 const acronyms=new Set(['ai','c2000','dsp','fpga','gpu','hdl','io','rf','soc','v2x']);
 return key.split(/[-_ ]+/u).filter(Boolean).map(word=>acronyms.has(word.toLowerCase())?
  word.toUpperCase():word[0].toUpperCase()+word.slice(1)).join(' ')||key;
}
function resetMap(){
 ++mapToken;mapGroup=null;mapNext=null;mapScroll=0;
 groupCards.replaceChildren();pageCards.replaceChildren();
}
function mapHeading(){
 groupCards.hidden=!!mapGroup;pageCards.hidden=!mapGroup;
 $('map-back').hidden=!mapGroup;
 $('map-title').textContent=mapGroup?groupName(mapGroup):'Bundle groups';
 $('map-intro').textContent=mapGroup?'Choose a concept to open its article.':
  number(manifest.totalGroups)+' groups · '+number(manifest.counts.concepts)+' concepts'+
  (manifest.counts.conceptEdges===0?' · No links between concepts':'');
}
function setMapMode(next){
 mapMode=!!next&&manifest.totalGroups>0;
 $('map-toggle').hidden=manifest.totalGroups===0;
 $('map-toggle').textContent=mapMode?'Back to full graph':'Group map';
 $('graph-tools').hidden=mapMode;$('filter').hidden=mapMode;
 canvas.hidden=mapMode;$('mode').hidden=mapMode;
 map.hidden=!mapMode;hideTip();
 if(!mapMode){resize();fit();return}
 wanted={keys:[],stamp:''};
 mapHeading();
 if(!groupCards.childElementCount&&!mapGroup)void loadMap(0);
}
function mapCard(host,label,key,meta,activate){
 const b=action(host,'',activate);b.className='map-card';
 b.style.setProperty('--accent',color(key));
 el('strong',label,b);if(meta)el('small',meta,b);
 return b;
}
async function loadMap(offset){
 const key=mapGroup, token=++mapToken, host=key?pageCards:groupCards;
 $('map-more').hidden=true;mapStatus.textContent=offset?'Loading more.':key?'Loading concepts.':'Loading groups.';
 try{
  const r=await request(key?{op:'mapPages',group:key,offset}:{op:'mapGroups',offset});
  if(token!==mapToken)return false;
  const fragment=document.createDocumentFragment();
  for(const row of r.rows){
   if(key){
    const b=mapCard(fragment,row.title,key,null,()=>openArticle(row.path,row.title));
    b.dataset.path=row.path;b.title=row.path;
   }else{
    const b=mapCard(fragment,groupName(row.key),row.key,number(row.count)+(row.count===1?' concept':' concepts'),
     ()=>void enterGroup(row.key));b.dataset.group=row.key;b.title=row.key;
   }
  }
  host.append(fragment);
  mapStatus.textContent='';
  mapNext=r.nextOffset;
  $('map-more').hidden=mapNext===null;
  if(offset)host.children[offset]?.focus();
  return true;
 }catch(e){
  if(token!==mapToken)return false;
  mapStatus.textContent=e.message;
  mapNext=offset;$('map-more').textContent='Retry';$('map-more').hidden=false;
  return false;
 }
}
let overviewNext=null;
async function enterGroup(key,{focus=true,close=true}={}){
 if(mapGroup===null){
  mapScroll=map.scrollTop;overviewNext=mapNext;
 }
 if(close){++inspectorToken;++searchToken;closeInspect();$('search').value='';selected=null}
 mapGroup=key;mapNext=null;pageCards.replaceChildren();mapHeading();map.scrollTop=0;
 $('map-more').textContent='Show more';
 if(focus)$('map-title').focus({preventScroll:true});
 return loadMap(0);
}
function backToGroups(){
 const key=mapGroup;++mapToken;++inspectorToken;++searchToken;closeInspect();$('search').value='';selected=null;
 mapGroup=null;mapNext=overviewNext;mapStatus.textContent='';
 $('map-more').textContent='Show more';$('map-more').hidden=mapNext===null;
 mapHeading();map.scrollTop=mapScroll;
 const card=Array.from(groupCards.children).find(b=>b.dataset.group===key);
 (card||$('map-title')).focus({preventScroll:true});
 if(!groupCards.childElementCount)void loadMap(0);
}
async function showMatch(n){
 if(!mapMode){choose(n,true);return}
 const guard=++searchToken;
 const key=bundleCategory.key(n.path);
 if(key!==mapGroup)await enterGroup(key,{focus:false,close:false});
 if(guard!==searchToken||!mapMode||mapGroup!==key)return;
 for(const card of pageCards.children){
  if(card.dataset.path===n.path){card.scrollIntoView({block:'nearest'});card.classList.add('map-match')}
  else card.classList.remove('map-match');
 }
 choose(n,false);
 $('inspectTitle').tabIndex=-1;$('inspectTitle').focus({preventScroll:true});
}
function selectGraphMode(next){
 ++inspectorToken;++searchToken;closeInspect();$('search').value='';selected=null;pickedEdge=null;
 mapChoice=next;setMapMode(next);
}
function selectFullGraph(){selectGraphMode(false)}
$('map-toggle').onclick=()=>selectGraphMode(!mapMode);
$('map-back').onclick=backToGroups;
$('map-more').onclick=()=>{
 if(mapNext===null)return;
 $('map-more').textContent='Show more';void loadMap(mapNext);
};
function drawer(title){
 $('inspect').hidden=false;$('details').setAttribute('aria-expanded','true');$('inspectTitle').textContent=title;
 const h=$('inspectBody');h.replaceChildren();$('inspect').scrollTop=0;return h;
}
function closeInspect(){$('inspect').hidden=true;$('details').setAttribute('aria-expanded','false')}
$('close').onclick=()=>{closeInspect();$('details').focus()};$('details').onclick=()=>{
 if(!$('inspect').hidden){closeInspect();return}
 if(selected)choose(selected,false);
 else if(mapMode)el('p','Select a concept to read it, or use search to inspect its links.',drawer('Graph details'));
 else el('p','Zoom into a category, or find a concept to inspect its incoming and outgoing links.',drawer('Graph details'))
};
function action(host,label,fn){const b=el('button',label,host);b.type='button';b.onclick=fn;return b}
function openArticle(path,title,line=undefined){parentSend({type:'open',path,title,line})}
function choose(n,center){
 ++searchToken;selected=n;pickedEdge=null;tileFailure='';note('');
 if(center){motion=null;focusGroup=bundleCategory.key(n.path);followingFit=false;[cx,cy]=n.point;scale=Math.max(1.65,scale);clampCamera()}
 drawSoon();
 const token=++inspectorToken,h=drawer(n.title);
 el('p',n.path,h,'crumb');action(h,'Open article',()=>openArticle(n.path,n.title));
 for(const [direction,title] of [['outgoing','Outgoing links'],['incoming','Incoming links']]){
  const group=el('section','',h);el('h3',title,group);void neighbors(group,n,direction,null,token)
 }
}
async function neighbors(host,node,direction,cursor,token){
 const wait=el('p','Loading links…',host);
 try{
  const result=await request({op:'neighbors',path:node.path,direction,cursor});
  if(token!==inspectorToken)return;
  wait.remove();
  if(!result.rows.length)el('p','No '+direction+' links.',host);
  for(const r of result.rows){
   const other=direction==='outgoing'?r.to:r.from;
   const a=action(host,r.relatedTitle||other,()=>inspectEdge(r));a.title=other;
   el('small',r.kind+' · '+number(r.occurrences)+' source '+(r.occurrences===1?'line':'occurrences'),a);
  }
  if(result.nextCursor)action(host,'More '+direction+' links',e=>{e.currentTarget.remove();void neighbors(host,node,direction,result.nextCursor,token)});
 }catch(e){if(token===inspectorToken)wait.textContent=e.message}
}
function inspectEdge(row){
 ++searchToken;pickedEdge=row.id;tileFailure='';note('');drawSoon();
 const token=++inspectorToken,h=drawer('Link evidence');
 if(selected)action(h,'Back to concept',()=>choose(selected,false));
 const title=el('p','Loading link…',h,'crumb');const body=el('section','',h);
 void evidence(body,title,row.id,null,token);
}
async function evidence(host,title,edge,cursor,token){
 const load=el('p','Loading evidence…',host);
 try{
  const r=await request({op:'evidence',edge,cursor});
  if(token!==inspectorToken)return;
  load.remove();const src=r.edge;
  title.textContent=src.from+' → '+src.to+' · '+src.kind;
  if(!r.rows.length)el('p','No source occurrences.',host);
  for(const row of r.rows){
   const section=el('div','',host);
   action(section,'Open source line '+row.line,()=>openArticle(src.from,src.from.split('/').at(-1),row.line));
   el('pre',row.excerpt+(row.excerptTruncated?'…':''),section);
  }
  if(r.nextCursor)action(host,'More occurrences',e=>{e.currentTarget.remove();void evidence(host,title,edge,r.nextCursor,token)});
 }catch(e){if(token===inspectorToken)load.textContent=e.message}
}
$('search').addEventListener('input',()=>{
 const q=$('search').value.trim(), token=++searchToken;
 clearTimeout(timer);if(!q){closeInspect();return}
 const h=drawer('Find concepts');++inspectorToken;el('p','Searching…',h);
 timer=setTimeout(async()=>{
  try{
   const r=await request({op:'find',query:q});if(token!==searchToken)return;
   h.replaceChildren();el('p',r.total?number(r.total)+' '+(r.total===1?'match':'matches')+(r.total>r.hits.length?' · first 40 shown':''):'No matching concepts.',h);
   const list=el('div','',h,'results');
   if(!mapMode){
    const words=q.toLowerCase().split(/[-_\s]+/u);
    for(const group of manifest.groups.filter(g=>words.every(w=>groupName(g.key).toLowerCase().includes(w))).slice(0,5)){
     const b=action(list,groupName(group.key),()=>{++searchToken;$('search').value='';closeInspect();canvas.focus();animateTo(group)});
     el('small',number(group.count)+(group.count===1?' concept':' concepts')+' in this group',b);
    }
   }
   for(const n of r.hits){const b=action(list,n.title,()=>void showMatch(n));el('small',n.path,b)}
  }catch(e){if(token===searchToken)h.textContent=e.message}
 },130)
});
$('search').addEventListener('keydown',e=>{
 if(e.key==='Enter'){const first=$('inspectBody').querySelector('.results button');if(first){e.preventDefault();first.click();if(!mapMode)canvas.focus()}}
});
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'){++inspectorToken;++searchToken;clearTimeout(timer);closeInspect();$('search').value='';selected=null;pickedEdge=null;tileFailure='';note('');drawSoon()}
});
$('refresh').onclick=async()=>{
 $('refresh').disabled=true;note('Checking for changes… You can keep using this graph.');
 try{await request({op:'refresh'})}
 catch(e){note('Refresh failed. Showing the last good graph. '+e.message)}
 finally{$('refresh').disabled=false}
};
