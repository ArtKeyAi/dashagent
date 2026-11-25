import type { OutputFile, RunId, RunInfo } from '@dashagent/types';
import { Button, cn, EmptyState, formatAgo, Notice, Skeleton, Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { useState, type ReactNode } from 'react';
import { fileUrl } from '../../client/frame';
import { openFile, readFile, revealFile } from '../../react/actions';
import { useFile, useRun, useRuns } from '../../react/hooks';
import { fileKind, middleTruncate, runFullTitle, runTitle, splitPath, type FileKind } from '../format';
import { AudioIcon, CheckIcon, CopyIcon, FileIcon, FileTextIcon, FolderIcon, ImageIcon, OpenIcon, VideoIcon } from '../icons';
import { Markdown } from '../markdown';
import { copyText, errorMessage, revealLabel } from './util';

/** The latest run that left files behind. */
export function latestWithOutputs(runs: readonly RunInfo[] | undefined): RunInfo | null {
  return runs?.find((run) => run.status !== 'undone' && run.outputs.some((file) => file.exists)) ?? null;
}

const kindIcons: Record<FileKind, typeof FileIcon> = {
  image: ImageIcon,
  video: VideoIcon,
  audio: AudioIcon,
  markdown: FileTextIcon,
  text: FileTextIcon,
  other: FileIcon,
};

const changeLabel = (file: OutputFile, undone: boolean) => {
  if (!file.exists) return file.change === 'deleted' ? 'Deleted' : undone ? 'Removed by undo' : 'Missing';
  if (undone && file.change !== null) return 'Reverted';
  if (file.change === 'added') return 'Added';
  if (file.change === 'modified') return 'Changed';
  return 'Unchanged';
};

/** Previews load each file, so a run with many shows this many first. */
const PREVIEWS = 12;

/**
 * A run's files, previewed: images, video and audio play in place, Markdown and text show their start; anything else
 * is a row. Each opens in its app, shows in its folder, or copies (a text file's content, else its path). With no
 * `runId` it shows the latest run that left files. `limit` caps the files shown (previews first) until "Show all".
 */
export function Outputs({ runId, limit, empty }: { runId?: RunId | null; limit?: number; empty?: ReactNode }) {
  const runs = useRuns();
  const fallback = runId === undefined ? latestWithOutputs(runs.data) : null;
  const live = useRun(runId === undefined ? (fallback?.id ?? null) : runId);
  const run = live.data;

  if (!run) {
    if (live.loading || runs.loading) {
      return (
        <div aria-hidden className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
          <Skeleton className="h-44 rounded-md" />
          <Skeleton className="h-44 rounded-md" />
        </div>
      );
    }
    if (live.error) return <Notice tone="failed">Couldn't load the run's files: {live.error}</Notice>;
    return (
      <>
        {empty ?? (
          <EmptyState icon={FileIcon} title="No outputs yet" className="py-8">
            Files a run writes show here, with previews for images, video, audio and text. Run the pipeline (R) to make some.
          </EmptyState>
        )}
      </>
    );
  }
  return <RunFiles run={run} limit={limit} />;
}

function RunFiles({ run, limit }: { run: RunInfo; limit?: number }) {
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const undone = run.status === 'undone';
  const files = run.outputs;
  const usable = files.filter((file) => file.exists && !undone);
  const previews = usable.filter((file) => fileKind(file.path) !== 'other');
  const others = files.filter((file) => !previews.includes(file));
  const cap = all ? Infinity : (limit ?? Infinity);
  const shownPreviews = previews.slice(0, Math.min(cap, all ? Infinity : PREVIEWS));
  const rows = others.slice(0, Math.max(0, cap - shownPreviews.length));
  const hidden = files.length - shownPreviews.length - rows.length;

  if (files.length === 0) {
    return <p className="text-caption text-fg-tertiary">{runTitle(run)} left no files.</p>;
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {shownPreviews.length > 0 && (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
          {shownPreviews.map((file) => (
            <li key={file.path} className="min-w-0">
              <PreviewCard file={file} run={run} onError={setError} />
            </li>
          ))}
        </ul>
      )}
      {rows.length > 0 && (
        <ul className="-mx-2">
          {rows.map((file) => (
            <FileRow key={file.path} file={file} undone={undone} onError={setError} />
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <button type="button" onClick={() => setAll(true)} className="self-start text-caption text-fg underline underline-offset-2">
          Show all {files.length.toLocaleString()} files
        </button>
      )}
      {error && <Notice tone="failed">{error}</Notice>}
    </div>
  );
}

type OnError = (error: string | null) => void;

function PreviewCard({ file, run, onError }: { file: OutputFile; run: RunInfo; onError: OnError }) {
  const kind = fileKind(file.path);
  const [, name] = splitPath(file.path);
  return (
    <article className="flex h-full min-w-0 flex-col overflow-hidden rounded-md border border-border bg-bg">
      <div className="relative flex h-40 items-center justify-center overflow-hidden border-b border-border bg-bg-subtle">
        <Preview file={file} kind={kind} />
      </div>
      <footer className="flex min-w-0 items-center gap-1 py-1 pr-1 pl-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-caption text-fg" title={file.path}>
            {middleTruncate(name, 22)}
          </p>
          <p className="truncate text-caption text-fg-tertiary" title={runFullTitle(run)}>
            {changeLabel(file, false)} · {runTitle(run)}
            {run.endedAt ? ` · ${formatAgo(run.endedAt)}` : ''}
          </p>
        </div>
        <FileActions file={file} copyContent={kind === 'markdown' || kind === 'text'} onError={onError} />
      </footer>
    </article>
  );
}

function Preview({ file, kind }: { file: OutputFile; kind: FileKind }) {
  const [broken, setBroken] = useState(false);
  const url = fileUrl(file.path);
  const Icon = kindIcons[kind];
  if (broken) return <Icon className="size-5 text-fg-tertiary" aria-label="No preview" />;
  switch (kind) {
    case 'image':
      return <img src={url} alt={file.path} loading="lazy" onError={() => setBroken(true)} className="size-full object-contain" />;
    case 'video':
      return <video src={url} controls preload="metadata" onError={() => setBroken(true)} className="size-full bg-bg-emphasis object-contain" />;
    case 'audio':
      return (
        <div className="flex w-full flex-col items-center gap-3 px-3">
          <AudioIcon className="size-5 text-fg-tertiary" aria-hidden />
          <audio src={url} controls preload="metadata" onError={() => setBroken(true)} className="h-8 w-full" />
        </div>
      );
    case 'markdown':
    case 'text':
      return <TextPreview path={file.path} markdown={kind === 'markdown'} />;
    case 'other':
      return <Icon className="size-5 text-fg-tertiary" aria-hidden />;
  }
}

/** The start of a text file, at reading size, cut by the card. Open shows the rest. */
function TextPreview({ path, markdown }: { path: string; markdown: boolean }) {
  const file = useFile(path);
  if (file.error) return <p className="px-3 text-center text-caption text-fg-tertiary">Couldn't read it: {file.error}</p>;
  if (file.data === undefined) return <Skeleton className="m-3 h-24 w-full" />;
  const start = file.data.slice(0, 2000);
  return (
    // The card cuts the text; the mask fades its last line out instead of slicing it mid-glyph.
    <div aria-label={`Start of ${path}`} className="absolute inset-0 overflow-hidden px-3 pt-2.5 [mask-image:linear-gradient(to_bottom,black_75%,transparent_96%)]">
      {markdown ? (
        <Markdown basePath={path} className="text-caption [&_h1]:text-body [&_h1]:font-medium [&_h2]:text-body [&_h2]:font-medium [&_img]:hidden">
          {start}
        </Markdown>
      ) : (
        <pre className="font-mono text-caption whitespace-pre-wrap text-fg-secondary [overflow-wrap:anywhere]">{start}</pre>
      )}
    </div>
  );
}

function FileRow({ file, undone, onError }: { file: OutputFile; undone: boolean; onError: OnError }) {
  const [dir, name] = splitPath(file.path);
  const usable = file.exists && !undone;
  const Icon = kindIcons[fileKind(file.path)];
  return (
    <li className="flex h-8 min-w-0 items-center gap-1 rounded-sm pr-1 pl-2 transition-colors duration-120 ease-out hover:bg-bg-muted">
      <Icon className="size-3.5 shrink-0 text-fg-tertiary" aria-hidden />
      <span className="ml-1 flex min-w-0 flex-1 items-center font-mono text-caption" title={file.path}>
        {/* The folder gives way first, so the file's name stays readable. */}
        {name && dir && <span className="min-w-0 shrink truncate text-fg-tertiary">{dir}</span>}
        <span className={cn('max-w-[85%] min-w-0 shrink-0 truncate', usable ? 'text-fg' : 'text-fg-tertiary line-through')}>{name || dir}</span>
      </span>
      <span className="shrink-0 px-1 text-caption text-fg-tertiary">{changeLabel(file, undone)}</span>
      {usable && <FileActions file={file} copyContent={false} onError={onError} />}
    </li>
  );
}

function FileActions({ file, copyContent, onError }: { file: OutputFile; copyContent: boolean; onError: OnError }) {
  const [copied, setCopied] = useState(false);
  const verbs = { open: 'open', reveal: 'show', copy: 'copy' };

  const act = async (what: 'open' | 'reveal' | 'copy') => {
    onError(null);
    try {
      if (what === 'open') await openFile({ path: file.path });
      else if (what === 'reveal') await revealFile({ path: file.path });
      else {
        const text = copyContent ? (await readFile({ path: file.path })).text : file.path;
        if (!(await copyText(text))) throw new Error("The clipboard isn't available here.");
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }
    } catch (cause) {
      onError(`Couldn't ${verbs[what]} ${file.path}: ${errorMessage(cause)}`);
    }
  };

  const actions = [
    { what: 'open' as const, label: `Open ${file.path}`, tip: 'Open', icon: <OpenIcon aria-hidden /> },
    { what: 'reveal' as const, label: `${revealLabel}: ${file.path}`, tip: revealLabel, icon: <FolderIcon aria-hidden /> },
    {
      what: 'copy' as const,
      label: copyContent ? `Copy the text of ${file.path}` : `Copy the path ${file.path}`,
      tip: copied ? 'Copied' : copyContent ? 'Copy text' : 'Copy path',
      icon: (
        <span className="relative size-4">
          <CopyIcon className={cn('absolute inset-0 transition-opacity duration-120 ease-out', copied && 'opacity-0')} aria-hidden />
          <CheckIcon className={cn('absolute inset-0 transition-opacity duration-120 ease-out', !copied && 'opacity-0')} aria-hidden />
        </span>
      ),
    },
  ];

  return (
    <div className="flex shrink-0 items-center">
      {actions.map((action) => (
        <Tooltip key={action.what}>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="sm" className="w-7 px-0" aria-label={action.label} onClick={() => void act(action.what)}>
              {action.icon}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="end">
            {action.tip}
          </TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}
