import type { ImportId } from '@dashagent/types';
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Skeleton } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/notice';
import { call, errorMessage } from '@/lib/data';

type Loaded = { path: string; text: string; truncated: boolean };

/** A generated or copied file of a ready import, read-only, so the review can show exactly what will be written. */
export function FileViewer({
  importId,
  path,
  instant,
  onClose,
}: {
  importId: ImportId;
  /** The file to show; null closes the viewer. */
  path: string | null;
  instant: boolean;
  onClose: () => void;
}) {
  // The last path stays rendered while the dialog animates out.
  const [shown, setShown] = useState(path);
  if (path !== null && path !== shown) setShown(path);

  return (
    <Dialog open={path !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent instant={instant} className="h-[min(640px,calc(100vh-64px))] max-w-[760px]">
        {shown && <FileBody key={shown} importId={importId} path={shown} />}
      </DialogContent>
    </Dialog>
  );
}

function FileBody({ importId, path }: { importId: ImportId; path: string }) {
  const [file, setFile] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    call('imports.file', { importId, path }).then(
      (loaded) => live && setFile(loaded),
      (cause: unknown) => live && setError(errorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, [importId, path]);

  return (
    <>
      <div className="flex items-start gap-3 border-b border-border px-6 pt-5 pb-4">
        <div className="min-w-0 flex-1">
          <DialogTitle className="truncate font-mono text-mono font-medium" title={path}>
            {path}
          </DialogTitle>
          <DialogDescription className="mt-0.5 text-caption text-fg-tertiary">Read-only. This is what the pipeline folder will hold.</DialogDescription>
        </div>
        <DialogClose asChild>
          <Button variant="ghost" size="sm" className="-mr-2 w-7 shrink-0 px-0" aria-label="Close">
            <X strokeWidth={1.75} />
          </Button>
        </DialogClose>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-6 py-4">
        {error ? (
          <Notice tone="failed">Couldn’t read {path}: {error}</Notice>
        ) : !file ? (
          <div aria-busy aria-label="Loading the file" className="flex flex-col gap-2">
            {['w-2/3', 'w-1/2', 'w-3/4', 'w-2/5', 'w-3/5'].map((width) => (
              <Skeleton key={width} className={`h-3.5 ${width}`} />
            ))}
          </div>
        ) : (
          <pre className="appear w-max min-w-full font-mono text-mono whitespace-pre text-fg select-text">{file.text}</pre>
        )}
      </div>
      {file?.truncated && (
        <p className="border-t border-border px-6 py-3 text-caption text-fg-tertiary">The file is long, so only its start is shown.</p>
      )}
    </>
  );
}
