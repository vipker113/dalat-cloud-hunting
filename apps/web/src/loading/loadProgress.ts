import { useSyncExternalStore } from 'react';

/** What must be on screen before the mist veil lifts, weighted by typical share of the wait */
const STEP_WEIGHTS = {
  code: 30,
  terrain: 15,
  avatar: 15,
  landmarks: 20,
  foliage: 10,
  scene: 10,
} as const;

export type LoadStep = keyof typeof STEP_WEIGHTS;

export interface LoadSnapshot {
  percent: number;
  failed: boolean;
}

const done = new Set<LoadStep>();
const listeners = new Set<() => void>();
let snapshot: LoadSnapshot = { percent: 0, failed: false };

function publish(failed = snapshot.failed): void {
  let percent = 0;
  for (const step of done) percent += STEP_WEIGHTS[step];
  snapshot = { percent, failed };
  for (const listener of listeners) listener();
}

export function finishLoadStep(step: LoadStep): void {
  if (done.has(step)) return;
  done.add(step);
  publish();
}

export function failLoading(): void {
  publish(true);
}

/** True once everything except the first rendered frames is available */
export function areAssetsLoaded(): boolean {
  return done.size - (done.has('scene') ? 1 : 0) === Object.keys(STEP_WEIGHTS).length - 1;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLoadProgress(): LoadSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot);
}
