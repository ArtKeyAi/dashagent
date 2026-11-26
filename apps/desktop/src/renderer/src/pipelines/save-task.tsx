import type { RunInfo } from '@dashagent/types';
import { BookmarkPlus, Check } from 'lucide-react';
import { useState } from 'react';
import { Button, Field, Input, LoadingButton, Notice, Popover, PopoverContent, PopoverTrigger, useInstant } from '@dashagent/ui';
import { WORKFLOW_ID, workflowId } from '@/editor/ops';
import { useEdit } from '@/editor/save';
import { useWorkflows } from './use-workflows';

/**
 * "Save as workflow" on a finished task's run card (M6): a free workflow from the task's title, instruction,
 * subagents, turn limit, tier and inputs (`workflow.fromTask`), so it can be run again or scheduled. The popover asks
 * for its title and id; the save goes through the editor's one path, save confirm included.
 */
export function SaveTaskAsWorkflow({ run }: { run: RunInfo & { task: NonNullable<RunInfo['task']> } }) {
  const workflows = useWorkflows(run.pipelineId, undefined);
  const taken = [...(workflows ?? []).map((w) => w.id), 'default'];
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(run.task.title);
  const [id, setId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const instant = useInstant();
  const edit = useEdit(run.pipelineId);
  const shownId = id ?? workflowId(title || run.task.title, taken);
  const idProblem = !WORKFLOW_ID.test(shownId) ? 'Lowercase letters, digits and -, starting with a letter.' : taken.includes(shownId) ? 'Another workflow has this id.' : null;

  const save = async () => {
    setError(null);
    if (idProblem) return;
    const result = await edit.save([{ op: 'workflow.fromTask', runId: run.id, id: shownId, title: title.trim() || undefined }]);
    if (result.status === 'applied') {
      setSaved(title.trim() || run.task.title);
      setOpen(false);
    }
    if (result.status === 'refused') setError(result.problems.map((p) => p.message).join(' '));
    if (result.status === 'failed') setError(result.error);
  };

  if (saved) {
    return (
      <p className="flex items-center gap-1.5 text-caption text-fg-secondary" role="status">
        <Check className="size-3.5 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
        Saved as “{saved}”
      </p>
    );
  }

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            setError(null);
            setTitle(run.task.title);
            setId(null);
          }
        }}
      >
        <PopoverTrigger asChild>
          <Button size="sm" variant="ghost" {...instant.trigger}>
            <BookmarkPlus strokeWidth={1.75} aria-hidden />
            Save as workflow
          </Button>
        </PopoverTrigger>
        <PopoverContent instant={instant.instant} align="end" className="w-80 p-4" {...instant.content}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <div>
              <h3 className="text-body font-medium text-fg">Save task as workflow</h3>
              <p className="mt-0.5 text-caption text-fg-tertiary">A free workflow with this task’s instruction, subagents, limits and inputs, to run again or schedule.</p>
            </div>
            <Field id={`save-task-${run.id}-title`} label="Title">
              <Input id={`save-task-${run.id}-title`} autoFocus value={title} onChange={(event) => setTitle(event.target.value)} />
            </Field>
            <Field id={`save-task-${run.id}-id`} label="Id" error={idProblem}>
              <Input id={`save-task-${run.id}-id`} className="font-mono" value={shownId} invalid={idProblem !== null} onChange={(event) => setId(event.target.value.trim())} />
            </Field>
            {error && <Notice tone="failed">{error}</Notice>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <LoadingButton type="submit" loading={edit.saving}>
                Save workflow
              </LoadingButton>
            </div>
          </form>
        </PopoverContent>
      </Popover>
      {edit.dialog}
    </>
  );
}
