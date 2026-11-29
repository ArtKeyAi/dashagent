import { ALLOWED_ACTION_PREFIX } from '@dashagent/types';
import type { GatedAction, RunInfo } from '@dashagent/types';
import { Check, Layers } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Badge, cn, formatAgo, formatCount, Meter, Notice } from '@dashagent/ui';
import { actionTarget, approvedByLabel, gateKindLabel, isActive } from './describe';

/**
 * The parts of a run card that M5b adds: what the run was told and which subagents it used, its turns against the
 * limit, the gated actions that ran, and whether it overlapped another run.
 */

const CHIPS_SHOWN = 8;
const ACTIONS_SHOWN = 5;

/** D12: a run that ran beside another can't be undone on its own. Neutral: nothing broke. */
export function OverlapNotice({ run, className }: { run: RunInfo; className?: string }) {
  if (!run.overlapped) return null;
  return (
    <Notice icon={Layers} className={className}>
      {isActive(run) ? 'Running alongside another run, so it can’t be undone.' : 'Ran alongside another run, so it can’t be undone.'}
    </Notice>
  );
}

/** A task's instruction, the subagents used and the turns, for tasks and free workflows. */
export function TaskFacts({ run, compact }: { run: RunInfo; compact: boolean }) {
  const hasTurns = Boolean(run.turns);
  if (!run.task && !hasTurns) return null;
  const used = run.agentsUsed ?? [];
  const allowed = run.task ? run.task.agents : null;
  const turns = run.turns;
  const limitReached = turns ? turns.used >= turns.limit : false;
  return (
    <dl className={cn('grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 text-caption', compact ? 'mt-3 gap-y-1' : 'mt-4 gap-y-1.5')}>
      {run.task && !compact && (
        <Row label="Instruction">
          <Folding text={run.task.instruction} />
        </Row>
      )}
      <Row label="Subagents">
        {used.length > 0 ? (
          <Chips names={used} />
        ) : (
          <span className="text-fg-secondary">
            {run.task && allowed === null ? 'None: the orchestrator works alone' : isActive(run) ? 'None yet' : 'None took a turn'}
          </span>
        )}
      </Row>
      {turns && (
        <Row label="Turns">
          <span className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 text-fg tabular-nums">
              {formatCount(turns.used)} of {formatCount(turns.limit)}
            </span>
            <Meter
              value={turns.used / turns.limit}
              failed={limitReached && run.status === 'failed'}
              label={`${turns.used} of ${turns.limit} turns used`}
              className="w-16"
            />
          </span>
        </Row>
      )}
    </dl>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-fg-tertiary">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere]">{children}</dd>
    </>
  );
}

/** Text folded to three lines, with "Show all" when it's longer. */
export function Folding({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 180 || text.split('\n').length > 3;
  return (
    <>
      <span className={cn('whitespace-pre-line text-fg select-text', long && !open ? 'line-clamp-3' : 'block')}>{text}</span>
      {long && (
        <button type="button" onClick={() => setOpen((value) => !value)} className="text-fg-secondary underline underline-offset-2">
          {open ? 'Show less' : 'Show all'}
        </button>
      )}
    </>
  );
}

/** Subagent names as quiet chips, folded after eight. */
export function Chips({ names }: { names: string[] }) {
  const [all, setAll] = useState(false);
  const folded = !all && names.length > CHIPS_SHOWN + 1;
  const shown = folded ? names.slice(0, CHIPS_SHOWN) : names;
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {shown.map((name) => (
        <Badge key={name} className="max-w-full min-w-0" title={name}>
          <span className="truncate">{name}</span>
        </Badge>
      ))}
      {folded && (
        <button type="button" onClick={() => setAll(true)} className="h-5 rounded-xs px-1 text-caption text-fg-secondary underline underline-offset-2">
          {formatCount(names.length - CHIPS_SHOWN)} more
        </button>
      )}
    </span>
  );
}

/**
 * The gated subagents and scripts that ran, with who approved each: what the undo can't take back. A run started with
 * "Approve everything" also lists each permission or script prompt it answered (their ids start with `allow:`).
 */
export function GatedActions({ actions, now, compact }: { actions: GatedAction[]; now: number; compact: boolean }) {
  const [all, setAll] = useState(false);
  if (actions.length === 0) return null;
  const folded = !all && actions.length > ACTIONS_SHOWN + 1;
  const shown = folded ? actions.slice(-ACTIONS_SHOWN) : actions;
  return (
    <section aria-label="Gated actions that ran" className={compact ? 'mt-3' : 'mt-5'}>
      <h3 className="text-label text-fg">Gated actions that ran</h3>
      <ul className="mt-1.5 flex flex-col gap-1.5">
        {shown.map((action, index) => {
          const allowed = action.gateId.startsWith(ALLOWED_ACTION_PREFIX);
          return (
            <li key={`${action.gateId}-${index}`} className="flex min-w-0 items-start gap-1.5">
              <Check className="mt-0.5 size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
              <span className="min-w-0 text-caption [overflow-wrap:anywhere]">
                <span className="text-fg">
                  {allowed ? 'Allowed' : gateKindLabel(action.kind)}
                  {action.label ? `: ${action.label}` : ''}
                </span>
                <span className="text-fg-tertiary">
                  {' · '}
                  {actionTarget(action.target)} · {allowed ? 'approved everything, by you' : approvedByLabel(action.approvedBy)} ·{' '}
                  {formatAgo(Math.min(action.at, now), now)}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      {folded && (
        <button type="button" onClick={() => setAll(true)} className="mt-1.5 text-caption text-fg underline underline-offset-2">
          Show all {formatCount(actions.length)}
        </button>
      )}
    </section>
  );
}
