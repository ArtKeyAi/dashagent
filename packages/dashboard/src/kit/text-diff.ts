/**
 * A word-level diff for redlines and edited copy (`TextDiff`). Pure functions, no dependency.
 *
 * It lines the texts up from coarse to fine: lines first, then sentences inside the lines that changed, then words
 * inside the sentences that changed. Each level is a longest-common-subsequence over its pieces after the common start
 * and end are set aside, so a few edits in a long contract cost little. A level whose table would pass `maxCells`
 * (two texts too different to line up) shows that stretch as removed, then added. Whitespace between two changes
 * joins them, so "the quick brown" → "a slow red" reads as one replacement, not three.
 *
 * The parts always rebuild both texts exactly: equal + delete gives `before`, equal + insert gives `after`.
 */

export type DiffOp = 'equal' | 'insert' | 'delete';

export interface DiffPart {
  op: DiffOp;
  text: string;
}

/** The most cells one longest-common-subsequence table may have (2,000 × 2,000 pieces: 8 MB). */
export const MAX_CELLS = 4_000_000;

type Split = (text: string) => string[];

const LINE = /[^\n]*\n|[^\n]+$/g;
// A sentence ends after . ! ? and the spaces that follow, or after a CJK full stop.
const SENTENCE_END = /(?<=[.!?]\s+|[。！？])(?!\s)/u;
const CJK = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}';
// Words (letters, digits, marks, ' ’ _ -), whitespace runs, CJK characters one by one, and any other character alone.
const WORD = new RegExp(`\\s+|[${CJK}]|(?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}_'’-])+|[^]`, 'gu');

const lines: Split = (text) => text.match(LINE) ?? [];
const sentences: Split = (text) => text.split(SENTENCE_END).filter(Boolean);
/** A text's pieces at word level: words, whitespace runs, punctuation. They join back into the text. */
export const words: Split = (text) => text.match(WORD) ?? [];

const LEVELS: Split[] = [lines, sentences, words];

/** Pieces of `a` and `b` as edits: equal, delete (in `a` only) or insert (in `b` only). Null when too big to line up. */
function lcs(a: string[], b: string[], maxCells: number): Array<[DiffOp, string]> | null {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((piece) => ['insert', piece]);
  if (m === 0) return a.map((piece) => ['delete', piece]);
  if (n * m > maxCells) return null;
  // Lengths of the longest common subsequence of a[i..] and b[j..]. min(n, m) ≤ 2,000 under the cap, so 16 bits do.
  const width = m + 1;
  const table = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const ops: Array<[DiffOp, string]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push(['equal', a[i]!]);
      i++;
      j++;
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
      ops.push(['delete', a[i]!]);
      i++;
    } else {
      ops.push(['insert', b[j]!]);
      j++;
    }
  }
  while (i < n) ops.push(['delete', a[i++]!]);
  while (j < m) ops.push(['insert', b[j++]!]);
  return ops;
}

function diffLevel(before: string, after: string, level: number, maxCells: number, out: DiffPart[]): void {
  if (before === after) {
    if (before) out.push({ op: 'equal', text: before });
    return;
  }
  if (!before || !after) {
    out.push(before ? { op: 'delete', text: before } : { op: 'insert', text: after });
    return;
  }
  const split = LEVELS[level]!;
  const a = split(before);
  const b = split(after);
  // The common start and end need no table.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  if (start > 0) out.push({ op: 'equal', text: a.slice(0, start).join('') });

  const middleA = a.slice(start, a.length - end);
  const middleB = b.slice(start, b.length - end);
  const ops = lcs(middleA, middleB, maxCells) ?? [
    ['delete', middleA.join('')] as [DiffOp, string],
    ['insert', middleB.join('')] as [DiffOp, string],
  ];

  // Each run of changes goes one level finer when both sides have something; equal pieces pass through.
  let removed = '';
  let added = '';
  const flush = () => {
    if (removed && added && level < LEVELS.length - 1) diffLevel(removed, added, level + 1, maxCells, out);
    else {
      if (removed) out.push({ op: 'delete', text: removed });
      if (added) out.push({ op: 'insert', text: added });
    }
    removed = '';
    added = '';
  };
  for (const [op, piece] of ops) {
    if (op === 'delete') removed += piece;
    else if (op === 'insert') added += piece;
    else {
      flush();
      out.push({ op: 'equal', text: piece });
    }
  }
  flush();

  if (end > 0) out.push({ op: 'equal', text: a.slice(a.length - end).join('') });
}

/** Joins neighbours with the same op. */
function merge(parts: DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  for (const part of parts) {
    if (!part.text) continue;
    const last = out.at(-1);
    if (last && last.op === part.op) last.text += part.text;
    else out.push({ ...part });
  }
  return out;
}

/**
 * Makes a run of changes read as one: spaces (not line breaks) between two changes become part of both, and each
 * run is one removal followed by one addition.
 */
function tidy(parts: DiffPart[]): DiffPart[] {
  const spread: DiffPart[] = [];
  parts.forEach((part, index) => {
    const between = index > 0 && index < parts.length - 1 && parts[index - 1]!.op !== 'equal' && parts[index + 1]!.op !== 'equal';
    if (part.op === 'equal' && between && /^[^\S\n]+$/.test(part.text)) {
      spread.push({ op: 'delete', text: part.text }, { op: 'insert', text: part.text });
    } else spread.push(part);
  });

  const out: DiffPart[] = [];
  let removed = '';
  let added = '';
  const flush = () => {
    if (removed) out.push({ op: 'delete', text: removed });
    if (added) out.push({ op: 'insert', text: added });
    removed = '';
    added = '';
  };
  for (const part of spread) {
    if (part.op === 'delete') removed += part.text;
    else if (part.op === 'insert') added += part.text;
    else {
      flush();
      out.push(part);
    }
  }
  flush();
  return merge(out);
}

/** The edits that turn `before` into `after`, word by word. */
export function diffWords(before: string, after: string, { maxCells = MAX_CELLS }: { maxCells?: number } = {}): DiffPart[] {
  const out: DiffPart[] = [];
  diffLevel(before, after, 0, maxCells, out);
  return tidy(merge(out));
}

/** A piece that counts as a word: it has a letter or a digit (punctuation and spaces don't). */
const isWord = (piece: string) => /[\p{L}\p{N}]/u.test(piece);
const countWords = (text: string) => words(text).filter(isWord).length;

/** How many words a diff adds and removes. */
export function diffStats(parts: readonly DiffPart[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const part of parts) {
    if (part.op === 'insert') added += countWords(part.text);
    else if (part.op === 'delete') removed += countWords(part.text);
  }
  return { added, removed };
}

/** An unchanged stretch longer than this many words folds, keeping `CONTEXT` words on each side of a change. */
export const FOLD_OVER = 80;
export const CONTEXT = 30;

export interface Fold {
  head: string;
  hidden: string;
  tail: string;
  /** Words in `hidden`. */
  count: number;
}

/**
 * How a long unchanged stretch folds: the words next to the changes stay (only the end of the first stretch, only the
 * start of the last), the rest hides. Null when it's short enough to show whole.
 */
export function foldEqual(text: string, place: 'first' | 'middle' | 'last'): Fold | null {
  const pieces = words(text);
  const wordAt: number[] = [];
  pieces.forEach((piece, index) => {
    if (/\S/.test(piece)) wordAt.push(index);
  });
  if (wordAt.length <= FOLD_OVER) return null;
  const keepHead = place === 'first' ? 0 : CONTEXT;
  const keepTail = place === 'last' ? 0 : CONTEXT;
  // Cut right after the last kept word of the head, and right before the first kept word of the tail.
  const headEnd = keepHead > 0 ? wordAt[keepHead - 1]! + 1 : 0;
  const tailStart = keepTail > 0 ? wordAt[wordAt.length - keepTail]! : pieces.length;
  const hidden = pieces.slice(headEnd, tailStart);
  return {
    head: pieces.slice(0, headEnd).join(''),
    hidden: hidden.join(''),
    tail: pieces.slice(tailStart).join(''),
    count: hidden.filter(isWord).length,
  };
}
