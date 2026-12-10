import { createElement, lazy, Suspense, type ComponentType, type LazyExoticComponent, type ReactNode } from "react";

/**
 * A component that loads with its own file the first time it's shown, so the first load of Zomello stays small.
 * `lazyPart(() => import("./components/AdminPage"), "AdminPage")`. Show it inside a <Suspense>.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPart<M extends Record<K, ComponentType<any>>, K extends keyof M>(load: () => Promise<M>, name: K): LazyExoticComponent<M[K]> {
  return lazy(() => load().then((m) => ({ default: m[name] })));
}

/** Where a lazily loaded part shows: nothing until it's there (it loads in a moment). */
export const Lazy = ({ children }: { children: ReactNode }) => createElement(Suspense, { fallback: null }, children);

/** Run `fn` when the page has a quiet moment (or after 2 seconds). Returns a way to cancel it. */
export function whenIdle(fn: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(fn, { timeout: 2000 });
    return () => cancelIdleCallback(id);
  }
  const t = setTimeout(fn, 1500);
  return () => clearTimeout(t);
}
