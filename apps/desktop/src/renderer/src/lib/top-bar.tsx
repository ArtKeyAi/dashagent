import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

/**
 * Lets a page put its own title (and page-level actions) in the top bar, for example a pipeline's name and mode.
 * The page's default title shows when nothing is set.
 */
const SetTitle = createContext<(title: ReactNode | null) => void>(() => {});

export function useTopBarTitle(title: ReactNode | null): void {
  const set = useContext(SetTitle);
  useEffect(() => {
    set(title);
    return () => set(null);
  }, [set, title]);
}

export function useTopBarSlot(): [ReactNode | null, (title: ReactNode | null) => void] {
  return useState<ReactNode | null>(null);
}

export const TopBarTitleProvider = SetTitle.Provider;
