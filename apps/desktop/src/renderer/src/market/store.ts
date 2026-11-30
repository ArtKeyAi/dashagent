import type { MarketSetup, MarketSlug, MarketUpdate, MediaId, SuiteId } from '@dashagent/types';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { call, listen, useDataMode, type DataMode } from '@/lib/data';

/**
 * What several places read at once: whether this build has a marketplace and this machine can publish (`market.setup`),
 * and the installed suites with a newer version (`market.updates`). Each is asked once per data mode and shared, so a
 * list of suites with a menu per row doesn't ask per row. Updates follow the `market.updates` event.
 */

function shared<T>(load: () => Promise<T>, follow?: (put: (value: T) => void) => () => void) {
  let mode: DataMode | null = null;
  let value: T | null = null;
  let stop: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const put = (next: T) => {
    value = next;
    notify();
  };
  const refresh = () => load().then(put, () => {});
  const ensure = (current: DataMode) => {
    if (mode === current) return;
    mode = current;
    value = null;
    stop?.();
    stop = follow?.(put) ?? null;
    void refresh();
  };
  const use = (): T | null => {
    const current = useDataMode();
    useEffect(() => ensure(current), [current]);
    return useSyncExternalStore(
      (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      () => (mode === current ? value : null),
    );
  };
  return { use, put, refresh };
}

const setupStore = shared(() => call('market.setup', {}));
const updatesStore = shared(
  () => call('market.updates', {}),
  (put) =>
    listen((event) => {
      if (event.name === 'market.updates') put(event.payload);
    }),
);

/** Null until the first answer (or when it failed). */
export const useMarketSetup = setupStore.use;
export const putMarketSetup = setupStore.put;
export const refreshMarketSetup = setupStore.refresh;

/** Publishing is set up on this machine: the admin token and a signing key. */
export function canPublish(setup: MarketSetup | null): boolean {
  return Boolean(setup?.serverUrl && setup.token && setup.signingKey);
}

export function useMarketUpdates(): MarketUpdate[] {
  return updatesStore.use() ?? [];
}

/** The newer version listed for an installed suite, or null. */
export function useMarketUpdate(suiteId: SuiteId): MarketUpdate | null {
  return useMarketUpdates().find((update) => update.suiteId === suiteId) ?? null;
}

export const refreshMarketUpdates = updatesStore.refresh;

// ---- Images ----

/** Stored images by id, as data URLs (the renderer's CSP allows `data:` images only). Ids never change their bytes. */
const media = new Map<string, Promise<string>>();

/** An icon, avatar or screenshot; null while it loads or when it can't be had (the caller keeps its fallback). */
export function useMedia(id: MediaId | null): string | null {
  const mode = useDataMode();
  const key = id ? `${mode}:${id}` : null;
  const [url, setUrl] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (!id || !key) return;
    let live = true;
    let pending = media.get(key);
    if (!pending) {
      pending = call('market.media', { id }).then((result) => result.dataUrl);
      media.set(key, pending);
      // A failure isn't kept, so the image is asked for again next time it's shown.
      pending.catch(() => media.delete(key));
    }
    pending.then(
      (dataUrl) => live && setUrl({ key, url: dataUrl }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [id, key]);
  return url && url.key === key ? url.url : null;
}

// ---- The way in from elsewhere ----

let asked: { slug: MarketSlug; seq: number } | null = null;
let seq = 0;
const askedListeners = new Set<() => void>();

/** A `dashagent://suite/<slug>` link (App hears `market.open`): the Marketplace shows that suite. It never installs. */
export function requestMarketSuite(slug: MarketSlug): void {
  asked = { slug, seq: ++seq };
  for (const listener of askedListeners) listener();
}

export function useMarketRequest(): { slug: MarketSlug; seq: number } | null {
  return useSyncExternalStore(
    (listener) => {
      askedListeners.add(listener);
      return () => askedListeners.delete(listener);
    },
    () => asked,
  );
}

export function doneMarketRequest(seqDone: number): void {
  if (asked?.seq === seqDone) asked = null;
}
