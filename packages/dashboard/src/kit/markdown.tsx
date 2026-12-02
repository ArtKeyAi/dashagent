import { cn } from '@halfdesk/ui';
import { isValidElement, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { fileUrl } from '../client/frame';

/** Resolves a relative image path against the folder of the Markdown file it's in. */
function resolveImage(src: string, basePath: string | undefined): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) return src;
  const folder = basePath ? basePath.slice(0, basePath.lastIndexOf('/') + 1) : '';
  const parts: string[] = [];
  for (const part of `${folder}${src}`.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return fileUrl(parts.join('/'));
}

/** A node's text, for telling a short cell (an amount, a status) from running text. */
function plainText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(plainText).join('');
  return isValidElement(node) ? plainText((node.props as { children?: ReactNode }).children) : '';
}

/** Up to this many characters a cell stays on one line: amounts, dates, quantities and statuses never split. */
const SHORT_CELL = 20;

function components(basePath: string | undefined): Components {
  return {
    h1: ({ node: _node, ...props }) => <h1 className="mt-6 mb-2 text-title text-fg first:mt-0" {...props} />,
    h2: ({ node: _node, ...props }) => <h2 className="mt-6 mb-2 text-title-sm text-fg first:mt-0" {...props} />,
    h3: ({ node: _node, ...props }) => <h3 className="mt-5 mb-1 text-body font-medium text-fg first:mt-0" {...props} />,
    h4: ({ node: _node, ...props }) => <h4 className="mt-4 mb-1 text-body font-medium text-fg first:mt-0" {...props} />,
    p: ({ node: _node, ...props }) => <p className="my-2 first:mt-0 last:mb-0" {...props} />,
    ul: ({ node: _node, ...props }) => <ul className="my-2 list-disc pl-5 marker:text-fg-tertiary" {...props} />,
    ol: ({ node: _node, ...props }) => <ol className="my-2 list-decimal pl-5 marker:text-fg-tertiary" {...props} />,
    li: ({ node: _node, ...props }) => <li className="my-0.5 pl-0.5" {...props} />,
    a: ({ node: _node, ...props }) => <a target="_blank" rel="noreferrer" {...props} />,
    blockquote: ({ node: _node, ...props }) => (
      <blockquote className="my-3 border-l border-border-strong pl-3 text-fg-secondary" {...props} />
    ),
    hr: () => <hr className="my-5 border-border" />,
    code: ({ node: _node, className, ...props }) => (
      <code className={cn('rounded-xs bg-bg-muted px-1 py-px font-mono text-[0.9em]', className)} {...props} />
    ),
    pre: ({ node: _node, ...props }) => (
      <pre
        className="my-3 overflow-x-auto rounded-sm border border-border bg-bg-subtle p-3 font-mono text-mono [&_code]:bg-transparent [&_code]:p-0"
        {...props}
      />
    ),
    table: ({ node: _node, ...props }) => (
      <div className="my-3 overflow-x-auto">
        <table className="w-full border-collapse text-left text-body tabular-nums" {...props} />
      </div>
    ),
    // Cells break between words only (never mid-word, as the text around them may): a table too wide scrolls instead.
    th: ({ node: _node, ...props }) => (
      <th className="border-b border-border px-2 py-1.5 text-label whitespace-nowrap text-fg-secondary [overflow-wrap:normal]" {...props} />
    ),
    td: ({ node: _node, children, ...props }) => (
      <td className={cn('border-b border-border px-2 py-1.5 align-top [overflow-wrap:normal]', plainText(children).length <= SHORT_CELL && 'whitespace-nowrap')} {...props}>
        {children}
      </td>
    ),
    img: ({ node: _node, src, alt, ...props }) => (
      <img
        {...props}
        src={typeof src === 'string' ? resolveImage(src, basePath) : undefined}
        alt={alt ?? ''}
        loading="lazy"
        className="my-3 max-w-full rounded-sm border border-border"
      />
    ),
  };
}

/**
 * Markdown, styled like the app (GitHub flavour: tables, task lists, strikethrough). Links open in your browser.
 * `basePath` is the file the text came from, so its relative images (`![](cover.png)`) load from the suite folder.
 */
export function Markdown({ children, basePath, className }: { children: string; basePath?: string; className?: string }) {
  return (
    <div className={cn('min-w-0 text-body text-fg select-text [overflow-wrap:anywhere]', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components(basePath)}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
