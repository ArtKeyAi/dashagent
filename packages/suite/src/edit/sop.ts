import { GENERATED_END, GENERATED_START, withCurrentMarkers } from '../agents-md';

/**
 * AGENTS.md as the SOP editor sees it (M6d): the prose, which is yours, and the generated section, which the app
 * rewrites from `suite.yaml`. The editor shows and saves the prose only; the section keeps its place around it.
 */

interface Split {
  /** The prose before the section, without the one line break that separates it. */
  head: string;
  /** The section, markers included, with the line breaks around it as written. */
  block: string;
  /** The prose after the section, without the one line break that separates it. */
  tail: string;
}

/** The section's place (the last start marker counts, as in `writeGenerated`), or null when there is none. */
function split(written: string): Split | null {
  const text = withCurrentMarkers(written);
  const start = text.lastIndexOf(GENERATED_START);
  if (start < 0) return null;
  const close = text.indexOf(GENERATED_END, start);
  if (close < 0) return null;
  const end = close + GENERATED_END.length;
  let head = text.slice(0, start);
  let tail = text.slice(end);
  // `writeGenerated` puts a blank line before the section and a line break after it: they belong to the section.
  const before = /(\r?\n)\r?\n$/.exec(head)?.[1] ?? '';
  head = head.slice(0, head.length - before.length);
  const after = /^\r?\n/.exec(tail)?.[0] ?? '';
  tail = tail.slice(after.length);
  return { head, block: `${before}${text.slice(start, end)}${after}`, tail };
}

/** AGENTS.md without its generated section: the SOP's prose. */
export function sopProse(text: string): string {
  const parts = split(text);
  return parts ? parts.head + parts.tail : text;
}

/** The generated section's lines as AGENTS.md holds them (markers left out), or null when it has none. */
export function generatedText(written: string): string | null {
  const text = withCurrentMarkers(written);
  const start = text.lastIndexOf(GENERATED_START);
  const close = start < 0 ? -1 : text.indexOf(GENERATED_END, start);
  return close < 0 ? null : text.slice(start + GENERATED_START.length, close).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
}

export const SOP_MARKERS = "The SOP can't hold the generated section's markers: the app writes that section itself.";

/**
 * AGENTS.md with new prose around its generated section. The section stays where it was: at the end when it was at the
 * end, else before the prose that followed it while that prose is unchanged, else after the prose that came before it.
 * When neither part is left as it was, it goes at the end. The caller then rewrites the section from the suite.
 */
export function withProse(current: string | null, prose: string): string {
  if (withCurrentMarkers(prose) !== prose || prose.includes(GENERATED_START) || prose.includes(GENERATED_END)) throw new Error(SOP_MARKERS);
  const parts = current === null ? null : split(current);
  if (!parts) return prose;
  if (parts.tail.trim() !== '') {
    if (prose.endsWith(parts.tail)) return prose.slice(0, prose.length - parts.tail.length) + parts.block + parts.tail;
    if (prose.startsWith(parts.head)) return parts.head + parts.block + prose.slice(parts.head.length);
  }
  const eol = current!.includes('\r\n') ? '\r\n' : '\n';
  const block = parts.block.trim();
  if (prose.length === 0) return `${block}${eol}`;
  return `${prose}${prose.endsWith('\n') ? eol : eol + eol}${block}${eol}`;
}
