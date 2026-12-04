import { projectGraph } from './core/full-graph.ts';
try{
 let size=0;const chunks=[];
 for await(const c of process.stdin){size+=c.length;if(size>64*1024*1024)throw Error('Input exceeds 64 MiB');chunks.push(c);}
 const input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
 const graph=JSON.stringify(projectGraph({...input,asOf:new Date().toISOString().slice(0,10)}));
 if(Buffer.byteLength(graph)>8*1024*1024)throw Error('Output exceeds 8 MiB');
 process.stdout.write(graph);
}catch(error){process.stderr.write(String(error.message||error));process.exitCode=1;}
