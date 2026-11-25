import type { OutputFile, RunInfo } from '@dashagent/types';
import { FileText, FolderOpen } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { platform } from '@/lib/api';
import { call, errorMessage } from '@/lib/data';
import { formatCount } from '@/lib/intl';
import { cn } from '@/lib/utils';
import { joinPath, splitPath } from './describe';

const SHOWN = 8;

const revealLabel = platform === 'darwin' ? 'Show in Finder' : platform === 'win32' ? 'Show in Explorer' : 'Show in folder';

const changeLabel = (file: OutputFile, undone: boolean) => {
  if (!file.exists) return file.change === 'deleted' ? 'Deleted' : undone ? 'Removed by undo' : 'Missing';
  if (undone && file.change !== null) return 'Reverted';
  if (file.change === 'added') return 'Added';
  if (file.change === 'modified') return 'Changed';
  return 'Unchanged';
};

/** The files the run changed and the ones its steps declare, each opened with its app or shown in its folder. */
export function RunOutputs({ run, folder }: { run: RunInfo; folder: string }) {
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (run.outputs.length === 0) return null;
  const shown = all ? run.outputs : run.outputs.slice(0, SHOWN);

  const open = async (file: OutputFile, how: 'files.open' | 'files.reveal') => {
    setError(null);
    try {
      await call(how, { path: joinPath(folder, file.path) });
    } catch (cause) {
      setError(`Couldn't ${how === 'files.open' ? 'open' : 'show'} ${file.path}: ${errorMessage(cause)}`);
    }
  };

  return (
    <section aria-labelledby={`outputs-${run.id}`} className="appear">
      <h3 id={`outputs-${run.id}`} className="flex items-baseline gap-2 text-label text-fg">
        Outputs <span className="text-caption text-fg-tertiary tabular-nums">{formatCount(run.outputs.length)}</span>
      </h3>
      <ul className="-mx-2 mt-1.5">
        {shown.map((file) => {
          const [dir, name] = splitPath(file.path);
          const usable = file.exists;
          return (
            <li key={file.path} className="flex h-8 min-w-0 items-center gap-1 rounded-sm pr-1 pl-2 hover:bg-bg-muted">
              <FileText className="size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
              <button
                type="button"
                disabled={!usable}
                title={file.path}
                onClick={() => void open(file, 'files.open')}
                aria-label={`Open ${file.path}`}
                className="group/open ml-1 flex h-7 min-w-0 flex-1 items-center text-left font-mono text-caption"
              >
                {/* The folder gives way first, so the file's name stays readable. */}
                {name && dir && <span className="min-w-0 shrink truncate text-fg-tertiary">{dir}</span>}
                <span
                  className={cn(
                    'max-w-[85%] min-w-0 shrink-0 truncate',
                    usable ? 'text-fg underline-offset-2 group-hover/open:underline' : 'text-fg-tertiary line-through',
                  )}
                >
                  {name || dir}
                </span>
              </button>
              <span className="shrink-0 px-1 text-caption text-fg-tertiary">{changeLabel(file, run.status === 'undone')}</span>
              {usable && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-7 px-0"
                      aria-label={`${revealLabel}: ${file.path}`}
                      onClick={() => void open(file, 'files.reveal')}
                    >
                      <FolderOpen strokeWidth={1.75} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" align="end">
                    {revealLabel}
                  </TooltipContent>
                </Tooltip>
              )}
            </li>
          );
        })}
      </ul>
      {run.outputs.length > SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="mt-1 text-caption text-fg underline underline-offset-2">
          {all ? 'Show fewer' : `Show all ${formatCount(run.outputs.length)}`}
        </button>
      )}
      {error && (
        <Notice tone="failed" className="mt-2">
          {error}
        </Notice>
      )}
    </section>
  );
}
