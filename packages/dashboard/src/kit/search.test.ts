import { describe, expect, it } from 'vitest';
import { matchesTerms, searchTerms, searchText } from './search';

describe('search', () => {
  it('finds rows that hold every typed word, ignoring case and accents', () => {
    const row = searchText(['Café de Paris', 'https://example.fr/menu', null, 42]);
    expect(matchesTerms(row, searchTerms('cafe PARIS'))).toBe(true);
    expect(matchesTerms(row, searchTerms('  menu 42 '))).toBe(true);
    expect(matchesTerms(row, searchTerms('cafe london'))).toBe(false);
    expect(matchesTerms(row, searchTerms('   '))).toBe(true);
  });
});
