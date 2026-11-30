import { MARKET_CATEGORY_TITLES, type MarketSuitePage } from '@dashagent/types';
import { Check, ChevronRight, CircleArrowUp, Download, TriangleAlert } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import {
  Badge,
  Button,
  EmptyState,
  formatAgo,
  formatBytes,
  formatCount,
  Kbd,
  LoadingButton,
  Notice,
  Skeleton,
  Spinner,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { openSuite } from '@/lib/navigate';
import { useHotkey } from '@/lib/use-hotkey';
import { showMarketImport } from './actions';
import { Capabilities } from './capabilities';
import { Gallery } from './gallery';
import { ListingMarkdown } from './markdown';
import { averageLabel, BadgeMark, MarketIcon, PublisherAvatar, Stars } from './parts';
import { Reviews } from './reviews';
import { useMarketSetup } from './store';

const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * A suite's page: the header with its one primary action (Install, or Update, or Open once installed), the facts, the
 * screenshots, then the description, what it can do, ratings and reviews and releases, with the publisher and the
 * details beside them.
 */
export function SuitePage({ slug, onName, onOpenPublisher }: { slug: string; onName: (name: string) => void; onOpenPublisher: (handle: string, instant: boolean) => void }) {
  const [page, setPage] = useState<MarketSuitePage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const setup = useMarketSetup();
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    call('market.suite', { slug }).then(
      (next) => {
        if (!live) return;
        setPage(next);
        onName(next.suite.name);
      },
      (cause: unknown) => live && setError(errorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, [slug, attempt]);

  if (error && !page) {
    return (
      <EmptyState icon={TriangleAlert} title="Couldn’t open this suite" action={<Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
        {error}
      </EmptyState>
    );
  }
  if (!page) return <SuiteSkeleton />;

  const { suite } = page;
  const latest = suite.releases[0]!;
  return (
    <div className="@container px-6 pt-6 pb-16">
      <header className="flex flex-wrap items-start gap-x-8 gap-y-4">
        <div className="flex min-w-0 flex-1 basis-[420px] items-start gap-4">
          <MarketIcon slug={suite.slug} name={suite.name} icon={suite.icon} size={56} />
          <div className="min-w-0">
            <h2 dir="auto" className="text-title [overflow-wrap:anywhere] text-fg">
              {suite.name}
            </h2>
            <p dir="auto" className="mt-0.5 max-w-[640px] text-body text-fg-secondary [overflow-wrap:anywhere]">
              {suite.tagline}
            </p>
            <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-body">
              <button
                type="button"
                dir="auto"
                onClick={(event) => onOpenPublisher(suite.publisher.handle, event.detail === 0)}
                className="min-w-0 truncate rounded-xs text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
                title={`See everything by ${suite.publisher.name}`}
              >
                {suite.publisher.name}
              </button>
              <BadgeMark badge={suite.publisher.badge} />
              <span className="whitespace-nowrap text-fg-secondary">
                <span aria-hidden className="mr-2 text-fg-tertiary">
                  ·
                </span>
                {MARKET_CATEGORY_TITLES[suite.category]}
              </span>
            </div>
          </div>
        </div>
        <PrimaryAction page={page} onError={setActionError} />
      </header>
      {actionError && (
        <Notice tone="failed" className="mt-4 max-w-[720px] text-body">
          {actionError}
        </Notice>
      )}

      <Facts page={page} />

      {suite.screenshots.length > 0 && (
        <div className="mt-6">
          <Gallery name={suite.name} screenshots={suite.screenshots} />
        </div>
      )}

      <div className="mt-10 grid gap-x-12 gap-y-12 @min-[880px]:grid-cols-[minmax(0,1fr)_260px]">
        <div className="@container flex min-w-0 flex-col gap-12">
          <section aria-labelledby="suite-overview">
            <h3 id="suite-overview" className="sr-only">
              Overview
            </h3>
            {suite.description.trim() ? (
              <ListingMarkdown text={suite.description} className="max-w-[640px]" />
            ) : (
              <p className="text-body text-fg-tertiary">The publisher didn’t write a description.</p>
            )}
          </section>
          <Capabilities permissions={suite.permissions} />
          <Reviews
            slug={suite.slug}
            rating={suite.rating}
            installed={page.installed !== null}
            mine={page.myRating}
            owner={Boolean(setup?.token)}
            onRated={(rating, mine) => setPage((current) => current && { ...current, suite: { ...current.suite, rating }, myRating: mine })}
          />
          <Releases page={page} />
        </div>

        <aside className="flex min-w-0 flex-col gap-8 @min-[880px]:sticky @min-[880px]:top-6 @min-[880px]:self-start">
          <section aria-labelledby="suite-publisher">
            <h3 id="suite-publisher" className="mb-2 text-label text-fg-secondary">
              Publisher
            </h3>
            <button
              type="button"
              onClick={(event) => onOpenPublisher(suite.publisher.handle, event.detail === 0)}
              className="group flex w-full min-w-0 items-center gap-3 rounded-md border border-border p-3 text-left transition-colors duration-120 ease-out hover:bg-bg-muted"
            >
              <PublisherAvatar name={suite.publisher.name} avatar={null} size={20} />
              <span className="min-w-0 flex-1">
                <span dir="auto" className="block truncate text-body font-medium text-fg">
                  {suite.publisher.name}
                </span>
                <span className="block truncate text-caption text-fg-tertiary">{suite.publisher.badge ? `${suite.publisher.badge === 'official' ? 'Official' : 'Verified'} · ` : ''}See their suites</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-fg-tertiary transition-transform duration-120 ease-out group-hover:translate-x-0.5" strokeWidth={1.75} aria-hidden />
            </button>
          </section>

          <section aria-labelledby="suite-details">
            <h3 id="suite-details" className="mb-2 text-label text-fg-secondary">
              Details
            </h3>
            <dl className="flex flex-col border-t border-border text-body">
              <Detail term="Version">{suite.version}</Detail>
              <Detail term="Updated">{dateFormat.format(suite.updatedAt)}</Detail>
              <Detail term="Size">{formatBytes(latest.bytes)}</Detail>
              <Detail term="Licence">{suite.license ?? <span className="text-fg-tertiary">Not stated</span>}</Detail>
              <Detail term="Source">
                {suite.sourceUrl?.startsWith('https://') ? (
                  <a href={suite.sourceUrl} target="_blank" rel="noreferrer noopener" className="block truncate" title={suite.sourceUrl}>
                    {suite.sourceUrl.replace(/^https:\/\/(www\.)?/, '')}
                  </a>
                ) : (
                  <span className="text-fg-tertiary">Not public</span>
                )}
              </Detail>
              {suite.credits && (
                <Detail term="Wraps">
                  {suite.credits.url.startsWith('https://') ? (
                    <a href={suite.credits.url} target="_blank" rel="noreferrer noopener" dir="auto" className="[overflow-wrap:anywhere]" title={suite.credits.url}>
                      {suite.credits.name}
                    </a>
                  ) : (
                    <span dir="auto">{suite.credits.name}</span>
                  )}
                  <span className="mt-0.5 block text-caption text-fg-tertiary">The open-source workflow this suite is built on, with thanks to its authors.</span>
                </Detail>
              )}
              <Detail term="Signed">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span tabIndex={0} className="rounded-xs font-mono text-[13px] text-fg-secondary">
                      {latest.signature.keyId}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="max-w-[280px]">
                    The key that signed {latest.version}. Dashagent checks the signature and every file’s hash before the review opens.
                  </TooltipContent>
                </Tooltip>
              </Detail>
            </dl>
          </section>
        </aside>
      </div>
    </div>
  );
}

/**
 * The page's one primary: Install (I) for a suite not here, Update (U) when a newer version is listed, else a
 * secondary Open. The import's own review comes next, on the AI Suites page, so nothing is added from here.
 */
function PrimaryAction({ page, onError }: { page: MarketSuitePage; onError: (error: string | null) => void }) {
  const { suite, installed } = page;
  // The page's own answer is the freshest: a newer listed version than the one installed here.
  const update = installed && installed.version !== suite.version ? { latest: suite.version } : null;
  const [busy, setBusy] = useState(false);

  const start = (fromKeyboard: boolean) => {
    if (busy || (installed && !update)) return;
    void fromKeyboard;
    setBusy(true);
    onError(null);
    const request = installed ? call('market.update', { suiteId: installed.suiteId }) : call('market.install', { slug: suite.slug });
    request.then(
      (info) => {
        setBusy(false);
        showMarketImport(info);
      },
      (cause: unknown) => {
        setBusy(false);
        onError(`${installed ? 'Couldn’t update it' : 'Couldn’t install it'}: ${errorMessage(cause)}`);
      },
    );
  };
  useHotkey(installed ? 'u' : 'i', () => start(true), { enabled: !installed || update !== null });

  const version = update?.latest ?? suite.version;
  let action: ReactNode;
  let caption: ReactNode;
  if (!installed || update) {
    const key = installed ? 'U' : 'I';
    action = (
      <Tooltip>
        <TooltipTrigger asChild>
          <LoadingButton variant="primary" loading={busy} onClick={(event) => start(event.detail === 0)} className="min-w-28">
            {installed ? <CircleArrowUp strokeWidth={1.75} aria-hidden /> : <Download strokeWidth={1.75} aria-hidden />}
            {installed ? `Update to ${version}` : 'Install'}
          </LoadingButton>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end" className="flex items-center gap-2">
          {installed ? 'Review what changed, then merge it with your own edits' : 'Download, check its signature, then review it'} <Kbd variant="inverse">{key}</Kbd>
        </TooltipContent>
      </Tooltip>
    );
    caption = busy ? (
      <span className="inline-flex items-center gap-1.5">
        <Spinner />
        Downloading {version} and checking its signature…
      </span>
    ) : installed ? (
      `Installed: ${installed.version}. Your own changes are kept.`
    ) : (
      'You review it before it’s added. It starts in Manual.'
    );
  } else {
    action = (
      <Button onClick={() => openSuite(installed.suiteId)}>
        Open suite
        <ChevronRight strokeWidth={1.75} aria-hidden />
      </Button>
    );
    caption = (
      <span className="inline-flex items-center gap-1">
        <Check className="size-3.5 text-fg-secondary" strokeWidth={1.75} aria-hidden />
        Installed · {installed.version}
      </span>
    );
  }

  return (
    <div className="flex max-w-full shrink-0 flex-col items-start gap-1.5 @min-[560px]:items-end">
      {action}
      <p aria-live="polite" className="text-caption text-fg-tertiary @min-[560px]:text-right">
        {caption}
      </p>
    </div>
  );
}

/** One row of facts under the header: rating, installs, version and category, split by 1px rules. */
function Facts({ page }: { page: MarketSuitePage }) {
  const { suite } = page;
  return (
    <dl className="mt-6 flex flex-wrap border-y border-border">
      <Fact term={suite.rating.count === 0 ? 'Ratings' : suite.rating.count === 1 ? '1 rating' : `${formatCount(suite.rating.count)} ratings`}>
        {suite.rating.count > 0 ? (
          <span className="flex items-center gap-2">
            {averageLabel(suite.rating.average)}
            <Stars value={suite.rating.average} />
          </span>
        ) : (
          <span className="text-fg-tertiary">No ratings</span>
        )}
      </Fact>
      <Fact term={suite.installs === 1 ? 'Install' : 'Installs'}>{formatCount(suite.installs)}</Fact>
      <Fact term={`Updated ${formatAgo(suite.updatedAt)}`}>Version {suite.version}</Fact>
      <Fact term="Category">{MARKET_CATEGORY_TITLES[suite.category]}</Fact>
    </dl>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col-reverse border-r border-border py-3 pr-6 pl-6 first:pl-0 last:border-r-0">
      <dt className="truncate text-caption text-fg-tertiary tabular-nums">{term}</dt>
      <dd className="truncate text-body font-medium text-fg tabular-nums">{children}</dd>
    </div>
  );
}

function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-3 border-b border-border py-2">
      <dt className="text-label text-fg-tertiary">{term}</dt>
      <dd className="min-w-0 text-fg [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** Newest first; the latest open with its changelog, earlier ones folded after three. */
function Releases({ page }: { page: MarketSuitePage }) {
  const [all, setAll] = useState(false);
  const releases = page.suite.releases;
  const shown = all ? releases : releases.slice(0, 3);
  return (
    <section aria-labelledby="suite-releases">
      <h3 id="suite-releases" className="text-title-sm text-fg">
        Releases
      </h3>
      <ol className="mt-3 border-t border-border">
        {shown.map((release, index) => (
          <li key={release.version} className="border-b border-border py-3.5">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-body font-medium text-fg tabular-nums">{release.version}</span>
              {index === 0 && <Badge>Latest</Badge>}
              {page.installed?.version === release.version && <Badge>Installed</Badge>}
              <span className="text-caption text-fg-tertiary tabular-nums">
                {dateFormat.format(release.publishedAt)} · {formatBytes(release.bytes)}
              </span>
            </div>
            {release.changelog.trim() && <ListingMarkdown text={release.changelog} className="mt-1.5 max-w-[640px] text-fg-secondary" />}
          </li>
        ))}
      </ol>
      {releases.length > 3 && (
        <button type="button" onClick={() => setAll(!all)} className="mt-3 rounded-xs text-caption text-fg-secondary underline underline-offset-2 hover:text-fg">
          {all ? 'Show fewer' : `Show all ${formatCount(releases.length)} releases`}
        </button>
      )}
    </section>
  );
}

/** The page's space while it loads: the header, the facts and the screenshot row, at their sizes. */
function SuiteSkeleton() {
  return (
    <div aria-busy aria-label="Loading the suite" className="px-6 pt-6 pb-16">
      <div className="flex items-start gap-4">
        <Skeleton className="size-14 shrink-0 rounded-lg" />
        <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
          <Skeleton className="h-5 w-56" />
          <Skeleton className="h-3.5 w-full max-w-[480px]" />
          <Skeleton className="mt-1.5 h-3.5 w-40" />
        </div>
        <Skeleton className="h-8 w-28 shrink-0 rounded-sm" />
      </div>
      <div className="mt-6 flex h-[63px] items-center gap-12 border-y border-border">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col gap-1.5">
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="h-3 w-12" />
          </div>
        ))}
      </div>
      <div className="mt-6 flex gap-3 overflow-hidden">
        {[0, 1, 2].map((i) => (
          <div key={i} className="aspect-[16/10] w-[288px] flex-none rounded-md border border-border bg-bg-subtle" />
        ))}
      </div>
    </div>
  );
}
