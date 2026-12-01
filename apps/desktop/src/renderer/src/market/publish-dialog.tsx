import {
  MARKET_CATEGORY_TITLES,
  MarketCategory,
  MarketSlug,
  PublisherHandle,
  type MarketPublisher,
  type PublisherBadge,
  type PublishPreview,
  type PublishResult,
  type SuiteId,
} from '@dashagent/types';
import { Check, ImagePlus, Lock, Plus, Settings, X } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  formatBytes,
  formatCount,
  Input,
  Kbd,
  LoadingButton,
  Notice,
  Segmented,
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Spinner,
  StatusDot,
  Textarea,
  useInstant,
} from '@dashagent/ui';
import { Sortable } from '@/editor/sortable';
import { platform } from '@/lib/api';
import { call, errorMessage } from '@/lib/data';
import { openAppPage } from '@/lib/navigate';
import { ListingMarkdown } from './markdown';
import { canPublish, refreshMarketUpdates, requestMarketSuite, useMarketSetup } from './store';

const NEW_PUBLISHER = '__new__';
const MAX_SHOTS = 8;
const submitKey = platform === 'darwin' ? '⌘↵' : 'Ctrl ↵';

type Shot = { path: string; caption: string };

/**
 * Publish to the marketplace (a suite's More menu), only on the owner's machine. It reads what would be sent
 * (`market.publishPreview`) and shows what stops it first; then the listing; then a summary of what happens (leaves out
 * your data and suite context, secrets checked, signed here, public at once); then the result with a link to the listing.
 */
export function PublishDialog({ suiteId, open, instant, onOpenChange }: { suiteId: SuiteId; open: boolean; instant: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/*
        The form keeps one height while it loads and scrolls inside; a short step (the result, "not set up") fits its
        text. The top stays where the form would be centred, so a step change moves only the bottom edge, in the same
        frame (CSS, not state), as in the import dialog.
      */}
      <DialogContent
        instant={instant}
        aria-describedby={undefined}
        className="mt-[max(32px,calc(50vh-360px))] mb-auto h-[min(720px,calc(100vh-64px))] max-w-[640px] [&:has([data-fit])]:h-fit"
      >
        {open && <PublishBody suiteId={suiteId} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function PublishBody({ suiteId, onClose }: { suiteId: SuiteId; onClose: () => void }) {
  const setup = useMarketSetup();
  const [preview, setPreview] = useState<PublishPreview | null>(null);
  const [publishers, setPublishers] = useState<MarketPublisher[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ step: 'form' } | { step: 'publishing' } | { step: 'done'; result: PublishResult }>({ step: 'form' });

  useEffect(() => {
    let live = true;
    setLoadError(null);
    Promise.all([call('market.publishPreview', { suiteId }), call('market.publishers', {})]).then(
      ([nextPreview, nextPublishers]) => {
        if (!live) return;
        setPreview(nextPreview);
        setPublishers(nextPublishers);
      },
      (cause: unknown) => live && setLoadError(errorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, [suiteId, attempt]);

  if (setup && !canPublish(setup)) {
    return (
      <Shell title="Publishing isn’t set up here" onClose={onClose} fit>
        <div className="px-6 pt-2 pb-6 text-body text-fg-secondary">
          Only the marketplace’s owner publishes, from a computer with the admin token and a signing key. Add both in Settings → Publishing.
        </div>
        <Footer>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              onClose();
              openAppPage('settings');
            }}
          >
            <Settings strokeWidth={1.75} aria-hidden />
            Open Settings
          </Button>
        </Footer>
      </Shell>
    );
  }

  if (state.step === 'done') {
    return (
      <Shell title="Published" onClose={onClose} fit>
        <div className="flex flex-col items-center gap-3 px-6 pt-4 pb-8 text-center">
          <span className="flex size-10 items-center justify-center rounded-md bg-bg-muted">
            <Check className="size-5 text-fg" strokeWidth={1.75} aria-hidden />
          </span>
          <p dir="auto" className="max-w-[420px] text-title-sm [overflow-wrap:anywhere] text-fg">
            {preview?.name} {state.result.version} is in the marketplace
          </p>
          <p className="max-w-[420px] text-body text-fg-secondary">
            It’s public now, at <span className="font-mono text-[13px] text-fg">{state.result.slug}</span>.
            {preview?.published && ' Installed copies see the update within six hours.'}
          </p>
        </div>
        <Footer>
          <Button variant="ghost" onClick={onClose}>
            Done
          </Button>
          <Button
            variant="primary"
            autoFocus
            onClick={() => {
              onClose();
              requestMarketSuite(state.result.slug);
              openAppPage('market');
            }}
          >
            View the listing
          </Button>
        </Footer>
      </Shell>
    );
  }

  if (loadError) {
    return (
      <Shell title="Publish to the marketplace" onClose={onClose}>
        <div className="px-6 pb-6">
          <Notice tone="failed" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
            Couldn’t read what would be published: {loadError}
          </Notice>
        </div>
      </Shell>
    );
  }

  if (!preview || !publishers) {
    return (
      <Shell title="Publish to the marketplace" onClose={onClose}>
        <div aria-busy aria-label="Reading the suite" className="flex flex-col gap-5 px-6 pt-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex flex-col gap-1.5">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-8 w-full rounded-sm" />
            </div>
          ))}
        </div>
      </Shell>
    );
  }

  return (
    <PublishForm
      preview={preview}
      publishers={publishers}
      keyId={setup?.signingKey?.keyId ?? null}
      publishing={state.step === 'publishing'}
      onPublishers={setPublishers}
      onPublishing={(busy) => setState({ step: busy ? 'publishing' : 'form' })}
      onDone={(result) => {
        setState({ step: 'done', result });
        // Publishing over an installed copy changes what's newer than it.
        void refreshMarketUpdates();
      }}
      onClose={onClose}
    />
  );
}

function PublishForm({
  preview,
  publishers,
  keyId,
  publishing,
  onPublishers,
  onPublishing,
  onDone,
  onClose,
}: {
  preview: PublishPreview;
  publishers: MarketPublisher[];
  keyId: string | null;
  publishing: boolean;
  onPublishers: (publishers: MarketPublisher[]) => void;
  onPublishing: (busy: boolean) => void;
  onDone: (result: PublishResult) => void;
  onClose: () => void;
}) {
  const id = useId();
  const listing = preview.published?.listing ?? {};
  const [slug, setSlug] = useState(preview.published?.slug ?? preview.slugSuggestion);
  const [publisher, setPublisher] = useState<string>(listing.publisher ?? publishers.find((p) => p.badge === 'official')?.handle ?? publishers[0]?.handle ?? NEW_PUBLISHER);
  const [category, setCategory] = useState<MarketCategory | ''>(listing.category ?? '');
  const [tagline, setTagline] = useState(listing.tagline ?? '');
  const [description, setDescription] = useState(listing.description ?? '');
  const [descView, setDescView] = useState<'write' | 'preview'>('write');
  const [changelog, setChangelog] = useState(preview.published ? '' : 'First release.');
  const [sourceUrl, setSourceUrl] = useState(listing.sourceUrl ?? '');
  const [creditName, setCreditName] = useState(listing.credits?.name ?? '');
  const [creditUrl, setCreditUrl] = useState(listing.credits?.url ?? '');
  const [shots, setShots] = useState<Shot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const categoryMenu = useInstant();
  const publisherMenu = useInstant();
  const shotMenu = useInstant();

  const slugError = preview.published ? null : !MarketSlug.safeParse(slug).success ? 'Lowercase letters, digits and dashes, up to 64, starting and ending with a letter or digit.' : null;
  const sourceError = sourceUrl && !/^https:\/\/\S+$/.test(sourceUrl) ? 'A link that starts with https://' : null;
  const creditError =
    (creditName.trim() || creditUrl) && !(creditName.trim() && /^https:\/\/\S+$/.test(creditUrl)) ? 'Both the original’s name and a link that starts with https://' : null;
  const missing = [
    !tagline.trim() && 'a tagline',
    !category && 'a category',
    publisher === NEW_PUBLISHER && 'a publisher',
  ].filter(Boolean) as string[];
  const blocked = preview.problems.length > 0;
  const ready = !blocked && !slugError && !sourceError && !creditError && missing.length === 0;
  const left = preview.images.filter((image) => !shots.some((shot) => shot.path === image));

  const publish = async () => {
    setTried(true);
    if (!ready || publishing || !category) return;
    setError(null);
    onPublishing(true);
    try {
      onDone(
        await call('market.publish', {
          suiteId: preview.suiteId,
          slug,
          publisher,
          category,
          tagline: tagline.trim(),
          description,
          changelog,
          credits: creditName.trim() && creditUrl ? { name: creditName.trim(), url: creditUrl } : null,
          sourceUrl: sourceUrl.trim() || null,
          screenshots: shots.map((shot) => ({ path: shot.path, caption: shot.caption.trim() })),
        }),
      );
    } catch (cause) {
      setError(errorMessage(cause));
      onPublishing(false);
    }
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void publish();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          void publish();
        }
      }}
    >
      <div className="flex items-start justify-between gap-3 px-6 pt-6 pb-4">
        <div className="min-w-0">
          <DialogTitle dir="auto" className="text-left [overflow-wrap:anywhere]">
            Publish {preview.name}
          </DialogTitle>
          <DialogDescription className="mt-1">
            {preview.published
              ? preview.version
                ? `Version ${preview.version} replaces ${preview.published.version} for everyone, and installed copies are offered the update.`
                : `${preview.published.version} is listed now. A new version replaces it for everyone, and installed copies are offered the update.`
              : 'It’s listed in the marketplace, public to everyone, as soon as it’s uploaded.'}
          </DialogDescription>
        </div>
        <CloseButton onClose={onClose} disabled={publishing} />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 pb-6">
        {blocked && (
          <div role="alert" className="rounded-md bg-status-waiting-subtle px-4 py-3">
            <p className="flex items-center gap-2 text-body font-medium text-fg">
              <StatusDot tone="waiting" />
              {preview.problems.length === 1 ? 'Fix this before publishing' : `Fix these ${preview.problems.length} things before publishing`}
            </p>
            {/* The items' text lines up with the heading's; their bullets hang under the dot. */}
            <ul className="mt-1.5 flex list-disc flex-col gap-1 pl-4 text-body text-fg marker:text-fg-tertiary">
              {preview.problems.map((problem) => (
                <li key={problem} className="[overflow-wrap:anywhere]">
                  {problem}
                </li>
              ))}
            </ul>
            <p className="mt-2 pl-4 text-caption text-fg-secondary">Change the suite, then publish again. Nothing has been sent.</p>
          </div>
        )}

        <Field
          id={`${id}-slug`}
          label="Address"
          hint={preview.published ? 'Set at the first publish; it never changes.' : `dashagent://suite/${slug || '…'} · Chosen once, and it never changes.`}
          error={tried ? slugError : null}
        >
          <div className="relative">
            <Input
              id={`${id}-slug`}
              value={slug}
              disabled={Boolean(preview.published)}
              maxLength={64}
              invalid={tried && Boolean(slugError)}
              onChange={(event) => setSlug(event.target.value.toLowerCase())}
              className="font-mono text-[13px]"
            />
            {preview.published && <Lock className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-fg-tertiary" strokeWidth={1.75} aria-hidden />}
          </div>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`${id}-publisher`} label="Publisher" error={tried && publisher === NEW_PUBLISHER ? 'Create the publisher first.' : null}>
            <Select value={publisher} onValueChange={setPublisher}>
              <SelectTrigger id={`${id}-publisher`} {...publisherMenu.trigger}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent instant={publisherMenu.instant} {...publisherMenu.content}>
                {publishers.map((p) => (
                  <SelectItem key={p.handle} value={p.handle} description={`${p.handle}${p.badge ? ` · ${p.badge === 'official' ? 'Official' : 'Verified'}` : ''}`}>
                    {p.name}
                  </SelectItem>
                ))}
                {publishers.length > 0 && <SelectSeparator />}
                <SelectItem value={NEW_PUBLISHER}>New publisher…</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field id={`${id}-category`} label="Category" error={tried && !category ? 'Pick where it’s listed.' : null}>
            <Select value={category} onValueChange={(value) => setCategory(value as MarketCategory)}>
              <SelectTrigger id={`${id}-category`} invalid={tried && !category} {...categoryMenu.trigger}>
                <SelectValue placeholder="Choose a category" />
              </SelectTrigger>
              <SelectContent instant={categoryMenu.instant} {...categoryMenu.content}>
                {MarketCategory.options.map((value) => (
                  <SelectItem key={value} value={value}>
                    {MARKET_CATEGORY_TITLES[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>

        {publisher === NEW_PUBLISHER && (
          <NewPublisher
            onCreated={(created) => {
              onPublishers([...publishers, created]);
              setPublisher(created.handle);
            }}
          />
        )}

        <Field
          id={`${id}-tagline`}
          label="Tagline"
          aside={<span className="tabular-nums">{formatCount(140 - tagline.length)} left</span>}
          hint="One sentence on what it does, shown under its name."
          error={tried && !tagline.trim() ? 'Write one sentence on what it does.' : null}
        >
          <Input id={`${id}-tagline`} dir="auto" value={tagline} maxLength={140} invalid={tried && !tagline.trim()} onChange={(event) => setTagline(event.target.value)} />
        </Field>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor={`${id}-description`} className="text-label text-fg">
              Description
            </label>
            <Segmented
              aria-label="Description view"
              className="h-7 [&>*]:h-5"
              value={descView}
              onValueChange={setDescView}
              options={[
                { value: 'write', label: 'Write' },
                { value: 'preview', label: 'Preview' },
              ]}
            />
          </div>
          {descView === 'write' ? (
            <Textarea
              id={`${id}-description`}
              dir="auto"
              value={description}
              maxLength={20000}
              placeholder="What it does, how it works and what the user gets. Markdown; no HTML."
              onChange={(event) => setDescription(event.target.value)}
              className="min-h-40 font-mono text-[13px]"
            />
          ) : (
            <div className="min-h-40 rounded-sm border border-border px-3 py-2">
              {description.trim() ? <ListingMarkdown text={description} /> : <p className="text-body text-fg-tertiary">Nothing written yet.</p>}
            </div>
          )}
          <p className="text-caption text-fg-tertiary">Markdown. Raw HTML and images in it are never shown; links open in the browser.</p>
        </div>

        <Field id={`${id}-changelog`} label="What’s new" hint="Shown with this version on its page.">
          <Textarea id={`${id}-changelog`} dir="auto" value={changelog} maxLength={5000} onChange={(event) => setChangelog(event.target.value)} className="min-h-20" />
        </Field>

        <Field id={`${id}-source`} label="Source link" aside="Optional" hint="Where its files can be read, such as a GitHub repository." error={sourceError}>
          <Input id={`${id}-source`} value={sourceUrl} maxLength={300} placeholder="https://github.com/…" invalid={Boolean(sourceError)} onChange={(event) => setSourceUrl(event.target.value.trim())} />
        </Field>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-label text-fg">Wraps an open-source workflow</span>
            <span className="text-caption text-fg-tertiary">Optional</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input aria-label="The original’s name and authors" dir="auto" value={creditName} maxLength={100} placeholder="Name, by its authors" invalid={tried && Boolean(creditError)} onChange={(event) => setCreditName(event.target.value)} />
            <Input aria-label="Link to the original" value={creditUrl} maxLength={300} placeholder="https://github.com/…" invalid={tried && Boolean(creditError)} onChange={(event) => setCreditUrl(event.target.value.trim())} />
          </div>
          <p className={cn('text-caption', tried && creditError ? 'text-fg' : 'text-fg-tertiary')}>
            {tried && creditError ? creditError : 'Credited with a link on its page, for a suite built on someone else’s workflow.'}
          </p>
        </div>

        <section aria-labelledby={`${id}-shots`} className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-3">
            <h3 id={`${id}-shots`} className="text-label text-fg">
              Screenshots <span className="font-normal text-fg-tertiary tabular-nums">{shots.length} of {MAX_SHOTS}</span>
            </h3>
            {preview.images.length > 0 && (
              <Select
                value=""
                onValueChange={(path) => setShots((current) => (current.length < MAX_SHOTS ? [...current, { path, caption: '' }] : current))}
                disabled={shots.length >= MAX_SHOTS || left.length === 0}
              >
                <SelectTrigger aria-label="Add a screenshot" className="h-7 w-auto gap-1.5 border-0 px-2 text-label text-fg-secondary enabled:hover:text-fg [&>svg:last-child]:hidden" {...shotMenu.trigger}>
                  <ImagePlus className="size-4" strokeWidth={1.75} aria-hidden />
                  <span>Add screenshot</span>
                </SelectTrigger>
                <SelectContent instant={shotMenu.instant} align="end" {...shotMenu.content}>
                  {left.map((image) => (
                    <SelectItem key={image} value={image} className="font-mono text-[13px]">
                      {image}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          {shots.length > 0 ? (
            <Sortable items={shots} keyOf={(shot) => shot.path} nameOf={(shot) => shot.path} onChange={setShots} label="Screenshots, in order" numberClass="pt-0">
              {(shot) => (
                <div className="flex min-w-0 flex-1 flex-col gap-1 py-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-mono text-caption text-fg-secondary" title={shot.path}>
                      {shot.path}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove ${shot.path}`}
                      className="w-7 shrink-0 px-0"
                      onClick={() => setShots((current) => current.filter((s) => s.path !== shot.path))}
                    >
                      <X strokeWidth={1.75} aria-hidden />
                    </Button>
                  </div>
                  <Input
                    aria-label={`Caption for ${shot.path}`}
                    dir="auto"
                    value={shot.caption}
                    maxLength={140}
                    placeholder="Caption (optional)"
                    onChange={(event) => setShots((current) => current.map((s) => (s.path === shot.path ? { ...s, caption: event.target.value } : s)))}
                    className="h-7"
                  />
                </div>
              )}
            </Sortable>
          ) : (
            <p className="rounded-sm border border-dashed border-border-strong px-3 py-3 text-caption text-fg-tertiary">
              {preview.images.length === 0
                ? 'There are no images in the suite’s folder. Add PNG, JPEG or WebP files to it to use them here.'
                : `Pick up to ${MAX_SHOTS} of the ${formatCount(preview.images.length)} images in the suite’s folder. Drag to reorder, or Alt+↑/↓.${preview.published ? ' The listed screenshots are replaced by the ones picked here.' : ''}`}
            </p>
          )}
        </section>

        <Summary preview={preview} keyId={keyId} />

        {error && (
          <Notice tone="failed" className="text-body">
            Couldn’t publish it: {error}
          </Notice>
        )}
      </div>

      <Footer>
        <p className="mr-auto min-w-0 truncate text-caption text-fg-tertiary">
          {publishing ? (
            <span className="inline-flex items-center gap-1.5">
              <Spinner />
              Exporting, checking for secrets, signing and uploading…
            </span>
          ) : tried && missing.length > 0 ? (
            `Still needs ${missing.join(', ')}.`
          ) : null}
        </p>
        <Button variant="ghost" onClick={onClose} disabled={publishing}>
          Cancel
        </Button>
        <LoadingButton type="submit" variant="primary" loading={publishing} disabled={blocked || !preview.version}>
          Publish {preview.version ?? ''}
          <Kbd variant="inherit" className="ml-1">
            {submitKey}
          </Kbd>
        </LoadingButton>
      </Footer>
    </form>
  );
}

/** What publishing does, stated before the click: the user's data and suite context stay, secrets are checked, it's signed here and public at once. */
function Summary({ preview, keyId }: { preview: PublishPreview; keyId: string | null }) {
  const lines: ReactNode[] = [
    <>Leaves out your data and your suite context: {formatCount(preview.files)} files, {formatBytes(preview.bytes)}.</>,
    <>Checked for keys and secrets before anything leaves this computer.</>,
    <>
      Signed on this computer{keyId ? (
        <>
          {' '}
          with key <span className="font-mono text-[13px]">{keyId}</span>
        </>
      ) : null}
      , so installs can tell it’s yours.
    </>,
    <>Public in the marketplace as soon as it’s uploaded.</>,
  ];
  return (
    <section aria-label="What happens when you publish" className="rounded-md border border-border bg-bg-subtle px-4 py-3">
      <p className="text-label text-fg">When you publish</p>
      <ul className="mt-1.5 flex flex-col gap-1">
        {lines.map((line, i) => (
          <li key={i} className="flex items-start gap-2 text-body text-fg-secondary">
            <Check className="mt-0.5 size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">{line}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "New publisher…": a profile on the marketplace (handle, name, bio, links and badge), made with the admin token. */
function NewPublisher({ onCreated }: { onCreated: (publisher: MarketPublisher) => void }) {
  const id = useId();
  const [handle, setHandle] = useState('');
  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [url, setUrl] = useState('');
  const [github, setGithub] = useState('');
  const [badge, setBadge] = useState<'none' | PublisherBadge>('none');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const badgeMenu = useInstant();
  const handleError = !PublisherHandle.safeParse(handle).success ? 'Lowercase letters, digits and dashes, up to 40.' : null;
  const urlError = url && !/^https:\/\/\S+$/.test(url) ? 'A link that starts with https://' : null;

  const create = async () => {
    setTried(true);
    if (handleError || urlError || !name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      onCreated(
        await call('market.createPublisher', {
          handle,
          name: name.trim(),
          bio: bio.trim(),
          url: url || null,
          github: github.trim() || null,
          badge: badge === 'none' ? null : badge,
        }),
      );
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <fieldset className="appear flex flex-col gap-4 rounded-md border border-border p-4">
      <legend className="sr-only">New publisher</legend>
      <p className="text-body font-medium text-fg">New publisher</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${id}-name`} label="Name" error={tried && !name.trim() ? 'Their name, as people know it.' : null}>
          <Input id={`${id}-name`} dir="auto" value={name} maxLength={80} invalid={tried && !name.trim()} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field id={`${id}-handle`} label="Handle" hint="In their page’s address. It never changes." error={tried ? handleError : null}>
          <Input id={`${id}-handle`} value={handle} maxLength={40} invalid={tried && Boolean(handleError)} onChange={(event) => setHandle(event.target.value.toLowerCase())} className="font-mono text-[13px]" />
        </Field>
      </div>
      <Field id={`${id}-bio`} label="Bio" aside="Optional">
        <Textarea id={`${id}-bio`} dir="auto" value={bio} maxLength={500} onChange={(event) => setBio(event.target.value)} className="min-h-16" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${id}-url`} label="Website" aside="Optional" error={urlError}>
          <Input id={`${id}-url`} value={url} maxLength={300} placeholder="https://" invalid={Boolean(urlError)} onChange={(event) => setUrl(event.target.value.trim())} />
        </Field>
        <Field id={`${id}-github`} label="GitHub" aside="Optional">
          <Input id={`${id}-github`} value={github} maxLength={39} placeholder="user or organisation" onChange={(event) => setGithub(event.target.value)} />
        </Field>
      </div>
      <Field id={`${id}-badge`} label="Badge" hint={badge === 'official' ? 'Dashagent’s own suites.' : badge === 'verified' ? 'Only for an author whose identity you checked; you publish for them, with credit.' : 'No badge.'}>
        <Select value={badge} onValueChange={(value) => setBadge(value as 'none' | PublisherBadge)}>
          <SelectTrigger id={`${id}-badge`} className="sm:w-56" {...badgeMenu.trigger}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent instant={badgeMenu.instant} {...badgeMenu.content}>
            <SelectItem value="none">None</SelectItem>
            <SelectItem value="verified">Verified</SelectItem>
            <SelectItem value="official">Official</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {error && <Notice tone="failed">Couldn’t create the publisher: {error}</Notice>}
      <div>
        <LoadingButton size="sm" loading={busy} onClick={() => void create()}>
          <Plus strokeWidth={1.75} aria-hidden />
          Create publisher
        </LoadingButton>
      </div>
    </fieldset>
  );
}

/** A step's frame: its title with Close, then the step. `fit` marks a short step: the dialog fits it (see PublishDialog). */
function Shell({ title, onClose, fit = false, children }: { title: string; onClose: () => void; fit?: boolean; children: ReactNode }) {
  return (
    <div data-fit={fit || undefined} className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-start justify-between gap-3 px-6 pt-6 pb-4">
        <DialogTitle>{title}</DialogTitle>
        <CloseButton onClose={onClose} />
      </div>
      {children}
    </div>
  );
}

function CloseButton({ onClose, disabled }: { onClose: () => void; disabled?: boolean }) {
  return (
    <Button size="sm" variant="ghost" aria-label="Close" className="-mt-1 -mr-2 w-7 shrink-0 px-0" disabled={disabled} onClick={onClose}>
      <X strokeWidth={1.75} aria-hidden />
    </Button>
  );
}

function Footer({ children }: { children: ReactNode }) {
  return <div className={cn('mt-auto flex items-center justify-end gap-2 border-t border-border px-6 py-4')}>{children}</div>;
}
