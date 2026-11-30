import type { SuiteId, SuiteSummary } from '@dashagent/types';
import { AppWindow, Unplug } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ProposalPopup } from '@/attention/proposal-popup';
import { AgentsPanel } from '@/components/agents-panel';
import { TopBar } from '@/components/top-bar';
import { ServiceDown } from '@/components/ui/service-down';
import { call, listen, useServiceRunning } from '@/lib/data';
import { DataScope } from '@/lib/data-scope';
import { doneSuiteRequest, onAppPage, useSuiteRequest } from '@/lib/navigate';
import { TopBarTitleProvider, useTopBarSlot } from '@/lib/top-bar';
import { Button, EmptyState, TooltipProvider } from '@dashagent/ui';
import { SuiteView } from './suite-view';

const openDashagent = (suiteId?: SuiteId) => void call('app.openMainWindow', suiteId ? { suiteId } : {}).catch(() => {});

/**
 * M6e: a suite's own window, opened by its shortcut or "Open in its own window". The main window's shell without the
 * sidebar: the top bar, then the suite alone. The bar starts with "Open Dashagent", the way to the rest of the app. What
 * only the main window shows (another suite from the waiting list, an app page such as Environment) opens there.
 */
export function SuiteWindow({ suiteId }: { suiteId: SuiteId }) {
  const [pageTitle, setPageTitle] = useTopBarSlot();

  const asked = useSuiteRequest();
  useEffect(() => {
    if (!asked) return;
    doneSuiteRequest(asked);
    if (asked.suiteId !== suiteId) openDashagent(asked.suiteId);
  }, [asked?.seq]);
  useEffect(() => onAppPage(() => openDashagent()), []);

  return (
    <TooltipProvider delayDuration={500} skipDelayDuration={300}>
      <div className="grid h-full grid-rows-[44px_minmax(0,1fr)] overflow-hidden">
        <div className="min-w-0 bg-bg-subtle">
          <TopBar
            leading={
              <Button variant="ghost" size="sm" className="-ml-2 shrink-0" onClick={() => openDashagent()}>
                <AppWindow strokeWidth={1.75} aria-hidden />
                Open Dashagent
              </Button>
            }
            title={pageTitle ?? ''}
            windowEdge
          />
        </div>
        <main className="overflow-auto select-text border-t border-border bg-bg">
          <TopBarTitleProvider value={setPageTitle}>
            <DataScope>
              <SuiteWindowBody suiteId={suiteId} />
            </DataScope>
          </TopBarTitleProvider>
        </main>
      </div>
      <AgentsPanel />
      <ProposalPopup />
    </TooltipProvider>
  );
}

/** The suite, once the list says it's there; "This suite was removed" once it says it isn't. */
function SuiteWindowBody({ suiteId }: { suiteId: SuiteId }) {
  const service = useServiceRunning();
  // Undefined until the first list arrives, so nothing flashes; null once the suite is gone.
  const [summary, setSummary] = useState<SuiteSummary | null | undefined>(undefined);

  useEffect(
    () =>
      listen((event) => {
        if (event.name === 'suites.changed') setSummary(event.payload.find((suite) => suite.id === suiteId) ?? null);
      }),
    [suiteId],
  );
  useEffect(() => {
    if (!service.running) return;
    call('suites.list', {}).then(
      (suites) => setSummary(suites.find((suite) => suite.id === suiteId) ?? null),
      () => {},
    );
  }, [service.running, suiteId]);
  // The page's title is the suite's name, as the window's is (main sets that one, and keeps it).
  const name = summary?.name;
  useEffect(() => {
    if (name) document.title = name;
  }, [name]);

  if (!service.running) {
    return <ServiceDown service={service}>This suite runs through it. Restart it to open the suite again.</ServiceDown>;
  }
  if (summary === undefined) return null;
  if (summary === null) {
    return (
      <div className="flex min-h-full items-center justify-center pb-16">
        <EmptyState
          icon={Unplug}
          title="This suite was removed"
          action={
            <Button variant="primary" onClick={() => openDashagent()}>
              <AppWindow strokeWidth={1.75} aria-hidden />
              Open Dashagent
            </Button>
          }
        >
          Its shortcut has nothing left to open. Your other suites are in Dashagent.
        </EmptyState>
      </div>
    );
  }
  // Removal shows the notice above (from `suites.changed`), so going back has nowhere else to go.
  return <SuiteView key={suiteId} suiteId={suiteId} summary={summary} initial={null} instant onBack={() => {}} />;
}
