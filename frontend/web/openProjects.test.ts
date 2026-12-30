import {it,expect} from 'vitest'
import {blank,uid} from './session'
import {openProjects,swapProjects} from './openProjects'

it('refuses ambiguous, stale or colliding inactive workspaces',()=>{
  const source=blank(),target=blank()
  const park=uid()
  const rows=swapProjects([],target,source,new Map(),{from:source.id,park},1000)
  expect(rows[0]).toMatchObject({project:source.id,id:park,size:0})
  expect(()=>openProjects(rows,[{...rows[0],trashed:2000}])).toThrow(/overlap/)
  expect(()=>openProjects([...rows,{...rows[0],id:uid()}])).toThrow(/recovery/)
  const restore={from:target.id,park:uid(),resume:park}
  const move=(token=restore)=>swapProjects(rows,source,target,new Map(),token,2000)
  expect(()=>move({...restore,resume:uid()})).toThrow(/changed/)
  expect(()=>move({...restore,park})).toThrow(/changed/)
  expect(()=>move({...restore,from:uid()})).toThrow(/changed/)
  expect(()=>swapProjects(rows,source,target,new Map(),{from:target.id,park:uid()},2000)).toThrow(/changed/)
  expect(move()).toEqual([{id:restore.park,name:target.name,project:target.id,size:0,saved:2000}])
})
