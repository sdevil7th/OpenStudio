import { describe, expect, it } from "vitest";
import { createStateFieldSelector } from "../utils/stateFieldSelector";

describe("mounted field selections", () => {
 it("ignores unrelated clocks, launcher polls and scrolling but follows nested values and actions", () => {
  const before={transport:{playing:false,time:0},tracks:['a'],busy:false,loading:false,retry:0,scroll:0,play:()=>{}};
  const select=createStateFieldSelector<typeof before>()({playing:s=>s.transport.playing,tracks:s=>s.tracks,
   pending:s=>s.busy||s.loading,retry:s=>s.retry,play:s=>s.play});
  const first=select(before);
  for(let i=0;i<100;i++)expect(select({...before,scroll:i,transport:{...before.transport,time:i}})).toBe(first);
  expect(select({...before,transport:{...before.transport,playing:true}}).playing).toBe(true);
  expect(select({...before,loading:true}).pending).toBe(true);
  expect(select({...before,busy:true}).pending).toBe(true);
  const play=()=>{};expect(select({...before,play}).play).toBe(play);
  expect(select({...before,tracks:[]}).tracks).toEqual([]);
  expect(select(before)).toEqual(first);
  expect(select({...before,retry:2}).retry).toBe(2);
 });
 it("does not read or retain unselected source data; old selections stay immutable", () => {
  const select=createStateFieldSelector<{value:number;document:object}>()({value:s=>s.value});
  const state={value:NaN,get document(): object {throw new Error('Must not read document');}};
  const first=select(state);expect(select(state)).toBe(first);
  const next=select({value:-0,document:{}});expect(Object.is(next.value,-0)).toBe(true);
  expect(select({value:0,document:{}})).not.toBe(next);expect(Number.isNaN(first.value)).toBe(true);
 });
 it("supports an empty selection and independent mounted owners", () => {
  const a=createStateFieldSelector<{value:number}>()({}),b=createStateFieldSelector<{value:number}>()({});
  expect(a({value:1})).toBe(a({value:2}));expect(a({value:1})).not.toBe(b({value:1}));
 });
});
