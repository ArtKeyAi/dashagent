import type { PipelineChange } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { ruleNotice, runtimeFixRequest, undoQuestion } from './describe';

describe('ruleNotice', () => {
  it('leads with the label the summary already has, so it isn’t said twice', () => {
    expect(ruleNotice('New rule', 'New rule: Keep pitches to 50 words or fewer.')).toEqual({ lead: 'New rule', text: 'Keep pitches to 50 words or fewer.' });
    expect(ruleNotice('Rules tidied', 'Tidied the rules: 2339 → 59 words, 193 → 12 rules.')).toEqual({ lead: 'Tidied the rules', text: '2339 → 59 words, 193 → 12 rules.' });
    expect(ruleNotice('Rule updated', 'Keep subject lines short.')).toEqual({ lead: 'Rule updated', text: 'Keep subject lines short.' });
  });
});

describe('undoQuestion', () => {
  const change = (kind: PipelineChange['kind'], paths: string[]) => ({ kind, files: paths.map((path) => ({ path, change: 'modified' })) }) as unknown as PipelineChange;
  it('says one file as one, and a learned rule as just that rule', () => {
    expect(undoQuestion(change('edit', ['pipeline.yaml'])).body).toMatch(/^1 file goes back to how it was before it\. If something else changed it since/);
    expect(undoQuestion(change('edit', ['a.md', 'b.md'])).body).toMatch(/^2 files go back to how they were before it\. If something else changed them since/);
    expect(undoQuestion(change('rule', ['rules.md']))).toEqual({ title: 'Undo this rule?', body: expect.stringMatching(/^The rule comes out of rules\.md/) });
  });
});

describe('runtimeFixRequest', () => {
  it('keeps the message and the dashboard’s own frames, without the runtime’s or the token', () => {
    const app = 'dashboard://a5bf29/_app/app.js?b=1519';
    const runtime = 'dashboard://a5bf29/_app/runtime.js';
    const request = runtimeFixRequest({
      message: 'Render test: the Boom component threw',
      stack: `Error: Render test\n    at Boom (${app}:61:11)\n    at ts (${runtime}:103:49244)`,
      componentStack: `at Boom (${app}:61:11)\n    at section (<anonymous>)\n    at pO (${runtime}:104:75465)\n    at ErrorsPage (${app}:64:59)`,
    });
    expect(request).toBe(
      [
        'The dashboard hit an error while it ran. Find the cause in dashboard/ and fix it:\nRender test: the Boom component threw',
        'In these components, innermost first:\nat Boom (app.js:61:11)\nat ErrorsPage (app.js:64:59)',
        "Called from (the compiled bundle, so line numbers don't match the source):\nat Boom (app.js:61:11)",
      ].join('\n\n'),
    );
  });
});
