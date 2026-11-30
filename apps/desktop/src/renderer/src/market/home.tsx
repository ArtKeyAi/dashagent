import { MARKET_CATEGORY_TITLES, MarketCategory, type MarketHome, type MarketSuiteCard, type MediaId } from '@dashagent/types';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, cn, formatCount } from '@dashagent/ui';
import { call, useDataMode } from '@/lib/data';
import { InstallsShort, MarketIcon, PublisherLine, RatingShort, SkeletonLine, SuiteCell, SuiteCellSkeleton, SuiteGrid } from './parts';
import { useMedia } from './store';

/** How many suites a home row shows: two rows of three, or three of two. */
const ROW = 6;

/**
 * The marketplace's home, under the search: the categories, then the featured strip, then Official, Popular and New,
 * each a ruled grid of six with "See all".
 */
export function HomeSections({
  home,
  onOpen,
  onSeeAll,
}: {
  home: MarketHome;
  onOpen: (slug: string, instant: boolean) => void;
  onSeeAll: (what: 'official' | 'popular' | 'new') => void;
}) {
  return (
    <div className="flex flex-col gap-12">
      {home.featured.length > 0 && <Featured suites={home.featured} onOpen={onOpen} />}
      {home.official.length > 0 && (
        <Section title="Official" hint="Made and kept up to date by Dashagent." onSeeAll={home.official.length > ROW ? () => onSeeAll('official') : undefined}>
          <Cells suites={home.official} label="Official suites" onOpen={onOpen} />
        </Section>
      )}
      {home.popular.length > 0 && (
        <Section title="Popular" hint="The most installed." onSeeAll={() => onSeeAll('popular')}>
          <Cells suites={home.popular} label="Popular suites" onOpen={onOpen} />
        </Section>
      )}
      {home.newest.length > 0 && (
        <Section title="New and updated" hint="The latest releases." onSeeAll={() => onSeeAll('new')}>
          <Cells suites={home.newest} label="New and updated suites" onOpen={onOpen} />
        </Section>
      )}
    </div>
  );
}

function Cells({ suites, label, onOpen }: { suites: MarketSuiteCard[]; label: string; onOpen: (slug: string, instant: boolean) => void }) {
  return (
    <SuiteGrid label={label}>
      {suites.slice(0, ROW).map((suite) => (
        <SuiteCell key={suite.slug} suite={suite} onOpen={onOpen} />
      ))}
    </SuiteGrid>
  );
}

function Section({ title, hint, onSeeAll, action, children }: { title: string; hint: string; onSeeAll?: () => void; action?: ReactNode; children: ReactNode }) {
  const id = `market-${title.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <section aria-labelledby={id}>
      <div className="mb-3 flex min-h-7 items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 id={id} className="text-title-sm text-fg">
            {title}
          </h2>
          <p className="text-caption text-fg-tertiary">{hint}</p>
        </div>
        {action}
        {onSeeAll && (
          <Button size="sm" variant="ghost" className="-mr-2" onClick={onSeeAll}>
            See all
            <ChevronRight strokeWidth={1.75} aria-hidden />
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}

/** The categories with suites, as quiet buttons with their counts; each opens the browse view on it. */
export function Categories({ categories, onPick }: { categories: MarketHome['categories']; onPick: (category: MarketCategory) => void }) {
  return (
    <nav aria-label="Categories" className="flex flex-wrap gap-1.5">
      {categories.map(({ category, count }) => (
        <button
          key={category}
          type="button"
          onClick={() => onPick(category)}
          className="pressable inline-flex h-7 items-center gap-1.5 rounded-sm border border-border px-2.5 text-label text-fg-secondary transition-colors duration-120 ease-out hover:bg-bg-muted hover:text-fg"
        >
          {MARKET_CATEGORY_TITLES[category]}
          <span className="font-normal text-fg-tertiary tabular-nums">{formatCount(count)}</span>
        </button>
      ))}
    </nav>
  );
}

/**
 * The categories' space while the home loads: every category as a blank chip of its real width, so the row wraps
 * as the loaded one will and nothing below it moves.
 */
export function CategoriesSkeleton() {
  return (
    <div aria-hidden className="flex flex-wrap gap-1.5">
      {MarketCategory.options.map((category) => (
        <span
          key={category}
          className="inline-flex h-7 items-center gap-1.5 rounded-sm border border-transparent bg-bg-muted px-2.5 text-label text-transparent select-none"
        >
          {MARKET_CATEGORY_TITLES[category]}
          <span className="font-normal tabular-nums">0</span>
        </span>
      ))}
    </div>
  );
}

/**
 * The featured strip: wider tiles with the suite's first screenshot, in one row that scrolls sideways with the arrows,
 * a trackpad or Tab. A tile's screenshot is asked for once the tile is near view; until then (and for a suite without
 * screenshots) the cover shows its icon, at the same size, so nothing moves.
 */
function Featured({ suites, onOpen }: { suites: MarketSuiteCard[]; onOpen: (slug: string, instant: boolean) => void }) {
  const strip = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });
  const measure = () => {
    const el = strip.current;
    if (!el) return;
    setEdges({ start: el.scrollLeft <= 1, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 });
  };
  useEffect(() => {
    measure();
    const el = strip.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [suites]);
  const scroll = (direction: 1 | -1, instant: boolean) => {
    const el = strip.current;
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: direction * Math.max(312, el.clientWidth - 312), behavior: instant || reduce ? 'auto' : 'smooth' });
  };
  const arrows =
    edges.start && edges.end ? undefined : (
      <div className="-mr-1 flex shrink-0 gap-0.5">
        <Button size="sm" variant="ghost" className="w-7 px-0" aria-label="Scroll featured back" disabled={edges.start} onClick={(event) => scroll(-1, event.detail === 0)}>
          <ChevronLeft strokeWidth={1.75} aria-hidden />
        </Button>
        <Button size="sm" variant="ghost" className="w-7 px-0" aria-label="Scroll featured on" disabled={edges.end} onClick={(event) => scroll(1, event.detail === 0)}>
          <ChevronRight strokeWidth={1.75} aria-hidden />
        </Button>
      </div>
    );
  return (
    <Section title="Featured" hint="Picked by Dashagent." action={arrows}>
      <ul
        ref={strip}
        aria-label="Featured suites"
        onScroll={measure}
        className="-mx-6 flex snap-x snap-mandatory scroll-px-6 gap-3 overflow-x-auto px-6 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {suites.map((suite) => (
          <FeaturedTile key={suite.slug} suite={suite} root={strip} onOpen={onOpen} />
        ))}
      </ul>
    </Section>
  );
}

function FeaturedTile({ suite, root, onOpen }: { suite: MarketSuiteCard; root: React.RefObject<HTMLUListElement | null>; onOpen: (slug: string, instant: boolean) => void }) {
  const ref = useRef<HTMLLIElement>(null);
  const near = useNear(ref, root);
  const cover = useCover(near ? suite.slug : null);
  const url = useMedia(cover);
  return (
    <li ref={ref} className="w-[300px] flex-none snap-start">
      <button
        type="button"
        onClick={(event) => onOpen(suite.slug, event.detail === 0)}
        className="group flex w-full flex-col overflow-hidden rounded-md border border-border bg-bg text-left transition-colors duration-120 ease-out hover:border-border-strong"
      >
        <span className="relative block aspect-[16/10] w-full overflow-hidden border-b border-border bg-bg-subtle">
          <span className={cn('absolute inset-0 flex items-center justify-center transition-opacity duration-180 ease-out motion-reduce:duration-120', url && 'opacity-0')}>
            <MarketIcon slug={suite.slug} name={suite.name} icon={suite.icon} size={56} />
          </span>
          {url && (
            <img
              src={url}
              alt=""
              draggable={false}
              className="absolute inset-0 size-full object-cover object-top transition-opacity duration-180 ease-out starting:opacity-0 motion-reduce:duration-120"
            />
          )}
        </span>
        <span className="flex min-w-0 flex-col px-3.5 pt-3 pb-3.5">
          <span className="flex min-w-0 items-center gap-2">
            <MarketIcon slug={suite.slug} name={suite.name} icon={suite.icon} size={20} />
            <span dir="auto" className="truncate text-body font-medium text-fg" title={suite.name}>
              {suite.name}
            </span>
          </span>
          <span dir="auto" className="mt-1 line-clamp-2 min-h-10 text-body text-fg-secondary [overflow-wrap:anywhere]" title={suite.tagline}>
            {suite.tagline}
          </span>
          <span className="mt-2 flex min-w-0 items-center gap-2 text-caption text-fg-tertiary">
            <PublisherLine publisher={suite.publisher} className="text-fg-secondary" />
            <span aria-hidden>·</span>
            <RatingShort rating={suite.rating} />
            <span aria-hidden>·</span>
            <InstallsShort installs={suite.installs} />
          </span>
        </span>
      </button>
    </li>
  );
}

/** True once the element comes within a tile's width of the strip's view; it stays true. */
function useNear(ref: React.RefObject<HTMLElement | null>, root: React.RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { root: root.current, rootMargin: '0px 320px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [near]);
  return near;
}

/** A featured suite's first screenshot. Its card has none, so its page is read once (and kept) for the cover. */
const covers = new Map<string, Promise<MediaId | null>>();
function useCover(slug: string | null): MediaId | null {
  const mode = useDataMode();
  const [cover, setCover] = useState<MediaId | null>(null);
  useEffect(() => {
    if (!slug) return;
    let live = true;
    const key = `${mode}:${slug}`;
    let pending = covers.get(key);
    if (!pending) {
      pending = call('market.suite', { slug }).then((page) => page.suite.screenshots[0]?.id ?? null);
      covers.set(key, pending);
      pending.catch(() => covers.delete(key));
    }
    pending.then((id) => live && setCover(id), () => {});
    return () => {
      live = false;
    };
  }, [slug, mode]);
  return cover;
}

/** The home's space while it loads: the strip and one grid, line for line at the size of what's coming. */
export function HomeSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-12">
      <div>
        <SectionHeadSkeleton title="w-24" hint="w-44" />
        <div className="-mx-6 flex gap-3 overflow-hidden px-6 pb-1">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="w-[300px] flex-none overflow-hidden rounded-md border border-border">
              <div className="aspect-[16/10] border-b border-border bg-bg-subtle" />
              <div className="flex flex-col px-3.5 pt-3 pb-3.5">
                <SkeletonLine box="h-5" bar="h-3.5 w-36" />
                <SkeletonLine box="mt-1 h-5" bar="h-3 w-full" />
                <SkeletonLine box="h-5" bar="h-3 w-2/3" />
                <SkeletonLine box="mt-2 h-4" bar="h-3 w-40" />
              </div>
            </div>
          ))}
        </div>
      </div>
      <div>
        <SectionHeadSkeleton title="w-20" hint="w-52" />
        <SuiteGrid label="Loading" busy>
          {Array.from({ length: ROW }, (_, i) => (
            <SuiteCellSkeleton key={i} />
          ))}
        </SuiteGrid>
      </div>
    </div>
  );
}

/** A section's heading and caption while it loads, in their line boxes. */
function SectionHeadSkeleton({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="mb-3">
      <SkeletonLine box="h-6" bar={cn('h-4', title)} />
      <SkeletonLine box="h-4" bar={cn('h-3', hint)} />
    </div>
  );
}
