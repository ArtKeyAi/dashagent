import type { RequirementItem } from '@dashagent/types';
import { ArrowDownToLine } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, cn, LoadingButton } from '@dashagent/ui';
import { names, sourceLabel } from './describe';

export type OfferKind = 'dashagent' | 'source';

/**
 * The suggestion first (decision 4): what Dashagent already has links in one click; what's only in the project the
 * pipeline came from is read after a confirm that names each value (never the value itself); and (round 2) the agents'
 * own MCP config is read for names on the click, with Import N after.
 */
export function ImportBanner({
  shared,
  source,
  agents,
  agentLabel: lookLabel,
  primary,
  busy,
  confirming,
  agentsOpen,
  onDashagent,
  onSource,
  onConfirm,
  onCancel,
  onAgents,
  children,
}: {
  shared: RequirementItem[];
  source: RequirementItem[];
  agents: RequirementItem[];
  agentLabel: string;
  primary: string | null;
  busy: OfferKind | null;
  confirming: boolean;
  agentsOpen: boolean;
  onDashagent: () => void;
  onSource: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onAgents: () => void;
  /** The agent servers' list, while it's open. */
  children: ReactNode;
}) {
  const label = sourceLabel(source.flatMap((item) => item.fixes));
  return (
    <section aria-label="Import what it needs" className="appear @container/banner min-w-0 rounded-md border border-border bg-bg-subtle">
      {shared.length > 0 && (
        <Offer
          title="Import MCP sessions and API keys from Dashagent"
          text={`Dashagent already has ${names(shared)}. One click links ${shared.length === 1 ? 'it' : 'them'} here; nothing is copied.`}
          action={
            <LoadingButton
              size="sm"
              variant={primary === 'offer-dashagent' ? 'primary' : 'secondary'}
              loading={busy === 'dashagent'}
              aria-label="Import MCP sessions and API keys from Dashagent"
              onClick={onDashagent}
            >
              Import
            </LoadingButton>
          }
        />
      )}
      {source.length > 0 && (
        <div className={cn(shared.length > 0 && 'border-t border-border')}>
          <Offer
            title={label}
            text={`The project it came from has ${names(source)}. You’ll see what’s read before anything is.`}
            action={
              !confirming && (
                <Button size="sm" variant={primary === 'offer-source' ? 'primary' : 'secondary'} aria-label={`${label}…`} onClick={onSource}>
                  Import…
                </Button>
              )
            }
          />
          {confirming && (
            <div className="appear -mt-1 px-4 pb-3 @min-[440px]/banner:pl-12">
              <p className="text-caption text-fg-secondary">
                Dashagent reads these once from the project’s <span className="font-mono text-fg">.env</span> and{' '}
                <span className="font-mono text-fg">.mcp.json</span>, and keeps them in your keychain. Values are never shown or copied into the pipeline.
              </p>
              <ul aria-label="What it reads" className="mt-2 flex flex-col gap-1 rounded-sm border border-border bg-bg px-3 py-2">
                {source.map((item) => (
                  <li key={item.id} className="flex min-w-0 items-baseline gap-2 text-caption">
                    <span className="min-w-0 text-fg [overflow-wrap:anywhere]">{item.title}</span>
                    {item.name.toLowerCase() !== item.title.toLowerCase() && (
                      <span className="min-w-0 truncate font-mono text-fg-tertiary" title={item.name}>
                        {item.name}
                      </span>
                    )}
                    <span className="ml-auto shrink-0 text-fg-tertiary">{item.kind === 'mcp' ? 'Server entry and its keys' : 'Key'}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={onCancel}>
                  Cancel
                </Button>
                <LoadingButton size="sm" variant={primary === 'source-confirm' ? 'primary' : 'secondary'} loading={busy === 'source'} onClick={onConfirm}>
                  Read and import
                </LoadingButton>
              </div>
            </div>
          )}
        </div>
      )}
      {agents.length > 0 && (
        <div className={cn((shared.length > 0 || source.length > 0) && 'border-t border-border')}>
          <Offer
            title={lookLabel}
            text={`Your agents may already have ${names(agents)}. Dashagent reads only their MCP config, never sign-in or token files: names first, then the values you import, straight to your keychain.`}
            action={
              !agentsOpen && (
                <Button size="sm" variant={primary === 'offer-agents' ? 'primary' : 'secondary'} aria-label={lookLabel} onClick={onAgents}>
                  Look
                </Button>
              )
            }
          />
          {agentsOpen && <div className="appear -mt-1 px-4 pb-3 @min-[440px]/banner:pl-12">{children}</div>}
        </div>
      )}
    </section>
  );
}

function Offer({ title, text, action }: { title: string; text: string; action: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 px-4 py-3 @min-[440px]/banner:flex-row @min-[440px]/banner:items-start @min-[440px]/banner:gap-4">
      <ArrowDownToLine className="hidden size-4 shrink-0 translate-y-0.5 text-fg-tertiary @min-[440px]/banner:block" strokeWidth={1.75} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-body font-medium text-fg [overflow-wrap:anywhere]">{title}</p>
        <p className="mt-0.5 text-caption text-fg-secondary [overflow-wrap:anywhere]">{text}</p>
      </div>
      {action && <div className="flex shrink-0">{action}</div>}
    </div>
  );
}
