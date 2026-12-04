import {parseArgs} from 'node:util';
import {stat} from 'node:fs/promises';
import {capture,fileMatch,readPage,textFile,today} from './sources.mjs';
import {normalizeOkfReviewInput,validateOkfReview,buildOkfExplorer} from './core/review-validation.ts';
import {projectGraph,renderFullGraph} from './core/full-graph.ts';
import {renderExplorerHtml} from './core/explorer-html.ts';
import {renderReviewHtml} from './core/review-html.ts';

const help='OKFarium '+__OKFARIUM_VERSION__+'\n\nUsage:\n  okfarium search <bundle-folder> <query> [--limit N]\n  okfarium get <bundle-folder> <exact-path> [--raw]\n  okfarium validate <bundle-folder-or-snapshot.json> [--as-of YYYY-MM-DD] [--format json|report|explore|graph-json|graph-html]\n  okfarium graph <bundle-folder-or-snapshot.json> [--format json|html] [--as-of YYYY-MM-DD]\n  okfarium mcp --bundle <bundle-folder> [--bundle <another-folder>]\n';
const json=data=>JSON.stringify(data,null,2)+'\n';
async function readInput(file,asOf){
 if((await stat(file)).isDirectory())return capture(file,asOf);
 if(asOf!==undefined)throw Error('Set asOf inside the supplied snapshot JSON.');
 return normalizeOkfReviewInput(JSON.parse(await textFile(file,64*1024*1024)));
}
async function execute([cmd,...args]){
 if(!cmd||cmd==='--help'||cmd==='-h'){process.stdout.write(help);return 0}
 if(cmd==='--version'){process.stdout.write(__OKFARIUM_VERSION__+'\n');return 0}
 const opts={
  search:{limit:{type:'string'}},get:{raw:{type:'boolean'}},
  validate:{'as-of':{type:'string'},format:{type:'string'}},
  graph:{'as-of':{type:'string'},format:{type:'string'}},
  mcp:{bundle:{type:'string',multiple:true}},
 };
 if(!Object.hasOwn(opts,cmd))throw Error('Unknown command. See --help.');
 const {values,positionals}=parseArgs({args,allowPositionals:true,options:opts[cmd]});
 if(cmd==='mcp'){
  if(positionals.length||!values.bundle?.length||values.bundle.length>8)throw Error('Supply 1–8 explicit --bundle roots.');
  const {startMcp}=await import('./mcp.mjs');
  await startMcp(values.bundle);
  return 0;
 }
 const [path,what]=positionals;
 if(!path||positionals.length!==(['get','search'].includes(cmd)?2:1))throw Error('Wrong arguments. See --help.');
 if(cmd==='search'){process.stdout.write(json(fileMatch(await capture(path),what,values.limit===undefined?30:Number(values.limit))));return 0}
 if(cmd==='get'){const page=readPage(await capture(path),what);process.stdout.write(values.raw?page.content:json(page));return 0}
 const input=await readInput(path,values['as-of']);
 const format=values.format??'json';
 if(cmd==='graph'||format==='graph-json'||format==='graph-html'){
  const modes=cmd==='graph'?['json','html']:['graph-json','graph-html'];
  if(!modes.includes(format))throw Error('Unknown graph output format.');
  const g=projectGraph(input);process.stdout.write(format.endsWith('html')?renderFullGraph(g):json(g));return g.conformant?0:1;
 }
 if(!['json','report','explore'].includes(format))throw Error('Unknown validation output format.');
 if(format==='explore'){const e=buildOkfExplorer(input);process.stdout.write(renderExplorerHtml(e));return e.report.conformant?0:1;}
 const r=validateOkfReview(input);process.stdout.write(format==='report'?renderReviewHtml(r):json(r));return r.conformant?0:1;
}
try{process.exitCode=await execute(process.argv.slice(2));}
catch(error){process.stderr.write('OKFarium: '+String(error.message||error)+'\n');process.exitCode=2;}
