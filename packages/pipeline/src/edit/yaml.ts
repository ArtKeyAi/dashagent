import { Document, isMap, isScalar, parseDocument, type Scalar } from 'yaml';

/**
 * A YAML text with one top-level key's block replaced by `value`, appended when the key is missing, or removed when
 * `value` is undefined. Only that block is written: the document locates it, and every other byte stays as the author
 * wrote it (comments, key order, flow lists, long lines and line endings), which re-printing the whole document
 * wouldn't keep. A text with errors, or one that isn't a map, is printed again as a whole instead.
 */
export function setTopLevelBlock(text: string, key: string, value: unknown | undefined): string {
  const doc = parseDocument(text);
  const root = doc.contents;
  const crlf = text.includes('\r\n');
  const block = value === undefined ? '' : new Document({ [key]: value }).toString();
  const written = crlf ? block.replace(/\n/g, '\r\n') : block;
  if (doc.errors.length > 0 || (root !== null && !isMap(root))) {
    if (value === undefined) doc.delete(key);
    else doc.set(key, value);
    return doc.toString();
  }
  const pair = root?.items.find((item) => isScalar(item.key) && item.key.value === key);
  if (!pair) {
    if (!written) return text;
    const gap = text.length === 0 || text.endsWith('\n') ? '' : crlf ? '\r\n' : '\n';
    return `${text}${gap}${written}`;
  }
  const keyNode = pair.key as Scalar;
  const valueNode = pair.value as { range?: [number, number, number] } | null;
  // From the start of the key's line to the end of the value's last line (its line break included).
  const start = text.lastIndexOf('\n', keyNode.range![0] - 1) + 1;
  const valueEnd = valueNode?.range?.[1] ?? keyNode.range![1];
  const lineEnd = text.indexOf('\n', Math.max(valueEnd - 1, start));
  const end = lineEnd === -1 ? text.length : lineEnd + 1;
  return text.slice(0, start) + written + text.slice(end);
}
