import type { RunRecord } from '@dashagent/pipeline';
import { InputValues } from '@dashagent/types';
import { z } from 'zod';
import { inputSchema, type BridgeTool } from '../bridge';
import { addSchedule } from '../schedules/create';
import type { RunKit } from './kit';

/**
 * `schedule_propose` (M6 decision 2): an agent in a run proposes a schedule for one of the pipeline's workflows. It's
 * saved off, as a proposal by an agent, until you turn it on in the app; it never carries a pre-approval.
 */

const ProposeArgs = z.object({
  workflow: z.string().min(1).max(40).describe("The workflow to run, by its id in pipeline.yaml (`default` for the pipeline's own steps)."),
  cron: z.string().min(9).max(200).describe('When, as a 5-field cron in the user\'s time zone: "0 9 * * 1-5" is weekdays at 09:00.'),
  inputs: InputValues.optional().describe("The workflow's inputs, by field id."),
  title: z.string().min(1).max(200).optional().describe('A short name for the schedule.'),
});

export function scheduleProposeTool(kit: RunKit, record: RunRecord): BridgeTool {
  return {
    name: 'schedule_propose',
    description:
      "Proposes running one of this pipeline's workflows on a timetable. The user sees it in the app and decides; it stays off until they turn it on. Arguments: `workflow`, `cron` (5 fields), and optionally `inputs` and `title`.",
    inputSchema: inputSchema(ProposeArgs),
    async run(raw) {
      const parsed = ProposeArgs.safeParse(raw);
      if (!parsed.success) throw new Error('schedule_propose takes `workflow` and `cron` (5 fields), and optionally `inputs` and `title`.');
      const { workflow, cron, inputs, title } = parsed.data;
      const schedule = await addSchedule(
        kit.context,
        { pipelineId: record.pipelineId, ...(title ? { title } : {}), target: { workflow, inputs: inputs ?? {}, record: null }, cron },
        'agent',
        kit.now(),
      );
      return { proposed: true, scheduleId: schedule.id, title: schedule.title, note: 'The user decides in the app whether to turn it on. Nothing runs until then.' };
    },
  };
}
