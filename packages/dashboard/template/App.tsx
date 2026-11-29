import {
  HomeIcon,
  Notice,
  Page,
  Pages,
  Parameters,
  RunPanel,
  Schedules,
  Section,
  SettingsIcon,
  Skeleton,
  StatusDot,
  useApprovals,
  useSuite,
  type PageEntry,
} from '@dashagent/dashboard';
import { Home } from './pages/Home';

/** How the work is done and when it runs on its own: the parameters (saved as one change you can undo) and the schedules. */
function Settings() {
  const hasParameters = (useSuite().data?.parameters.length ?? 0) > 0;
  return (
    <Page title="Settings" description="How the work is done, and when it runs on its own.">
      {hasParameters && (
        <Section title="Preferences" description="Saving updates the instructions to match, as one change you can undo.">
          <Parameters />
        </Section>
      )}
      <Section title="Schedules" description="The app runs these on its own, once you turn them on there.">
        <Schedules />
      </Section>
    </Page>
  );
}

/** While the suite loads: the page's shape, so nothing jumps when it arrives. */
function Loading() {
  return (
    <Page title={<Skeleton className="h-7 w-48" />}>
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-64 w-full" />
    </Page>
  );
}

/**
 * The dashboard's entry: a plain shell that fits any suite, and what a Create that fails falls back to. The home has
 * the suite's figures, its verbs and its data; Settings sits at the sidebar's foot; the run panel floats over every
 * page. Replace the home with the field's own pages: add a file under `pages/` and an entry in `pages` below.
 */
export default function App() {
  const suite = useSuite();
  const waiting = (useApprovals().data?.length ?? 0) > 0;
  const home = suite.data ? (
    <Home suite={suite.data} />
  ) : suite.error ? (
    <Page title="This dashboard couldn't load">
      <Notice tone="failed">Couldn't read the suite: {suite.error}</Notice>
    </Page>
  ) : (
    <Loading />
  );
  const pages: PageEntry[] = [
    { id: 'home', title: 'Home', icon: <HomeIcon />, content: home, badge: waiting ? <StatusDot tone="waiting" /> : undefined },
    { id: 'settings', title: 'Settings', icon: <SettingsIcon />, group: 'secondary', content: <Settings /> },
  ];
  return (
    <>
      <Pages layout="sidebar" header={{ title: suite.data?.name ?? '' }} pages={pages} />
      <RunPanel />
    </>
  );
}
