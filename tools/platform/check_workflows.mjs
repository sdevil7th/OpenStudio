// Check coverage, source references and status consistency, without a build.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
const root=new URL('../../docs/platform/',import.meta.url)
const read=name=>readFileSync(new URL(name,root),'utf8').split('\n')
const matrix=read('feature-matrix.md').flatMap((row,i)=>{
  const fields=row.split('|').map(s=>s.trim())
  return fields.length===8 && fields[1]!=='Workflow' && !fields[1].startsWith('-')
    ? [{line:i+1,name:fields[1]}] : []
})
const plan=read('editor-delivery.md')
const list=plan.filter(line=>line.startsWith('- [') && line.includes('feature-matrix.md#L'))
assert.equal(matrix.length,99)
assert.equal(new Set(matrix.map(m=>m.name)).size,matrix.length)
assert.equal(list.length,matrix.length)
const compare=process.argv.includes('--desktop')
const base=plan.join('\n').match(/Compared portable `([a-f0-9]{7,40})` with desktop `([a-f0-9]{7,40})`/)
assert(base,'Identify the two compared Git revisions')
const git=(...args)=>execFileSync('git',args,{cwd:new URL('../../',root),encoding:'utf8',maxBuffer:8<<20}).trimEnd()
const tree=compare ? new Set(git('ls-tree','-r','-t','--name-only',base[2],'--','Source','frontend/src').split('\n')) : undefined
const references=new Map()
const counts={Local:0, Development:0, Testing:0, Open:0, Desktop:0, Deferred:0}
const byPriority=new Map()
const states=[]
const pattern=/^- \[([x ])\] (\d+) \[([^\]]+)\]\(feature-matrix.md#L(\d+)\) · (1|2|3[a-e]|4|5) · \*\*(Local|Development|Testing|Partial|Open|Desktop|Deferred)\*\* · /
for(const [index,row] of list.entries()) {
  const parsed=pattern.exec(row)
  assert(parsed,row)
  const [,tick,id,name,line,priority,state]=parsed
  assert.equal(Number(id),index+1)
  assert.deepEqual({line:Number(line),name},matrix[index])
  assert.equal(tick==='x',state==='Local',name)
  states.push({id,name,priority,state})
  assert(Object.hasOwn(counts,state),name+' needs separate development and testing status')
  counts[state]++
  if(!byPriority.has(priority)) byPriority.set(priority,{})
  const group=byPriority.get(priority)
  group[state]=(group[state]??0)+1
  const desktop=row.split(' → ')[0].split(' · ').at(-1)
  if(desktop!=='—') {
    const ref=/^\[[^\]]+\]\(\.\.\/\.\.\/((?:frontend\/src|Source)\/[^)]+)\)$/.exec(desktop)
    assert(ref,name+' needs a desktop source or an explicit dash')
    if(tree) assert(tree.has(ref[1]),name+' missing in desktop '+base[2]+' at '+ref[1])
    references.set(id,ref[1])
  }
  const links=Array.from(row.matchAll(/\]\((\.\.\/\.\.\/[^)]+)\)/g),m=>m[1])
  assert(links.length && row.includes(' → '),name)
  for(const file of links) assert(existsSync(new URL(file,root)),name+' '+file)
  if(['Local','Development','Testing'].includes(state)) assert(row.includes('[test]('),name+' needs a representative test')
  if(state==='Local') assert(links.some(link=>link.endsWith('.spec.ts')),name+' needs browser evidence')
}
// A checked workflow can still be missing individual desktop operations.
// Keep its acceptance plan visible and make source coverage reproducible.
const acceptance=read('parity-99.md').filter(row=>/^\| \d+ \|/.test(row))
assert.equal(acceptance.length,states.length,'Missing parity acceptance rows')
for(const [i,row] of acceptance.entries()){
  const cells=row.split('|').map(value=>value.trim())
  const {id,name,state,priority}=states[i]
  assert.deepEqual(cells.slice(1,5),[id,name,state,priority],'Refresh parity-99 for '+id)
  const target=cells[5].match(/\]\((parity-[\w-]+\.md)\)$/)?.[1]
  assert(target && existsSync(new URL(target,root)),id+' needs an implementation plan')
  assert.equal(cells.length,8,id+' acceptance table columns')
  assert(cells[6],id+' needs an acceptance case')
}
const components=read('parity-component-index.md')
const rows=components.filter(line=>line.startsWith('| **'))
const indexed=(column)=>rows.flatMap(row=>{
  const cells=row.split('|')
  assert.equal(cells.length,6,'Unexpected component index row '+row)
  return Array.from(cells[column].matchAll(/`([^`]+\.(?:tsx?|css))`/g),m=>m[1])
})
// Keep the original crosswalk tied to its Git snapshots. Check additions
// against the working tree too, including files that have not been staged.
const portableBase=new Set(indexed(3))
const views=readdirSync(new URL('../../frontend/web/',root),{recursive:true})
  .filter(file=>file.endsWith('.tsx')).map(file=>file.replaceAll('\\','/'))
const additions=views.filter(file=>!portableBase.has(file)).sort()
const mapped=components.filter(line=>line.startsWith('| [`')).map(row=>{
  const cells=row.split('|').map(cell=>cell.trim())
  const file=cells[1].match(/^\[`([^`]+\.tsx)`\]\(\.\.\/\.\.\/frontend\/web\/\1\)$/)?.[1]
  assert(file && cells.length===6 && cells[4],'Invalid portable addition in parity-component-index.md: '+row)
  const plan=cells[2].match(/^\[[^\]]+\]\(([\w-]+\.md)(?:#[\w-]+)?\)$/)?.[1]
  const test=cells[3].match(/^\[[^\]]+\]\((\.\.\/\.\.\/frontend\/web\/e2e\/[\w.-]+\.spec\.ts)\)$/)?.[1]
  assert(plan && existsSync(new URL(plan,root)),file+' needs an existing plan or checkpoint')
  assert(test && existsSync(new URL(test,root)),file+' needs an existing browser test')
  return file
}).sort()
assert.deepEqual(mapped,additions,'Update portable additions in parity-component-index.md since '+base[1])
console.log('Portable views',views.length,'in working tree,',mapped.length,'additions since',base[1])
if(compare){
  function checkFiles(revision,dir,column,include,unique){
    const expected=git('ls-tree','-r','--name-only',revision,'--',dir)
      .split('\n').filter(include).map(path=>path.slice(dir.length)).sort()
    const paths=indexed(column)
    const distinct=[...new Set(paths)].sort()
    if(unique)assert.equal(paths.length,distinct.length,'Duplicate primary mapping in '+dir)
    assert.deepEqual(distinct,expected,'Reconcile parity-component-index.md with '+dir+' at '+revision)
    return distinct.length
  }
  const desktop=checkFiles(base[2],'frontend/src/components/',2,()=>true,true)
  const portable=checkFiles(base[1],'frontend/web/',3,file=>file.endsWith('.tsx'),false)
  console.log('Indexed',desktop,'desktop files and',portable,'portable views in',rows.length,'families')
}
const totals=plan.find(line=>line.startsWith('**')&&line.includes('local baselines,'))
assert(totals?.startsWith(`**${counts.Local} local baselines, ${counts.Development} in development, ${counts.Testing} awaiting testing, ${counts.Open} open, ${counts.Desktop} desktop workflows and ${counts.Deferred} deferrals.**`),'Refresh the checklist totals')
assert(totals.includes('**'+(list.length-counts.Local)+' rows remain unchecked.**'),'Refresh unchecked total')
const priorities=['1','2','3a','3b','3c','3d','3e','4','5']
const summary=plan.filter(line=>/^\| \d[a-z]? · /.test(line)).map(row=>row.split('|').map(cell=>cell.trim()))
assert.deepEqual(summary.map(cells=>cells[1].split(' ')[0]),priorities,'Priority table is missing entries or out of order')
for(const [i,priority] of priorities.entries()) {
  const group=byPriority.get(priority)??{}
  const expected=[group.Local??0,group.Development??0,group.Testing??0,group.Open??0,(group.Desktop??0)+(group.Deferred??0)]
  assert.deepEqual(summary[i].slice(2,7),expected.map(String),'Refresh priority '+priority+' counts')
}
// Compare two audits by workflow identity. Source links and test locations
// can legitimately change without advancing the workflow classification.
const since=process.argv.find(arg=>arg.startsWith('--since='))
if(since){
  const ref=since.slice('--since='.length)
  assert(/^[a-f0-9]{7,40}$/.test(ref),'Use --since=<commit hash> for the earlier audit')
  const previous=git('show',ref+':docs/platform/editor-delivery.md').split('\n')
    .map(row=>pattern.exec(row)).filter(Boolean)
  assert.equal(previous.length,list.length,'Earlier checklist is incomplete')
  const changes=new Map()
  for(const [i,{id,name,state}] of states.entries()){
    const [,,oldId,oldName,,,old]=previous[i]
    assert.equal(id,oldId,'Earlier checklist order differs')
    assert.equal(name,oldName,'Compare renamed workflows separately')
    if(state===old)continue
    const key=old+' → '+state
    if(!changes.has(key))changes.set(key,[])
    changes.get(key).push(id)
  }
  console.log('Classification changes since',ref)
  if(!changes.size) console.log('None')
  for(const [change,ids] of changes)console.log(change,ids.length,ids.join(', '))
  for(const p of priorities)for(const status of ['Development','Testing']){
    const pending=states.filter(s=>s.priority===p && s.state===status).map(s=>s.id)
    if(pending.length)console.log(status,p,pending.length,pending.join(', '))
  }
}
if(compare) {
  const fork=git('merge-base',base[1],base[2])
  const revisions=git('rev-list','--count',fork+'..'+base[2])
  const delta=new Set(git('diff','--name-only',fork,base[2],'--','Source','frontend/src').split('\n'))
  const changed=[...references].filter(([,file])=>delta.has(file)).map(([id])=>id)
  console.log('Desktop',base[2], 'commits since',fork.slice(0,7),revisions)
  console.log(references.size,'workflows with desktop references,',list.length-references.size,'without direct counterparts')
  const files=new Set(changed.map(id=>references.get(id)))
  console.log(changed.length,'workflow references point to',files.size,'changed desktop paths',changed.join(', ')||'none')
  const reviewed=plan.find(line=>line.startsWith('Desktop files changed since the fork'))
  const ids=reviewed?.match(/\b\d\d\b/g)??[]
  assert.deepEqual(ids,changed,'Review changed desktop files and update the list in the audit')
}
console.log('Checked',list.length,'workflows',counts)
