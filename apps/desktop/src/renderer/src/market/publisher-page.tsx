import type { MarketPublisherPage } from '@dashagent/types';
import { Globe, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, EmptyState, formatCount, Skeleton } from '@dashagent/ui';
import { call, errorMessage, useDataMode } from '@/lib/data';
import { BadgeMark, PublisherAvatar, SkeletonLine, SuiteCell, SuiteCellSkeleton, SuiteGrid } from './parts';

const joined = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

/** The last answer for each publisher page opened, by data mode and handle. */
const seenPublishers = new Map<string, MarketPublisherPage>();

/** A publisher: their picture, name and badge, what they say about themselves, their links, then their suites. */
export function PublisherPage({ handle, onName, onOpen }: { handle: string; onName: (name: string) => void; onOpen: (slug: string, instant: boolean) => void }) {
  // A page seen before shows at once (going back lands where it was, scroll included) while it's read again.
  const seenKey = `${useDataMode()}:${handle}`;
  const [page, setPage] = useState<MarketPublisherPage | null>(() => seenPublishers.get(seenKey) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (page) seenPublishers.set(seenKey, page);
  }, [page, seenKey]);

  useEffect(() => {
    let live = true;
    setError(null);
    call('market.publisher', { handle }).then(
      (next) => {
        if (!live) return;
        setPage(next);
        onName(next.publisher.name);
      },
      (cause: unknown) => live && setError(errorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, [handle, attempt]);

  if (error && !page) {
    return (
      <EmptyState icon={TriangleAlert} title="Couldn’t open this publisher" action={<Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
        {error}
      </EmptyState>
    );
  }

  const publisher = page?.publisher;
  return (
    <div className="px-6 pt-6 pb-16">
      <header className="flex items-start gap-4">
        {publisher ? <PublisherAvatar name={publisher.name} avatar={publisher.avatar} size={56} /> : <Skeleton className="size-14 shrink-0 rounded-lg" />}
        <div className="min-w-0 flex-1">
          {publisher ? (
            <>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                <h2 dir="auto" className="min-w-0 text-title [overflow-wrap:anywhere] text-fg">
                  {publisher.name}
                </h2>
                <BadgeMark badge={publisher.badge} />
              </div>
              <p className="mt-0.5 text-caption text-fg-tertiary tabular-nums [overflow-wrap:anywhere]">
                {publisher.handle} · {publisher.suites === 1 ? '1 suite' : `${formatCount(publisher.suites)} suites`} · Joined{' '}
                {joined.format(publisher.joinedAt)}
              </p>
              {publisher.bio && (
                <p dir="auto" className="mt-3 max-w-[640px] text-body text-fg-secondary [overflow-wrap:anywhere]">
                  {publisher.bio}
                </p>
              )}
              {(publisher.github || publisher.url) && (
                <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-body">
                  {publisher.github && (
                    <a href={`https://github.com/${publisher.github}`} target="_blank" rel="noreferrer noopener" className="inline-flex min-w-0 items-center gap-1.5">
                      <GitHubMark />
                      <span className="truncate">{publisher.github}</span>
                    </a>
                  )}
                  {publisher.url?.startsWith('https://') && (
                    <a href={publisher.url} target="_blank" rel="noreferrer noopener" className="inline-flex min-w-0 max-w-full items-center gap-1.5" title={publisher.url}>
                      <Globe className="size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
                      <span className="truncate">{publisher.url.replace(/^https:\/\//, '').replace(/\/$/, '')}</span>
                    </a>
                  )}
                </div>
              )}
            </>
          ) : (
            // Line for line: the name, the handle line, one line of bio and the links.
            <div aria-hidden>
              <SkeletonLine box="h-7" bar="h-5 w-48" />
              <SkeletonLine box="mt-0.5 h-4" bar="h-3 w-40" />
              <SkeletonLine box="mt-3 h-5" bar="h-3.5 w-full max-w-[480px]" />
              <SkeletonLine box="mt-3 h-5" bar="h-3.5 w-48" />
            </div>
          )}
        </div>
      </header>

      <section aria-labelledby="publisher-suites" className="mt-10">
        <h3 id="publisher-suites" className="mb-3 text-title-sm text-fg">
          Suites
        </h3>
        {page && page.suites.length === 0 ? (
          <p className="border-t border-border pt-4 text-body text-fg-secondary">Nothing listed by this publisher yet.</p>
        ) : (
          <SuiteGrid label={publisher ? `Suites by ${publisher.name}` : 'Loading suites'} busy={!page}>
            {page
              ? page.suites.map((suite) => <SuiteCell key={suite.slug} suite={suite} onOpen={onOpen} />)
              : Array.from({ length: 3 }, (_, i) => <SuiteCellSkeleton key={i} />)}
          </SuiteGrid>
        )}
      </section>
    </div>
  );
}

/** Lucide has no GitHub mark; a plain 16px glyph in the text's colour, as every icon. */
function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className="size-4 shrink-0 fill-fg-tertiary">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}
