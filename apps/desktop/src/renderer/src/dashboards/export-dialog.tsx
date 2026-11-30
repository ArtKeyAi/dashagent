import type { ExportResult, SuiteDefinition, SuiteDetail } from '@dashagent/types';
import { Check, FolderOpen, Lock, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  formatBytes,
  formatCount,
  Kbd,
  LoadingButton,
  Skeleton,
  StatusDot,
  Switch,
} from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { platform } from '@/lib/api';
import { useHotkey } from '@/lib/use-hotkey';

/** A file name for the suite: its name, without what Windows refuses in file names. */
export function exportName(name: string): string {
  const base = name.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 120) || 'suite';
  return `${base}.dsuite`;
}

/** What "my data" is for this suite: its collections, bundle folders and outputs, by name. */
function dataNames(suite: SuiteDetail, definition: SuiteDefinition): string[] {
  return [...(suite.declares.collections ?? []).map((collection) => collection.name), ...definition.bundles.map((bundle) => `${bundle.path}/`), ...definition.outputs];
}

/** "Collections, bundle folders and outputs: posts, topics and reports/**", from what the suite declares. */
function dataText(names: string[] | null): string | null {
  if (!names) return null;
  if (names.length === 0) return 'This suite declares no collections, bundle folders or outputs, so there’s no data to add.';
  const shown = names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `Collections, bundle folders and outputs: ${shown}.`;
}

const revealWord = platform === 'darwin' ? 'Show in Finder' : platform === 'win32' ? 'Show in Explorer' : 'Show in folder';

/**
 * More → Export suite (M6d): one switch, "Include my data", then the system's save dialog with `<name>.dsuite` filled
 * in. It's a dialog, because nothing should change under it while the file is written. Once written, it closes and a
 * notice names the file, with a way to show it, where this is mounted: `floating` in a dashboard's notice stack, else
 * inline under what opened it. Keys, sign-ins and run history never go in (the export leaves them out).
 */
export function ExportDialog({
  suite,
  open,
  instant,
  onOpenChange,
  floating = false,
}: {
  suite: SuiteDetail;
  open: boolean;
  instant?: boolean;
  onOpenChange: (open: boolean) => void;
  /** Mounted in a dashboard's notice stack (DESIGN.md "Notices"): the notice is a floating card there. */
  floating?: boolean;
}) {
  const switchId = useId();
  const exportButton = useRef<HTMLButtonElement>(null);
  const [includeData, setIncludeData] = useState(false);
  const [definition, setDefinition] = useState<SuiteDefinition | null>(null);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ExportResult | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setError(null);
    setIncludeData(false);
    call('suites.definition', { suiteId: suite.id }).then(
      (next) => live && setDefinition(next),
      () => live && setDefinition({ sop: null, generated: null, actions: [], bundles: [], outputs: [], mcp: [] }),
    );
    return () => {
      live = false;
    };
  }, [open, suite.id]);

  const run = async () => {
    if (exporting) return;
    setError(null);
    setExporting(true);
    try {
      const { path } = await call('files.pickSave', { title: `Export ${suite.name}`, name: exportName(suite.name), extensions: ['dsuite'] });
      if (!path) return;
      const result = await call('suites.export', { suiteId: suite.id, includeData, path });
      setDone(result);
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setExporting(false);
    }
  };

  useHotkey('enter', () => void run(), { mod: true, enabled: open });
  const names = definition ? dataNames(suite, definition) : null;
  const covers = dataText(names);

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !exporting && onOpenChange(next)}>
        <DialogContent
          instant={instant}
          className="p-6"
          onOpenAutoFocus={(event) => {
            // The primary takes focus, so the switch doesn't show a focus ring the user didn't ask for.
            event.preventDefault();
            exportButton.current?.focus();
          }}
        >
          <DialogTitle className="truncate" title={`Export ${suite.name}`}>
            Export {suite.name}
          </DialogTitle>
          <DialogDescription className="mt-1">One .dsuite file that imports on any computer with Dashagent, every file checked by its hash.</DialogDescription>

          <div className="mt-5 flex items-start justify-between gap-4 border-t border-border pt-4">
            <div className="min-w-0">
              <label htmlFor={switchId} className="text-body font-medium text-fg">
                Include my data
              </label>
              <p className="mt-0.5 min-h-[18px] text-caption text-fg-tertiary [overflow-wrap:anywhere]">
                {covers ?? <Skeleton className="mt-1 h-3 w-56" />}
              </p>
            </div>
            <span className="flex shrink-0 items-center gap-2">
              <span className="w-14 text-right text-caption text-fg-secondary" aria-hidden>
                {includeData ? 'Included' : 'Left out'}
              </span>
              <Switch id={switchId} checked={includeData} disabled={exporting || names?.length === 0} onCheckedChange={setIncludeData} />
            </span>
          </div>

          <p className="mt-4 flex items-start gap-2 text-caption text-fg-secondary">
            <Lock className="mt-px size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
            Keys, sign-ins and run history never go in.
          </p>

          {error && (
            <p role="alert" className="mt-4 flex items-start gap-2 text-caption text-fg-secondary [overflow-wrap:anywhere]">
              <StatusDot tone="failed" className="mt-1" />
              <span className="min-w-0">Couldn’t export: {error}</span>
            </p>
          )}

          <div className="mt-6 flex justify-end gap-2">
            <Button disabled={exporting} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <LoadingButton ref={exportButton} variant="primary" loading={exporting} onClick={() => void run()}>
              Export
              <Kbd variant="inherit">{platform === 'darwin' ? '⌘↵' : 'Ctrl ↵'}</Kbd>
            </LoadingButton>
          </div>
        </DialogContent>
      </Dialog>
      {done && <ExportedNotice result={done} floating={floating} onClose={() => setDone(null)} />}
    </>
  );
}

/**
 * "Exported name.dsuite", with a way to show the file, placed as the desktop-shortcut notice is (suites/desktop-actions):
 * floating, a card in the dashboard's notice stack, so it covers neither the app's sidebar nor its bar, that leaves
 * after 12 s, never while hovered; inline, flat under what opened it, until dismissed, so nothing below it moves.
 */
function ExportedNotice({ result, floating, onClose }: { result: ExportResult; floating: boolean; onClose: () => void }) {
  const [hovered, setHovered] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = result.path.split(/[\\/]/).pop() ?? result.path;
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!floating || hovered) return;
    const timer = setTimeout(() => close.current(), 12_000);
    return () => clearTimeout(timer);
  }, [floating, hovered]);
  return (
    <div
      role="status"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      className={cn(
        'flex min-w-0 items-start gap-2 rounded-md border border-border bg-bg p-3',
        floating
          ? 'shadow-layer transition-[opacity,translate] duration-200 ease-out starting:translate-y-2 starting:opacity-0 motion-reduce:starting:translate-y-0'
          : 'appear mt-2',
      )}
    >
      <Check className="mt-0.5 size-4 shrink-0 text-fg-secondary" strokeWidth={1.75} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate text-body text-fg" title={result.path}>
          Exported {name}
        </p>
        <p className="text-caption text-fg-tertiary tabular-nums">
          {error ?? `${formatCount(result.files)} ${result.files === 1 ? 'file' : 'files'}, ${formatBytes(result.bytes)}`}
        </p>
      </div>
      <Button size="sm" onClick={() => void call('files.reveal', { path: result.path }).catch((cause: unknown) => setError(errorMessage(cause)))}>
        <FolderOpen strokeWidth={1.75} aria-hidden />
        {revealWord}
      </Button>
      <Button variant="ghost" size="sm" aria-label="Dismiss" className="w-7 px-0" onClick={onClose}>
        <X strokeWidth={1.75} aria-hidden />
      </Button>
    </div>
  );
}
