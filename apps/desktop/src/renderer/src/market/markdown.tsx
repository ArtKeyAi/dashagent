import { TextMessagePartProvider } from '@assistant-ui/react';
import { cn } from '@dashagent/ui';
import { MarkdownText } from '@/chat/markdown';

/**
 * A listing's Markdown (a description, a changelog), with the chat's own renderer: GFM, no raw HTML, only `https` links
 * (they open in the browser) and no images loaded. A listing is someone else's words, so nothing in it can run or fetch.
 */
export function ListingMarkdown({ text, className }: { text: string; className?: string }) {
  return (
    <div dir="auto" className={cn('min-w-0', className)}>
      <TextMessagePartProvider text={text}>
        <MarkdownText />
      </TextMessagePartProvider>
    </div>
  );
}
