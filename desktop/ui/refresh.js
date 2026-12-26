// Copyright 2026 EchoZed Labs. SPDX-License-Identifier: Apache-2.0
'use strict';
const autoRefreshSetting='okfarium.workspace.auto-refresh';
const bundleFreshness=new Map();
let refreshBatch=null;
function startupRefreshEnabled(){return preference(autoRefreshSetting)!=='false'}
function syncRefreshControls(){
 const all=$('refreshAll'),cancel=$('cancelRefresh'),selected=$('refreshBundle');
 all.disabled=restoring||forgetting||!!refreshBatch||(!repos.size&&!unavailable.length);
 selected.disabled=restoring||forgetting||!!refreshBatch;
 cancel.hidden=!refreshBatch;cancel.disabled=!!refreshBatch?.cancelled;
}
function freshnessLabel(path,generation){
 const result=bundleFreshness.get(path);
 if(!result)return generation?'Cached snapshot; disk not checked this session.':'';
 return result.label+(result.note?' '+result.note:'');
}
function refreshSummary(message='',failed=false){
 const summary=$('refreshSummary');summary.textContent=message;
 summary.hidden=!message;summary.classList.toggle('error',failed);
}
function allRefreshTargets({startup=false}={}){
 const list=[...repos.values()].filter(r=>!startup||r.generation)
  .map(r=>({repoId:r.id,savedPath:null,path:r.root,name:r.name}));
 if(!startup)for(const path of unavailable)if(!list.some(t=>t.path===path))
  list.push({repoId:null,savedPath:path,path,name:path.split(/[\\/]/).filter(Boolean).at(-1)||path});
 const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
 return list.sort((a,b)=>collator.compare(a.name,b.name)||a.path.localeCompare(b.path));
}
function classifyRefresh(reply){
 switch(reply.state){
  case 'metadata_unchanged': return {key:'unchanged',label:'Metadata unchanged; content not re-read.'};
  case 'verified_unchanged': return {key:'unchanged',label:'Disk content checked; no changes.'};
  case 'refreshed': return {key:'changed',label:'Refreshed from disk.'};
  case 'incomplete': return {key:'failed',label:'Incomplete capture; available pages only.'};
  case 'provisional': return {key:'failed',label:'Refresh could not establish a complete freshness check.'};
  default: return {key:'failed',label:'Unknown refresh status.'};
 }
}
async function cancelRefreshBatch(){
 if(!refreshBatch||refreshBatch.cancelled)return;
 refreshBatch.cancelled=true;
 syncRefreshControls();refreshSummary('Canceling after the current disk check...');
 try{await invoke('cancel_bundle_refresh')}catch(err){refreshSummary('Could not cancel the disk check: '+String(err),true)}
}
function acceptRefreshedRepo(r,target,changed){
 // Do not restore a removed session root or a stale UI request.
 if(target.repoId!==null&&!repos.has(target.repoId))return;
 if(target.savedPath!==null&&!unavailable.includes(target.savedPath)&&!repos.has(r.id))return;
 repos.set(r.id,r);
 unavailable=unavailable.filter(path=>path!==target.path&&path!==r.root);
 restoreReasons.delete(target.path);bundleIndexes.delete(r.id);graphCache.delete(r.id);
 if(shownGraph===r.id)shownGraph=null;
 changed.add(r.id);
}
async function startRefreshBatch(targets,{force,selected=false}={}){
 if(restoring||forgetting||refreshBatch||!targets.length)return;
 const batch={cancelled:false,force,selected};refreshBatch=batch;
 refreshing=!!force;
 const count={changed:0,unchanged:0,failed:0};const changed=new Set();
 const failures=[];
 let completed=0;
 syncRefreshControls();nav();
 try{
  for(const target of targets){
   if(batch.cancelled)break;
   if(target.repoId!==null&&!repos.has(target.repoId))continue;
   if(target.savedPath!==null&&!unavailable.includes(target.savedPath))continue;
   const verb=force?'Refreshing':'Checking';
   bundleFreshness.set(target.path,{label:verb+' from disk...',key:'checking'});
   refreshSummary(verb+' '+(completed+1)+' of '+targets.length+': '+target.name);
   nav();
   try{
    const reply=await invoke('check_bundle_refresh',{repoId:target.repoId,savedPath:target.savedPath,force:!!force});
    const result=classifyRefresh(reply);
    result.note=reply.note||'';
    bundleFreshness.set(target.path,result);
    if(reply.repo){acceptRefreshedRepo(reply.repo,target,changed);bundleFreshness.set(reply.repo.root,result)}
    count[result.key]++;
    if(result.key==='failed')failures.push(target.name+': '+(result.note||result.label));
   }catch(err){
    if(batch.cancelled){
     bundleFreshness.set(target.path,{key:'pending',label:'Check canceled; previous snapshot kept.'});break;
    }
    const note=String(err);
    bundleFreshness.set(target.path,{key:'failed',label:'Check failed; previous view kept.',note});
    count.failed++;failures.push(target.name+': '+note);
   }
   completed++;nav();
  }
  if(changed.size){
   // Invalidate in-flight article/graph reads only for affected content.
   if(current&&changed.has(current.repo_id)){
    readRequest++;trail.length=0;
    if(view==='reader'){
     const previous={entry:current,scroll:$('readerScroll').scrollTop,source:!$('source').hidden};
     const entry={...current};delete entry.graphGeneration;
     // If the page disappeared, keep the readable previous article with a notice.
     const reopened=await open(entry,{restore:previous});
     if(!reopened)failures.push('The open article changed or was removed; previous article retained.');
    }
   }
   if(view==='graph'&&(graphRepoId===null||changed.has(graphRepoId))){graphRequest++;await openGraphView()}
   if(repoId===null||changed.has(repoId))await find({preserveAnchor:true});
  }
 }finally{
  const message=(batch.cancelled?'Check canceled. ':force?'Refresh complete. ':'Startup check complete. ')+
   count.changed+' refreshed, '+count.unchanged+' unchanged, '+count.failed+' unavailable or incomplete.';
  refreshSummary(message+(failures.length?' '+failures.slice(0,3).join(' | ')+(failures.length>3?' (see bundle tooltips for remaining details)':''):'') ,count.failed>0);
  if(force&&selected&&!batch.cancelled&&!count.failed)status(count.changed?'Bundle refreshed.':'Bundle checked; no changes.');
  if(force&&selected&&count.failed)status('Refresh failed. Previous bundle view kept. '+failures[0],true);
  if(!force&&!count.failed&&!count.changed&&!batch.cancelled){
   const stamp=message;
   setTimeout(()=>{if(!refreshBatch&&$('refreshSummary').textContent===stamp)refreshSummary()},6000);
  }
  refreshBatch=null;refreshing=false;nav();syncRefreshControls();
 }
}
function startStartupRefresh(){
 if(startupRefreshEnabled()){
  const targets=allRefreshTargets({startup:true});
  if(targets.length)void startRefreshBatch(targets,{force:false});
 }
}
function wireRefreshControls(){
 $('refreshBundle').onclick=()=>{
  const r=repos.get(repoId);
  if(r)void startRefreshBatch([{repoId:r.id,savedPath:null,path:r.root,name:r.name}],{force:true,selected:true});
 };
 $('refreshAll').onclick=()=>void startRefreshBatch(allRefreshTargets(),{force:true});
 $('cancelRefresh').onclick=()=>void cancelRefreshBatch();
 $('settingsAutoRefresh').checked=startupRefreshEnabled();
 $('settingsAutoRefresh').onchange=()=>{
  savePreference(autoRefreshSetting,$('settingsAutoRefresh').checked);
  if(!startupRefreshEnabled()&&refreshBatch&&!refreshBatch.force)void cancelRefreshBatch();
 };
}
