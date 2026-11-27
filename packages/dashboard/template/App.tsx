import {
  BriefcaseIcon,
  DocumentIcon,
  Notice,
  Page,
  Pages,
  SettingsIcon,
  Skeleton,
  StatusDot,
  useApprovals,
  usePipeline,
  type PageEntry,
} from '@dashagent/dashboard';
import { collectionIcon, collectionPageId, plan } from './model';
import { CollectionPage } from './pages/Collection';
import { DocumentsPage } from './pages/Documents';
import { SettingsPage } from './pages/Settings';
import { WorkPage } from './pages/Work';

/** While the pipeline loads: the page's shape, so nothing jumps when it arrives. */
function Loading() {
  return (
    <Page title={<Skeleton className="h-7 w-48" />}>
      <Skeleton className="h-8 w-72" />
      <Skeleton className="h-64 w-full" />
    </Page>
  );
}

/**
 * The dashboard's entry: the product's pages, laid out from the pipeline at run time (`./model.ts`), so it fits any
 * pipeline. A page per record collection, named after it, with its workflows; the documents the steps write; and the
 * settings at the sidebar's foot. A pipeline with no collections opens on its own work, titled after it. Replace any
 * of it with pages of this pipeline's own: add a file under `pages/` and an entry here.
 */
export default function App() {
  const pipeline = usePipeline();
  const waiting = (useApprovals().data?.length ?? 0) > 0;
  const info = pipeline.data;

  if (!info) {
    // The sidebar is there from the first frame; the pages fill it once the pipeline has loaded.
    const content = pipeline.error ? (
      <Page title="This dashboard couldn't load">
        <Notice tone="failed">Couldn't read the pipeline: {pipeline.error}</Notice>
      </Page>
    ) : (
      <Loading />
    );
    return <Pages layout="sidebar" header={{ title: '' }} pages={[{ id: 'loading', title: 'Loading', content }]} />;
  }

  const layout = plan(info);
  const badge = waiting ? <StatusDot tone="waiting" /> : undefined;
  const pages: PageEntry[] =
    layout.collections.length === 0
      ? [{ id: 'work', title: info.name, icon: <BriefcaseIcon />, content: <WorkPage pipeline={info} plan={layout} />, badge }]
      : [
          ...layout.collections.map((item, index) => {
            const Icon = collectionIcon(item.collection);
            return {
              id: collectionPageId(item.collection),
              title: item.collection.title,
              icon: <Icon />,
              // Workflows that belong to no collection go on the first page.
              content: <CollectionPage plan={item} more={index === 0 ? layout.general : []} first={index === 0} />,
              badge: index === 0 ? badge : undefined,
            };
          }),
          { id: 'documents', title: 'Documents', icon: <DocumentIcon />, content: <DocumentsPage globs={layout.documents} />, hidden: layout.documents.length === 0 },
        ];

  return (
    <Pages
      layout="sidebar"
      header={{ title: info.name }}
      pages={[...pages, { id: 'settings', title: 'Settings', icon: <SettingsIcon />, group: 'secondary', content: <SettingsPage /> }]}
    />
  );
}
