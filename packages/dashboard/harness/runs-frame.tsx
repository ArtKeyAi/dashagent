// The frame side of the run panel harness (`runs.html`): the real runtime, then a two-page blog dashboard with run
// buttons and the run panel. It imports only what a real dashboard may. The panel sits inside each page on purpose:
// a page switch remounts it, and it must come back as it was (useActiveRuns), with nothing entering again.
import '../src/kit.css';
import {
  ActionButton,
  DocumentIcon,
  HomeIcon,
  Page,
  Pages,
  RunPanel,
  Section,
  Stack,
  Table,
  TaskButton,
  useBundles,
  usePages,
  WorkflowButton,
} from '@dashagent/dashboard';
import { useEffect } from 'react';
import { mount } from '../src/runtime';

const query = new URLSearchParams(location.search);
const zero = query.get('panel') === 'zero';

/** Hands the page switch to the harness bar. */
function Harness() {
  const { current, go } = usePages();
  useEffect(() => {
    (window as Window & { __harness?: unknown }).__harness = { go, current: () => current };
  }, [current, go]);
  return null;
}

function Panel() {
  return (
    <>
      {zero ? <RunPanel /> : <RunPanel labels={{ writer: 'Writing the draft' }} outputs={{ posts: 'post' }} />}
      {/* The room the panel asks for (Page's own bottom padding and the gap are already 80px). */}
      <div aria-hidden style={{ height: 'max(0px, calc(var(--run-panel-space, 0px) - 80px))' }} />
      <Harness />
    </>
  );
}

function Home() {
  return (
    <Page title="Running shoes blog" description="Posts about running shoes, written and published by the suite’s agents.">
      <Section title="Quick actions">
        <Stack direction="row" gap={2} wrap>
          <WorkflowButton workflow="write-post" inputs={{ slug: 'cold-brew-for-runners', title: 'Cold brew for runners' }} />
          <TaskButton title="Find new topics" prompt="Find two topics about running shoes we haven’t covered." />
          <ActionButton name="check-post" inputs={{ slug: 'best-running-shoes' }} />
          <ActionButton name="publish" inputs={{ slug: 'best-running-shoes' }} />
        </Stack>
      </Section>
      <Panel />
    </Page>
  );
}

function Posts() {
  const items = useBundles('posts');
  return (
    <Page title="Posts" description="Each post folder, with how many of its parts are written.">
      <Table
        rows={items.data}
        loading={items.loading}
        rowKey={(item) => item.key}
        columns={[
          { key: 'title', title: 'Post', render: (item) => item.title ?? item.key, value: (item) => item.title ?? item.key },
          { key: 'done', title: 'Parts', numeric: true, render: (item) => `${item.done} of ${item.total}` },
        ]}
      />
      <Panel />
    </Page>
  );
}

function RunsApp() {
  return (
    <Pages
      layout="sidebar"
      initial={query.get('page') === 'posts' ? 'posts' : 'home'}
      header={{ title: 'Running shoes blog' }}
      pages={[
        { id: 'home', title: 'Home', icon: <HomeIcon />, content: <Home /> },
        { id: 'posts', title: 'Posts', icon: <DocumentIcon />, content: <Posts /> },
      ]}
    />
  );
}

mount(RunsApp);
