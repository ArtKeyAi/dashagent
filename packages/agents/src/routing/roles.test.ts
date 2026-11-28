import { describe, expect, it } from 'vitest';
import { guessReason, guessRole, inferRole } from './roles';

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
    // M6b: setup and bookkeeping is quick extraction work. A blog's `setup` step was read as writing ("writes request.json") and ran on Opus.
    [{ name: 'setup', description: 'Makes the slug and post folder and writes request.json.' }, 'extraction'],
    [{ name: 'prepare', description: 'Writes request.json and adds the row to the posts collection' }, 'extraction'],
    [{ description: 'Scaffold the post folder, then update the row status to researching' }, 'extraction'],
    // Writing a document is still writing; writing a data file isn't.
    [{ name: 'writer', description: 'Writes the post into posts/<slug>.md' }, 'writing'],
    [{ description: 'Drafts a short post for a topic into posts/<slug>.md' }, 'writing'],
  ])('%j is %s', (work, role) => {
    expect(inferRole(work)).toBe(role);
  });
});

describe('guessReason', () => {
  it('says why a role was inferred, in plain words', () => {
    expect(guessReason(guessRole({ name: 'setup', description: 'Makes the slug and post folder and writes request.json.' }))).toBe(
      'setup and bookkeeping, from its name "setup"',
    );
    expect(guessReason(guessRole({ name: 'blog', description: 'Drafts blog posts' }))).toBe('writing, from "drafts" in its description');
    expect(guessReason(guessRole({ name: 'helper' }))).toBe('general work: nothing in its name or description says otherwise');
  });
});
