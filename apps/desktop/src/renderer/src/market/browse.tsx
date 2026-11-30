import { MARKET_CATEGORY_TITLES, MarketCategory, type MarketSort, type MarketSuiteCard, type PublisherBadge } from '@dashagent/types';
import { SearchX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, cn, formatCount, LoadingButton, Notice, Segmented, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, useInstant } from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { SuiteCell, SuiteCellSkeleton, SuiteGrid } from './parts';

export interface Filters {
  q: string;
  category: MarketCategory | null;
  badge: PublisherBadge | null;
  sort: MarketSort;
}

export const noFilters: Filters = { q: '', category: null, badge: null, sort: 'popular' };

const sorts: Array<{ value: MarketSort; label: string }> = [
  { value: 'popular', label: 'Most installed' },
  { value: 'rating', label: 'Top rated' },
  { value: 'new', label: 'Newest' },
  { value: 'name', label: 'Name' },
];

const badges: Array<{ value: 'all' | PublisherBadge; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'official', label: 'Official' },
  { value: 'verified', label: 'Verified' },
];

type Results = { key: string; suites: MarketSuiteCard[]; total: number; next: string | null };

/**
 * Search and browse: the filters (category, Official or Verified, sort), then the results as the same ruled grid, 24 at
 * a time with "Show more". While a new search answers, the old results stay (dimmed), so the page never empties and
 * refills under the pointer.
 */
export function Browse({
  filters,
  onFilters,
  onClear,
  onOpen,
}: {
  filters: Filters;
  onFilters: (next: Filters) => void;
  onClear: () => void;
  onOpen: (slug: string, instant: boolean) => void;
}) {
  const key = JSON.stringify(filters);
  const [results, setResults] = useState<Results | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState<{ loading: boolean; error: string | null }>({ loading: false, error: null });
  const [attempt, setAttempt] = useState(0);
  const categoryMenu = useInstant();
  const sortMenu = useInstant();

  useEffect(() => {
    let live = true;
    setError(null);
    setMore({ loading: false, error: null });
    call('market.search', query(filters)).then(
      (list) => live && setResults({ key, ...list }),
      (cause: unknown) => live && setError(errorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, [key, attempt]);

  const showMore = () => {
    if (!results?.next || more.loading) return;
    setMore({ loading: true, error: null });
    call('market.search', { ...query(filters), cursor: results.next }).then(
      (list) => {
        setResults((current) => (current?.key === key ? { ...current, suites: [...current.suites, ...list.suites], total: list.total, next: list.next } : current));
        setMore({ loading: false, error: null });
      },
      (cause: unknown) => setMore({ loading: false, error: errorMessage(cause) }),
    );
  };

  const stale = results !== null && results.key !== key;
  const q = filters.q.trim();

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={filters.category ?? 'all'} onValueChange={(value) => onFilters({ ...filters, category: value === 'all' ? null : (value as MarketCategory) })}>
          <SelectTrigger aria-label="Category" className="h-7 w-auto min-w-36 text-label" {...categoryMenu.trigger}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent instant={categoryMenu.instant} {...categoryMenu.content}>
            <SelectItem value="all">All categories</SelectItem>
            {MarketCategory.options.map((category) => (
              <SelectItem key={category} value={category}>
                {MARKET_CATEGORY_TITLES[category]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Segmented
          aria-label="Publisher"
          className="h-7 [&>*]:h-5"
          value={filters.badge ?? 'all'}
          onValueChange={(value) => onFilters({ ...filters, badge: value === 'all' ? null : value })}
          options={badges}
        />
        <Select value={filters.sort} onValueChange={(value) => onFilters({ ...filters, sort: value as MarketSort })}>
          <SelectTrigger aria-label="Sort by" className="h-7 w-auto min-w-36 text-label" {...sortMenu.trigger}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent instant={sortMenu.instant} {...sortMenu.content}>
            {sorts.map((sort) => (
              <SelectItem key={sort.value} value={sort.value}>
                {sort.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p aria-live="polite" className="ml-auto text-caption text-fg-tertiary tabular-nums">
          {results && !stale ? (results.total === 1 ? '1 suite' : `${formatCount(results.total)} suites`) : ' '}
        </p>
      </div>

      {error && (
        <Notice tone="failed" className="mt-4" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
          Couldn’t search the marketplace: {error}
        </Notice>
      )}

      <div className="mt-4">
        {results === null ? (
          !error && (
            <SuiteGrid label="Loading suites" busy>
              {Array.from({ length: 6 }, (_, i) => (
                <SuiteCellSkeleton key={i} />
              ))}
            </SuiteGrid>
          )
        ) : results.suites.length === 0 && !stale ? (
          <div className="flex flex-col items-start gap-3 border-t border-border pt-6">
            <div className="flex items-start gap-3">
              <SearchX className="mt-0.5 size-5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
              <div className="min-w-0">
                <p className="text-body font-medium text-fg [overflow-wrap:anywhere]">
                  {q ? <>No suites match “{q}”{filters.category || filters.badge ? ' with these filters' : ''}</> : 'No suites with these filters'}
                </p>
                <p className="mt-0.5 text-body text-fg-secondary">Try fewer words, another category, or every publisher.</p>
              </div>
            </div>
            <Button size="sm" className="ml-8" onClick={onClear}>
              Clear search and filters
            </Button>
          </div>
        ) : (
          <div className={cn('transition-opacity duration-180 ease-out', stale && 'opacity-50')}>
            <SuiteGrid label="Results" busy={stale}>
              {results.suites.map((suite) => (
                <SuiteCell key={suite.slug} suite={suite} onOpen={onOpen} />
              ))}
            </SuiteGrid>
            {results.next && !stale && (
              <div className="mt-6 flex flex-col items-center gap-2">
                <LoadingButton loading={more.loading} onClick={showMore}>
                  Show more
                </LoadingButton>
                <p className="text-caption text-fg-tertiary tabular-nums">
                  {formatCount(results.suites.length)} of {formatCount(results.total)}
                </p>
                {more.error && <Notice tone="failed">Couldn’t load more: {more.error}</Notice>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function query(filters: Filters) {
  return {
    q: filters.q.trim() || undefined,
    category: filters.category ?? undefined,
    badge: filters.badge ?? undefined,
    sort: filters.sort,
    limit: 24,
  };
}
