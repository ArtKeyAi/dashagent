import { StatusDot, type RecordRow, type StatusTone } from '@dashagent/dashboard';

/** Only the states that mean something get a colour: live and published finished well, lost failed. */
const tones: Record<string, StatusTone> = { live: 'running', published: 'running', lost: 'failed' };

/** A row's status field as a cell: the value in sentence case, with a dot when it carries a state. */
export function Status({ row, field = 'status' }: { row: RecordRow; field?: string }) {
  const value = row.fields[field];
  if (typeof value !== 'string' || value === '') return <span className="text-fg-tertiary">–</span>;
  const tone = tones[value];
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      {tone && <StatusDot tone={tone} />}
      {value.charAt(0).toUpperCase() + value.slice(1)}
    </span>
  );
}

/** A link field (a page or a post's address) as a link that opens in the browser. */
export function Link({ href }: { href: unknown }) {
  if (typeof href !== 'string' || href === '') return <span className="text-fg-tertiary">–</span>;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-fg underline underline-offset-2 wrap-anywhere" onClick={(event) => event.stopPropagation()}>
      {href.replace(/^https?:\/\//, '')}
    </a>
  );
}
