import {constants} from 'node:fs';
import {open,lstat,realpath,opendir} from 'node:fs/promises';
import {resolve,join,relative,sep,isAbsolute} from 'node:path';
import {parse} from './core/codec/codec.ts';
import {normalizeOkfReviewInput,snapshotOkfReview} from './core/review-validation.ts';

const MiB=1024*1024,decoder=new TextDecoder('utf-8',{fatal:true});
const within=(root,p)=>{const r=relative(root,p);return r!==''&&r!=='..'&&!r.startsWith('..'+sep)&&!isAbsolute(r)};
export const today=()=>new Date().toISOString().slice(0,10);
export async function textFile(file,limit){
 const h=await open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0));
 try{
  const stat=await h.stat();if(!stat.isFile()||stat.size>limit)throw Error('File exceeds limit or is not regular.');
  const buf=Buffer.alloc(Math.min(65536,limit+1)),chunks=[];let n=0;
  for(;;){const {bytesRead}=await h.read(buf,0,Math.min(buf.length,limit+1-n),null);if(!bytesRead)break;
   n+=bytesRead;if(n>limit)throw Error('File exceeds limit.');
   chunks.push(Buffer.from(buf.subarray(0,bytesRead)));
  }
  return decoder.decode(Buffer.concat(chunks,n));
 }finally{await h.close()}
}
export async function capture(rootArg,asOf=today()){
 const root=await realpath(resolve(rootArg)), files=[];let count=0,bytes=0;
 const rootIndex=await lstat(join(root,'index.md'));
 if(!rootIndex.isFile()||rootIndex.isSymbolicLink())throw Error('Choose a bundle root containing a regular index.md.');
 async function visit(dir){
  const physical=await realpath(dir);
  if(physical!==dir||dir!==root&&!within(root,physical))throw Error('Bundle directory changed or resolves outside its root.');
  const handle=await opendir(dir);
  for await(const entry of handle){
   if(++count>20000)throw Error('Bundle exceeds filesystem entry limit.');
   if(entry.name.startsWith('.')||entry.isSymbolicLink())continue;
   const file=join(dir,entry.name);
   if(!entry.isDirectory()&&(!entry.isFile()||!/\.md$/i.test(entry.name)))continue;
   const path=await realpath(file);
   if(path!==file||!within(root,path))continue;
   if(entry.isDirectory()){await visit(path);continue;}
   const st=await lstat(path);if(st.isSymbolicLink()||!st.isFile())continue;
   // Same captured Markdown scope as Desktop; oversize and undecodable files are skipped.
   let content;try{content=await textFile(path,512*1024)}catch(error){if(path===join(root,'index.md'))throw error;continue;}
   bytes+=Buffer.byteLength(content);if(bytes>16*MiB||files.length>=4000)throw Error('Bundle exceeds local snapshot limit.');
   files.push({path:relative(root,path).split(sep).join('/'),content});
  }
 }
 await visit(root);
 if(!files.some(f=>f.path==='index.md'))throw Error('No readable root index.md');
 return normalizeOkfReviewInput({files,asOf});
}
function titleOf(file){
 try{const p=parse(file.content);if(typeof p.frontmatter?.title==='string')return p.frontmatter.title.trim().slice(0,200)||file.path;}catch{}
 return file.content.match(/^#\s+(.+)$/m)?.[1]?.trim().slice(0,200)||file.path;
}
export function fileMatch(input,query,limit=30){
 if(typeof query!=='string'||!query.trim()||query.length>180)throw Error('Use a query of 1 to 180 characters.');
 if(!Number.isInteger(limit)||limit<1||limit>100)throw Error('limit must be 1–100.');
 const q=query.trim().toLowerCase(),terms=q.split(/\s+/).slice(0,12);
 const hits=[];
 for(const f of input.files){
  const title=titleOf(f), lin=f.content.split(/\r?\n/);
  const hay=(title+'\n'+f.path+'\n'+f.content).toLowerCase();
  if(!terms.every(t=>hay.includes(t)))continue;
  const rank=title.toLowerCase()===q?4:title.toLowerCase().includes(q)?3:f.path.toLowerCase().includes(q)?2:1;
  let i=lin.findIndex(line=>line.toLowerCase().includes(q));
  if(i<0)i=lin.findIndex(line=>terms.some(t=>line.toLowerCase().includes(t)));
  hits.push({rank,path:f.path,title,line:i+1||null,snippet:i>=0?lin[i].trim().slice(0,240):''});
 }
 hits.sort((a,b)=>b.rank-a.rank||(a.path<b.path?-1:a.path>b.path?1:0));
 return {snapshot:snapshotOkfReview(input.files),total:hits.length,results:hits.slice(0,limit).map(({rank,...hit})=>hit)};
}
export function readPage(input,path){
 const file=input.files.find(f=>f.path===path);
 if(!file)throw Error('Page not found in captured bundle; use the exact path from search.');
 return {snapshot:snapshotOkfReview(input.files),path:file.path,title:titleOf(file),content:file.content};
}
