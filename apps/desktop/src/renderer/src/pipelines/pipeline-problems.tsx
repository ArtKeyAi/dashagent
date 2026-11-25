import type { PipelineDetail } from '@dashagent/types';
import { FolderOpen, RotateCw } from 'lucide-react';
import { useState } from 'react';
import { StatusDot } from '@/components/status-dot';
import { Button } from '@/components/ui/button';
import { LoadingButton } from '@/components/ui/spinner';
import { platform } from '@/lib/api';
import { call, errorMessage } from '@/lib/data';
import { formatCount } from '@/lib/intl';

const SHOWN = 12;

/** Why the folder doesn't load as a pipeline, file and line first, in place of Run. */
export function PipelineProblems({ pipeline, onPipeline }: { pipeline: PipelineDetail; onPipeline: (pipeline: PipelineDetail) => void }) {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const problems = all ? pipeline.problems : pipeline.problems.slice(0, SHOWN);

  const check = async () => {
    setChecking(true);
    setError(null);
    try {
      onPipeline(await call('pipelines.get', { pipelineId: pipeline.id }));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setChecking(false);
    }
  };

  return (
    <section aria-labelledby="pipeline-problems" className="flex flex-col gap-3">
      <div>
        <h2 id="pipeline-problems" className="flex items-center gap-2 text-title-sm text-fg">
          <StatusDot tone="failed" />
          This pipeline doesn't load
        </h2>
        <p className="mt-1 text-body text-fg-secondary">
          It can't run until these are fixed in its folder. Fix them, then check again.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void call('files.reveal', { path: pipeline.folder }).catch((cause: unknown) => setError(errorMessage(cause)))}>
          <FolderOpen strokeWidth={1.75} aria-hidden />
          {platform === 'darwin' ? 'Show in Finder' : platform === 'win32' ? 'Show in Explorer' : 'Show folder'}
        </Button>
        <LoadingButton variant="primary" loading={checking} onClick={() => void check()}>
          <RotateCw strokeWidth={1.75} aria-hidden />
          Check again
        </LoadingButton>
      </div>
      <ul aria-label="Problems" className="flex flex-col gap-2.5 border-t border-border pt-3 select-text">
        {problems.map((problem, index) => (
          <li key={`${problem.file}-${problem.line}-${index}`} className="min-w-0">
            <p className="font-mono text-caption text-fg [overflow-wrap:anywhere]">
              {problem.file}
              {problem.line !== null && <span className="text-fg-tertiary">:{problem.line}</span>}
            </p>
            <p className="text-caption text-fg-secondary [overflow-wrap:anywhere]">{problem.message}</p>
          </li>
        ))}
      </ul>
      {pipeline.problems.length > SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="self-start text-caption text-fg underline underline-offset-2">
          {all ? 'Show fewer' : `Show all ${formatCount(pipeline.problems.length)} problems`}
        </button>
      )}
      {error && <p role="alert" className="text-caption text-fg-secondary [overflow-wrap:anywhere]">{error}</p>}
    </section>
  );
}
