import type { DocumentInfo } from '@dashagent/types';

/**
 * M6d layer 1: any document read with its fields. YAML frontmatter is split from the body, and a sibling `meta.json`
 * (or `<name>.meta.json`) is merged over it (`meta.json` wins). Filled by task 1.
 */
export async function readDocument(folder: string, path: string, maxBytes?: number): Promise<DocumentInfo> {
  void folder;
  void path;
  void maxBytes;
  throw new Error('not implemented (M6d task 1)');
}
