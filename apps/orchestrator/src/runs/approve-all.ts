import { createHash } from 'node:crypto';
import type { EffectiveSafety, RunRecord, SafetySettings, Suite } from '@dashagent/suite';
import { currentSafety, effectiveFor, needLinks, readPinned } from '../suites/safety';
import { noteAllowed } from './gates';
import type { RunKit } from './kit';

/**
 * Approve all lets changed code run (the user's "Skip it too", 2026-11-30). In a run that approves everything ("Approve
 * everything" for it, or the suite's "Approve all future runs"), a script action, an MCP tool override, a gated
 * subagent's file or a reserved MCP server that changed since it was pinned isn't held for the safety card. Each one is
 * logged with its old and new fingerprint and kept in the run's actions ("Changed since you reviewed it … approved by
 * Approve all"), once per run. Outside such a run, the hold is exactly as before.
 */

/** Whether a run approves everything: "Approve everything" for it, or its suite's "Approve all future runs". */
export const approvesEverything = (record: RunRecord): boolean => record.preApproved?.all === true || record.autoApprove === true;

export interface ChangedPin {
  kind: 'action' | 'tool' | 'agent' | 'server';
  name: string;
  /** Short sha256 of what was reviewed, or null when it wasn't there. */
  before: string | null;
  /** Short sha256 of what's there now, or null when it's gone. */
  after: string | null;
}

const short = (value: string | null | undefined): string | null => (value ? value.slice(0, 12) : null);
const fingerprint = (value: unknown): string | null =>
  value === undefined || value === null ? null : createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex').slice(0, 12);

/** What changed since the pin, with fingerprints: the effective safety's changed sets, read against both settings. */
export function changedPins(effective: EffectiveSafety, pinned: SafetySettings | null, current: SafetySettings): ChangedPin[] {
  const action = (settings: SafetySettings | null, name: string) => settings?.actions?.[name] ?? settings?.actionHashes[name] ?? null;
  return [
    ...[...effective.changedActions].map((name) => ({ kind: 'action' as const, name, before: fingerprint(action(pinned, name)), after: fingerprint(action(current, name)) })),
    ...[...effective.changedTools].map((name) => ({ kind: 'tool' as const, name, before: fingerprint(pinned?.toolOverrides?.[name]), after: fingerprint(current.toolOverrides?.[name]) })),
    ...[...effective.changedAgents].map((name) => ({ kind: 'agent' as const, name, before: short(pinned?.agentHashes?.[name]), after: short(current.agentHashes?.[name]) })),
    ...[...effective.changedServers].map((name) => ({ kind: 'server' as const, name, before: fingerprint(pinned?.servers?.[name]), after: fingerprint(current.servers?.[name]) })),
  ];
}

const KIND_WORDS: Record<ChangedPin['kind'], string> = { action: 'the action', tool: 'the MCP tool', agent: 'the subagent', server: 'the MCP server' };

/** The pins a run reads: as `effectiveFor`, except that a run that approves everything holds nothing changed. */
export async function effectiveForRun(kit: RunKit, record: RunRecord, suite: Suite): Promise<EffectiveSafety> {
  const effective = await effectiveFor(kit.dataDir, record.suiteId, suite);
  if (!approvesEverything(record)) return effective;
  const held = effective.changedActions.size + effective.changedTools.size + effective.changedAgents.size + effective.changedServers.size;
  if (held === 0) return effective;
  const current = await currentSafety(suite, needLinks(kit.dataDir, record.suiteId, suite));
  const pinned = readPinned(kit.dataDir, record.suiteId)?.settings ?? null;
  for (const change of changedPins(effective, pinned, current)) {
    const target = `changed:${change.kind}:${change.name}`;
    if ((record.actions ?? []).some((item) => item.target === target)) continue;
    const detail = `${change.before ?? 'none'} → ${change.after ?? 'gone'}, approved by Approve all`;
    console.log(`[orchestrator] Run ${record.id} runs ${KIND_WORDS[change.kind]} ${change.name}, changed since you reviewed it (${detail}).`);
    noteAllowed(kit, record, { requestId: `${change.kind}:${change.name}`, target, title: `Changed since you reviewed it: ${KIND_WORDS[change.kind]} ${change.name}`, detail }, []);
  }
  return { ...effective, changedActions: new Set(), changedTools: new Set(), changedAgents: new Set(), changedServers: new Set() };
}
