import { Component, lazy, type ComponentType, type ReactNode } from 'react';

export async function retryImport<T>(load: () => Promise<T>, retries = 3): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await load();
    } catch (err) {
      if (attempt >= retries) throw err;
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
}

/** React.lazy for a named export, retried on flaky networks; call preload() to fetch it ahead of time */
export function lazyWithRetry<P extends object>(
  load: () => Promise<ComponentType<P>>
): ComponentType<P> & { preload: () => Promise<unknown> } {
  let promise: Promise<{ default: ComponentType<P> }> | null = null;
  const loadOnce = () => {
    promise ??= retryImport(load).then(
      (component) => ({ default: component }),
      (err) => {
        promise = null;
        throw err;
      }
    );
    return promise;
  };
  const Lazy = lazy(loadOnce) as unknown as ComponentType<P>;
  return Object.assign(Lazy, { preload: () => loadOnce().catch(() => {}) });
}

interface LoadErrorBoundaryProps {
  children: ReactNode;
  onError?: () => void;
}

/** Keeps a part that failed to download from taking the whole game down */
export class LoadErrorBoundary extends Component<LoadErrorBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('[Load] A part of the game failed to load', error);
    this.props.onError?.();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
