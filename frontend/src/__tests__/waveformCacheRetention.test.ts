import { describe, expect, it } from "vitest";
import type { WaveformPeak } from "../services/NativeBridge";
import { WaveformCacheRetention, waveformPayloadBytes } from "../utils/waveformCacheRetention";

const data = (channels = 1): WaveformPeak[] => [{ channels: Array.from({length:channels},()=>({min:-.4,max:.5})) }];

describe("waveform cache turnover", () => {
  it("protects repeatedly read tiles through insertion pressure", () => {
    const retention = new WaveformCacheRetention(), hot = data(), cache = new Map([["hot", hot]]);
    retention.touch("hot");
    for(let i=0;i<1000;i++) {
      retention.touch("hot");cache.set(String(i),data());retention.touch(String(i));
      retention.trim(cache,waveformPayloadBytes(hot)*3);
      expect(cache.get("hot")).toBe(hot);expect(cache.size).toBeLessThanOrEqual(3);
    }
    expect([...cache.keys()]).toEqual(["hot","998","999"]);
  });
  it("accounts for variable channel payloads and drops an oversized entry", () => {
    const cache=new Map([["mono",data()],["stereo",data(2)],["multi",data(64)]]),retention=new WaveformCacheRetention();
    for(const key of cache.keys())retention.touch(key);
    retention.trim(cache,100);
    expect([...cache.values()].reduce((sum,p)=>sum+waveformPayloadBytes(p),0)).toBeLessThanOrEqual(100);
    expect(cache.has("multi")).toBe(false);
  });
  it("does not revive invalidated payloads or access order after document reset", () => {
    const retention=new WaveformCacheRetention(), old=data(), next=data(2);
    let cache=new Map([["same",old]]);retention.touch("same");retention.clear();
    cache=new Map([["same",next],["new",data()]]);retention.touch("same");retention.touch("new");
    retention.trim(cache,waveformPayloadBytes(data()));expect([...cache.keys()]).toEqual(["new"]);expect([...cache.values()]).not.toContain(old);
  });
});
