import type { StepAnswer } from '@dashagent/suite';
import type { LearningSource, RunInfo } from '@dashagent/types';

/**
 * Your words that can become rules (decision 6): a feedback comment (any verdict), the reason you give when you reject
 * a gate, and the message you give when you deny a step's card. Each has a stable key, so it is picked up once.
 * Approvals and rejections with no words are only counted.
 */

/** Where the words came from, for the rule job's prompt. */
export interface WordsContext {
  /** A task's title, when the run was a task. */
  task: string | null;
  /** The workflow a suite run followed. */
  workflow: string | null;
  step: string | null;
  agent: string | null;
  /** What you did, for example "rejected the run". */
  verdict: string | null;
  /** Where you said it: "the app", "the chat", "the suite's dashboard". */
  from: string;
}

export interface Words {
  key: string;
  /** When you gave them. */
  at: number;
  source: Extract<LearningSource, 'feedback' | 'gate' | 'card' | 'chat'>;
  runId: string | null;
  text: string;
  context: WordsContext;
}

const FROM = { host: 'the app', chat: 'the chat', dashboard: "the suite's dashboard" } as const;
const VERDICT = { approve: 'approved the run', reject: 'rejected the run', comment: 'commented on the run' } as const;

/** Every one of your words in a run, picked up or not; the caller drops the keys it has seen. */
export function wordsInRun(run: RunInfo, answers: readonly StepAnswer[]): Words[] {
  const base = { task: run.task?.title ?? null, workflow: run.task ? null : (run.workflow ?? null) };
  const agentOf = (stepId: string) => run.steps.find((step) => step.id === stepId)?.agent ?? null;
  const words: Words[] = [];
  run.feedback.forEach((item, index) => {
    const text = item.comment?.trim();
    if (!text) return;
    words.push({
      key: `${run.id}/feedback/${index}/${item.at}`,
      at: item.at,
      source: 'feedback',
      runId: run.id,
      text,
      context: { ...base, step: null, agent: null, verdict: VERDICT[item.verdict], from: FROM[item.by ?? 'host'] },
    });
  });
  for (const gate of run.gates) {
    const text = gate.comment?.trim();
    if (gate.state !== 'rejected' || !text) continue;
    const decider = gate.decidedBy === 'chat' || gate.decidedBy === 'dashboard' ? gate.decidedBy : gate.byDashboard ? 'dashboard' : 'host';
    // A subagent's gate (`agent:<name>`) is about that subagent, not one of its turns.
    const gated = gate.stepId.startsWith('agent:') ? gate.stepId.slice('agent:'.length) : null;
    words.push({
      key: `${run.id}/gate/${gate.stepId}/${gate.decidedAt ?? 0}`,
      at: gate.decidedAt ?? 0,
      source: 'gate',
      runId: run.id,
      text,
      context: { ...base, step: gated ?? gate.stepId, agent: gated ?? agentOf(gate.stepId), verdict: `rejected the gate "${gate.spec.label ?? gate.stepId}"`, from: FROM[decider] },
    });
  }
  for (const answer of answers) {
    const text = answer.message?.trim();
    if (answer.decision !== 'deny' || !text) continue;
    words.push({
      key: `${run.id}/card/${answer.requestId}`,
      at: answer.at,
      source: 'card',
      runId: run.id,
      text,
      context: { ...base, step: answer.stepId, agent: agentOf(answer.stepId), verdict: 'denied an action the step asked for', from: "the step's card" },
    });
  }
  return words;
}
