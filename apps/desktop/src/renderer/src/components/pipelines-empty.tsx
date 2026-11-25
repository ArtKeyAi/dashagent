import { Import, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** The Pipelines page before anything is imported: what belongs here, and the action that fills it. */
export function PipelinesEmpty() {
  return (
    <div className="flex min-h-full items-center justify-center px-6 pt-5 pb-16">
      <div className="flex max-w-[400px] flex-col items-center text-center">
        <Workflow className="size-5 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
        <h2 className="mt-4 text-title-sm text-fg">No pipelines yet</h2>
        <p className="mt-1 text-body text-balance text-fg-secondary">
          Import an agent workflow, a folder or a GitHub repo, and it becomes a pipeline you run on your own agents.
        </p>
        <Button variant="primary" className="mt-6" disabled aria-describedby="import-unavailable">
          <Import strokeWidth={1.75} aria-hidden />
          Import pipeline
        </Button>
        <p id="import-unavailable" className="mt-2 text-caption text-fg-tertiary">
          Importing isn't available in this build yet.
        </p>
      </div>
    </div>
  );
}
