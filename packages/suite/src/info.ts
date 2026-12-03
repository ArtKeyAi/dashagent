import type { ActionInfo, WorkflowInfo } from '@halfdesk/types';
import type { SuiteAction, Workflow } from './load';

/** A loaded workflow and action as the app's API shows them (M6d). */

export function workflowInfo(workflow: Workflow): WorkflowInfo {
  const { id, title, description, inputs, instructions, agents, maxTurns, tier, model } = workflow;
  return { id, title, description, inputs, instructions, agents, maxTurns, tier, model };
}

export function actionInfo(action: SuiteAction): ActionInfo {
  return {
    name: action.name,
    title: action.title,
    description: action.description,
    kind: action.kind,
    inputs: action.inputs,
    quick: action.quick,
    gate: action.gate,
    ...(action.needs.length > 0 ? { needs: action.needs } : {}),
    ...(action.mcp ? { server: action.mcp.server, tool: action.mcp.tool } : {}),
  };
}
