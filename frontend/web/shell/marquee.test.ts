import {expect,it} from 'vitest'
import {marqueeSelection} from './marquee'

const layout=[
  {id:'left',left:0,right:50,top:10,bottom:50},
  {id:'right',left:50,right:100,top:10,bottom:50},
  {id:'lane',left:25,right:110,top:50,bottom:100},
  {id:'other',left:10,right:80,top:120,bottom:160},
]

it('uses the visible layered clip rectangles, including partial hits and excluding touching edges',()=>{
  expect(marqueeSelection({left:50,right:51,top:20,bottom:50},layout)).toEqual(['right'])
  expect(marqueeSelection({left:49,right:52,top:45,bottom:53},layout)).toEqual(['left','right','lane'])
  expect(marqueeSelection({left:50,right:70,top:50,bottom:120},layout)).toEqual(['lane'])
  expect(marqueeSelection({left:10,right:60,top:100,bottom:120},layout)).toEqual([])
})

it('keeps the additive selection in visual order, dropping missing and protected IDs',()=>{
  const prior=new Set(['lane','other','not selectable'])
  expect(marqueeSelection({left:50,right:60,top:45,bottom:53},layout,prior)).toEqual(['right','lane','other'])
  expect([...prior]).toEqual(['lane','other','not selectable'])
})

it('selects across three tracks and accepts a straight horizontal sweep inside a row',()=>{
  const rows=layout.map((item,i)=>({...item,top:40*i,bottom:40*i+36}))
  expect(marqueeSelection({left:10,right:82,top:3,bottom:120},rows)).toEqual(['left','right','lane'])
  expect(marqueeSelection({left:5,right:110,top:132,bottom:132},rows)).toEqual(['other'])
})
