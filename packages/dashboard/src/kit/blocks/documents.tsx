import type { DashboardFile } from '@dashagent/types';
import { Button, EmptyState, formatAgo, formatBytes, formatCount, Notice, Skeleton } from '@dashagent/ui';
import { useMemo, useState, type ReactNode } from 'react';
import { fileUrl } from '../../client/frame';
import { openFile, revealFile } from '../../react/actions';
import { useFile } from '../../react/hooks';
import { useFiles } from '../../react/files';
import { fileKind, splitPath, type FileKind } from '../format';
import { AudioIcon, DocumentIcon, FileIcon, FileTextIcon, FolderIcon, ImageIcon, OpenIcon, VideoIcon } from '../icons';
import { Markdown } from '../markdown';
import { matchesTerms, searchTerms, searchText } from '../search';
import { Sheet } from '../sheet';
import { Table, type Column } from '../table';
import { SearchInput, Toolbar } from '../toolbar';
import { errorMessage, revealLabel } from './util';

const kindIcons: Record<FileKind, typeof FileIcon> = {
  image: ImageIcon,
  video: VideoIcon,
  audio: AudioIcon,
  markdown: FileTextIcon,
  text: FileTextIcon,
  other: FileIcon,
};

/** More files than this get a search above the table. */
const SEARCH_OVER = 10;

const sizeText = (bytes: number) => (bytes === 0 ? 'Empty' : formatBytes(bytes));

/** The folder without its trailing slash, or null at the suite folder's top. */
const folderOf = (path: string) => splitPath(path)[0].replace(/\/$/, '') || null;

/**
 * The suite's files under a glob, as a documents table: name, folder, size and when each changed, newest first.
 * A row opens the file in a sheet: Markdown and text read in place, images, video and audio preview, and anything
 * else offers Open and Show in folder. `render` replaces the sheet's preview for a file (return null to keep it), for
 * example a contract's redline. For contracts, reports, posts: `<Documents glob="contracts/**" title="Contracts" />`.
 */
export function Documents({
  glob,
  title,
  empty,
  render,
}: {
  /** Which files, relative to the suite folder: `out/**`, `contracts/*.md`. */
  glob: string;
  /** A heading above the table, with the count. */
  title?: string;
  /** What an empty list says: what belongs here and how it fills. */
  empty?: ReactNode;
  render?: (file: DashboardFile) => ReactNode;
}) {
  const files = useFiles(glob);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  // The file shown stays while the sheet slides out.
  const [shown, setShown] = useState<DashboardFile | null>(null);

  const index = useMemo(() => (files.data ?? []).map((file) => ({ file, text: searchText([file.path]) })), [files.data]);
  const termKey = searchTerms(query).join(' ');
  const rows = useMemo(() => {
    const terms = termKey ? termKey.split(' ') : [];
    return index.filter((item) => matchesTerms(item.text, terms)).map((item) => item.file);
  }, [index, termKey]);

  if (files.error) return <Notice tone="failed">Couldn't list the files under {glob}: {files.error}</Notice>;
  const total = files.data?.length ?? 0;
  const loaded = files.data !== undefined;

  const columns: Column<DashboardFile>[] = [
    {
      key: 'name',
      title: 'Name',
      value: (file) => splitPath(file.path)[1],
      render: (file) => {
        const Icon = kindIcons[fileKind(file.path)];
        const name = splitPath(file.path)[1];
        // A long name wraps (two lines, anywhere) rather than truncating: a one-line cell would widen the whole table.
        return (
          <span className="flex min-w-0 items-start gap-2" title={file.path}>
            <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-tertiary" />
            <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{name}</span>
          </span>
        );
      },
    },
    {
      key: 'folder',
      title: 'Folder',
      width: '28%',
      value: (file) => folderOf(file.path),
      render: (file) => {
        const folder = folderOf(file.path);
        return folder ? <span className="font-mono text-caption text-fg-secondary">{folder}</span> : <span className="text-fg-tertiary">–</span>;
      },
    },
    { key: 'size', title: 'Size', numeric: true, width: '96px', render: (file) => <span className="text-fg-secondary">{sizeText(file.size)}</span> },
    {
      key: 'modifiedAt',
      title: 'Changed',
      width: '128px',
      render: (file) => (
        <span className="whitespace-nowrap text-fg-secondary tabular-nums" title={new Date(file.modifiedAt).toLocaleString()}>
          {formatAgo(file.modifiedAt)}
        </span>
      ),
    },
  ];

  const header = (title || total > SEARCH_OVER) && (
    <Toolbar
      className="mb-3"
      end={
        termKey ? (
          <span className="text-caption text-fg-tertiary tabular-nums" aria-live="polite">
            {formatCount(rows.length)} of {formatCount(total)}
          </span>
        ) : undefined
      }
    >
      {title && (
        <h2 className="mr-2 flex min-w-0 items-baseline gap-2 text-title-sm text-fg [overflow-wrap:anywhere]">
          {title}
          {loaded && <span className="text-caption font-normal text-fg-tertiary tabular-nums">{formatCount(total)}</span>}
        </h2>
      )}
      {total > SEARCH_OVER && <SearchInput value={query} onChange={setQuery} placeholder={`Search ${title ? title.toLowerCase() : 'files'}`} />}
    </Toolbar>
  );

  return (
    <div className="min-w-0">
      {header}
      {loaded && total === 0 ? (
        <EmptyState icon={DocumentIcon} title={title ? `No ${title.toLowerCase()} yet` : 'No documents yet'} className="py-10">
          {empty ?? `Files under ${glob} show here as the suite writes them.`}
        </EmptyState>
      ) : (
        <Table<DashboardFile>
          rows={rows}
          loading={!loaded}
          columns={columns}
          rowKey={(file) => file.path}
          caption={title ?? 'Documents'}
          initialSort={{ key: 'modifiedAt', direction: 'desc' }}
          minWidth={560}
          // A thousand rows would make every key press in the search slow: a hundred at a time.
          limit={100}
          selectedKey={open ? (shown?.path ?? null) : null}
          onRowClick={(file) => {
            setShown(file);
            setOpen(true);
          }}
          empty={
            <span>
              No files match “{query.trim()}”.{' '}
              <button type="button" className="text-fg underline underline-offset-2" onClick={() => setQuery('')}>
                Clear the search
              </button>
            </span>
          }
        />
      )}
      {shown && (
        <Sheet
          open={open}
          onOpenChange={setOpen}
          size="lg"
          title={splitPath(shown.path)[1]}
          description={[folderOf(shown.path), sizeText(shown.size), `changed ${formatAgo(shown.modifiedAt)}`].filter(Boolean).join(' · ')}
          actions={<FileButtons path={shown.path} />}
        >
          {render?.(shown) ?? <DocumentPreview key={shown.path} file={shown} />}
        </Sheet>
      )}
    </div>
  );
}

/** Open and Show in folder, with what went wrong under them. */
function FileButtons({ path }: { path: string }) {
  const [error, setError] = useState<string | null>(null);
  const act = (what: 'open' | 'reveal') => {
    setError(null);
    (what === 'open' ? openFile({ path }) : revealFile({ path })).catch((cause: unknown) =>
      setError(`Couldn't ${what === 'open' ? 'open' : 'show'} ${path}: ${errorMessage(cause)}`),
    );
  };
  return (
    <>
      <Button size="sm" onClick={() => act('open')}>
        <OpenIcon aria-hidden />
        Open
      </Button>
      <Button size="sm" variant="ghost" onClick={() => act('reveal')}>
        <FolderIcon aria-hidden />
        {revealLabel}
      </Button>
      {error && (
        <Notice tone="failed" className="basis-full">
          {error}
        </Notice>
      )}
    </>
  );
}

/** A file as the sheet shows it. */
function DocumentPreview({ file }: { file: DashboardFile }) {
  const kind = fileKind(file.path);
  const [broken, setBroken] = useState(false);
  const url = fileUrl(file.path);
  if (broken || kind === 'other') {
    return (
      <EmptyState icon={kindIcons[kind]} title={broken ? 'It can’t be previewed' : 'No preview for this kind of file'} className="py-10">
        Open it in its own app, or show it in its folder.
      </EmptyState>
    );
  }
  switch (kind) {
    case 'image':
      return <img src={url} alt={file.path} onError={() => setBroken(true)} className="mx-auto max-h-[70vh] max-w-full rounded-sm border border-border object-contain" />;
    case 'video':
      return <video src={url} controls preload="metadata" onError={() => setBroken(true)} className="w-full rounded-sm bg-bg-emphasis" />;
    case 'audio':
      return <audio src={url} controls preload="metadata" onError={() => setBroken(true)} className="w-full" />;
    case 'markdown':
    case 'text':
      return <TextDocument path={file.path} markdown={kind === 'markdown'} />;
  }
}

function TextDocument({ path, markdown }: { path: string; markdown: boolean }) {
  const file = useFile(path);
  if (file.error) return <Notice tone="failed">Couldn't read {path}: {file.error}</Notice>;
  if (file.data === undefined) {
    return (
      <div aria-hidden className="flex flex-col gap-2">
        <Skeleton className="h-5 w-2/5" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-4/5" />
      </div>
    );
  }
  if (!file.data.trim()) return <p className="text-body text-fg-tertiary">This file is empty.</p>;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {file.truncated && <Notice>Showing the first 5 MB. Open it to read the rest.</Notice>}
      {markdown ? (
        <Markdown basePath={path} className="max-w-[72ch]">
          {file.data}
        </Markdown>
      ) : (
        <pre className="font-mono text-mono whitespace-pre-wrap text-fg select-text [overflow-wrap:anywhere]">{file.data}</pre>
      )}
    </div>
  );
}
