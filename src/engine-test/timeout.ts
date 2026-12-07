/** Hard timeout applied to each engine's initial WebSocket handshake. */
export const CONNECT_TIMEOUT_MS = 30_000;

/**
 * Rejects with `makeError()` when `promise` has not settled within `ms`. The
 * underlying promise is not cancelled, so callers close their own half-open
 * resources in the catch that follows.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, makeError: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(makeError());
    }, ms);
    timer.unref();
    void promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}
