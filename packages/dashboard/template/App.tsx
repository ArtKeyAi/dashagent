import { Pages, StatusDot, useApprovals, usePipeline } from '@dashagent/dashboard';
import { DataPage } from './pages/Data';
import { HistoryPage } from './pages/History';
import { OutputsPage } from './pages/Outputs';
import { Overview } from './pages/Overview';
import { ParametersPage } from './pages/Parameters';

/**
 * The dashboard's entry: its pages, in order. Everything is read at run time (steps, inputs, workflows, collections,
 * parameters), so this fits any pipeline. Add a page by adding a file under `pages/` and an entry here.
 */
export default function App() {
  const pipeline = usePipeline().data;
  const waiting = (useApprovals().data?.length ?? 0) > 0;

  return (
    <Pages
      pages={[
        {
          id: 'overview',
          title: 'Overview',
          content: <Overview />,
          badge: waiting ? <StatusDot tone="waiting" /> : undefined,
        },
        { id: 'outputs', title: 'Outputs', content: <OutputsPage /> },
        { id: 'data', title: 'Data', content: <DataPage />, hidden: !pipeline || pipeline.collections.length === 0 },
        { id: 'history', title: 'History', content: <HistoryPage /> },
        {
          id: 'parameters',
          title: 'Parameters',
          content: <ParametersPage />,
          hidden: !pipeline || pipeline.parameters.length === 0,
        },
      ]}
    />
  );
}
