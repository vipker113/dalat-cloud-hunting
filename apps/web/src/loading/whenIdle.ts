/** Runs low-priority work once the main thread is free (Safari has no requestIdleCallback) */
export function whenIdle(work: () => void, timeoutMs = 4000): void {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(work, { timeout: timeoutMs });
  } else {
    setTimeout(work, 200);
  }
}
