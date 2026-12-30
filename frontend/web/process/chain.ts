import { defaults, devices, type Device, type Devices } from './devices'

const fixed = {
  amp: 'NAM', cabinet: 'Cabinet', eq: 'Equalizer', compressor: 'Compressor',
  delay: 'Delay', room: 'Reverb', output: 'Output trim',
}
export const names = { ...fixed, gate:'Gate', saturator:'Saturator', modulation:'Modulation', limiter:'Limiter' }
export type Insert = keyof typeof names
export interface Branch { first: Insert; last: Insert; wet: number }
export interface Chain { order: readonly Insert[]; bypassed: readonly Insert[]; branch?: Branch; nested?: Branch }

// Name boundaries by effect rather than by index. A disappearing file link
// must never leave an invisible boundary in the editor. NAM and cabinet can
// run inside a branch, but only persistent built-ins can define its ends.
export function boundary(key: Insert) { return key !== 'amp' && key !== 'cabinet' }

function contains(order:readonly Insert[], branch:Branch, key:Insert) {
  const at=order.indexOf(key)
  return at>=order.indexOf(branch.first) && at<=order.indexOf(branch.last)
}
export function enabledInsert(chain: Chain, key: Insert) {
  if (chain.bypassed.includes(key)) return false
  return ![chain.branch,chain.nested].some(b=>b?.wet===0 && contains(chain.order,b,key))
}

function ordered(order:readonly Insert[],path:Branch) {
  const {first,last,wet}=path
  return order.indexOf(first)<=order.indexOf(last) ? path : {first:last,last:first,wet}
}
function inside(order:readonly Insert[],outer:Branch,inner:Branch) {
  return contains(order,outer,inner.first) && contains(order,outer,inner.last)
}

// At most two nested paths, no arbitrary dependency edges. Never silently
// erase the inner mix on reordering or narrowing the outer endpoints.
export function parallel(chain: Chain, branch?: Branch, nested=branch?chain.nested:undefined): Chain {
  const {order,bypassed}=chain
  if(!branch)return {order,bypassed}
  const outer=ordered(order,branch)
  if(!nested)return {order,bypassed,branch:outer}
  if(!inside(order,outer,nested))return chain
  return {order,bypassed,branch:outer,nested:ordered(order,nested)}
}
export function withoutNested(chain:Chain) {
  return parallel({order:chain.order,bypassed:chain.bypassed},chain.branch)
}

function reordered(chain:Chain, order:readonly Insert[], bypassed:readonly Insert[]):Chain {
  if(chain.branch && chain.nested && !inside(order,ordered(order,chain.branch),chain.nested))return chain
  return parallel({order,bypassed},chain.branch,chain.nested)
}
export function resetOrder(chain:Chain, initial:Chain) {
  return reordered(chain,initial.order,[])
}
export const defaultChain: Chain = { order: Object.keys(fixed) as Insert[], bypassed: [] }

// The fixed rack stays byte-compatible. Added processors carry exactly one
// slot each. Inserting a device preserves all previous relative positions.
const before: Partial<Record<Device,Insert>> = { gate:'amp', saturator:'compressor', modulation:'delay' }
function put(chain: Chain, key: Device): Chain {
  const at = before[key]
  const order = chain.order.slice()
  order.splice(at ? order.indexOf(at) : order.length, 0, key)
  return { ...chain, order }
}
export function initialChain(rack: Devices) {
  return devices.reduce((chain,key) => rack[key] ? put(chain,key) : chain, defaultChain)
}
export function removeDevices(chain: Chain): Chain {
  const keep = (key: Insert) => defaultChain.order.includes(key)
  return { order:chain.order.filter(keep), bypassed:chain.bypassed.filter(keep) }
}
export function isDevice(key: Insert): key is Device {
  return Object.prototype.hasOwnProperty.call(defaults,key)
}
export function setDevice<T extends Devices>(rack: T, chain: Chain, key: Device, add: boolean): { rack:T; chain:Chain } {
  if (!!rack[key] === add) return { rack, chain }
  if (add) return { rack:{ ...rack, [key]:defaults[key] }, chain:put(chain,key) }
  const next = { ...rack }
  delete next[key]
  const { branch, order, bypassed } = chain
  const remaining = { order:order.filter(k => k !== key), bypassed:bypassed.filter(k => k !== key) }
  if (!branch) return { rack:next, chain:remaining }
  function remainingPath(path?:Branch):Branch|undefined {
    if(!path)return
    const keys=order.slice(order.indexOf(path.first),order.indexOf(path.last)+1)
      .filter(k=>k!==key && boundary(k))
    if(keys.length)return {first:keys[0],last:keys[keys.length-1],wet:path.wet}
  }
  return {rack:next,chain:parallel(remaining,remainingPath(branch),remainingPath(chain.nested))}
}

// Always keep the capture slots in the recipe, even when no file is linked.
// Inactive slots disappear in the UI. Moving an active insert swaps only its
// two visible positions, so a later file link cannot displace a hidden slot.
export function readChain(value: unknown, rack: Devices = {}): Chain {
  const expected = initialChain(rack)
  const validList = (entries: unknown): entries is Insert[] => Array.isArray(entries) &&
    entries.length <= expected.order.length && new Set(entries).size === entries.length &&
    Array.from(entries).every(item => expected.order.includes(item))
  const chain = value as Chain
  if (!chain || typeof chain !== 'object' || Array.isArray(chain) ||
      Object.keys(chain).some(k => k !== 'order' && k !== 'bypassed' && k !== 'branch' && k !== 'nested') ||
      !validList(chain.order) || chain.order.length !== expected.order.length || !validList(chain.bypassed))
    throw Error('Invalid insert order or bypass list.')
  for(const field of ['branch','nested'] as const) if(field in chain) {
    const b=chain[field]
    if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).length !== 3 ||
        !boundary(b.first) || !boundary(b.last) || !chain.order.includes(b.first) ||
        chain.order.indexOf(b.last) < chain.order.indexOf(b.first) ||
        !Number.isInteger(b.wet) || b.wet < 0 || b.wet > 100)
      throw Error('Invalid parallel effect range or blend.')
  }
  if(chain.nested && (!chain.branch || !inside(chain.order,chain.branch,chain.nested)))
    throw Error('Keep the inner effect range inside the parallel path.')
  return chain
}

export function isDefault(chain: Chain, expected = defaultChain) {
  return !chain.branch && !chain.bypassed.length && chain.order.length === expected.order.length && expected.order.every((key, i) => chain.order[i] === key)
}
export function visibleInserts(chain: Chain, amp: boolean, cabinet: boolean) {
  return chain.order.filter(k => (k !== 'amp' || amp) && (k !== 'cabinet' || cabinet))
}
export function moveInsert(chain: Chain, key: Insert, direction: -1 | 1, visible: Insert[]) {
  const at = visible.indexOf(key)
  const other = visible[at + direction]
  if (at < 0 || !other) return chain
  return reordered(chain,chain.order.map(k=>k===key?other:k===other?key:k),chain.bypassed)
}
export function setBypass(chain: Chain, key: Insert, value: boolean): Chain {
  if (chain.bypassed.includes(key) === value) return chain
  return { ...chain, bypassed: value ? [...chain.bypassed, key] : chain.bypassed.filter(k => k !== key) }
}
