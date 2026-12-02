import { Segmented as UiSegmented, Tabs as UiTabs, type SegmentedProps } from '@halfdesk/ui';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { usePageId } from './pages';
import { view } from './view';

/**
 * Keeps a control's value in the frame's view (`view.ts`) under `name` on its page: after a reload it shows the value
 * it had, when `valid` says that value still exists, and it reports every change. `name` null keeps nothing (a sheet
 * whose title isn't text). The page is fixed when the control mounts, so a page switch never files it elsewhere.
 */
export function useViewState(name: string | null, value: string, restore: (saved: string) => void, valid: (saved: string) => boolean = () => true): void {
  const page = useRef(usePageId()).current;
  const start = useRef(value).current;
  const key = name === null ? null : `${page}|${name}`;
  const latest = useRef({ restore, valid });
  latest.current = { restore, valid };

  // Only as it mounts, before the first paint, so it never shows its default first.
  useLayoutEffect(() => {
    if (key === null) return;
    const saved = view.take(key, start);
    if (saved !== undefined && latest.current.valid(saved)) latest.current.restore(saved);
  }, []);

  useEffect(() => {
    if (key !== null) view.note(key, { start, now: value });
  }, [key, start, value]);
}

/** The app's tabs, which open on the tab the user had before the dashboard reloaded (a new build, Keep, a preview). */
export function Tabs({ value, defaultValue, onValueChange, ...props }: ComponentProps<typeof UiTabs>) {
  const root = useRef<HTMLDivElement>(null);
  const [inner, setInner] = useState(defaultValue);
  const controlled = value !== undefined;
  const shown = controlled ? value : inner;
  const name = useRef(`tabs|${props['aria-label'] ?? shown ?? ''}`).current;
  const change = (next: string) => {
    if (!controlled) setInner(next);
    onValueChange?.(next);
  };
  useViewState(name, shown ?? '', change, (saved) => root.current?.querySelector(`[role="tab"][data-value="${CSS.escape(saved)}"]`) != null);
  return <UiTabs {...props} ref={root} value={shown} onValueChange={change} />;
}

/** The app's one-of-several picker, which keeps the user's pick across a reload like `Tabs`. */
export function Segmented<T extends string>(props: SegmentedProps<T>) {
  const name = useRef(`segmented|${props['aria-label']}|${props.options.map((option) => option.value).join(',')}`).current;
  useViewState(name, props.value, (saved) => props.onValueChange(saved as T), (saved) => props.options.some((option) => option.value === saved));
  return <UiSegmented {...props} />;
}
