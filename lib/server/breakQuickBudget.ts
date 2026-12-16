/** Scoped to Break's public quick request. Other callers keep their original provider policy. */
export type QuickBreakScope = { controller: AbortController; expiresAt: number };
const timedOut = () => new DOMException("Quick analysis ran out of time.", "TimeoutError");

/** Checks the clock as well as the timer, so a queued continuation cannot admit late work. */
export function quickBreakSignal(scope?: QuickBreakScope): AbortSignal | undefined {
  if (!scope) return undefined;
  if (Date.now() >= scope.expiresAt && !scope.controller.signal.aborted) scope.controller.abort(timedOut());
  scope.controller.signal.throwIfAborted();
  return scope.controller.signal;
}

export async function withinQuickBreakBudget<T>(milliseconds: number, run: (scope: QuickBreakScope) => Promise<T>, external?: AbortSignal, parent?: QuickBreakScope): Promise<T> {
  const sources = [quickBreakSignal(parent), external].filter((signal): signal is AbortSignal => Boolean(signal));
  for (const source of sources) source.throwIfAborted();
  const scope = { controller: new AbortController(), expiresAt: Math.min(Date.now() + milliseconds, parent?.expiresAt ?? Infinity) };
  const { controller } = scope;
  const forwards = sources.map(source => {
    const forward = () => controller.abort(source.reason);
    source.addEventListener("abort", forward, { once: true });
    return () => source.removeEventListener("abort", forward);
  });
  const timeout = setTimeout(() => controller.abort(timedOut()), Math.max(0, scope.expiresAt - Date.now()));
  let stop: (() => void) | undefined;
  const cancelled = new Promise<never>((_, reject) => {
    stop = () => reject(controller.signal.reason);
    controller.signal.addEventListener("abort", stop, { once: true });
  });
  try {
    const work = (async () => {
      quickBreakSignal(scope);
      const result = await run(scope);
      quickBreakSignal(scope);
      return result;
    })();
    return await Promise.race([cancelled, work]);
  } finally {
    clearTimeout(timeout);
    if (stop) controller.signal.removeEventListener("abort", stop);
    forwards.forEach(remove => remove());
    if (!controller.signal.aborted) controller.abort(new DOMException("Quick analysis scope closed.", "AbortError"));
  }
}

/** Forward cancellation to actual provider transport, preserving its own shorter timeout. */
export function quickBudgetFetch(input: RequestInfo | URL, init?: RequestInit, scope?: QuickBreakScope): Promise<Response> {
  const budget = quickBreakSignal(scope);
  if (!budget) return fetch(input, init);
  const existing = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const signal = existing ? AbortSignal.any([budget, existing]) : budget;
  return fetch(input, { ...init, signal });
}
