import {
  HomeIcon,
  Page,
  Pages,
  Parameters,
  RunPanel,
  Schedules,
  Section,
  SettingsIcon,
  StatusDot,
  useApprovals,
  useSuite,
  type PageEntry,
} from '@dashagent/dashboard';
import { Home } from './pages/Home';

/** How the work is done and when it runs on its own: the parameters (when the suite has some) and the schedules. */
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

/**
 * The dashboard's entry: the pages in a sidebar, the product's name on top, and the run panel over every page. Add a
 * page with a file under pages/ and an entry in `pages` below. Imports: only react, @dashagent/dashboard and files
 * under dashboard/.
 */
export default function App() {
  const suite = useSuite();
  const waiting = (useApprovals().data?.length ?? 0) > 0;
  const pages: PageEntry[] = [
    { id: 'home', title: 'Pipeline', icon: <HomeIcon />, content: <Home />, badge: waiting ? <StatusDot tone="waiting" /> : undefined },
    { id: 'settings', title: 'Settings', icon: <SettingsIcon />, group: 'secondary', content: <Settings /> },
  ];
  return (
    <>
      <Pages layout="sidebar" header={{ title: suite.data?.name ?? '' }} pages={pages} />
      <RunPanel labels={{ 'score-leads': 'Scoring the leads', 'send-follow-up': 'Writing the follow-up' }} />
    </>
  );
}
