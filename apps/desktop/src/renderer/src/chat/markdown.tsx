import { MarkdownTextPrimitive, memoizeMarkdownComponents, useIsMarkdownCodeBlock, type CodeHeaderProps } from '@assistant-ui/react-markdown';
import { Check, Copy } from 'lucide-react';
import { isValidElement, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import remarkGfm from 'remark-gfm';
import { cn } from '@halfdesk/ui';

const SHORT_CELL = 20;

/** A cell's text, to tell a short value from running text. */
function cellText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(cellText).join('');
  return isValidElement(node) ? cellText((node.props as { children?: ReactNode }).children) : '';
}

/**
 * The agent's text as markdown (with GFM: tables, task lists, strikethrough, autolinks), on the DESIGN.md type scale.
 * Raw HTML isn't rendered (react-markdown's default).
 * Links open in the user's browser (the window never navigates); images aren't loaded, so agent output can't make
 * the app fetch anything.
 */
export function MarkdownText() {
  return (
    <MarkdownTextPrimitive
      defer
      remarkPlugins={remarkPlugins}
      className="min-w-0 text-body text-fg select-text [overflow-wrap:anywhere]"
      components={components}
    />
  );
}

const remarkPlugins = [remarkGfm];

/** A task list's box: read-only, square, with a check when done (DESIGN.md: no round shapes but status dots). */
function TaskBox({ type, checked }: ComponentProps<'input'>) {
  if (type !== 'checkbox') return null;
  return (
    <span
      role="img"
      aria-label={checked ? 'Done' : 'Not done'}
      className="mr-2 inline-flex size-3.5 translate-y-0.5 items-center justify-center rounded-xs border border-border-strong align-baseline text-fg"
    >
      {checked && <Check className="size-3" strokeWidth={2} aria-hidden />}
    </span>
  );
}

function CodeHeader({ language, code }: CodeHeaderProps) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const copy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    }, () => {});
  };

  return (
    <div className="mt-3 flex h-8 items-center justify-between gap-2 rounded-t-sm border border-b-0 border-border bg-bg-subtle pr-1 pl-3">
      <span className="truncate text-caption text-fg-tertiary">{language || 'Code'}</span>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? 'Copied' : 'Copy code'}
        className="pressable no-drag flex h-6 items-center gap-1 rounded-xs px-1.5 text-caption text-fg-secondary hover:bg-bg-muted hover:text-fg"
      >
        {copied ? <Check className="size-3.5" strokeWidth={1.75} aria-hidden /> : <Copy className="size-3.5" strokeWidth={1.75} aria-hidden />}
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function Code({ className, ...props }: ComponentProps<'code'>) {
  const block = useIsMarkdownCodeBlock();
  return (
    <code
      className={cn(
        block ? 'font-mono' : 'rounded-xs bg-bg-muted px-1 py-px font-mono text-[13px] [overflow-wrap:anywhere]',
        className,
      )}
      {...props}
    />
  );
}

/** `https` links open in the browser through the window's open handler; anything else stays plain text. */
function Link({ href, children, ...props }: ComponentProps<'a'>) {
  if (!href?.startsWith('https://')) return <span className="underline decoration-border-strong underline-offset-2">{children}</span>;
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className="text-fg underline underline-offset-2" {...props}>
      {children}
    </a>
  );
}

/** Images from agent output are named, not loaded. */
function Image({ alt, src }: ComponentProps<'img'>) {
  const label = alt?.trim() || 'Image';
  return typeof src === 'string' && src.startsWith('https://') ? (
    <Link href={src}>{label}</Link>
  ) : (
    <span className="text-fg-secondary">{label}</span>
  );
}

const components = memoizeMarkdownComponents({
  h1: ({ className, ...props }) => <h3 className={cn('mt-5 mb-2 text-title-sm text-fg first:mt-0', className)} {...props} />,
  h2: ({ className, ...props }) => <h3 className={cn('mt-5 mb-2 text-title-sm text-fg first:mt-0', className)} {...props} />,
  h3: ({ className, ...props }) => <h4 className={cn('mt-4 mb-1 text-body font-semibold text-fg first:mt-0', className)} {...props} />,
  h4: ({ className, ...props }) => <h5 className={cn('mt-4 mb-1 text-body font-medium text-fg first:mt-0', className)} {...props} />,
  h5: ({ className, ...props }) => <h6 className={cn('mt-3 mb-1 text-body font-medium text-fg first:mt-0', className)} {...props} />,
  h6: ({ className, ...props }) => <h6 className={cn('mt-3 mb-1 text-body font-medium text-fg-secondary first:mt-0', className)} {...props} />,
  p: ({ className, ...props }) => <p className={cn('mt-3 first:mt-0', className)} {...props} />,
  ul: ({ className, ...props }) => (
    <ul
      className={cn(
        'mt-3 list-disc pl-5 first:mt-0 marker:text-fg-tertiary [&_ol]:mt-1 [&_ul]:mt-1 [&.contains-task-list]:list-none [&.contains-task-list]:pl-0',
        className,
      )}
      {...props}
    />
  ),
  ol: ({ className, ...props }) => <ol className={cn('mt-3 list-decimal pl-5 first:mt-0 marker:text-fg-tertiary [&_ol]:mt-1 [&_ul]:mt-1', className)} {...props} />,
  li: ({ className, ...props }) => <li className={cn('mt-1 pl-1 first:mt-0', className)} {...props} />,
  blockquote: ({ className, ...props }) => <blockquote className={cn('mt-3 pl-4 text-fg-secondary first:mt-0', className)} {...props} />,
  hr: ({ className, ...props }) => <hr className={cn('my-5 border-border', className)} {...props} />,
  strong: ({ className, ...props }) => <strong className={cn('font-semibold', className)} {...props} />,
  a: Link,
  img: Image,
  // Wide tables scroll sideways inside their frame; cells keep whole words, so columns don't collapse.
  table: ({ className, ...props }) => (
    <div className="mt-3 max-w-full overflow-x-auto rounded-sm border border-border first:mt-0">
      <table
        className={cn('w-full border-collapse text-left tabular-nums [overflow-wrap:normal] [&_tr:last-child>td]:border-b-0', className)}
        {...props}
      />
    </div>
  ),
  th: ({ className, ...props }) => (
    <th className={cn('border-b border-border bg-bg-subtle px-3 py-1.5 align-bottom text-label whitespace-nowrap text-fg', className)} {...props} />
  ),
  // A short cell (a score, a date, an amount) stays on one line; running text keeps a readable width, so a narrow chat
  // panel scrolls the table sideways instead of stacking a cell one word per line.
  td: ({ className, children, ...props }) => (
    <td
      className={cn('border-b border-border px-3 py-1.5 align-top text-body', cellText(children).length <= SHORT_CELL ? 'whitespace-nowrap' : 'min-w-44', className)}
      {...props}
    >
      {children}
    </td>
  ),
  del: ({ className, ...props }) => <del className={cn('text-fg-secondary', className)} {...props} />,
  input: TaskBox,
  pre: ({ className, ...props }) => (
    <pre
      className={cn(
        'max-h-[480px] overflow-auto rounded-b-sm border border-border bg-bg-subtle px-3 py-2 font-mono text-mono whitespace-pre text-fg [overflow-wrap:normal]',
        className,
      )}
      {...props}
    />
  ),
  code: Code,
  CodeHeader,
});
