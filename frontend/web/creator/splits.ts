export const splitKey = 'openstudio.private-splits.v1'
export const splitLimit = 64 * 1024
export const maxCredits = 32
export const rights = ['Review pending', 'Original material', 'Licensed material', 'Restricted use'] as const
export type Credit = { name:string; role:string; recording:string; composition:string }
export type Sheet = { artist:string; title:string; rights:typeof rights[number]; notes:string; credits:Credit[] }
export const emptyCredit = ():Credit=>({name:'',role:'',recording:'0',composition:'0'})
export const newSheet = (artist:string,title:string):Sheet=>({
  artist,title,rights:rights[0],notes:'',credits:[{...emptyCredit(),name:artist,recording:'100',composition:'100'}],
})

// Parse decimal text directly to basis points so rounding can never hide a discrepancy.
export function basisPoints(text:string) {
  const match = /^([0-9]{1,3})(?:[.,]([0-9]{1,2}))?$/.exec(text)
  if (!match) return NaN
  const value = Number(match[1])*100 + Number((match[2] ?? '').padEnd(2,'0'))
  return value <= 10000 ? value : NaN
}
export const percent = (total:number) => Number.isFinite(total) ? (total/100).toFixed(2)+'%' : 'Check values'
export function totals({credits}:Sheet) {
  const sum = (field:'recording'|'composition') => credits.reduce((n,row)=>n+basisPoints(row[field]),0)
  return { recording:sum('recording'),composition:sum('composition') }
}
export function distribute(credits:Credit[],column:'composition'|'recording') {
  const n = credits.length
  return credits.map((c,i)=>({...c,[column]:((Math.floor(10000/n)+Number(i<10000%n))/100).toFixed(2)}))
}

function check(test:unknown, message='Choose a valid OpenStudio split sheet.'):asserts test {
  if(!test) throw Error(message)
}
function fields(value:unknown, keys:string[]):asserts value is Record<string,unknown> {
  check(value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===keys.length &&
    keys.every(key=>Object.hasOwn(value,key)))
}
function text(v:unknown,max:number,strict:boolean,optional=false) {
  check(typeof v==='string' && v.length<=max && !/[\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(v),
    'Use plain, single-line text within the field limits.')
  if (!strict) return v
  const s=v.trim().normalize('NFC')
  check(s.length<=max && (optional || s.replace(/\p{Cf}/gu,'').trim()),'Enter both artist and title, and fill in each contributor name and role.')
  return s
}

export function readSheet(data:unknown,strict=true):Sheet {
  fields(data,['artist','title','rights','notes','credits'])
  check(rights.some(v=>v===data.rights))
  check(Array.isArray(data.credits) && data.credits.length>0 && data.credits.length<=maxCredits)
  const identities = new Set<string>()
  const credits = data.credits.map((row:unknown)=>{
    fields(row,['name','role','recording','composition'])
    const name=text(row.name,80,strict)
    const role=text(row.role,80,strict)
    const key=name.normalize('NFKC').replace(/\p{Cf}/gu,'').replace(/\s+/g,' ').trim().toLowerCase()
    if(strict) check(!identities.has(key),'Use a distinct name for each contributor. Combine multiple roles on one line.')
    identities.add(key)
    const share = (value:unknown) => {
      const raw=text(value,6,false)
      if(!strict) return raw
      const points=basisPoints(raw)
      check(Number.isInteger(points),'Use percentages from 0 to 100 with up to two decimal places.')
      return (points/100).toFixed(2)
    }
    return {name,role,recording:share(row.recording),composition:share(row.composition)}
  })
  const result:Sheet={artist:text(data.artist,60,strict),title:text(data.title,100,strict),
    notes:text(data.notes,320,strict,true),rights:data.rights as Sheet['rights'],credits}
  const sums=totals(result)
  if(strict) check(sums.recording===10000 && sums.composition===10000,
    'Recording and composition must each total exactly 100%.')
  return result
}

function bounded(raw:string) {
  check(raw.length<=splitLimit && new TextEncoder().encode(raw).length<=splitLimit,'Choose a split sheet up to 64 KiB.')
  return raw
}
export function parseSplits(raw:string) {
  let doc:unknown
  try { doc=JSON.parse(bounded(raw)) } catch { throw Error('Choose a valid JSON split sheet up to 64 KiB.') }
  fields(doc,['format','version','sheet'])
  check(doc.format==='openstudio-private-splits' && doc.version===1)
  return readSheet(doc.sheet)
}
export function exportSplits(sheet:Sheet,confirmed:boolean) {
  check(confirmed,'Confirm permission before exporting this private sheet.')
  return bounded(JSON.stringify({format:'openstudio-private-splits',version:1,sheet:readSheet(sheet)},null,2)+'\n')
}

// Quote every field and protect cells whose first visible character could
// execute as a spreadsheet formula. The private JSON remains lossless.
function csvCell(value:string) {
  const visible=value.normalize('NFKC').replace(/^[\s\p{Cf}]*/u,'')
  const safe=/^[=+\-@]/.test(visible) ? "'"+value : value
  return '"'+safe.replaceAll('"','""')+'"'
}

export function exportSplitsCsv(sheet:Sheet,confirmed:boolean) {
  check(confirmed,'Confirm permission before exporting this private sheet.')
  const {artist,title,rights,notes,credits}=readSheet(sheet)
  const rows=[
    ['Artist','Work title','Source rights','Restrictions or license notes','Contributor','Roles','Recording %','Composition %'],
    ...credits.map(c=>[artist,title,rights,notes,c.name,c.role,c.recording,c.composition]),
  ]
  return '\ufeff'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n'
}

// Keep every local draft in the same key the Safety screen erases. One
// localStorage write replaces the complete collection or leaves it untouched.
// Legacy single-sheet data is read without a write. Its first sibling creates
// the collection. Removing the last sibling restores the single-sheet format.
export const maxDrafts=24
const collectionLimit=512*1024
const collectionFormat='openstudio-private-split-drafts'
export interface DraftBook { active:number; sheets:Sheet[] }
export interface DraftState { raw:string|null|undefined; sheet:Sheet; book:DraftBook; error:string }

function checkedBook(book:DraftBook):DraftBook {
  check(Array.isArray(book.sheets) && book.sheets.length>0 && book.sheets.length<=maxDrafts,
    'Keep up to 24 private drafts. Export and remove a draft before adding another.')
  check(Number.isInteger(book.active) && book.active>=0 && book.active<book.sheets.length)
  return {active:book.active,sheets:book.sheets.map(item=>readSheet(item,false))}
}
function checkSize(raw:string) {
  check(raw.length<=collectionLimit && new TextEncoder().encode(raw).length<=collectionLimit,
    'This private collection exceeds 512 KiB. Export and remove a draft to free space.')
}
function readBook(raw:string):DraftBook {
  checkSize(raw)
  const data=JSON.parse(raw)
  if(data?.format!==collectionFormat) {
    bounded(raw)
    return {active:0,sheets:[readSheet(data,false)]}
  }
  fields(data,['format','version','active','sheets'])
  check(data.version===1 && typeof data.active==='number' && Array.isArray(data.sheets))
  return checkedBook({active:data.active,sheets:data.sheets})
}
function fresh(artist:string,title:string):DraftState {
  const sheet=newSheet(artist,title)
  return {raw:null,sheet,book:{active:0,sheets:[sheet]},error:''}
}
export function loadSheet(artist:string,title:string):DraftState {
  try {
    const raw=localStorage.getItem(splitKey)
    if (raw===null) return fresh(artist,title)
    const book=readBook(raw)
    return {raw,book,sheet:book.sheets[book.active],error:''}
  } catch {
    return {...fresh(artist,title),raw:undefined,error:'Private storage unavailable or unreadable. Export a copy before leaving.'}
  }
}

function assertCurrent(expected:DraftState['raw']) {
  if(expected===undefined || localStorage.getItem(splitKey)!==expected)
    throw Error('Another window changed this draft. Export a copy or reload the saved draft.')
}

function persist(expected:DraftState['raw'],next:DraftBook):DraftState {
  const book=checkedBook(next)
  const raw=book.sheets.length===1 ? bounded(JSON.stringify(book.sheets[0])) :
    JSON.stringify({format:collectionFormat,version:1,...book})
  checkSize(raw)
  assertCurrent(expected)
  localStorage.setItem(splitKey,raw)
  return {book,raw,sheet:book.sheets[book.active],error:''}
}
export function saveDraft(current:DraftState,sheet:Sheet,append=false) {
  const {active,sheets}=current.book
  // An untouched prefill does not count as a saved draft.
  if (append && current.raw!==null) return persist(current.raw,{active:sheets.length,sheets:[...sheets,sheet]})
  return persist(current.raw,{active,sheets:sheets.map((s,i)=>i===active ? sheet : s)})
}
export function openDraft(current:DraftState,active:number) {
  return persist(current.raw,{...current.book,active})
}
export function deleteDraft(current:DraftState,artist:string,title:string) {
  const {active,sheets}=current.book
  if(!current.raw) throw Error('There is no saved draft to remove.')
  const remaining=sheets.filter((_,i)=>i!==active)
  if (remaining.length) return persist(current.raw,{active:Math.min(active,remaining.length-1),sheets:remaining})
  assertCurrent(current.raw)
  localStorage.removeItem(splitKey)
  return fresh(artist,title)
}
export function storeSheet(expected:DraftState['raw'],sheet:Sheet) {
  assertCurrent(expected)
  const book=expected ? readBook(expected) : {active:0,sheets:[sheet]}
  return saveDraft({book,raw:expected,sheet,error:''},sheet).raw!
}
