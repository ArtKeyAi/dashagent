import { describe, expect, it } from 'vitest';
import { inferRole } from './roles';

describe('inferRole', () => {
  it.each([
    [{ name: 'dashboard-builder' }, 'code'],
    [{ name: 'ui', description: 'Writes React components in TSX' }, 'code'],
    [{ name: 'seoWriter', description: 'Drafts blog posts' }, 'writing'],
    [{ name: 'review-contract' }, 'writing'],
    [{ description: 'Analyse the market and assess risks' }, 'writing'],
    [{ name: 'keyword-scorer' }, 'extraction'],
    [{ description: 'Classify each ticket and tag it' }, 'extraction'],
    [{ instruction: 'Find the duplicates in a list of URLs' }, 'extraction'],
    [{ name: 'weekly-digest' }, 'summary'],
    [{ instruction: 'tl;dr of the thread' }, 'summary'],
    // The name decides before the description; within one text, the most hits; ties go to code, then writing.
    [{ name: 'contract-triage', description: 'Review the contract and extract clauses' }, 'writing'],
    [{ description: 'Extract, tag and score keywords, then review' }, 'extraction'],
    [{ name: 'dashboard-editor' }, 'code'],
    // Words inside words don't count: "gemini", "ultimate", "attach".
    [{ name: 'gemini-coordinator', description: 'Ultimate planner; attaches files' }, 'general'],
    [{}, 'general'],
  ])('%j is %s', (work, role) => {
    expect(inferRole(work)).toBe(role);
  });
});
