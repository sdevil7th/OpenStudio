import { getProjectActivation } from "./projectLifetime";

const pendingMutations = new Set<Promise<unknown>>();
export class RetiredProjectReply extends Error { constructor() { super("The project activation changed; its old native reply was retired."); } }
let retirementHandlerInstalled=false;
export function installProjectReplyRetirementHandler() {
  if(retirementHandlerInstalled||typeof window==="undefined"||typeof window.addEventListener!=="function")return;
  retirementHandlerInstalled=true;
  window.addEventListener("unhandledrejection",event=>{
    // Existing fire-and-forget UI refreshes may outlive their activation. Only
    // this explicit cancellation is expected; other errors remain observable.
    if(event.reason instanceof RetiredProjectReply)event.preventDefault();
  });
}
export function guardProjectBridgeCall<T>(name: string, operation: () => T): T {
  const activation=getProjectActivation(), result=operation();
  if (!result || typeof (result as unknown as PromiseLike<unknown>).then !== "function") return result;
  const read=/^(get|query|find|list|inspect|analy|read|fileExists|is|has|search|resolve)/i.test(name);
  const guarded=Promise.resolve(result).then(value => {
    if (activation !== getProjectActivation()) throw new RetiredProjectReply();
    return value;
  });
  if (!read) { pendingMutations.add(guarded); void guarded.finally(() => pendingMutations.delete(guarded)).catch(() => {}); }
  return guarded as T;
}
export async function drainProjectBridgeMutations(timeoutMs=5000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout=new Promise<never>((_,reject) => { timer=setTimeout(() => reject(new Error("A native edit is still finishing. Try switching again after it completes.")),timeoutMs); });
    while(pendingMutations.size)await Promise.race([Promise.allSettled([...pendingMutations]),timeout]);
  } finally { clearTimeout(timer); }
}
export function guardProjectBackend<T extends object>(backend: T): T {
  const methods=new Map<PropertyKey,{original:unknown;wrapped:unknown}>();
  return new Proxy(backend, { get(target,key,receiver) {
    const original=Reflect.get(target,key,receiver);
    if (typeof original !== "function" || key === "addEventListener" || key === "removeEventListener") return original;
    const cached=methods.get(key); if (cached?.original === original) return cached.wrapped;
    const wrapped=(...args: unknown[]) => guardProjectBridgeCall(String(key),() => original.apply(target,args));
    methods.set(key,{original,wrapped}); return wrapped;
  } });
}
