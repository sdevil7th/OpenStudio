// Local inventory of committed source. This measures registrations, JSX sites,
// file history and implementation boundaries. It does not certify behavior.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../../',import.meta.url))
const ts=createRequire(resolve(root,'frontend/package.json'))('typescript')
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',maxBuffer:32<<20}).trimEnd()
const [desktop,client,site,destination]=process.argv.slice(2)
assert([desktop,client,site].every(rev=>/^[a-f0-9]{7,40}$/.test(rev)) && destination,
  'Usage: node tools/platform/audit_surfaces.mjs DESKTOP CLIENT WEBSITE NEW_REPORT.html')
assert(destination.endsWith('.html'))
const files=[], controls=[], functions=[], components=[], actions=[]
const changed=new Map()
const js=/\.[cm]?[jt]sx?$/
const code=/\.(?:[cm]?[jt]sx?|tsx|html|java|xml|m?m|cpp|inc|c|h|hpp|hxx|cu|cs|swift|rs|py|psm?1|sh|bat|kts?|cmake|txt\.in|css|sql|yml|yaml|toml|properties|json|jsfx|lua|webmanifest|gradle|in)$/
const inputNames=new Set(['button','input','textarea','select','a','summary','details','label','option'])
const indexOf=(text,i)=>text.slice(0,i).split('\n').length

// Read a small, explicit set of constants from each Git tree. Never evaluate
// application code or assume an arbitrary map() produces command registrations.
const registry='frontend/src/store/actionRegistry.ts', studio='frontend/web/Studio.tsx'
const commandSources=[], tables=new Map()
const tablePaths=new Map([
  ['THEME_ACTION_IDS',registry],['THEME_PRESETS','frontend/src/store/useDAWStore.ts'],
  ['GRID_TYPE_MODE_OPTIONS','frontend/src/utils/snapToGrid.ts'],
  ['timeActions','frontend/web/shell/timeSelection.ts'],['labels','frontend/web/shell/actions.ts'],
])
const helpers=new Set(['activeEditorAction','activeScopedComponentAction','availableScopedComponentAction','automationAction'])
const literal=node=>node&&ts.isStringLiteralLike(node)?node.text:undefined
const properties=node=>new Map(node.properties.filter(ts.isPropertyAssignment).map(p=>[p.name.text,p.initializer]))
function unwrap(node){
  while(node&&(ts.isParenthesizedExpression(node)||ts.isAsExpression(node)))node=node.expression
  return node
}
function constant(node){
  const value=unwrap(node)
  if(!value)return
  if(ts.isArrayLiteralExpression(value))return value.elements.map(constant)
  if(ts.isObjectLiteralExpression(value))
    return Object.fromEntries([...properties(value)].map(([key,n])=>[key,literal(n)]))
  return literal(value)
}
function collectTables(f,source){
  if(f.version==='Website')return
  if(f.path===registry||f.path===studio)commandSources.push({f,source})
  for(const s of source.statements){
    if(!ts.isVariableStatement(s)||!(s.declarationList.flags&ts.NodeFlags.Const))continue
    for(const d of s.declarationList.declarations){
      const name=d.name.text
      if(tablePaths.get(name)===f.path)tables.set(f.version+'/'+name,constant(d.initializer))
    }
  }
}

function collectCommands({f,source}){
  const {version,path}=f
  const portable=path===studio
  function table(name){
    // An identical source file was parsed only once, in the desktop tree.
    const shared=version==='Client'&&changed.get(tablePaths.get(name))?.also
    return tables.get((shared?'Desktop':version)+'/'+name)
  }
  function record(node,form,id,name,category){
    if(typeof id!=='string'||!id)return
    const line=source.getLineAndCharacterOfPosition(node.getStart(source)).line+1
    actions.push({version,path,line,id,name:name||'(runtime)',category:category||'Studio',form})
  }
  function mapped(node){
    const target=node.expression, fn=node.arguments[0]
    if(!ts.isPropertyAccessExpression(target)||target.name.text!=='map'||!fn||!ts.isArrowFunction(fn))return
    const list=unwrap(target.expression), body=unwrap(fn.body)
    const input=ts.isIdentifier(list)?list.text:undefined
    const arg=fn.parameters[0]?.name.getText(source)
    const call=ts.isCallExpression(body)&&ts.isIdentifier(body.expression)?body.expression.text:undefined
    const fields=ts.isObjectLiteralExpression(body)?properties(body):new Map()
    const id=fields.get('id'), category=literal(fields.get('category'))
    if(portable){
      if(input==='timeActions'&&fields.has('run')&&arg?.replace(/\s/g,'')==='[code,id,name]'){
        for(const row of table(input)??[])if(Array.isArray(row))record(node,input,row[1],row[2])
      }else if(ts.isArrayLiteralExpression(list)&&call==='customCommand'&&body.arguments[0]?.getText(source)===arg){
        for(const key of list.elements.map(literal))record(node,'built-in edit list',key,table('labels')?.[key])
      }
      return
    }
    if(input==='THEME_PRESETS'&&id?.getText(source)==='THEME_ACTION_IDS[preset.name]'){
      for(const preset of table(input)??[])
        record(node,input,table('THEME_ACTION_IDS')?.[preset?.name],preset?.label&&'Theme: '+preset.label,category)
    }else if(input==='GRID_TYPE_MODE_OPTIONS'&&id?.getText(source)==='`view.gridType.${option.value.replace(/_/g, "-")}`'){
      for(const option of table(input)??[])if(option?.value)
        record(node,input,'view.gridType.'+option.value.replaceAll('_','-'),option.label&&'Grid Type: '+option.label,category)
    }else if(ts.isArrayLiteralExpression(list)){
      const template=call==='automationAction'?body.arguments[0]:id
      if(template&&ts.isTemplateExpression(template)&&template.templateSpans.length===1&&
        template.templateSpans[0].expression.getText(source)===arg&&!template.templateSpans[0].literal.text){
        const prefix=template.head.text
        if(call==='automationAction'||prefix==='view.focus.')
          for(const key of list.elements.map(literal))if(key)
            record(node,'literal list',prefix+key,undefined,call==='automationAction'?'Automation':category)
      }else if(id&&ts.isBinaryExpression(id)&&id.operatorToken.kind===ts.SyntaxKind.PlusToken&&
        literal(id.left)==='view.production.'&&id.right.getText(source)===arg+'.id'){
        for(const tab of constant(list))if(tab?.id)record(node,'production tabs','view.production.'+tab.id,tab.name,category)
      }
    }
  }
  function visit(node){
    if(ts.isObjectLiteralExpression(node)){
      const fields=properties(node)
      const name=literal(fields.get('name')), category=literal(fields.get('category'))
      if(portable?fields.has('run'):name&&category)record(node,'object',literal(fields.get('id')),name,category)
    }else if(ts.isCallExpression(node)){
      const helper=ts.isIdentifier(node.expression)?node.expression.text:undefined
      if(portable?helper==='clipOption':helpers.has(helper)){
        const [id,name,category]=node.arguments.map(literal)
        record(node,helper,id,name,helper==='automationAction'?'Automation':category)
      }else mapped(node)
    }
    ts.forEachChild(node,visit)
  }
  visit(source)
}

function section(path) {
  if(/\/(test|tests|e2e|__tests__|probes)\/|(?:test|spec|smoke)\.[cm]?[jt]sx?$|Regression|Harness|Fixture|^tests\/|^test\/|\/test_/.test(path))return 'Tests & probes'
  if(path.startsWith('tools/')||path.startsWith('frontend/scripts/'))return 'Tooling'
  if(path.startsWith('apps/android/'))return 'Android'
  if(path.startsWith('services/'))return 'Private services'
  if(path.startsWith('Source/'))return 'Native engine'
  if(path.startsWith('frontend/cloud/'))return 'Desktop sync'
  if(path.startsWith('frontend/web/'))return 'Web & mobile'
  if(path.startsWith('frontend/src/'))return 'Desktop UI & state'
  if(path.startsWith('engine/'))return 'Portable engine'
  return 'Other source & config'
}

function analyze(f,text) {
  const {path,version,area}=f
  if(/\.tsx?$/.test(path)||js.test(path)&&area!=='Tooling'){
    const source=ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true)
    f.diagnostics=source.parseDiagnostics.length
    collectTables(f,source)
    const line=node=>source.getLineAndCharacterOfPosition(node.getStart(source)).line+1
    const seen=new Set()
    function visit(node,owner){
      if(ts.isFunctionDeclaration(node)||ts.isFunctionExpression(node)||ts.isArrowFunction(node)||ts.isClassDeclaration(node)){
        const parent=node.parent
        const symbol=node.name?.text??(ts.isVariableDeclaration(parent)?parent.name.getText(source):
          ts.isCallExpression(parent)&&ts.isVariableDeclaration(parent.parent)?parent.parent.name.getText(source):undefined)
        if(symbol&&/^[A-Z]/.test(symbol))owner={name:symbol,line:line(node)}
      }
      if(ts.isJsxSelfClosingElement(node)||ts.isJsxOpeningElement(node)){
        const tag=node.tagName.getText(source)
        if(owner&&!seen.has(owner.line+' '+owner.name)){
          seen.add(owner.line+' '+owner.name)
          components.push({version,path,line:owner.line,component:owner.name})
        }
        const fields=new Map(node.attributes.properties.filter(ts.isJsxAttribute).map(p=>[p.name.getText(source),p.initializer]))
        const label=key=>{
          const v=fields.get(key)
          if(!v)return ''
          if(ts.isStringLiteral(v))return v.text
          if(ts.isJsxExpression(v)&&v.expression&&ts.isStringLiteral(v.expression))return v.expression.text
          return '(dynamic)'
        }
        const events=[...fields.keys()].filter(k=>/^on[A-Z]/.test(k))
        const body=ts.isJsxElement(node.parent)&&(ts.isJsxOpeningElement(node)||node.parent.openingElement.tagName.getText(source)==='label')
          ?node.parent.children.filter(ts.isJsxText).map(t=>t.text.trim()).join(' ').trim():''
        if(events.length||inputNames.has(tag)||fields.has('aria-label')||fields.has('title')||/Button|Input|Tool$|MenuItem|Toggle|Knob|Slider|Fader/.test(tag)){
          const captions=[label('aria-label'),label('title'),label('label'),label('name'),body].filter(s=>s&&s!=='(dynamic)')
          controls.push({version,path,line:line(node),component:owner?.name||'(inline)',tag,
            label:(captions[0]||'(dynamic or inherited)').replace(/\s+/g,' ').slice(0,120),events:events.join(', ')||'delegated or static'})
          f.sites++
        }
      }
      ts.forEachChild(node,child=>visit(child,owner))
    }
    visit(source)
    f.components=seen.size
  }
  if(area==='Android'){
    for(const m of text.matchAll(/WebViewCompat\.addWebMessageListener\s*\(\s*\w+,\s*("[^"]+"|\w+)/g)){
      functions.push({version,path,line:indexOf(text,m.index),entry:m[1].replaceAll('"',''),bridge:'WebView message listener'})
    }
  }
  if(path.startsWith('Source/')||area==='Android'){
    for(const match of text.matchAll(/\.withNativeFunction\s*\(\s*"([^"]+)"|@JavascriptInterface\s+public\s+(?:synchronized\s+)?[\w<>[\]]+\s+(\w+)\s*\(/g)){
      functions.push({version,path,line:indexOf(text,match.index),entry:match[1]??match[2],bridge:match[1]?'JUCE':'Android'})
    }
  }
}

function readTree(cwd,revision,label){
  git(cwd,'rev-parse','--verify',revision+'^{commit}')
  const refs=git(cwd,'ls-tree','-rz',revision).split('\0').filter(Boolean)
  const todo=[]
  let excluded=0
  for(const row of refs){
    const [,mode,hash,path]=/^(\d+) \w+ ([\da-f]+)\t([\s\S]+)$/.exec(row)
    if(!mode.startsWith('100')||/^(thirdparty|docs|\.claude|\.agent)\//.test(path)||/(^|\/)(?:package-lock\.json|yarn\.lock)$/.test(path)||
      !(code.test(path)||/CMakeLists.txt$/.test(path))){excluded++;continue}
    if(label==='Client'&&changed.get(path)?.hash===hash){changed.get(path).also=true;continue}
    const f={version:label,path,area:label==='Website'?'Website':section(path),hash,lines:0,sites:0,components:0,diagnostics:0,notes:0}
    if(label==='Desktop')changed.set(path,f)
    if(label==='Client'&&changed.has(path)){
      f.different=true
      changed.get(path).different=true
    }
    files.push(f)
    todo.push(f)
  }
  console.log(label,'tracked',refs.length,'source/config',refs.length-excluded,'outside source filters',excluded)
  while(todo.length){
    const chunk=todo.splice(0,128)
    const batch=execFileSync('git',['cat-file','--batch'],{cwd,input:chunk.map(f=>f.hash+'\n').join(''),maxBuffer:128<<20})
    let at=0
    for(const f of chunk){
      const end=batch.indexOf(10,at)
      const [id,kind,size]=batch.toString('utf8',at,end).split(' ')
      assert(id===f.hash&&kind==='blob'&&Number.isSafeInteger(+size))
      const text=batch.toString('utf8',end+1,end+1+Number(size))
      at=end+2+Number(size)
      f.lines=(text.match(/\n/g)?.length??0)+(text.endsWith('\n')?0:1)
      f.notes=(text.match(/\b(TODO|FIXME|HACK|not implemented|unimplemented)\b/gi)||[]).length
      analyze(f,text)
    }
    assert.equal(at,batch.length)
  }
}

readTree(root,desktop,'Desktop')
readTree(root,client,'Client')
readTree(resolve(root,'../openstudio-website'),site,'Website')
commandSources.forEach(collectCommands)
const desktopActions=actions.filter(a=>a.version==='Desktop'&&a.path===registry)
const studioActions=actions.filter(a=>a.path===studio&&(a.version==='Client'||changed.get(studio)?.also))
const unique=rows=>new Set(rows.map(row=>row.id))
const objects=rows=>unique(rows.filter(row=>row.form==='object'))
const ids=unique(studioActions), objectIDs=objects(studioActions)
const matches=(commands,other)=>[...commands].filter(id=>other.has(id)).length
const stat={
  desktopComponents:components.filter(c=>c.version==='Desktop').length,
  portableComponents:components.filter(c=>c.path.startsWith('frontend/web/')).length,
  privateJuce:functions.filter(f=>f.version==='Client'&&f.bridge==='JUCE').length,
  desktopComponentFiles:files.filter(f=>f.version==='Desktop'&&f.path.startsWith('frontend/src/components/')).length,
  desktopControls:controls.filter(c=>c.version==='Desktop'&&c.path.startsWith('frontend/src/')).length,
  portableControls:controls.filter(c=>c.path.startsWith('frontend/web/')).length,
  comparedFiles:files.length,identicalInAppBranches:files.filter(f=>f.also).length,changedSamePath:files.filter(f=>f.different&&f.version==='Client').length,
  lines:files.reduce((sum,f)=>sum+f.lines,0),namedJSXOwners:components.length,controlSites:controls.length,
  desktopJuce:functions.filter(f=>f.version==='Desktop'&&f.bridge==='JUCE').length,
  androidRegistrationSites:functions.filter(f=>f.bridge!=='JUCE').length,
  desktopObjectIDs:objects(desktopActions).size,studioObjectIDs:objectIDs.size,
  objectMatches:matches(objects(desktopActions),objectIDs),
  desktopStaticIDs:unique(desktopActions).size,studioStaticIDs:ids.size,
  exactMatches:matches(unique(desktopActions),ids),syntaxDiagnostics:files.reduce((sum,f)=>sum+f.diagnostics,0)
}
console.log(stat)
const versions=new Map(files.map(f=>[f.version+'/'+f.path,f.also?'Desktop + client':f.version]))
const rows=items=>items.map(({path,version,...rest})=>({revision:versions.get(version+'/'+path),path,...rest}))
const data={
  'Source files':rows(files.map(({version,path,area,also,different,lines,components,sites,diagnostics,notes})=>({version,path,area,scope:also?'identical':different?'different versions':version+' only',lines,components,sites,diagnostics,notes}))),
  'Components':rows(components),
  'Controls':rows(controls),
  'Native APIs':rows(functions),
  'Commands':rows(actions.map(a=>({...a,registration:a.path===studio?'portable':ids.has(a.id)?'same ID':'check alternative entry'})))
}
const safe=value=>JSON.stringify(value).replaceAll('<','\\u003c')
const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>OpenStudio source inventory</title>
<style>
:root{font:15px/1.5 system-ui;color:#e6ecf3;background:#16181b;color-scheme:dark}
body{max-width:1450px;margin:0 auto;padding:24px}h1{font-size:28px;letter-spacing:-.4px;margin:0}p{max-width:95ch;color:#b6c1cb}
button,input,select{font:inherit;padding:8px 12px;border-radius:5px;border:1px solid #474f58;background:#262b31;color:inherit}
button:enabled{cursor:pointer}button:disabled{opacity:.5}button[aria-pressed=true]{background:#126ca7;border-color:#68bbf4}
nav,section{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin:14px 0}input{flex:1;min-width:140px}div{overflow:auto;max-height:62vh}
table{width:100%;font-size:13px;border-collapse:collapse;text-align:left}thead{position:sticky;top:0;background:#303945;text-transform:capitalize}
td,th{border-bottom:1px solid #343a42;padding:7px 10px;vertical-align:top;max-width:42ch;overflow-wrap:anywhere}
td:nth-child(2){font-family:ui-monospace,monospace;color:#9ed7ff}tr:hover{background:#222c32}output{margin-right:auto}
</style></head><body><h1>OpenStudio source inventory</h1>
<p>Desktop `+desktop+` · Private client `+client+` · Website `+site+`</p>
<p>Compare files, JSX components, controls, native registrations and commands. Identical desktop and client files share a row. Shared source can still be unreachable in a particular build. Counts include test and support code. Names created at runtime require a separate behavior check.</p>
<details><summary>What the counts cover</summary>
<p>Desktop registry versus private Studio menu, counting each ID once. Literal objects give ${stat.desktopObjectIDs} desktop and ${stat.studioObjectIDs} portable IDs with ${stat.objectMatches} matches. Including recognized helpers and built-in lists gives ${stat.desktopStaticIDs} desktop and ${stat.studioStaticIDs} portable IDs with ${stat.exactMatches} matches.</p>
<p>The Commands table retains registration sites in both trees, including the client's own desktop registry. Form identifies literal objects, editor, component, automation and clip helpers, and static lists for modes, grid types, themes, production tabs, workspace focus, clip edits and time actions. Generated rows point to the mapping site. Runtime captions, user macros, parameterized variants, other factories and registrations outside the two entry files require separate review.</p>
<p>Controls count JSX sites, including noninteractive labels and delegated handlers. Native APIs count source registrations. One Android listener in a loop can produce several MIDI ports. Neither the site count nor a common ID establishes feature parity, shortcut scope or availability. Uncommitted edits, documentation, dependencies under thirdparty, locks and files outside the source filter are excluded.</p>
</details>
<nav aria-label="Inventory"></nav>
<section><input aria-label="Search" placeholder="Search names, handlers, paths or commands"><select aria-label="Source"><option value="">All sources</option><option>Desktop</option><option>Client</option><option>Website</option></select><button id="reset">Clear</button></section>
<section><output aria-live="polite"></output><button id="prev">Previous</button><button id="next">Next</button></section>
<div><table><thead></thead><tbody></tbody></table></div>
<p>Line numbers refer to the Git revisions above. Sites count JSX elements with inputs, labels or event handlers. Notes count textual TODO, FIXME, HACK and unimplemented markers. A matching command ID alone cannot establish support. Review behavior and acceptance tests in the parity plan.</p>
<script>
const data=`+safe(data)+`
const $=s=>document.querySelector(s)
let tab=Object.keys(data)[0], start=0
function element(tag,text,parent){const e=document.createElement(tag);e.textContent=text;parent.appendChild(e);return e}
for(const [name,list] of Object.entries(data)){
 const b=element('button',name+' · '+list.length,$('nav'))
 b.onclick=()=>{tab=name;refresh()}
}
function refresh(){start=0;draw()}
function draw(){
 Array.from($('nav').children).forEach((b,i)=>b.setAttribute('aria-pressed',String(Object.keys(data)[i]===tab)))
 const tokens=$('input').value.toLowerCase().trim().split(/\\s+/)
 const src=$('select').value.toLowerCase()
 const list=data[tab].filter(r=>r.revision.toLowerCase().includes(src)&&tokens.every(t=>Object.values(r).join(' ').toLowerCase().includes(t)))
 const limit=Math.min(start+80,list.length)
 $('output').textContent=(limit?start+1:0)+'–'+limit+' of '+list.length
 $('#prev').disabled=!start;$('#next').disabled=limit===list.length
 $('thead').replaceChildren();$('tbody').replaceChildren()
 const h=element('tr','',$('thead'))
 for(const name of Object.keys(data[tab][0]))element('th',name,h)
 for(const r of list.slice(start,limit)){const tr=element('tr','',$('tbody'));for(const v of Object.values(r))element('td',String(v),tr)}
 $('div').scrollTop=0
}
$('input').oninput=refresh;$('select').onchange=refresh
$('#reset').onclick=()=>{$('input').value='';$('select').value='';refresh()}
$('#prev').onclick=()=>{start=Math.max(0,start-80);draw()}
$('#next').onclick=()=>{start+=80;draw()}
draw()
</script></body></html>`
writeFileSync(destination,html,{flag:'wx',mode:0o600})
for(const f of files.filter(f=>f.diagnostics))console.log('Parse diagnostic',f.path)
