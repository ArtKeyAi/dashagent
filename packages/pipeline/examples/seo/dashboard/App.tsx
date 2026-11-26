import { Pages, StatusDot, useApprovals } from '@dashagent/dashboard';
import { Backlinks } from './pages/Backlinks';
import { HistoryPage } from './pages/History';
import { NewTaskPage } from './pages/NewTask';
import { Overview } from './pages/Overview';
import { Posts } from './pages/Posts';
import { Rankings } from './pages/Rankings';
import { Topics } from './pages/Topics';
import { Views } from './pages/Views';

/**
 * SEO studio's own dashboard (hand-written for the M5b test pipeline). It's built from the SDK and the kit only, and
 * reads the workflows, subagents and collections at run time, so a renamed field or workflow shows as a notice rather
 * than a crash.
 */
export default function App() {
  const waiting = (useApprovals().data?.length ?? 0) > 0;
  return (
    <Pages
      layout="sidebar"
      pages={[
        { id: 'overview', title: 'Overview', content: <Overview />, badge: waiting ? <StatusDot tone="waiting" /> : undefined },
        { id: 'topics', title: 'Topics', content: <Topics /> },
        { id: 'posts', title: 'Posts', content: <Posts /> },
        { id: 'backlinks', title: 'Backlinks', content: <Backlinks /> },
        { id: 'views', title: 'Views', content: <Views /> },
        { id: 'rankings', title: 'Rankings', content: <Rankings /> },
        { id: 'task', title: 'New task', content: <NewTaskPage /> },
        { id: 'history', title: 'History', content: <HistoryPage /> },
      ]}
    />
  );
}
