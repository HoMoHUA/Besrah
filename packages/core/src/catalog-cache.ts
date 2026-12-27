// Disabled (explicit null) is different from a transient failure. The synchronous
// loader runs at most once per retry window, shared by list and detail routes.
export function catalogCache<T extends object>(initial: T | null | undefined, load: () => T, now: () => number) {
  let value = initial;
  let delay = 5000, retryAt = 0;
  let loadedAt: number | null = initial ? now() : null;
  return {
    get(): T | null {
      if (value !== undefined) return value;
      if (now() < retryAt) return null;
      try {
        value = load();
        loadedAt = now();
        return value;
      } catch {
        retryAt = now() + delay;
        delay = Math.min(delay * 2, 300000);
        return null;
      }
    },
    status: () => ({
      state: value === null ? 'disabled' : value ? 'loaded' : retryAt ? 'unavailable' : 'pending',
      loadedAt, nextRetryAt: value === undefined && retryAt ? retryAt : null,
    }),
  };
}
