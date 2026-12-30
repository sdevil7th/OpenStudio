// Compare literal registrations, not feature coverage. Menu helpers, generated
// IDs, dynamic names and panel controls require the separate workflow review.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'

const root=new URL('../../',import.meta.url)
const ts=createRequire(new URL('frontend/package.json',root))('typescript')
const read=file=>readFileSync(new URL(file,root),'utf8')
const plan=read('docs/platform/editor-delivery.md')
const revision=/with desktop [`]([0-9a-f]{7,40})[`]/.exec(plan)?.[1]
assert(revision,'Missing desktop revision')
const registry='frontend/src/store/actionRegistry.ts'
const editor='frontend/web/Studio.tsx'
const native=execFileSync('git',['show',revision+':'+registry],{cwd:root,encoding:'utf8',maxBuffer:4<<20})

function entries(file,text) {
  const source=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true)
  assert.equal(source.parseDiagnostics.length,0,'Invalid source '+file)
  const rows=[]
  function visit(node) {
    if(ts.isObjectLiteralExpression(node)) {
      const props=new Map(node.properties.filter(ts.isPropertyAssignment).map(p=>[p.name.text,p.initializer]))
      const literal=key=>{
        const value=props.get(key)
        return value && ts.isStringLiteral(value)?value.text:undefined
      }
      const line=source.getLineAndCharacterOfPosition(node.getStart(source)).line+1
      const id=literal('id'),name=literal('name'),category=literal('category')
      if(file===registry?id && category && name:props.has('run') && (id || name))
        rows.push({id,name,category,line})
    }
    ts.forEachChild(node,visit)
  }
  visit(source)
  return rows
}

const desktop=entries(registry,native), portable=entries(editor,read(editor))
const names=new Set(portable.flatMap(row=>row.name?[row.name]:[]))
const ids=new Map(portable.filter(row=>row.id).map(row=>[row.id,row]))
const actions=new Map(desktop.map(row=>[row.id,row]))
const comparisons=[...actions.values()].map(row=>({...row,portableLine:ids.get(row.id)?.line??null}))
const same=comparisons.filter(row=>row.portableLine!==null)
const counts={desktopRevision:revision,desktopIDs:actions.size,portableIDs:ids.size,portableNames:names.size,
  sameLiteralID:same.length}
if(process.argv.includes('--json')) {
  console.log(JSON.stringify({counts,comparisons,portable},null,2))
} else {
  console.log(counts)
  console.log('Category | desktop IDs | literal matches in Studio')
  for(const label of [...new Set(desktop.map(d=>d.category))].sort()){
    const group=comparisons.filter(d=>d.category===label)
    console.log(label+' | '+group.length+' | '+group.filter(d=>d.portableLine!==null).length)
  }
}
