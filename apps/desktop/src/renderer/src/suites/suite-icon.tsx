import type { SuiteId, SuiteSummary } from '@dashagent/types';
import { useEffect, useState } from 'react';
import { call } from '@/lib/data';
// Main's own module, so the list's initial and colour are always those of the suite's desktop shortcut and window.
import { iconColour, iconLetter } from '../../../main/suite-icon';

/** The last answer, so the list shows the images at once when it comes back. */
let known: ReadonlyMap<SuiteId, string> = new Map();

/** The suites' own `icon.png` images (`app.suiteIcons`), asked again each time the list shows and when a suite comes or goes. */
export function useSuiteImages(suites: readonly SuiteSummary[] | null): ReadonlyMap<SuiteId, string> {
  const [images, setImages] = useState(known);
  const ids = suites?.map((suite) => suite.id).join(' ') ?? null;
  useEffect(() => {
    if (ids === null) return;
    let live = true;
    // Without main's answer, every suite keeps its initial.
    call('app.suiteIcons', {}).then(
      (list) => {
        known = new Map(list.map((item) => [item.suiteId, item.image]));
        if (live) setImages(known);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [ids]);
  return images;
}

/**
 * A suite's icon in a list row, 24px: its own `icon.png`, else its initial in white on its muted colour, as on its
 * desktop shortcut (M6e), so the list and the taskbar match. A departure from DESIGN.md, where that colour lives only
 * outside the app: the one hue on the row that isn't a state.
 */
export function SuiteIcon({ suite, image }: { suite: Pick<SuiteSummary, 'id' | 'name'>; image: string | null }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (image && image !== broken) {
    return <img src={image} alt="" draggable={false} onError={() => setBroken(image)} className="size-6 shrink-0 rounded-sm object-cover" />;
  }
  return (
    <span
      aria-hidden
      // The OS icon's own colours (main's `letterIconPage`), not theme tokens: they stay the same in both themes.
      style={{ backgroundColor: iconColour(suite.id), color: '#FFFFFF' }}
      className="flex size-6 shrink-0 items-center justify-center rounded-sm text-[13px] leading-none font-semibold select-none"
    >
      {iconLetter(suite.name)}
    </span>
  );
}
