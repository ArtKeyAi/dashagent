import type { AgentId, AgentInfo, DownloadProgress } from '@dashagent/types';
import { RotateCw, SquareTerminal, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, EmptyState, formatAgo, Kbd, LoadingButton, Skeleton, Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { Term } from '@/components/term';
import { ServiceDown } from '@/components/ui/service-down';
import { call, errorMessage, listen, useServiceRunning } from '@/lib/data';
import { DataScope } from '@/lib/data-scope';
import { useHotkey, useOnWindowFocus } from '@/lib/use-hotkey';
import { AgentRow } from './agent-row';
import { describeAgent, recommendedAgent } from './describe';

/** The Agents page (M2 task 12): find, set up, choose and test the user's own agent CLIs. */
export function AgentsPage() {
  return (
    <DataScope>
      <Agents />
    </DataScope>
  );
}

function Agents() {
  const service = useServiceRunning();
  const [agents, setAgents] = useState<AgentInfo[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [downloads, setDownloads] = useState<ReadonlyMap<AgentId, DownloadProgress>>(new Map());
  const [testing, setTesting] = useState<AgentId | null>(null);
  const [awaitingReturn, setAwaitingReturn] = useState(false);
  /** Set once a newer list than `agents.list`'s arrived (an event or a scan), which a late answer must not replace. */
  const fresh = useRef(false);
  const now = useMinuteClock();

  // Each agent is checked on its own: the list arrives at once with the agents being checked marked, then again as each
  // check ends, so one slow agent never holds up the page.
  useEffect(
    () =>
      listen((event) => {
        if (event.name === 'agents.changed') {
          fresh.current = true;
          setAgents(event.payload);
        }
        if (event.name === 'agents.download') {
          setDownloads((current) => new Map(current).set(event.payload.agentId, event.payload));
        }
      }),
    [],
  );

  const scan = useCallback(async () => {
    setScanning(true);
    try {
      const list = await call('agents.scan', {});
      fresh.current = true;
      setAgents(list);
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setScanning(false);
    }
  }, []);

  // On open: the last known list at once (the scan sends it too, with each agent marked), then a fresh check. A late
  // list never overwrites a newer one.
  useEffect(() => {
    if (!service.running) return;
    let cancelled = false;
    call('agents.list', {}).then(
      (list) => {
        if (!cancelled && !fresh.current) setAgents(list);
      },
      (error: unknown) => {
        if (!cancelled && !fresh.current) setLoadError(errorMessage(error));
      },
    );
    void scan();
    return () => {
      cancelled = true;
    };
  }, [service.running, scan]);

  // After Install or Sign in opened a terminal, check again when the user comes back to the app.
  useOnWindowFocus(() => {
    setAwaitingReturn(false);
    void scan();
  }, awaitingReturn);

  useHotkey('r', () => void scan(), { enabled: !scanning && service.running });

  const displays = useMemo(
    () => new Map((agents ?? []).map((agent) => [agent.id, describeAgent(agent, downloads.get(agent.id) ?? null)])),
    [agents, downloads],
  );
  // Nothing is said about agents not checked yet: no primary action and no "none found" until each first check ends.
  const firstChecks = agents?.some((agent) => agent.checkedAt === 0) ?? true;
  const recommended = testing || firstChecks ? null : recommendedAgent(agents ?? [], displays);
  const checkedAt = agents?.reduce((latest, agent) => Math.max(latest, agent.checkedAt), 0) ?? 0;
  const noneInstalled = !firstChecks && agents !== null && agents.length > 0 && agents.every((agent) => !agent.installed);

  if (!service.running) {
    return <ServiceDown service={service}>Dashagent checks your agents through it. Restart it to see them again.</ServiceDown>;
  }

  return (
    <div className="px-6 pt-5 pb-16">
      <header className="flex min-h-8 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="max-w-[640px] text-body text-fg-secondary">
          {noneInstalled ? (
            'No agents found on this computer yet. Install one, then sign in to run suites on it.'
          ) : (
            <>
              The AI agents installed on this computer. Dashagent runs your <Term word="suite">suites</Term> on them with your own
              sign-in: on your default agent, unless a suite picks another.
            </>
          )}
        </p>
        <div className="ml-auto flex items-center gap-3">
          {checkedAt > 0 && (
            <span className="text-caption whitespace-nowrap text-fg-tertiary tabular-nums">
              Checked {formatAgo(checkedAt, now)}
            </span>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              {/* The label gives way to the spinner while it checks, so the name is set here. */}
              <LoadingButton size="sm" aria-label="Check again" onClick={() => void scan()} loading={scanning}>
                <RotateCw strokeWidth={1.75} aria-hidden />
                Check again
              </LoadingButton>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="end" className="flex items-center gap-2">
              Check every agent <Kbd variant="inverse">R</Kbd>
            </TooltipContent>
          </Tooltip>
        </div>
      </header>

      {agents === null && loadError ? (
        <EmptyState
          icon={TriangleAlert}
          title="Couldn't check your agents"
          action={
            <LoadingButton aria-label="Try again" onClick={() => void scan()} loading={scanning}>
              Try again
            </LoadingButton>
          }
        >
          {loadError}
        </EmptyState>
      ) : agents === null ? (
        <SkeletonList />
      ) : agents.length === 0 ? (
        <EmptyState icon={SquareTerminal} title="No agents in this build">
          This build of Dashagent has no agent adapters, so there is nothing to check.
        </EmptyState>
      ) : (
        <>
          {loadError && (
            <p role="alert" className="mt-3 text-caption text-fg-secondary [overflow-wrap:anywhere]">
              The last check failed: {loadError}
            </p>
          )}
          <ul
            aria-label="Agents"
            aria-busy={scanning}
            className="mt-4 grid grid-cols-[minmax(0,1fr)_minmax(0,15rem)_auto] gap-x-6 border-t border-border"
          >
            {agents.map((agent) => (
              <AgentRow
                key={agent.id}
                agent={agent}
                display={displays.get(agent.id)!}
                download={downloads.get(agent.id) ?? null}
                primary={recommended === agent.id}
                testing={testing === agent.id}
                onToggleTest={() => setTesting((current) => (current === agent.id ? null : agent.id))}
                onLaunched={() => setAwaitingReturn(true)}
                onAgents={setAgents}
                now={now}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Four rows shaped like the real ones, so nothing jumps when the list arrives. */
function SkeletonList() {
  return (
    <ul aria-label="Checking your agents" aria-busy className="mt-4 border-t border-border">
      {[0, 1, 2, 3].map((row) => (
        <li key={row} className="grid grid-cols-[minmax(0,1fr)_minmax(0,15rem)_auto] items-center gap-x-6 border-b border-border py-3">
          <div className="flex flex-col gap-1.5 py-0.5">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-3 w-16" />
          </div>
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-7 w-16" />
        </li>
      ))}
    </ul>
  );
}

/** The current time, refreshed every 30 seconds, for "Checked 2 minutes ago" and reset times. */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
