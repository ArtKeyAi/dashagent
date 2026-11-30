import type { AgentId, AgentInfo } from '@dashagent/types';
import { useRef, useState, type ReactNode } from 'react';
import { cn, Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { call } from '@/lib/data';
import { costMeaning } from './describe';

/**
 * A dollar figure with what it means on the user's sign-in (M6e QA), in a tooltip: the API price, which a subscription
 * counts toward its usage limits rather than charging. The dotted underline says there's more on hover or focus. The
 * agents are read when the pointer or focus arrives, before the tooltip's delay ends, so a card never asks unseen.
 */
export function RunCost({ agentIds, children, className }: { agentIds: AgentId[] | null; children: ReactNode; className?: string }) {
  const [agents, setAgents] = useState<AgentInfo[] | null>(null);
  const asked = useRef(false);
  const read = () => {
    if (asked.current) return;
    asked.current = true;
    call('agents.list', {}).then(setAgents, () => setAgents([]));
  };
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          onPointerEnter={read}
          onFocus={read}
          className={cn('cursor-help rounded-xs underline decoration-fg-disabled decoration-dotted underline-offset-2', className)}
        >
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-64">
        {costMeaning(agentIds, agents)}
      </TooltipContent>
    </Tooltip>
  );
}
