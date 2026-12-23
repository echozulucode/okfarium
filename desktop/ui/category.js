// Shared between the Library and the sandboxed Desktop Full Graph.
'use strict';
const bundleCategory=(()=>{
 function key(path){return path.includes('/')?path.split('/')[0]:'(root)'}
 function name(group,titles){
  if(titles&&Object.hasOwn(titles,group)&&typeof titles[group]==='string'&&titles[group].trim())return titles[group];
  return group==='(root)'?'Bundle root':group.replace(/[-_]+/g,' ').replace(/^./u,c=>c.toUpperCase())}
 function color(group){
  let n=2166136261;
  for(const c of group.normalize('NFC').toLowerCase()) n=Math.imul(n^c.codePointAt(0),16777619);
  n=Math.imul(n^(n>>>16),0x45d9f3b);
  return 'hsl('+((n>>>0)%360)+' 65% 74%)';
 }
 return Object.freeze({key,name,color});
})();
