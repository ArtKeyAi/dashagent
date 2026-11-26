import { describe, expect, it } from 'vitest';
import { appFileSections } from '../run/app-files';
import { cleanRules, parseRules, printRules, ruleProblems, rulesWords, wordCount } from './rules';

/** What Create writes (`dashboards/edits/index.ts`, `RULES_TEXT`). */
const CREATED = '# Rules\n\nRules learned from your feedback land here, one per line. Every step follows them.\n';

describe('rules.md', () => {
  it("parses bullets as rules and other lines as notes, dropping the heading and Create's intro", () => {
    const text = `﻿${CREATED}\n- Never use the word "delve".\r\n*   Keep posts under 800 words.\n-\n## Tone\nWrite for busy founders.  \n`;
    expect(parseRules(text)).toEqual({
      rules: ['Never use the word "delve".', 'Keep posts under 800 words.'],
      notes: ['## Tone', 'Write for busy founders.'],
    });
    expect(parseRules(CREATED)).toEqual({ rules: [], notes: [] });
  });

  it("prints the heading, the intro, the rules, then the notes; an empty list is Create's file", () => {
    expect(printRules({ rules: [], notes: [] })).toBe(CREATED);
    const printed = printRules({ rules: ['One.', 'Two.'], notes: ['A note.'] });
    expect(printed).toBe(`${CREATED}\n- One.\n- Two.\n\nA note.\n`);
    expect(parseRules(printed)).toEqual({ rules: ['One.', 'Two.'], notes: ['A note.'] });
  });

  it('counts words', () => {
    expect(wordCount('  one two\n\tthree  ')).toBe(3);
    expect(wordCount('')).toBe(0);
    expect(rulesWords(['Keep it short.', 'No emoji.'])).toBe(5);
  });

  it('cleans and checks what an agent hands in', () => {
    expect(cleanRules(['- Keep it short.', 'keep it  SHORT.', '  ', 'No emoji.'])).toEqual(['Keep it short.', 'No emoji.']);
    expect(ruleProblems(['Fine.', 'Two\nlines', 'x'.repeat(301)])).toHaveLength(2);
  });

  it("gives prompts the rules and notes, never Create's placeholder", () => {
    expect(appFileSections({ rules: CREATED.trim(), preferences: null }, [])).toEqual([]);
    const [section] = appFileSections({ rules: `${CREATED}\n- No emoji.\n\nA note.`, preferences: null }, []);
    expect(section).toBe("## Learned rules (rules.md)\n\nFollow these rules, learned from the user's feedback.\n\n- No emoji.\n\nA note.");
  });
});
