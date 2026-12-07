// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
'use strict';
document.addEventListener('contextmenu',event=>{if(!event.target.closest?.('#search'))event.preventDefault()});
function receive(event) {
 if(event.source!==window.parent || event.data?.type!=='okfarium-graph-projection') return;
 window.removeEventListener('message',receive);
 'use strict';
const $=id=>document.getElementById(id), d=event.data.data, ns='http://www.w3.org/2000/svg';
const colors=['#67e5bf','#8eb5ff','#ffc27d','#d8abff','#f596b1','#bae57e','#75d9f5','#ffa890','#97e0de','#d2bef8','#ffdb82','#a9c7ff'];
const concept=d.pages.filter(p=>p.kind==='concept').sort((a,b)=>a.path.localeCompare(b.path));
const directory=p=>p.path.includes('/')?p.path.split('/')[0]:'(root)';
const name=g=>g==='(root)'?'Bundle root':g.replace(/-/g,' ').replace(/^./,s=>s.toUpperCase());
const topics=new Map(), by=new Map(); for(const p of concept){const key=directory(p); if(!topics.has(key))topics.set(key,{key,nodes:[],edges:new Map(),color:colors[topics.size%colors.length]});p.group=topics.get(key);p.group.nodes.push(p);p.edges=[];by.set(p.path,p)}
const raw=d.links.filter(e=>e.kind!=='contents'&&by.has(e.from)&&by.has(e.to)), edgeIndex=new Map();
for(const e of raw){const key=JSON.stringify([e.from,e.to,e.kind]);if(!edgeIndex.has(key)){const edge={a:by.get(e.from),b:by.get(e.to),kind:e.kind,occ:[]};edgeIndex.set(key,edge);edge.a.edges.push(edge);if(edge.b!==edge.a)edge.b.edges.push(edge)}edgeIndex.get(key).occ.push(e)}
const edges=[...edgeIndex.values()], groups=[...topics.values()];
for(const e of edges){if(e.a.group!==e.b.group){for(const [a,b] of [[e.a.group,e.b.group],[e.b.group,e.a.group]])a.edges.set(b,(a.edges.get(b)||0)+1)}}
for(const type of [...new Set(edges.map(e=>e.kind))].sort())$('filter').add(new Option(type,type));
const dist=(x,y)=>Math.hypot(x,y), bound=(v,a,b)=>Math.min(b,Math.max(a,v));
let rng=431;const random=()=>((rng=(Math.imul(rng,1664525)+1013904223)>>>0)/4294967296);
function layout(){
 for(const [i,g] of groups.entries()){
  const slots=[];const width=Math.ceil(Math.sqrt(g.nodes.length))+1;
  for(let y=-width;y<=width;y++)for(let x=-width;x<=width;x++)slots.push({x:(x+(y%2)*.5)*23,y:y*20});
  slots.sort((a,b)=>dist(a.x,a.y)-dist(b.x,b.y)||a.y-b.y||a.x-b.x);g.slots=slots.slice(0,g.nodes.length);g.radius=Math.max(43,20+Math.max(...g.slots.map(p=>dist(p.x,p.y))));
  const r=groups.length===1?0:155+45*Math.sqrt(i),theta=i*2.39996323;g.x=Math.cos(theta)*r*1.16;g.y=Math.sin(theta)*r*.83;
 }
 for(let k=0;k<310;k++){
  for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++){const a=groups[i],b=groups[j],dx=b.x-a.x,dy=b.y-a.y,L=dist(dx,dy)||1,weight=a.edges.get(b)||0,min=a.radius+b.radius+43;const n=L<min?(L-min)*.22:weight?Math.min(.022,.004*Math.sqrt(weight))*(L-min):0;a.x+=dx/L*n;a.y+=dy/L*n;b.x-=dx/L*n;b.y-=dy/L*n;}
  for(const g of groups){g.x*=.998;g.y*=.998}
 }
 for(let pass=0;pass<65;pass++)for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++){const a=groups[i],b=groups[j],dx=b.x-a.x,dy=b.y-a.y,L=dist(dx,dy)||1,min=a.radius+b.radius+39;if(L<min){const step=(min-L)*.51;a.x-=dx/L*step;a.y-=dy/L*step;b.x+=dx/L*step;b.y+=dy/L*step}}
 for(const g of groups)g.nodes.slice().sort((a,b)=>b.edges.length-a.edges.length||a.path.localeCompare(b.path)).forEach((p,i)=>{p.x=g.x+g.slots[i].x;p.y=g.y+g.slots[i].y});
 function cost(p,q){let ret=0;for(const e of p.edges){const n=e.a===p?e.b:e.a;if(n===p||n===q)continue;ret+=dist(p.x-n.x,p.y-n.y)*(n.group===p.group?1:.24)}return ret;}
 for(const g of groups)for(let k=0;k<g.nodes.length*38;k++){
  const p=g.nodes[Math.floor(random()*g.nodes.length)],q=g.nodes[Math.floor(random()*g.nodes.length)];if(p===q)continue;
  const prior=cost(p,q)+cost(q,p);[p.x,q.x]=[q.x,p.x];[p.y,q.y]=[q.y,p.y];
  if(cost(p,q)+cost(q,p)>prior){[p.x,q.x]=[q.x,p.x];[p.y,q.y]=[q.y,p.y]}
 }
}
const el=(tag,host,attrs)=>{const n=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);host.append(n);return n};
function ui(tag,v,host,cls){const n=document.createElement(tag);n.textContent=v;if(cls)n.className=cls;host.append(n);return n}
function btn(title,host,fn,cls='result'){const n=ui('button',title,host,cls);n.onclick=fn;return n}
layout();
let scale=1,tx=0,ty=0,fitScale=1,active=null,hover=null,route=true,drag=null,frame=0,timer=0,w=0,h=0,atFit=true, labelsDirty=true;
const plot=$('plot'), viewport=$('viewport'), labels=$('labels'), raster=$('link-canvas'), ink=raster.getContext('2d',{alpha:true});let match=[], priorNear=[], priorChoice=null, shownFilter=null; const lens=document.createElement('canvas').getContext('2d'), measures=new Map(), degreeOrder=concept.slice().sort((a,b)=>b.edges.length-a.edges.length);
const bounds=groups.length?{l:Math.min(...groups.map(g=>g.x-g.radius-22)),r:Math.max(...groups.map(g=>g.x+g.radius+22)),t:Math.min(...groups.map(g=>g.y-g.radius-25)),b:Math.max(...groups.map(g=>g.y+g.radius+24))}:{l:-100,r:100,t:-100,b:100};
const edgeColor=e=>e.kind==='evidence'?'#efbe79':e.kind==='replacement'?'#dbb4ff':e.a.group===e.b.group?e.a.group.color:'#8cabc9';
function path(e){const {a,b}=e;if(a===b)return 'M '+a.x+' '+a.y+' c 20 -27 -26 -27 0 0';if(!route)return 'M '+a.x+' '+a.y+' L '+b.x+' '+b.y;
 const dx=b.x-a.x,dy=b.y-a.y,L=dist(dx,dy)||1,bend=Math.min(21,L*.19),bx=-dy/L*bend,by=dx/L*bend;
 if(a.group===b.group)return 'M '+a.x+' '+a.y+' Q '+((a.x+b.x)*.5+bx)+' '+((a.y+b.y)*.5+by)+' '+b.x+' '+b.y;
 const g=a.group,h=b.group,gx=h.x-g.x,gy=h.y-g.y,gl=dist(gx,gy)||1;const unitX=gx/gl,unitY=gy/gl;
 const jitter=(a.x*.019+b.y*.011)%9;const p=[g.x+unitX*(g.radius+10)-unitY*jitter,g.y+unitY*(g.radius+10)+unitX*jitter],q=[h.x-unitX*(h.radius+10)-unitY*jitter,h.y-unitY*(h.radius+10)+unitX*jitter];
 return 'M '+a.x+' '+a.y+' C '+(a.x*.65+p[0]*.35)+' '+(a.y*.65+p[1]*.35)+' '+p.join(' ')+' '+((p[0]+q[0])/2)+' '+((p[1]+q[1])/2)+' S '+(b.x*.65+q[0]*.35)+' '+(b.y*.65+q[1]*.35)+' '+b.x+' '+b.y;}
for(const g of groups)el('circle',$('hulls'),{class:'hull',cx:g.x,cy:g.y,r:g.radius,fill:g.color,'fill-opacity':'.05',stroke:g.color,'stroke-width':1,'stroke-opacity':'.26'});
for(const e of edges){e.routePath=path(e);e.inkPath=new Path2D(e.routePath)}
const rw=bounds.r-bounds.l,rh=bounds.b-bounds.t,q=Math.min(2.25,2600/Math.max(rw,rh));
raster.width=Math.ceil(rw*q);raster.height=Math.ceil(rh*q);raster.style.width=rw+'px';raster.style.height=rh+'px';
function bakeLinks(filter){
 ink.setTransform(q,0,0,q,-bounds.l*q,-bounds.t*q);
 ink.clearRect(bounds.l,bounds.t,rw+1,rh+1);ink.lineWidth=1.05;
 let count=0;
 for(const e of edges){if(filter&&e.kind!==filter)continue;ink.globalAlpha=e.a.group===e.b.group?.32:.20;ink.strokeStyle=edgeColor(e);ink.stroke(e.inkPath);count++;}
 return count;
}
for(const p of concept){const g=el('g',$('nodes'),{class:'n',role:'button',tabindex:'0','aria-label':p.title,transform:'translate('+p.x+' '+p.y+')'});p.dom=g;
 const r=bound(3.5+Math.sqrt(p.edges.length)*.64,4,9.3);el('circle',g,{class:'halo',r:r+4,fill:p.group.color,opacity:0});el('circle',g,{class:'mark',r,fill:p.group.color});
 g.addEventListener('pointerenter',()=>{hover=p;tooltip(p);paint()});g.addEventListener('pointerleave',()=>{hover=null;tooltip(null);paint()});g.addEventListener('click',()=>{if(!drag?.moved)pick(p,false)});g.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick(p,false)}};}
function tooltip(p){const t=$('tip');t.hidden=!p;if(!p)return;t.textContent=p.title;t.style.left=bound(tx+p.x*scale+12,4,Math.max(4,plot.clientWidth-225))+'px';t.style.top=bound(ty+p.y*scale-19,3,plot.clientHeight-45)+'px';}
function setInspector(open){$('main').classList.toggle('open',open);$('inspect').setAttribute('aria-expanded',String(open));resize();}
function resize(){const nw=plot.clientWidth,nh=plot.clientHeight;if(nw===w&&nh===h)return;const x=(w/2-tx)/scale,y=(h/2-ty)/scale;w=nw;h=nh;fitScale=Math.max(.08,Math.min((w-32)/(bounds.r-bounds.l),(h-38)/(bounds.b-bounds.t)));if(atFit)fit();else center(x,y,scale);}
function fit(){atFit=true;scale=fitScale;tx=w/2-(bounds.l+bounds.r)*scale/2;ty=h/2-(bounds.t+bounds.b)*scale/2;camera()}
function zoom(m,x=w/2,y=h/2){atFit=false;const z=bound(scale*m,fitScale*.5,fitScale*12);tx=x-(x-tx)*z/scale;ty=y-(y-ty)*z/scale;scale=z;camera(true)}
function center(x,y,next){atFit=false;scale=bound(next,fitScale*.5,fitScale*12);tx=w/2-x*scale;ty=h/2-y*scale;camera()}
function requestFrame(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;$('world').setAttribute('transform','translate('+tx+' '+ty+') scale('+scale+')');raster.style.transform='translate3d('+(tx+bounds.l*scale)+'px,'+(ty+bounds.t*scale)+'px,0) scale('+scale+')';$('status').textContent=Math.round(scale/fitScale*100)+'% · Drag to pan · Scroll to zoom';if(labelsDirty)drawLabels()})}
function camera(moving=false){if(!$('tip').hidden)tooltip(null);clearTimeout(timer);if(moving){labelsDirty=false;labels.style.visibility='hidden';timer=setTimeout(()=>{labelsDirty=true;requestFrame()},95)}else{labelsDirty=true}requestFrame();}
function drawLabels(){
 labelsDirty=false;const z=scale/fitScale, boxes=[], fragment=document.createDocumentFragment();
 function put(s,x,y,cls,limit){if(s.length>limit)s=s.slice(0,limit-1)+'…';if(x<1||y<14||x>w-15||y>h-24)return;
 const key=cls+'\n'+s;let width=measures.get(key);
 if(width===undefined){lens.font=(cls==='zone'?'750':'600')+' 13px system-ui';width=lens.measureText(s).width+(cls==='zone'?.8*s.length:0);measures.set(key,width)}
 if(x+width>w-2||boxes.some(a=>a.x<x+width+6&&a.r+6>x&&Math.abs(a.y-y)<17))return;
 const n=el('text',fragment,{x,y,class:cls});n.textContent=s;boxes.push({x,y,r:x+width});}
 for(const p of [hover,active].filter((p,i,a)=>p&&a.indexOf(p)===i))put(p.title,tx+p.x*scale+9,ty+p.y*scale-9,'lbl',42);
 for(const g of groups)put(name(g.key),tx+g.x*scale-g.radius*scale*.7,ty+(g.y-g.radius)*scale-4,'zone',27);
 if(z>=1.45)for(const p of degreeOrder){if(p===hover||p===active||z<2.6&&p.edges.length<5)continue;put(p.title,tx+p.x*scale+8,ty+p.y*scale-6,'lbl',z>3?36:23);}
 labels.replaceChildren(fragment);labels.style.visibility='';
}
function paint(force=false){
 const select=hover||active,filter=$('filter').value, changed=shownFilter!==filter;
 if(changed||force){shownFilter=filter;const visible=bakeLinks(filter);
 $('count').textContent=concept.length+(concept.length===1?' concept':' concepts')+' · '+visible+(visible===1?' link':' links');
 }
 $('clear').hidden=!active&&!$('search').value.trim();
 if(!force&&!changed&&select===priorChoice)return;
 const layer=$('highlight'), next=document.createDocumentFragment();
 for(const p of priorNear)p.dom.classList.remove('near');if(priorChoice)priorChoice.dom.classList.remove('on');
 priorNear=[];priorChoice=select;
 raster.classList.toggle('quiet',!!select);$('nodes').classList.toggle('quiet',!!select);
 if(select){
  const adjacent=select.edges.filter(e=>!filter||e.kind===filter);
  priorNear=[...new Set([select,...adjacent.map(e=>e.a===select?e.b:e.a)])];
  for(const p of priorNear)p.dom.classList.add('near');
  select.dom.classList.add('on');
  for(const e of adjacent)el('path',next,{class:'edge',d:e.routePath,stroke:edgeColor(e),opacity:.87,'stroke-width':1.65,'vector-effect':'non-scaling-stroke'});
 }
 layer.replaceChildren(next);if(!timer||labels.style.visibility!=='hidden'){labelsDirty=true;requestFrame()}
}
function pick(p,zoomIn){active=p;hover=null;tooltip(null);$('search').value='';match=[];setInspector(true);if(zoomIn)center(p.x,p.y,Math.max(scale,fitScale*2.5));panel();paint()}
function panel(){
 const h=$('inspector');h.replaceChildren();const filter=$('filter').value;
 if($('search').value.trim()){ui('h2',match.length+(match.length===1?' matching concept':' matching concepts'),h);for(const p of match.slice(0,50))btn(p.title,h,()=>pick(p,true));if(match.length>50)ui('p','Refine your search to see remaining matches.',h,'muted');return;}
 if(active){
  ui('h2',active.title,h);ui('p',active.path,h,'muted');
  if(event.data.allowOpen===true)btn('Read article',h,()=>window.parent.postMessage({type:'okf-open-article',path:active.path},'*'));
  const rel=active.edges.filter(e=>!filter||e.kind===filter);
  ui('h3',rel.length+(rel.length===1?' link':' links')+' in this view',h);
  for(const other of [...new Set(rel.map(e=>e.a===active?e.b:e.a))].sort((a,b)=>a.title.localeCompare(b.title))){const section=ui('details','',h);ui('summary',other.title,section);if(other!==active)btn('Center on concept',section,()=>pick(other,true));
   for(const e of rel.filter(e=>e.a===other||e.b===other))for(const o of e.occ)ui('div',(e.a===active?'Outgoing':'Incoming')+' '+e.kind+' · '+o.from+':'+o.line+'\n'+o.excerpt,section,'receipt');
  }return;
 }
 ui('h2',groups.length?'Topics':'Navigation only',h);
 ui('p',groups.length?'Every concept stays on the canvas. Colors follow folders. Hover a node to trace its links, or click to inspect the source lines. Node size reflects link count.':'This snapshot has no concept pages to draw.',h,'muted');
 for(const g of groups){const b=btn('',h,()=>center(g.x,g.y,Math.max(fitScale,Math.min((plot.clientWidth-75),(plot.clientHeight-90))/(g.radius*2+36))),'topic');const dot=ui('span','',b,'dot');dot.style.background=g.color;ui('span',name(g.key),b);ui('span',String(g.nodes.length),b,'num');}
 if(!groups.length)for(const p of d.pages.filter(p=>p.kind==='index'))ui('p',p.title+' · '+p.path,h,'muted');

}
$('heading').textContent=d.name;
if(!concept.length){
 for(const id of ['search','fit','plus','minus','filter','route','status'])$(id).hidden=true;
 $('emptyGraph').hidden=false;
}else if(!edges.length){
 $('filter').hidden=true;$('route').hidden=true;
}else if($('filter').options.length<3){$('filter').hidden=true;}
$('fit').onclick=fit;$('plus').onclick=()=>zoom(1.3);$('minus').onclick=()=>zoom(1/1.3);$('filter').onchange=()=>{panel();paint()};
$('route').onclick=()=>{route=!route;$('route').setAttribute('aria-pressed',String(route));for(const e of edges){e.routePath=path(e);e.inkPath=new Path2D(e.routePath)}paint(true);};$('inspect').onclick=()=>setInspector(!$('main').classList.contains('open'));
$('clear').onclick=()=>{active=null;hover=null;match=[];$('search').value='';panel();paint();$('search').focus()};
$('search').oninput=()=>{const q=$('search').value.trim().toLowerCase();if(q)setInspector(true);match=q?concept.filter(p=>(p.title+' '+p.path).toLowerCase().includes(q)):[];panel();paint()};
$('search').onkeydown=e=>{if(e.key==='Enter'&&match.length)pick(match[0],true)};
plot.onwheel=e=>{e.preventDefault();const r=plot.getBoundingClientRect();zoom(Math.exp(bound(-e.deltaY*.0015,-.45,.45)),e.clientX-r.left,e.clientY-r.top)};
plot.onpointerdown=e=>{if(e.button!==0)return;drag={x:e.clientX,y:e.clientY,tx,ty,moved:false,id:e.pointerId}};
plot.onpointermove=e=>{if(!drag||e.pointerId!==drag.id)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(!drag.moved&&dist(dx,dy)<4)return;if(!drag.moved){drag.moved=true;plot.setPointerCapture(e.pointerId);hover=null;paint()}atFit=false;tx=drag.tx+dx;ty=drag.ty+dy;camera(true)};
plot.onpointerup=()=>{setTimeout(()=>{drag=null},0)};plot.onpointercancel=()=>{drag=null};plot.onclick=e=>{if(!drag?.moved&&!e.target.closest('.n')&&active){active=null;panel();paint()}};
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('clear').click()});
new ResizeObserver(resize).observe(viewport);resize();panel();paint();

}
window.addEventListener('message',receive);
