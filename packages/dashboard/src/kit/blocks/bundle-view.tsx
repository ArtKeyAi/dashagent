import type { BundleDetail, BundlePart, DashboardFile } from '@dashagent/types';
import { Button, cn, Dialog, DialogContent, DialogTitle, EmptyState, formatAgo, formatBytes, Notice, plural, Skeleton, StatusDot } from '@dashagent/ui';
import { useState } from 'react';
import { fileUrl } from '../../client/frame';
import { openFile } from '../../react/actions';
import { useBundle } from '../../react/files';
import { fileKind, formatDuration, middleTruncate, splitPath, type FileKind } from '../format';
import { AudioIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, DocumentIcon, FileIcon, FileTextIcon, ImageIcon, MinusIcon, VideoIcon } from '../icons';
import { DocumentBody, DocumentSkeleton, DocumentView, FieldList } from './document-view';
import { errorMessage } from './util';

const kindIcons: Record<FileKind, typeof FileIcon> = {
  image: ImageIcon,
  video: VideoIcon,
  audio: AudioIcon,
  markdown: FileTextIcon,
  text: FileTextIcon,
  other: FileIcon,
};

const isGlob = (file: string) => /[*?]/.test(file);
const isMedia = (path: string) => ['image', 'video'].includes(fileKind(path));

/**
 * A part's mark: a check when it's there, the idle dot when a required part is missing, a dash for a missing optional
 * one. Each mark is its own layer, so a part that turns done cross-fades (180ms) instead of swapping.
 */
function PartMark({ state }: { state: 'done' | 'missing' | 'optional' }) {
  const layer = (shown: boolean) => cn('absolute inset-0 flex items-center justify-center transition-opacity duration-180 ease-out', shown ? 'opacity-100' : 'opacity-0');
  return (
    <span aria-hidden className="relative size-4 shrink-0">
      <span className={layer(state === 'done')}>
        <CheckIcon className="size-4 text-fg-secondary" />
      </span>
      <span className={layer(state === 'missing')}>
        <StatusDot tone="idle" />
      </span>
      <span className={layer(state === 'optional')}>
        <MinusIcon className="size-4 text-fg-tertiary" />
      </span>
    </span>
  );
}

/** The parts checklist, in the manifest's order. The first missing required part says "Next": a resume starts there. */
function Parts({ parts, next }: { parts: BundlePart[]; next: BundlePart | null }) {
  return (
    <section aria-label="Parts" className="flex flex-col gap-2">
      <h3 className="text-body font-medium text-fg">Parts</h3>
      <ul className="flex flex-col">
        {parts.map((part, index) => {
          const state = part.present ? 'done' : part.optional ? 'optional' : 'missing';
          const isNext = next !== null && part.file === next.file && !part.optional;
          const count = part.present && isGlob(part.file) ? ` · ${plural(part.matches.length, 'file', 'files')}` : '';
          const status = part.present ? null : isNext ? 'Next' : part.optional ? 'Optional' : 'Missing';
          return (
            <li key={`${index}:${part.file}`} className="flex min-h-7 items-center gap-2">
              <PartMark state={state} />
              <span className="min-w-0 flex-1 truncate text-body text-fg" title={`${part.title}${count} (${part.file})`}>
                {part.title}
                <span className="text-fg-tertiary tabular-nums">{count}</span>
              </span>
              {status && (
                <span className={cn('shrink-0 text-caption', isNext ? 'font-medium text-fg' : status === 'Optional' ? 'text-fg-tertiary' : 'text-fg-secondary')}>
                  {status}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A video's first frame, with its length once known. */
function VideoThumb({ path }: { path: string }) {
  const [seconds, setSeconds] = useState<number | null>(null);
  return (
    <>
      <video
        src={fileUrl(path)}
        preload="metadata"
        muted
        playsInline
        onLoadedMetadata={(event) => setSeconds(event.currentTarget.duration)}
        className="size-full object-cover"
      />
      {seconds !== null && Number.isFinite(seconds) && (
        <span className="absolute right-1 bottom-1 rounded-xs bg-inverse-bg px-1 text-caption text-inverse-fg tabular-nums">{formatDuration(seconds * 1000)}</span>
      )}
    </>
  );
}

/** The item's images and videos as 96px thumbnails in one row; a click opens one at full size. */
function MediaStrip({ files, base }: { files: DashboardFile[]; base: string }) {
  const [shown, setShown] = useState<DashboardFile | null>(null);
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const name = (path: string) => path.slice(base.length + 1);
  const markBroken = (path: string) => setBroken((current) => new Set(current).add(path));
  return (
    <>
      <ul aria-label="Images and videos" className="-mx-1 flex gap-2 overflow-x-auto px-1 pt-1 pb-2">
        {files.map((file) => (
          <li key={file.path} className="shrink-0">
            <button
              type="button"
              title={name(file.path)}
              aria-label={`Open ${name(file.path)}`}
              onClick={() => {
                setShown(file);
                setOpen(true);
              }}
              className="pressable relative flex h-24 w-32 items-center justify-center overflow-hidden rounded-sm border border-border bg-bg-subtle"
            >
              {broken.has(file.path) ? (
                <ImageIcon aria-hidden className="size-5 text-fg-tertiary" />
              ) : fileKind(file.path) === 'video' ? (
                <VideoThumb path={file.path} />
              ) : (
                <img src={fileUrl(file.path)} alt="" loading="lazy" onError={() => markBroken(file.path)} className="size-full object-cover" />
              )}
            </button>
          </li>
        ))}
      </ul>
      <Dialog open={open} onOpenChange={setOpen}>
        {shown && (
          <DialogContent aria-describedby={undefined} className="max-w-[min(1100px,calc(100vw-64px))] gap-3 p-4">
            <DialogTitle className="truncate text-body font-medium" title={name(shown.path)}>
              {name(shown.path)}
            </DialogTitle>
            {fileKind(shown.path) === 'video' ? (
              <video src={fileUrl(shown.path)} controls autoPlay className="max-h-[calc(100vh-160px)] w-full rounded-sm bg-bg-emphasis" />
            ) : broken.has(shown.path) ? (
              <p className="text-body text-fg-secondary">This image can’t be shown. Open it from Other files to see it in its own app.</p>
            ) : (
              <img src={fileUrl(shown.path)} alt={name(shown.path)} className="max-h-[calc(100vh-160px)] w-full rounded-sm object-contain" />
            )}
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

/** The files the page doesn't show otherwise, folded away. A text file opens in place of the document. */
function OtherFiles({ files, base, onOpen }: { files: DashboardFile[]; base: string; onOpen: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (files.length === 0) return null;
  return (
    <section className="flex flex-col gap-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 self-start rounded-xs py-1 text-body font-medium text-fg">
        <ChevronRightIcon aria-hidden className={cn('size-4 text-fg-tertiary transition-transform duration-180 ease-out', open && 'rotate-90')} />
        Other files
        <span className="font-normal text-fg-tertiary tabular-nums">({files.length})</span>
      </button>
      {open && (
        <ul className="appear flex flex-col">
          {files.map((file) => {
            const kind = fileKind(file.path);
            const Icon = kindIcons[kind];
            const name = file.path.slice(base.length + 1);
            const [folder, fileName] = splitPath(name);
            const readable = kind === 'markdown' || kind === 'text';
            return (
              <li key={file.path}>
                <button
                  type="button"
                  title={name}
                  onClick={() => {
                    setError(null);
                    if (readable) onOpen(file.path);
                    else openFile({ path: file.path }).catch((cause: unknown) => setError(`Couldn’t open ${name}: ${errorMessage(cause)}`));
                  }}
                  className="flex min-h-8 w-full items-center gap-2 rounded-xs px-2 text-left transition-colors duration-150 hover:bg-bg-muted"
                >
                  <Icon aria-hidden className="size-4 shrink-0 text-fg-tertiary" />
                  <span className="min-w-0 flex-1 truncate text-body text-fg">
                    {middleTruncate(fileName, 48)}
                    {folder && <span className="ml-2 text-caption text-fg-tertiary">{folder.replace(/\/$/, '')}</span>}
                  </span>
                  <span className="shrink-0 text-caption text-fg-tertiary tabular-nums">{file.size === 0 ? 'Empty' : formatBytes(file.size)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && <Notice tone="failed">{error}</Notice>}
    </section>
  );
}

function BundleSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-2/5" />
        <Skeleton className="h-4 w-24" />
      </div>
      <DocumentSkeleton />
    </div>
  );
}

/** What the document column shows before the item has its primary document. */
function NothingToRead({ detail }: { detail: BundleDetail }) {
  return (
    <EmptyState icon={DocumentIcon} title="Nothing to read yet" className="py-10">
      {detail.next
        ? `The main document shows here once it's written. A run picks this item up at ${detail.next.title}.`
        : 'This item has no main document. Its files are under Other files.'}
    </EmptyState>
  );
}

/**
 * One bundle item as a page: its title, how many parts are done, its fields, its images and videos, the parts
 * checklist, the primary document, and its other files folded away. It stays current while a run writes the item.
 * `<BundleView bundle="posts" item={slug} />`, where `item` is the key (the `{slug}` folder's name).
 */
export function BundleView({ bundle, item }: { bundle: string; item: string }) {
  const detail = useBundle(bundle, item);
  // Another of the item's text files, read in place of the primary document.
  const [reading, setReading] = useState<string | null>(null);

  if (detail.error && !detail.data) return <Notice tone="failed">Couldn’t read “{item}”: {detail.error}</Notice>;
  if (!detail.data) return <BundleSkeleton />;
  const data = detail.data;
  const title = data.title ?? data.key;
  const primaryPath = data.primary?.path ?? null;
  const metaPath = `${data.path}/meta.json`;
  const media = data.files.filter((file) => isMedia(file.path));
  const others = data.files.filter((file) => file.path !== primaryPath && file.path.toLowerCase() !== metaPath.toLowerCase() && !isMedia(file.path));
  // The title field is the heading already.
  const hidden = data.fields['title'] === title ? ['title'] : [];
  const fieldCount = Object.keys(data.fields).length - hidden.length;
  const facts = [data.total > 0 ? `${data.done} of ${plural(data.total, 'part', 'parts')}` : null, `changed ${formatAgo(data.modifiedAt)}`].filter(Boolean);

  return (
    <article className="flex min-w-0 flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h2 title={title} className="line-clamp-3 text-title text-balance text-fg [overflow-wrap:break-word]">
          {title}
        </h2>
        <p className="text-caption text-fg-secondary tabular-nums">{facts.join(' · ')}</p>
      </header>
      <div className="grid grid-cols-1 gap-x-12 gap-y-8 min-[1100px]:grid-cols-[minmax(0,640px)_280px]">
        {(fieldCount > 0 || data.parts.length > 0) && (
          <aside className="flex min-w-0 flex-col gap-6 min-[1100px]:col-start-2 min-[1100px]:row-start-1">
            <FieldList fields={data.fields} hide={hidden} />
            {data.parts.length > 0 && <Parts parts={data.parts} next={data.next} />}
          </aside>
        )}
        <div className="flex min-w-0 flex-col gap-6 min-[1100px]:col-start-1 min-[1100px]:row-start-1">
          {media.length > 0 && <MediaStrip files={media} base={data.path} />}
          {reading ? (
            <div className="appear flex min-w-0 flex-col gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <Button size="sm" variant="ghost" onClick={() => setReading(null)}>
                  <ChevronLeftIcon aria-hidden />
                  {primaryPath ? splitPath(primaryPath)[1] : 'Back'}
                </Button>
                <span className="min-w-0 truncate text-caption text-fg-tertiary" title={reading}>
                  {reading.slice(data.path.length + 1)}
                </span>
              </div>
              <DocumentView key={reading} path={reading} />
            </div>
          ) : data.primary ? (
            <DocumentBody doc={data.primary} />
          ) : (
            <NothingToRead detail={data} />
          )}
          <OtherFiles files={others} base={data.path} onOpen={setReading} />
        </div>
      </div>
    </article>
  );
}
