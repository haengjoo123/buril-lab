import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = ComponentType<any>;

type ComponentExportName<Module> = {
  [Name in keyof Module]: Module[Name] extends AnyComponent ? Name : never;
}[keyof Module];

/**
 * `React.lazy` for a module that exports its component by name.
 *
 * Keep the loader as its own function when the chunk should also be fetched
 * ahead of time: calling it again reuses the same module request.
 */
export function lazyNamed<Module, Name extends ComponentExportName<Module>>(
  load: () => Promise<Module>,
  name: Name,
): LazyExoticComponent<Extract<Module[Name], AnyComponent>> {
  return lazy(async () => {
    const module = await load();
    return { default: module[name] as Extract<Module[Name], AnyComponent> };
  });
}

/** Fetch lazy chunks once the browser is idle, so opening them later does not wait on the network. */
export function preloadWhenIdle(loaders: ReadonlyArray<() => Promise<unknown>>): () => void {
  if (typeof window === 'undefined') return () => {};

  const run = () => {
    for (const load of loaders) {
      // A failed warm-up is not an error: the real render retries the import.
      void load().catch(() => {});
    }
  };

  if (typeof window.requestIdleCallback === 'function') {
    const handle = window.requestIdleCallback(run, { timeout: 4000 });
    return () => window.cancelIdleCallback(handle);
  }

  const handle = window.setTimeout(run, 1500);
  return () => window.clearTimeout(handle);
}
