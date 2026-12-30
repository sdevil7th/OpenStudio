import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {DesktopCloudQueue} from "./desktopCloudQueue";

const one={project:"same-id",path:"/first/song.osproj"};
const copy={...one,path:"/copy/song.osproj"};
beforeEach(()=>{vi.useFakeTimers({toFake:["performance"]})});
afterEach(()=>{vi.useRealTimers()});

it("isolates Save As, stale mark replies and edits arriving during a send",()=>{
  const q=new DesktopCloudQueue();
  const first=q.save(one);
  q.clear(copy,q.save(copy));
  expect(q.generation(one)).toBe(first);
  const changed=q.save(one);
  q.clear(one,first);
  expect(q.generation(one)).toBe(changed);
  expect(q.ready(one,"google")).toBe(false);
  vi.advanceTimersByTime(2200);
  expect(q.ready(one,"google")).toBe(true);
  q.clear(one,changed);
  expect(q.generation(one)).toBeUndefined();
});

it.each(["google","huggingface"] as const)("keeps %s retry deadlines across changes of file, login, and local edits",p=>{
  const q=new DesktopCloudQueue();
  q.delay(one,p,3600000);
  vi.advanceTimersByTime(180000);
  q.resume(one);
  q.save(one);
  vi.advanceTimersByTime(2200);
  expect(q.ready(one,p)).toBe(false);
  expect(q.ready(one,p==="google"?"huggingface":"google")).toBe(true);
  expect(q.ready(copy,p)).toBe(true);
  q.verified(one,p);
  expect(q.wait(one,p)).toBe(3417800);
  vi.advanceTimersByTime(3417800);
  expect(q.ready(one,p)).toBe(true);
  q.verified(one,p);
  q.delay(one,p,3000);
  expect(q.wait(one,p)).toBe(60000);
});

it("bounds invalid delays and never clears a different route's manual pause",()=>{
  const q=new DesktopCloudQueue();
  q.delay(one,"google",Number.NaN);
  expect(q.wait(one,"google")).toBe(60000);
  q.delay(one,"google",1e12);
  expect(q.wait(one,"google")).toBe(86400000);
  q.pause(one,"huggingface");
  q.resume(copy);
  expect(q.ready(one,"huggingface")).toBe(false);
  q.save(one);
  vi.advanceTimersByTime(2200);
  expect(q.ready(one,"huggingface")).toBe(true);
  expect(q.ready(one,"google")).toBe(false);
});
