/** Serialize status probes, coalesce polling and retire replies predating a push
 * event or local operation. A failed read never proves installer termination. */
export function createAIStatusRefresher<T>(options: {
  read: (force: boolean) => Promise<T>; current: () => T; publish: (value: T) => void;
  failed: (error: unknown) => T; loading: (value: boolean) => void; timeoutMs?: number;
}) {
  let revision = 0;
  let active: { force: boolean; promise: Promise<T> } | undefined;
  const invalidate = () => { revision++; };
  const refresh = (force = false): Promise<T> => {
    if (active) return force && !active.force ? active.promise.then(() => refresh(true)) : active.promise;
    const startedAt = revision;
    options.loading(true);
    const request: { force: boolean; promise: Promise<T> } = { force, promise: Promise.resolve(undefined as T) };
    active = request;
    request.promise = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const value = await Promise.race([Promise.resolve().then(() => options.read(force)), new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("AI status check timed out. Recheck status; an active setup may still be running.")), options.timeoutMs ?? 15000);
        })]);
        if (startedAt === revision) options.publish(value);
        return options.current();
      } catch (error) { return startedAt === revision ? options.failed(error) : options.current(); }
      finally { clearTimeout(timer); if (active === request) { active = undefined; options.loading(false); } }
    })();
    return request.promise;
  };
  return { refresh, invalidate };
}
