import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { glossary, type GlossaryWord } from '@/lib/glossary';

/** The look of a word or figure with an explanation on hover or focus: a dotted underline, darker on hover. */
export const explained =
  'cursor-help rounded-xs underline decoration-fg-tertiary decoration-dotted decoration-1 underline-offset-[3px] transition-colors duration-120 ease-out hover:decoration-fg';

/**
 * One of the app's own words where it first shows on a screen: a dotted underline, and its one-line definition in a
 * tooltip on hover or keyboard focus. Never inside a button, link or label, which have their own focus and click.
 */
export function Term({ word, children }: { word: GlossaryWord; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={explained}>
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-[280px] text-pretty">
        {glossary[word].definition}
      </TooltipContent>
    </Tooltip>
  );
}
