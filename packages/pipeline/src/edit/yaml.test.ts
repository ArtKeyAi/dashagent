import { describe, expect, it } from 'vitest';
import { setTopLevelBlock } from './yaml';

const text = [
  '# A pipeline, written by hand.',
  'name: Notes   # the title',
  'steps: [ { agent: ideas }, { agent: draft, outputs: [notes/draft.md] } ]',
  'workflows:',
  '  check:',
  '    steps:',
  '      - script: scripts/check.mjs',
  '# About the inputs.',
  'inputs:',
  '  topic: { type: text, default: Green tea }',
  '',
].join('\n');

describe('setTopLevelBlock', () => {
  it('replaces a block in the middle, keeping every byte before and after it, a comment above the next key included', () => {
    const replaced = setTopLevelBlock(text, 'workflows', { track: { steps: [{ script: 'scripts/rank.mjs' }] } });
    const before = text.slice(0, text.indexOf('workflows:'));
    const after = text.slice(text.indexOf('# About the inputs.'));
    expect(replaced).toBe(`${before}workflows:\n  track:\n    steps:\n      - script: scripts/rank.mjs\n${after}`);
  });

  it('appends a missing key at the end', () => {
    expect(setTopLevelBlock(text, 'outcomes', { replied: { type: 'toggle' } })).toBe(`${text}outcomes:\n  replied:\n    type: toggle\n`);
    expect(setTopLevelBlock('name: X', 'runner', 'steps')).toBe('name: X\nrunner: steps\n');
  });

  it('removes a block when the value is undefined, and leaves a text without it as it is', () => {
    const removed = setTopLevelBlock(text, 'workflows', undefined);
    expect(removed).toBe(text.replace('workflows:\n  check:\n    steps:\n      - script: scripts/check.mjs\n', ''));
    expect(setTopLevelBlock(removed, 'workflows', undefined)).toBe(removed);
  });

  it('keeps CRLF line endings', () => {
    const crlf = text.replace(/\n/g, '\r\n');
    const replaced = setTopLevelBlock(crlf, 'steps', [{ agent: 'ideas', enabled: false }]);
    expect(replaced).toBe(crlf.replace(/steps: \[.*\]\r\n/, 'steps:\r\n  - agent: ideas\r\n    enabled: false\r\n'));
    expect(replaced.replace(/\r\n/g, '')).not.toContain('\n');
  });
});
