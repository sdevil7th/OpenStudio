// Only identifiers and monotonic deadlines live here. Durable queued saves
// remain the helper's responsibility. Save As can retain the project's UUID.
type File = { project:string; path:string };
type Provider = "google" | "huggingface";
type Hold = { until:number; failures:number };
type Pending = { generation:number; ready:number };
const fileKey = (t:File) => JSON.stringify([t.project,t.path]);
const routeKey = (t:File,p:Provider) => JSON.stringify([t.project,t.path,p]);
const hour = 3600000;

export class DesktopCloudQueue {
  private sequence = 0;
  private readonly pending = new Map<string,Pending>();
  private readonly holds = new Map<string,Hold>();
  private readonly paused = new Set<string>();

  save(t:File) {
    const generation=++this.sequence;
    this.pending.set(fileKey(t),{generation,ready:performance.now()+2200});
    this.resume(t);
    return generation;
  }
  generation(t:File) {return this.pending.get(fileKey(t))?.generation}
  clear(t:File,generation?:number) {
    if(generation===undefined||this.generation(t)===generation)this.pending.delete(fileKey(t));
  }
  pause(t:File,p:Provider) {this.paused.add(routeKey(t,p))}
  resume(t:File) {
    this.paused.delete(routeKey(t,"google"));
    this.paused.delete(routeKey(t,"huggingface"));
  }
  ready(t:File,p:Provider) {
    return !this.paused.has(routeKey(t,p))&&performance.now()>=(this.pending.get(fileKey(t))?.ready??0)&&!this.wait(t,p);
  }
  wait(t:File,p:Provider) {
    return Math.max(0,(this.holds.get(routeKey(t,p))?.until??0)-performance.now());
  }
  // Provider holds also apply while the user switches to another tab, saves
  // again or reconnects. An unrelated account or file has its own schedule.
  delay(t:File,p:Provider,ms:number,mode:"transfer"|"setup"="transfer") {
    const now=performance.now();
    for(const [key,value] of this.holds)if(now-value.until>hour)this.holds.delete(key);
    const key=routeKey(t,p), prior=this.holds.get(key);
    // Setup uses the helper's own retry interval and attempt bound. It
    // must still block both manual and automatic actions on this route.
    const failures=Math.min(5,(prior?.failures??0)+(mode==="setup"?0:1));
    const backoff=mode==="setup"?0:Math.min(900000,60000*2**(failures-1));
    const delay=Math.min(24*hour,Math.max(backoff,Number.isFinite(ms)?ms:0));
    this.holds.set(key,{until:Math.max(prior?.until??0,now+delay),failures});
  }
  verified(t:File,p:Provider) {
    const key=routeKey(t,p);
    if(!this.wait(t,p))this.holds.delete(key);
    this.paused.delete(key);
  }
}
