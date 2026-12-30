import { expect, it } from 'vitest'
import { RATE } from '../session'
import { type ReviewRow } from './review'
import { navigate, previewRange } from './reviewPreview'

function row(id:string,from:number):ReviewRow {
  return {state:'received',item:{id,from,text:id}}
}

it('retains exact frame endpoints and rejects invalid or undersized loops without widening a note',()=>{
  const limit=4*RATE, from=7971
  const to=from+RATE/4
  expect(previewRange(from,to,limit,true)).toEqual({valid:true,loop:{from,to}})
  for(const bad of [undefined,NaN,from,from-1,to-1,to+.5,limit+1])
    expect(previewRange(from,bad,limit,true).valid).toBe(false)
  expect(previewRange(from,limit,limit,true)).toEqual({valid:true,loop:{from,to:limit}})
  expect(previewRange(from,to-1,limit,false)).toEqual({valid:true})
  for(const bad of [-1,NaN,from+.5,limit,limit+1])
    expect(previewRange(bad,undefined,limit,false).valid).toBe(false)
})

it('steps by time across late and equal-start notes without mutating delivery order',()=>{
  const rows=[row('c',20),row('b',10),row('a',10)]
  const first=navigate(rows,undefined,0)
  expect(first.next.id).toBe('b')
  expect(first.previous).toBeUndefined()
  const selected=navigate(rows,'a',10)
  expect(selected.index).toBe(1)
  expect(selected.previous.id).toBe('b')
  expect(selected.next.id).toBe('c')
  const arrived=navigate([...rows,row('d',5)],'a',10)
  expect(arrived.current.id).toBe('a')
  expect(arrived.index).toBe(2)
  expect(arrived.next.id).toBe('c')
  expect(navigate(rows,'c',20).next).toBeUndefined()
  expect(rows.map(r=>r.item.id)).toEqual(['c','b','a'])
})

it('resolves manual start positions, missing cues and an empty log without stale selections',()=>{
  const rows=[row('late',400),row('early',200)]
  const position=navigate(rows,'deleted',330)
  expect(position.current).toBeUndefined()
  expect(position.next.id).toBe('late')
  expect(position.previous.id).toBe('early')
  expect(navigate(rows,undefined,200).next.id).toBe('early')
  expect(navigate(rows,undefined,401).next).toBeUndefined()
  expect(navigate(rows,undefined,401).previous.id).toBe('late')
  expect(navigate([],undefined,0).next).toBeUndefined()
})
