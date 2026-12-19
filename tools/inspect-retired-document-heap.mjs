import { readFile } from 'node:fs/promises';
const snapshot=JSON.parse(await readFile(process.argv[2],'utf8'));
const weakRefName=process.argv[3] ?? 'retiredTracks';
const {nodes,edges,strings}=snapshot,meta=snapshot.snapshot.meta;
const nf=meta.node_fields.length,ef=meta.edge_fields.length;
const nt=meta.node_fields.indexOf('type'),nn=meta.node_fields.indexOf('name');
const ne=meta.node_fields.indexOf('edge_count'),et=meta.edge_fields.indexOf('type');
const en=meta.edge_fields.indexOf('name_or_index'),to=meta.edge_fields.indexOf('to_node');
const nodeTypes=meta.node_types[nt],edgeTypes=meta.edge_types[et];
const starts=new Uint32Array(nodes.length/nf+1);
const label=e=>['element','hidden'].includes(edgeTypes[edges[e+et]])?String(edges[e+en]):strings[edges[e+en]];
const describe=n=>({node:n,type:nodeTypes[nodes[n*nf+nt]],name:strings[nodes[n*nf+nn]]});
let target;
for(let n=0,e=0;n<starts.length-1;n++) {
  starts[n]=e;
  for(let j=0;j<nodes[n*nf+ne];j++,e+=ef)if(label(e)===weakRefName)target=edges[e+to]/nf;
  starts[n+1]=e;
}
if(target===undefined)throw new Error('Retired document WeakRef missing');
console.log('WeakRef',describe(target));
let document;
for(let e=starts[target];e<starts[target+1];e+=ef){
  console.log(edgeTypes[edges[e+et]],label(e),describe(edges[e+to]/nf));
  if(edgeTypes[edges[e+et]]==='weak')document=edges[e+to]/nf;
}
if(document===undefined)throw new Error('Document already collected');
const parents=new Int32Array(starts.length-1).fill(-1),parentEdges=new Uint32Array(parents.length);
const queue=new Uint32Array(parents.length);let head=0,tail=1;parents[0]=0;
while(head<tail) {
  const n=queue[head++];
  for(let e=starts[n];e<starts[n+1];e+=ef){
    if(edgeTypes[edges[e+et]]==='weak')continue;
    const child=edges[e+to]/nf;
    if(parents[child]!==-1)continue;
    parents[child]=n;parentEdges[child]=e;queue[tail++]=child;
  }
}
const chain=n=>{const result=[];for(let k=0;n!==0&&parents[n]!==-1&&k<40;k++){
  result.push({...describe(n),edge:label(parentEdges[n])});n=parents[n];}return result.reverse();};
console.log('Shortest strong root path',JSON.stringify(chain(document),null,2));
for(let n=0;n<parents.length;n++)for(let e=starts[n];e<starts[n+1];e+=ef)
  if(edges[e+to]/nf===document && edgeTypes[edges[e+et]]!=='weak')
    console.log('Retainer',JSON.stringify({edge:label(e),...describe(n),path:chain(n)}));
