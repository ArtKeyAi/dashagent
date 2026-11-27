/**
 * Client-side search over loaded rows (RecordTable's `search`, Documents): every typed word must appear somewhere in
 * the row, ignoring case and accents, so "cafe paris" finds "Café de Paris". Pure functions.
 */

/** Lower case without accents. */
export function searchKey(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

/** The words of a query, folded. No words: everything matches. */
export function searchTerms(query: string): string[] {
  return searchKey(query).split(/\s+/).filter(Boolean);
}

/** One row's searchable text, folded once so each key press only compares. Empty values are left out. */
export function searchText(values: ReadonlyArray<unknown>): string {
  return values
    .filter((value) => value !== null && value !== undefined && value !== '')
    .map((value) => searchKey(String(value)))
    .join('\n');
}

export function matchesTerms(text: string, terms: readonly string[]): boolean {
  return terms.every((term) => text.includes(term));
}
