import {
  ActivityIcon,
  EyeIcon,
  HomeIcon,
  LightbulbIcon,
  LinkIcon,
  NewspaperIcon,
  Pages,
  RunPanel,
  StatusDot,
  TrendingUpIcon,
  useApprovals,
  useSuite,
  type Approval,
} from '@dashagent/dashboard';
import { Activity } from './pages/Activity';
import { Backlinks } from './pages/Backlinks';
import { Home } from './pages/Home';
import { Performance } from './pages/Performance';
import { Posts } from './pages/Posts';
import { Rankings } from './pages/Rankings';
import { Topics } from './pages/Topics';

/**
 * SEO studio's own dashboard (hand-written for the M5b test suite, rewritten for M6b): an SEO tool, not a workflow
 * runner. It opens on a home with the studio's figures and quick actions (M6c). Its pages are the field's own (topics
 * become posts, posts earn backlinks, rankings and views show what worked), its actions are the field's verbs, and the
 * agents' work (tasks, runs, messages) sits apart in Activity, at the sidebar's foot. It reads the workflows and
 * collections at run time, so a renamed one shows a notice, not a crash.
 */
export default function App() {
  const name = useSuite().data?.name ?? '';
  const approvals = useApprovals().data ?? [];
  // The waiting dot sits on the page where the decision is: a publish on Posts, a send on Backlinks, the rest in Activity.
  const kindOf = (approval: Approval) => (approval.type === 'gate' ? approval.gate.spec.kind : null);
  const dot = (waits: boolean) => (waits ? <StatusDot tone="waiting" /> : undefined);
  return (
    <>
      <Pages
        layout="sidebar"
        header={{ title: name }}
        pages={[
          { id: 'home', title: 'Home', icon: <HomeIcon />, content: <Home /> },
          { id: 'topics', title: 'Topics', icon: <LightbulbIcon />, content: <Topics /> },
          { id: 'posts', title: 'Posts', icon: <NewspaperIcon />, content: <Posts />, badge: dot(approvals.some((item) => kindOf(item) === 'publish')) },
          { id: 'backlinks', title: 'Backlinks', icon: <LinkIcon />, content: <Backlinks />, badge: dot(approvals.some((item) => kindOf(item) === 'send')) },
          { id: 'rankings', title: 'Rankings', icon: <TrendingUpIcon />, content: <Rankings /> },
          { id: 'performance', title: 'Performance', icon: <EyeIcon />, content: <Performance /> },
          {
            id: 'activity',
            title: 'Activity',
            icon: <ActivityIcon />,
            group: 'secondary',
            content: <Activity />,
            badge: dot(approvals.some((item) => kindOf(item) !== 'publish' && kindOf(item) !== 'send')),
          },
        ]}
      />
      {/* M6d: every running write, pitch or check, with its stages and a link to what it made. */}
      <RunPanel />
    </>
  );
}
