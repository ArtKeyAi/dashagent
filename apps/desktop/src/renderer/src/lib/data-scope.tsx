import { Fragment, lazy, Suspense, type ReactNode } from 'react';
import { useDataMode } from './data';

const DataSwitch = import.meta.env.DEV ? lazy(() => import('./demo/data-switch')) : null;

/**
 * Wraps a page that reads through `lib/data`. Switching the development data remounts the page, so it starts over on
 * the new data; in production there is nothing to switch and this renders the page alone.
 */
export function DataScope({ children }: { children: ReactNode }) {
  const mode = useDataMode();
  return (
    <>
      <Fragment key={mode}>{children}</Fragment>
      {DataSwitch && (
        <Suspense fallback={null}>
          <DataSwitch />
        </Suspense>
      )}
    </>
  );
}
