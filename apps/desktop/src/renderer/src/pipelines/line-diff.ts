/**
 * A line diff for before-and-after views: the common start and end are trimmed, and the middle lines up by longest
 * common subsequence. Past `maxCells` (lines before × lines after in the middle) it doesn't try: the middle shows as
 * removed, then added, and `approximate` says so. Plain functions, no dependency (M6 picks `diff` later if needed).
 */

export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string; before: number | null; after: number | null };
export type DiffRow = DiffLine | { kind: 'skip'; count: number; from: number };

export function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

export function lineDiff(before: string | null, after: string | null, maxCells = 2_000_000): { lines: DiffLine[]; approximate: boolean } {
  const a = splitLines(before ?? '');
  const b = splitLines(after ?? '');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const lines: DiffLine[] = [];
  for (let i = 0; i < start; i++) lines.push({ kind: 'same', text: a[i]!, before: i + 1, after: i + 1 });

  const n = endA - start;
  const m = endB - start;
  const approximate = n > 0 && m > 0 && n * m > maxCells;
  if (approximate || n === 0 || m === 0) {
    for (let i = start; i < endA; i++) lines.push({ kind: 'del', text: a[i]!, before: i + 1, after: null });
    for (let j = start; j < endB; j++) lines.push({ kind: 'add', text: b[j]!, before: null, after: j + 1 });
  } else {
    // table[i][j]: the longest common subsequence of a[start+i..endA) and b[start+j..endB).
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * width + j] = a[start + i] === b[start + j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[start + i] === b[start + j]) {
        lines.push({ kind: 'same', text: a[start + i]!, before: start + i + 1, after: start + j + 1 });
        i++;
        j++;
      } else if (j < m && (i === n || table[i * width + j + 1]! >= table[(i + 1) * width + j]!)) {
        lines.push({ kind: 'add', text: b[start + j]!, before: null, after: start + j + 1 });
        j++;
      } else {
        lines.push({ kind: 'del', text: a[start + i]!, before: start + i + 1, after: null });
        i++;
      }
    }
  }

  for (let k = 0; k < a.length - endA; k++) lines.push({ kind: 'same', text: a[endA + k]!, before: endA + k + 1, after: endB + k + 1 });
  // Removed lines read before added ones in each changed block.
  return { lines: orderBlocks(lines), approximate };
}

function orderBlocks(lines: DiffLine[]): DiffLine[] {
  const out: DiffLine[] = [];
  let block: DiffLine[] = [];
  const flush = () => {
    out.push(...block.filter((l) => l.kind === 'del'), ...block.filter((l) => l.kind === 'add'));
    block = [];
  };
  for (const line of lines) {
    if (line.kind === 'same') {
      flush();
      out.push(line);
    } else block.push(line);
  }
  flush();
  return out;
}

/** Keeps `context` unchanged lines around each change and folds the rest into one row. */
export function foldUnchanged(lines: DiffLine[], context = 3): DiffRow[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, index) => {
    if (line.kind === 'same') return;
    for (let k = Math.max(0, index - context); k <= Math.min(lines.length - 1, index + context); k++) keep[k] = true;
  });
  const rows: DiffRow[] = [];
  let skipped = 0;
  lines.forEach((line, index) => {
    if (keep[index]) {
      if (skipped > 0) rows.push({ kind: 'skip', count: skipped, from: index - skipped });
      skipped = 0;
      rows.push(line);
    } else skipped++;
  });
  if (skipped > 0) rows.push({ kind: 'skip', count: skipped, from: lines.length - skipped });
  return rows;
}

/** How many lines were added and removed. */
export function diffCounts(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === 'add') added++;
    else if (line.kind === 'del') removed++;
  }
  return { added, removed };
}
