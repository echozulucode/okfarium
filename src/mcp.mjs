import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {ListToolsRequestSchema,CallToolRequestSchema,ListResourcesRequestSchema,ReadResourceRequestSchema,McpError,ErrorCode} from '@modelcontextprotocol/sdk/types.js';
import { randomUUID } from 'node:crypto';
import { capture,fileMatch,readPage } from './sources.mjs';
import {validateOkfReview,snapshotOkfReview} from './core/review-validation.ts';
import {projectGraph,renderFullGraph} from './core/full-graph.ts';
export const VERSION=__OKFARIUM_VERSION__;
export async function startMcp(roots){
 const snapshots=new Map();
 for(let i=0;i<roots.length;i++)snapshots.set('bundle-'+(i+1),await capture(roots[i]));
 const server=new Server({name:'okfarium',version:VERSION},{capabilities:{tools:{},resources:{}}});
 const prop=(type,more={})=>({type,...more});
 const bundle=prop('string',{enum:[...snapshots.keys()]});
 const assets=new Map();
 const tools=new Map();
 function add(name,description,properties,required,fn){
  tools.set(name,{descriptor:{name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},
   annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},fn});
 }
 add('list_bundles','List explicitly configured snapshots and their bundle IDs. Does not expose host paths.',{},[],()=>{
  return {bundles:[...snapshots].map(([id,input])=>({id,...snapshotOkfReview(input.files)}))};
 });
 add('search','Search the configured bundle by title, path, or keyword.',{bundle,query:prop('string',{minLength:1,maxLength:180}),limit:prop('integer',{minimum:1,maximum:100})},['bundle','query'],
  (args,input)=>fileMatch(input,args.query,args.limit));
 add('read_page','Read exact Markdown path within a configured snapshot.',{bundle,path:prop('string',{minLength:1,maxLength:512})},['bundle','path'],
  (args,input)=>readPage(input,args.path));
 add('validate','Review format and links in the captured local bundle.',{bundle,offset:prop('integer',{minimum:0}),limit:prop('integer',{minimum:1,maximum:1000})},['bundle'],
  (args,input)=>validateOkfReview({...input,offset:args.offset,limit:args.limit}));
 add('graph','Create offline graph JSON or HTML and return a session-scoped resource link.',{bundle,format:prop('string',{enum:['json','html']})},['bundle'],
  (args,input)=>{
   const graph=projectGraph(input),html=args.format==='html',mimeType=html?'text/html':'application/json';
   const text=html?renderFullGraph(graph):JSON.stringify(graph);
   if(Buffer.byteLength(text)>8*1024*1024)throw Error('Graph exceeds 8 MiB; use a smaller bundle.');
   const uri='okfarium://graph/'+randomUUID();
   if(assets.size>=4)assets.delete(assets.keys().next().value);
   assets.set(uri,{uri,mimeType,text});
   return {summary:{snapshot:graph.snapshot,conformant:graph.conformant,pages:graph.pages.length,links:graph.links.length,omittedOccurrences:graph.omittedOccurrences},
    link:{type:'resource_link',uri,name:html?'OKFarium graph HTML':'OKFarium graph JSON',mimeType}};
  });
 server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:[...tools.values()].map(x=>x.descriptor)}));
 server.setRequestHandler(ListResourcesRequestSchema,async()=>({resources:[]}));
 server.setRequestHandler(ReadResourceRequestSchema,async({params})=>{
  const a=assets.get(params.uri);
  if(!a)throw new McpError(ErrorCode.InvalidParams,'Unknown or expired graph resource');
  return {contents:[a]};
 });
 server.setRequestHandler(CallToolRequestSchema,async({params})=>{
  try{
   const tool=tools.get(params.name);if(!tool)throw Error('Unknown tool.');
   const args=params.arguments??{}, schema=tool.descriptor.inputSchema;
   for(const name of schema.required)if(!Object.hasOwn(args,name))throw Error('Missing '+name+'.');
   for(const [name,v] of Object.entries(args)){
    if(!Object.hasOwn(schema.properties,name))throw Error('Unknown argument.');
    const p=schema.properties[name];
    if(p.type==='string'&&(typeof v!=='string'||v.length<(p.minLength??0)||v.length>(p.maxLength??512)))throw Error('Invalid '+name+'.');
    if(p.type==='integer'&&(!Number.isSafeInteger(v)||v<(p.minimum??0)||v>(p.maximum??Number.MAX_SAFE_INTEGER)))throw Error('Invalid '+name+'.');
    if(p.enum&&!p.enum.includes(v))throw Error('Unsupported '+name+'.');
   }
   const result=await tool.fn(args,snapshots.get(args.bundle));
   const structuredContent=result.link?result.summary:result;
   return {structuredContent,content:[{type:'text',text:JSON.stringify(structuredContent)},...(result.link?[result.link]:[])]};
  }catch(error){return {isError:true,content:[{type:'text',text:String(error.message||error)}]};}
 });
 await server.connect(new StdioServerTransport());
}
