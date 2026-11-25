import type { TerminalLaunch, ToolCheck, ToolId } from '@dashagent/types';
import { ExternalLink, RotateCw, SquareTerminal, TriangleAlert, Wrench } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { StatusDot } from '@/components/status-dot';
import { Skeleton } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Kbd } from '@/components/ui/kbd';
import { Notice } from '@/components/ui/notice';
import { LoadingButton } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { call, errorMessage } from '@/lib/data';
import { useHotkey, useOnWindowFocus } from '@/lib/use-hotkey';
import { SectionHeader, ShortcutHint } from './section-header';

type ToolNotice = { kind: 'terminal'; launch: TerminalLaunch } | { kind: 'error'; message: string };

/** The programs pipelines call (FFmpeg, Chrome, Python, Node.js): found with version and path, or one click to install. */
export function ToolsSection() {
  const [tools, setTools] = useState<ToolCheck[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState<ToolId | null>(null);
  const [notices, setNotices] = useState<Partial<Record<ToolId, ToolNotice>>>({});
  const [awaitingReturn, setAwaitingReturn] = useState(false);

  const check = useCallback(async () => {
    setChecking(true);
    try {
      setTools(await call('tools.check', {}));
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void check();
  }, [check]);

  // After an install opened a terminal, check again when the user comes back to the app.
  useOnWindowFocus(() => {
    setAwaitingReturn(false);
    setNotices({});
    void check();
  }, awaitingReturn);
  useHotkey('r', () => void check(), { enabled: !checking });

  const install = async (tool: ToolCheck) => {
    setInstalling(tool.id);
    try {
      const launch = await call('tools.install', { id: tool.id });
      if (launch.started) {
        setNotices((current) => ({ ...current, [tool.id]: { kind: 'terminal', launch } }));
        setAwaitingReturn(true);
      } else {
        setNotices((current) => ({
          ...current,
          [tool.id]: { kind: 'error', message: `The terminal didn't open. ${launch.error ?? ''}`.trim() },
        }));
      }
    } catch (error) {
      setNotices((current) => ({ ...current, [tool.id]: { kind: 'error', message: errorMessage(error) } }));
    } finally {
      setInstalling(null);
    }
  };

  return (
    <section aria-labelledby="tools-title">
      <SectionHeader
        title="Tools"
        actions={
          <Tooltip>
            <TooltipTrigger asChild>
              <LoadingButton onClick={() => void check()} loading={checking}>
                <RotateCw strokeWidth={1.75} aria-hidden />
                Check again
              </LoadingButton>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="end">
              <ShortcutHint label="Check every tool" keys={<Kbd variant="inverse">R</Kbd>} />
            </TooltipContent>
          </Tooltip>
        }
      >
        Programs your pipelines can call, found on this computer. Missing ones install with your system's package manager.
      </SectionHeader>
      <span id="tools-title" className="sr-only">
        Tools
      </span>

      {loadError && tools === null ? (
        <EmptyState icon={TriangleAlert} title="Couldn't check your tools" action={<Button onClick={() => void check()}>Try again</Button>}>
          {loadError}
        </EmptyState>
      ) : tools === null ? (
        <ul aria-label="Checking tools" aria-busy className="mt-5 border-t border-border">
          {[0, 1, 2, 3].map((row) => (
            <li key={row} className="flex h-14 items-center justify-between gap-6 border-b border-border">
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-28" />
                <Skeleton className="h-3 w-56" />
              </div>
              <Skeleton className="h-3.5 w-20" />
            </li>
          ))}
        </ul>
      ) : tools.length === 0 ? (
        <EmptyState icon={Wrench} title="No tools to check">
          This build doesn't list any shared tools.
        </EmptyState>
      ) : (
        <>
          {loadError && (
            <Notice tone="failed" className="mt-4">
              The last check failed: {loadError}
            </Notice>
          )}
          <ul
            aria-label="Tools"
            aria-busy={checking}
            className="mt-5 grid grid-cols-[minmax(0,1fr)_minmax(0,14rem)_auto] gap-x-6 border-t border-border"
          >
            {tools.map((tool) => (
              <ToolRow
                key={tool.id}
                tool={tool}
                installing={installing === tool.id}
                notice={notices[tool.id] ?? null}
                onInstall={() => install(tool)}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function ToolRow({
  tool,
  installing,
  notice,
  onInstall,
}: {
  tool: ToolCheck;
  installing: boolean;
  notice: ToolNotice | null;
  onInstall: () => void;
}) {
  return (
    <li className="col-span-3 grid grid-cols-subgrid border-b border-border py-3">
      <div className="min-w-0 self-center">
        <p className="text-body font-medium text-fg">{tool.name}</p>
        {tool.path && (
          <p className="font-mono text-caption text-fg-tertiary [overflow-wrap:anywhere] select-text">{tool.path}</p>
        )}
      </div>
      <div className="min-w-0 self-center">
        <p className="flex min-w-0 items-center gap-2 text-body text-fg-secondary">
          <StatusDot tone={tool.found ? 'running' : 'idle'} />
          {tool.found ? 'Found' : 'Not found'}
        </p>
        {tool.found && tool.version && (
          <p className="truncate pl-4 text-caption text-fg-tertiary tabular-nums" title={tool.version}>
            Version {tool.version}
          </p>
        )}
      </div>
      <div className="flex items-center justify-end gap-1 self-center">
        {!tool.found &&
          (tool.install.command ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <LoadingButton size="sm" loading={installing} onClick={onInstall}>
                  Install
                </LoadingButton>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="end" className="max-w-[min(480px,calc(100vw-32px))] font-mono [overflow-wrap:anywhere]">
                {tool.install.command}
              </TooltipContent>
            </Tooltip>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => window.open(tool.install.url, '_blank')}>
              Download page
              <ExternalLink strokeWidth={1.75} aria-hidden />
            </Button>
          ))}
      </div>
      {notice && (
        <div className="col-span-3 mt-2">
          {notice.kind === 'error' ? (
            <Notice tone="failed">{notice.message}</Notice>
          ) : (
            <Notice icon={SquareTerminal}>
              A terminal window opened to install {tool.name}. Finish there; Dashagent checks again when you come back.
              <span className="mt-0.5 block font-mono text-fg-tertiary">{notice.launch.command}</span>
            </Notice>
          )}
        </div>
      )}
    </li>
  );
}
