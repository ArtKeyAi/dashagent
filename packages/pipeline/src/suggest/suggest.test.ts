import { describe, expect, it } from 'vitest';
import { emptySuggestState, fireable, recordKeys, setStatus } from './dedupe';
import { feedbackSignals, type RuleMerge } from './feedback';
import { manualSignals, MANUAL_WINDOW_MS, type ManualRun } from './manual';
import { outcomeSignals } from './outcome';
import { shapeOf, shapeSignals, type ShapeInput } from './shape';
import { stripSuggested } from './strip';

/** The suggestion signals (M6b decision 4) and their dedupe, on small fixtures. */

const field = (id: string) => ({ id });
const step = (id: string, outputs: string[] = []) => ({ id, outputs });

function pipeline(change: (input: ShapeInput) => void = () => {}): ShapeInput {
  const input: ShapeInput = {
    steps: [],
    workflows: [
      { id: 'write-post', title: 'Write a post', kind: 'steps', outputs: [], steps: [step('writer', ['posts/{{inputs.slug}}.md']), step('editor'), step('publish')] },
      { id: 'grow', title: 'Grow traffic', kind: 'free', outputs: [], steps: [] },
    ],
    declares: {
      collections: [{ name: 'posts', title: 'Posts', fields: [field('slug'), field('title')] }],
      outcomes: [field('replied')],
    },
  };
  change(input);
  return input;
}

const SOURCE = `import { RecordTable, RunButton } from '@dashagent/dashboard';
export default function App() {
  return <><RecordTable collection="posts" /><RunButton workflow="write-post" /><p>replied</p></>;
}`;

describe('the shape signal', () => {
  it('fires for a new collection no page names, and not for one the dashboard already shows', () => {
    const before = shapeOf(pipeline());
    const after = shapeOf(
      pipeline((input) => {
        input.declares.collections!.push({ name: 'keywords', title: 'Keywords', fields: [field('keyword'), field('volume')] });
        input.declares.collections!.push({ name: 'rankings', title: 'Rankings', fields: [field('keyword')] });
      }),
    );
    const signals = shapeSignals(before, after, `${SOURCE}\nconst page = 'rankings';`);
    expect(signals.map((item) => item.signal.key)).toEqual(['shape:collection:keywords']);
    expect(signals[0]!.signal.evidence).toEqual(['Fields: keyword, volume']);
    // The same collection with another field set is another fingerprint.
    const more = shapeOf(pipeline((input) => input.declares.collections!.push({ name: 'keywords', title: 'Keywords', fields: [field('keyword')] })));
    expect(shapeSignals(before, more, SOURCE)[0]!.fingerprint).not.toBe(signals[0]!.fingerprint);
  });

  it('fires for a split step in a workflow the dashboard shows, and not in one it does not', () => {
    const before = shapeOf(pipeline());
    const after = shapeOf(
      pipeline((input) => {
        input.workflows![0]!.steps = [step('outline'), step('draft'), step('editor'), step('publish')];
      }),
    );
    const signals = shapeSignals(before, after, SOURCE);
    expect(signals).toHaveLength(1);
    expect(signals[0]!.signal.key).toMatch(/^shape:steps:write-post:[0-9a-f]{12}$/);
    expect(signals[0]!.signal.evidence).toEqual(['Before: writer → editor → publish', 'Now: outline → draft → editor → publish']);
    expect(shapeSignals(before, after, 'export default function App() { return null; }')).toEqual([]);
    // A new order alone isn't a change of steps.
    const reordered = shapeOf(pipeline((input) => input.workflows![0]!.steps.reverse()));
    expect(shapeSignals(before, reordered, SOURCE)).toEqual([]);
  });

  it('fires for new workflows, fields, output kinds and outcomes the source does not name', () => {
    const before = shapeOf(pipeline());
    const after = shapeOf(
      pipeline((input) => {
        input.workflows!.push({ id: 'check-views', title: 'Check views', kind: 'steps', outputs: [], steps: [step('chart', ['charts/views.png'])] });
        input.declares.collections![0]!.fields.push(field('views'));
        input.declares.outcomes!.push(field('signed'));
      }),
    );
    expect(shapeSignals(before, after, SOURCE).map((item) => item.signal.key)).toEqual([
      'shape:field:posts.views',
      'shape:workflow:check-views',
      'shape:output:image',
      'shape:outcome:signed',
    ]);
    expect(shapeSignals(before, after, `${SOURCE} views check-views signed <img src="a.png" />`)).toEqual([]);
  });
});

describe('the repeated feedback signal', () => {
  const merge = (rule: string, merged: string[], at: number): RuleMerge => ({ rule, merged, at });

  it('fires the third time a point is made (the second merge into the same rule), even as the rule is reworded', () => {
    const once = [merge('Write dates as YYYY-MM-DD.', ['Use ISO dates.'], 1)];
    expect(feedbackSignals(once)).toEqual([]);
    const twice = [...once, merge('Always write dates as YYYY-MM-DD.', ['Write dates as YYYY-MM-DD.'], 2)];
    const signals = feedbackSignals(twice);
    expect(signals).toHaveLength(1);
    expect(signals[0]!.signal.key).toBe('feedback:use iso dates.');
    expect(signals[0]!.signal.summary).toContain('3 times');
    // A fourth time keeps the key, so dedupe keeps it quiet.
    const thrice = [...twice, merge('Write every date as YYYY-MM-DD.', ['Always write dates as YYYY-MM-DD.'], 3)];
    expect(feedbackSignals(thrice).map((item) => item.signal.key)).toEqual(['feedback:use iso dates.']);
    // Merges into different rules don't add up.
    expect(feedbackSignals([...once, merge('Keep posts short.', ['Be brief.'], 2)])).toEqual([]);
  });
});

describe('the recurring manual work signal', () => {
  const now = Date.UTC(2026, 10, 27);
  const day = 24 * 60 * 60_000;
  let next = 0;
  const run = (fields: Partial<ManualRun>): ManualRun => ({
    id: `r${++next}`,
    kind: 'task',
    startedBy: 'host',
    fromDashboard: false,
    scheduled: false,
    startedAt: now - day,
    workflow: null,
    task: null,
    script: null,
    ...fields,
  });
  const task = (instruction: string, fields: Partial<ManualRun> = {}) => run({ task: { title: 'Task', instruction }, ...fields });

  it('fires for three similar tasks in 14 days, and not for two', () => {
    const tasks = [task('Write a short post about green tea'), task('Write a short post about black tea'), task('Write a short post about white tea')];
    const signals = manualSignals({ runs: tasks, messages: [], now });
    expect(signals.map((item) => item.signal.key)).toEqual([expect.stringMatching(/^manual:task:[0-9a-f]{12}$/)]);
    expect(signals[0]!.signal.evidence).toHaveLength(3);
    expect(manualSignals({ runs: tasks.slice(0, 2), messages: [], now })).toEqual([]);
    // Fifteen days ago is out of the window, and an unrelated task isn't the same work.
    const old = task('Write a short post about oolong tea', { startedAt: now - MANUAL_WINDOW_MS - day });
    expect(manualSignals({ runs: [...tasks.slice(0, 2), old, task('Check the backlinks of example.org')], messages: [], now })).toEqual([]);
  });

  it('never counts scheduled runs, dashboard-started runs or dashboard-started chat turns', () => {
    const script = (fields: Partial<ManualRun>) => run({ kind: 'script', script: 'scripts/rank-check.mjs', ...fields });
    const scheduled = [1, 2, 3].map(() => script({ startedBy: 'schedule', scheduled: true }));
    expect(manualSignals({ runs: scheduled, messages: [], now })).toEqual([]);
    const fromDashboard = [script({ startedBy: 'dashboard' }), script({ startedBy: 'chat', fromDashboard: true }), script({ startedBy: 'dashboard' })];
    expect(manualSignals({ runs: fromDashboard, messages: [], now })).toEqual([]);
    const messages = [1, 2, 3].map((index) => ({ text: `[From the dashboard] Check the rankings for keyword ${index}`, at: now - index * day }));
    expect(manualSignals({ runs: [], messages, now })).toEqual([]);
    // Three by hand do count: from the app, the chat, and the app again.
    const byHand = [script({}), script({ startedBy: 'chat' }), script({})];
    expect(manualSignals({ runs: byHand, messages: [], now }).map((item) => item.signal.key)).toEqual([expect.stringMatching(/^manual:script:/)]);
  });

  it('counts a workflow started from the app or the chat, and similar chat messages', () => {
    const workflow = (startedBy: ManualRun['startedBy']) => run({ kind: 'pipeline', workflow: 'track-rankings', startedBy });
    const messages = ['Show me this week\'s rankings for green tea', 'Show me the rankings for green tea this week', 'Rankings for green tea this week, please show me'].map(
      (text, index) => ({ text, at: now - index * day }),
    );
    const keys = manualSignals({ runs: [workflow('host'), workflow('chat'), workflow('host')], messages, now }).map((item) => item.signal.key);
    expect(keys).toEqual([expect.stringMatching(/^manual:workflow:/), expect.stringMatching(/^manual:chat:/)]);
  });
});

describe('the outcome signal', () => {
  it('fires for a field with five values that no page names', () => {
    const fields = [
      { id: 'views', title: 'Views', collection: 'posts', values: 5 },
      { id: 'rank', title: 'Rank', collection: 'rankings', values: 4 },
      { id: 'replied', title: 'Got a reply', collection: null, values: 9 },
    ];
    expect(outcomeSignals(fields, SOURCE).map((item) => item.signal.key)).toEqual(['outcome:posts.views']);
  });
});

describe('dedupe', () => {
  const at = 1;
  const signals = () => shapeSignals(shapeOf(pipeline()), shapeOf(pipeline((input) => input.declares.collections!.push({ name: 'keywords', title: 'Keywords', fields: [field('keyword')] }))), SOURCE);

  it('never fires a suggested, discarded or none-judged key again until its fingerprint changes', () => {
    const found = signals();
    expect(fireable(found, {})).toHaveLength(1);
    for (const status of ['suggested', 'accepted', 'discarded', 'none'] as const) {
      expect(fireable(found, recordKeys({}, found, status, at))).toEqual([]);
    }
    const discarded = setStatus(recordKeys({}, found, 'suggested', at), [found[0]!.signal.key], 'discarded', at);
    expect(fireable(found, discarded)).toEqual([]);
    const changed = shapeSignals(
      shapeOf(pipeline()),
      shapeOf(pipeline((input) => input.declares.collections!.push({ name: 'keywords', title: 'Keywords', fields: [field('keyword'), field('volume')] }))),
      SOURCE,
    );
    expect(fireable(changed, discarded).map((item) => item.signal.key)).toEqual(['shape:collection:keywords']);
  });

  it("fires an outdated suggestion's keys once more, then stays quiet", () => {
    const found = signals();
    const key = found[0]!.signal.key;
    let keys = setStatus(recordKeys(emptySuggestState().keys, found, 'suggested', at), [key], 'outdated', at);
    expect(fireable(found, keys)).toHaveLength(1);
    keys = recordKeys(keys, found, 'suggested', at);
    expect(fireable(found, keys)).toEqual([]);
    keys = setStatus(keys, [key], 'outdated', at);
    expect(fireable(found, keys)).toEqual([]);
  });

  it('keeps a recurring task under its first key when a later group starts elsewhere', () => {
    const now = Date.UTC(2026, 10, 27);
    const task = (instruction: string, startedAt: number): ManualRun => ({
      id: instruction,
      kind: 'task',
      startedBy: 'host',
      fromDashboard: false,
      scheduled: false,
      startedAt,
      workflow: null,
      task: { title: 'Task', instruction },
      script: null,
    });
    const first = manualSignals({ runs: ['green', 'black', 'white'].map((tea, index) => task(`Write a short post about ${tea} tea`, now - (5 - index) * 1000)), messages: [], now });
    const keys = recordKeys({}, first, 'discarded', at);
    const later = manualSignals({ runs: ['red', 'black', 'white', 'green'].map((tea, index) => task(`Write a short post about ${tea} tea today`, now - (4 - index) * 1000)), messages: [], now });
    expect(later[0]!.signal.key).not.toBe(first[0]!.signal.key);
    expect(fireable(later, keys)).toEqual([]);
  });
});

describe("Accept's strip", () => {
  it('removes the wrapper lines and the import nothing else uses', () => {
    const draft = [
      "import { Pages, Suggested } from '@dashagent/dashboard';",
      '',
      'export default function App() {',
      '  return (',
      '    <Pages>',
      '      <Suggested note="Keywords">',
      '        <Keywords />',
      '      </Suggested>',
      '    </Pages>',
      '  );',
      '}',
    ].join('\n');
    const { text, removed } = stripSuggested(draft);
    expect(removed).toBe(2);
    expect(text).toBe(["import { Pages } from '@dashagent/dashboard';", '', 'export default function App() {', '  return (', '    <Pages>', '        <Keywords />', '    </Pages>', '  );', '}'].join('\n'));
    expect(stripSuggested("import { Suggested } from '@dashagent/dashboard';\nconst a = (\n  <Suggested>\n    <b />\n  </Suggested>\n);\n").text).toBe('const a = (\n    <b />\n);\n');
  });

  it('keeps the import while an inline wrapper still uses it, and leaves files without wrappers alone', () => {
    const inline = "import { Suggested } from '@dashagent/dashboard';\nconst a = <Suggested><b /></Suggested>;\nconst c = (\n  <Suggested>\n    <d />\n  </Suggested>\n);\n";
    expect(stripSuggested(inline).text).toBe("import { Suggested } from '@dashagent/dashboard';\nconst a = <Suggested><b /></Suggested>;\nconst c = (\n    <d />\n);\n");
    expect(stripSuggested('const a = 1;\n')).toEqual({ text: 'const a = 1;\n', removed: 0 });
  });
});
