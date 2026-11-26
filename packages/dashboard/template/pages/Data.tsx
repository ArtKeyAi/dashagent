import { Page, RecordTable, Segmented, Skeleton, usePipeline } from '@dashagent/dashboard';
import { useState } from 'react';

/**
 * The pipeline's record collections (`collections:` in pipeline.yaml): one at a time, as a table you page through.
 * Clicking a row shows its fields and its history: every change, who made it and in which run.
 */
export function DataPage() {
  const pipeline = usePipeline().data;
  const collections = pipeline?.collections ?? [];
  const [chosen, setChosen] = useState<string | null>(null);
  const current = collections.find((collection) => collection.name === chosen) ?? collections[0];

  return (
    <Page
      title="Data"
      description="The records this pipeline keeps. Steps, scripts, agents and this dashboard all change them, and every change is kept."
    >
      {!pipeline ? (
        <Skeleton className="h-8 w-72" />
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          {collections.length > 1 && (
            <div className="min-w-0 overflow-x-auto">
              <Segmented
                aria-label="Collection"
                value={current?.name ?? ''}
                onValueChange={setChosen}
                options={collections.map((collection) => ({ value: collection.name, label: `${collection.title} · ${collection.count.toLocaleString()}` }))}
              />
            </div>
          )}
          {current && <RecordTable key={current.name} collection={current.name} />}
        </div>
      )}
    </Page>
  );
}
