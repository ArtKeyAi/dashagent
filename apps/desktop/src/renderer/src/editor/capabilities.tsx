import type { CapabilityInfo, SuiteProblem } from '@dashagent/types';
import { Hand, Search, ShieldCheck, ShieldOff } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button, EmptyState, Input, Notice, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Skeleton, Spinner } from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { capabilityGroups, OVERRIDE_OPTIONS, overrideInput, rowCount, type CapabilityGroup, type CapabilityRow, type OverrideValue } from './capabilities-model';
import { useEditor } from './context';
import { Detail, ProblemsNotice } from './parts';
import { useDefinition } from './use-definition';

/** Over this many rows, a filter sits above the groups (DESIGN.md "Capabilities"). */
const FILTER_FROM = 20;

/**
 * Capabilities (M6d): everything in the suite that can act, in three groups (subagents, actions, and each MCP
 * server's tools), with when it asks in words. A tool's class can be overridden at its row's end; that's a safety
 * change, so it goes through the save confirm. Nothing here has a hue: nothing waits yet.
 */
export function CapabilitiesSection() {
  const { suite, save, go } = useEditor();
  const { definition, error: definitionError, retry: retryDefinition } = useDefinition();
  const [list, setList] = useState<CapabilityInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<SuiteProblem[] | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    call('suites.capabilities', { suiteId: suite.id }).then(
      (next) => {
        if (!live) return;
        setList(next);
        setError(null);
      },
      (cause: unknown) => live && setError(errorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, [suite, attempt]);

  const context = useMemo(
    () => ({ agents: suite.agents, actions: definition?.actions ?? [], servers: definition?.mcp ?? [] }),
    [suite.agents, definition],
  );
  const all = useMemo(() => (list ? capabilityGroups(list, context) : []), [list, context]);
  const groups = useMemo(() => (list ? capabilityGroups(list, context, filter) : []), [list, context, filter]);

  const setClass = async (row: CapabilityRow, value: OverrideValue) => {
    if (!row.tool || value === row.tool.value) return;
    setBusy(row.id);
    setProblems(null);
    setSaveError(null);
    const label = OVERRIDE_OPTIONS.find((option) => option.value === value)?.label ?? value;
    const result = await save(
      [{ op: 'tool.set', server: row.tool.server, tool: row.tool.name, override: overrideInput(value, row.tool.override) }],
      `${row.tool.name} on ${row.tool.server}: ${label.toLowerCase()}`,
    );
    setBusy(null);
    if (result.status === 'refused') setProblems(result.problems);
    if (result.status === 'failed') setSaveError(result.error);
  };

  const loadError = error ?? (list && !definition ? definitionError : null);
  if (!list || (!definition && !definitionError)) {
    if (loadError) {
      return (
        <Detail>
          <Notice
            tone="failed"
            action={
              <Button
                size="sm"
                onClick={() => {
                  setAttempt((n) => n + 1);
                  retryDefinition();
                }}
              >
                Try again
              </Button>
            }
          >
            Couldn’t read what this suite can do: {loadError}
          </Notice>
        </Detail>
      );
    }
    return (
      <Detail>
        <div aria-busy aria-label="Loading capabilities" className="flex flex-col gap-3">
          <Skeleton className="h-4 w-64" />
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      </Detail>
    );
  }

  if (all.length === 0) {
    return (
      <EmptyState
        icon={ShieldCheck}
        title="Nothing here acts on its own yet"
        className="h-full items-center"
        action={
          <Button variant="primary" onClick={() => go({ section: 'actions' })}>
            Open Actions
          </Button>
        }
      >
        Subagents, actions and the tools of this suite’s MCP servers show here, with when each one asks you first.
      </EmptyState>
    );
  }

  const manual = suite.settings.mode === 'manual';
  return (
    <Detail className="max-w-[880px]">
      <p className="max-w-[640px] text-body text-fg-secondary">Everything in this suite that can act, and when it asks you first.</p>
      {(manual || suite.settings.autoApprove) && (
        <div className="mt-3 flex flex-col gap-1.5">
          {manual && <Notice icon={Hand}>Manual mode: every tool that only reads runs freely, and every other tool asks on every call.</Notice>}
          {suite.settings.autoApprove && (
            <Notice icon={ShieldOff}>Approve all future runs is on: every gate below approves itself, and scripts or tools changed since you reviewed them run too. History lists each.</Notice>
          )}
        </div>
      )}
      <ProblemsNotice problems={problems} error={saveError} className="mt-4" onOpen={(problem) => go({ section: 'files', target: problem.file })} />
      {rowCount(all) > FILTER_FROM && (
        <div className="relative mt-5 max-w-[320px]">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
          <Input aria-label="Filter capabilities" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter by name, gate or server" className="pl-8" />
        </div>
      )}
      {groups.length === 0 ? (
        <p className="mt-6 text-body text-fg-secondary">Nothing matches “{filter.trim()}”.</p>
      ) : (
        <>
          {groups
            .filter((group) => !group.id.startsWith('server:'))
            .map((group) => (
              <Group key={group.id} group={group} busy={busy} onClass={(row, value) => void setClass(row, value)} />
            ))}
          {groups.some((group) => group.id.startsWith('server:')) && (
            <section aria-label="MCP tools" className="mt-8 first:mt-6">
              <h3 className="text-title-sm text-fg">MCP tools</h3>
              <p className="mt-0.5 text-caption text-fg-tertiary">By server. Each tool follows its server’s hints unless you set its class.</p>
              {groups
                .filter((group) => group.id.startsWith('server:'))
                .map((group) => (
                  <Group key={group.id} group={group} busy={busy} onClass={(row, value) => void setClass(row, value)} />
                ))}
            </section>
          )}
        </>
      )}
    </Detail>
  );
}

function Group({ group, busy, onClass }: { group: CapabilityGroup; busy: string | null; onClass: (row: CapabilityRow, value: OverrideValue) => void }) {
  const server = group.id.startsWith('server:');
  return (
    <section aria-label={server ? `MCP server ${group.title}` : group.title} className={server ? 'mt-5' : 'mt-8 first:mt-6'}>
      <div className="mb-2 flex min-w-0 items-baseline gap-2">
        {server ? (
          <h4 className="min-w-0 shrink truncate font-mono text-mono font-medium text-fg" title={group.title}>
            {group.title}
          </h4>
        ) : (
          <h3 className="text-title-sm text-fg">{group.title}</h3>
        )}
        {server && group.caption && (
          <span className="min-w-0 flex-1 truncate text-caption text-fg-tertiary" title={group.caption}>
            {group.caption}
          </span>
        )}
      </div>
      {group.rows.length === 0 ? (
        <p className="border-t border-border pt-2.5 text-caption text-fg-tertiary">{group.empty}</p>
      ) : (
        <ul className="border-t border-border">
          {group.rows.map((row) => (
            <Row key={row.id} row={row} busy={busy === row.id} disabled={busy !== null} onClass={(value) => onClass(row, value)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Row({ row, busy, disabled, onClass }: { row: CapabilityRow; busy: boolean; disabled: boolean; onClass: (value: OverrideValue) => void }) {
  const about = [row.when, row.source].filter(Boolean);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_12rem_10.5rem] items-start gap-x-4 border-b border-border py-2.5">
      <div className="min-w-0">
        <p className={row.tool ? 'truncate font-mono text-mono text-fg' : 'truncate text-body text-fg'} title={row.name}>
          {row.name}
        </p>
        {row.caption && (
          <p className="truncate text-caption text-fg-tertiary" title={row.caption}>
            {row.caption}
          </p>
        )}
        {/* Key names are never cut: they wrap, so a reserved key reads in full. */}
        {row.keys && <p className="text-caption text-fg-tertiary [overflow-wrap:anywhere]">{row.keys}</p>}
      </div>
      <div className="min-w-0">
        <p className="text-body text-fg-secondary">{row.gate}</p>
        {about.length > 0 && (
          <p className="text-caption text-fg-tertiary">
            {/* Each dot is held to the item before it, so a wrapped line never starts with one. */}
            {about.map((item, index) => (
              <span key={item}>
                {index > 0 && <span aria-hidden>{'\u00a0· '}</span>}
                {item}
              </span>
            ))}
          </p>
        )}
      </div>
      <div className="flex min-w-0 items-center justify-end gap-2">
        {row.tool && (
          <>
            {busy && <Spinner className="size-3.5 shrink-0 text-fg-tertiary" />}
            <Select value={row.tool.value} disabled={disabled} onValueChange={(value) => onClass(value as OverrideValue)}>
              <SelectTrigger aria-label={`Class of ${row.name}`} className="h-7 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {OVERRIDE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}
      </div>
    </li>
  );
}
