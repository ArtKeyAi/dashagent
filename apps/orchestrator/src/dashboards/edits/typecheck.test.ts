import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { templateFiles } from '@dashagent/dashboard/assets';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findTypeChecker, parseTscOutput, typeCheckDashboard } from './typecheck';

/** M5's strong-tier mistake (`m5b/check.md`): `useFile()`'s shape, in render and in a click handler. */
const NOTES_PAGE = `import { Button, Page, useFile } from '@dashagent/dashboard';

export function NotesPage() {
  const file = useFile('notes.md');
  const words = file.data.text.split(' ').length;
  return (
    <Page title="Notes">
      <p>{words} words</p>
      <Button onClick={() => window.alert(file.error.message)}>Show the error</Button>
    </Page>
  );
}
`;

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-types-'));
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function stage(files: Record<string, string>): string {
  const folder = join(base, 'pipeline');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, 'dashboard', path)), { recursive: true });
    writeFileSync(join(folder, 'dashboard', path), text);
  }
  return folder;
}

it('reads tsc diagnostics as problems under dashboard/, continuing indented lines', () => {
  const folder = join(base, 'pipeline');
  const output = [
    "dashboard/pages/Notes.tsx(5,27): error TS2339: Property 'text' does not exist on type 'string'.",
    "dashboard/App.tsx(3,1): error TS2322: Type '{ tone: \"purple\"; }' is not assignable to type 'Props'.",
    "  Types of property 'tone' are incompatible.",
    "../elsewhere/x.d.ts(1,1): error TS1005: ';' expected.",
    "error TS5102: Option 'baseUrl' has been removed.",
  ].join('\r\n');
  const { problems, other } = parseTscOutput(output, folder);
  expect(problems).toEqual([
    { file: 'dashboard/pages/Notes.tsx', line: 5, message: "Property 'text' does not exist on type 'string'. (TS2339, column 27)" },
    {
      file: 'dashboard/App.tsx',
      line: 3,
      message: "Type '{ tone: \"purple\"; }' is not assignable to type 'Props'. (TS2322, column 1) Types of property 'tone' are incompatible.",
    },
  ]);
  expect(other).toHaveLength(2);
});

it('reports itself unavailable without a checker, and blocks nothing', async () => {
  expect(await typeCheckDashboard(stage({ 'App.tsx': 'export default 1 + "x";\n' }), join(base, 'check'), { checker: null })).toEqual({
    problems: [],
    unavailable: expect.stringContaining("isn't installed"),
  });
  expect(findTypeChecker({ DASHAGENT_CHECK_TYPES: join(base, 'nowhere') })).toBeNull();
});

const checker = findTypeChecker();
describe.skipIf(!checker)('the native type check (skipped: run packages/dashboard/scripts/check-types.mjs to build the checker)', () => {
  it('passes the template', async () => {
    const result = await typeCheckDashboard(stage(templateFiles), join(base, 'check'));
    expect(result).toEqual({ problems: [], unavailable: null });
  }, 30_000);

  it("fails M5's useFile bug with its file and line, in render and in a click handler", async () => {
    const folder = stage({ ...templateFiles, 'pages/Notes.tsx': NOTES_PAGE });
    const { problems, unavailable } = await typeCheckDashboard(folder, join(base, 'check'));
    expect(unavailable).toBeNull();
    const lines = problems.map((problem) => `${problem.file}:${problem.line}: ${problem.message}`);
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^dashboard\/pages\/Notes\.tsx:5: 'file\.data' is possibly 'undefined'\. \(TS18048/),
        expect.stringMatching(/^dashboard\/pages\/Notes\.tsx:5: Property 'text' does not exist on type 'string'\. \(TS2339/),
        expect.stringMatching(/^dashboard\/pages\/Notes\.tsx:9: 'file\.error' is possibly 'null'\. \(TS18047/),
        expect.stringMatching(/^dashboard\/pages\/Notes\.tsx:9: Property 'message' does not exist on type 'string'\. \(TS2339/),
      ]),
    );
    // The tsconfig stays outside the pipeline, so it's never copied back.
    expect(existsSync(join(folder, 'tsconfig.json')) || existsSync(join(folder, 'dashboard', 'tsconfig.json'))).toBe(false);
  }, 30_000);
});
