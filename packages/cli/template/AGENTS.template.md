# __SUITE_NAME__: building a Dashagent AI Suite

This project builds an AI Suite for Dashagent, the desktop app that runs suites on the user's own agents. These
instructions are for you, the coding agent. The suite itself is `suite/`: that folder is what's validated, packed and
imported, and `suite/AGENTS.md` is its SOP (the instructions the suite's orchestrator follows at run time), not
instructions for you.

```
AGENTS.md, CLAUDE.md   for you (this file)
README.md              for people
package.json           the dashagent CLI, and the npm scripts validate, dev and pack
.claude/, .agents/     the dashagent-suite skill
suite/                 the AI Suite: suite.yaml, AGENTS.md (the SOP), scripts/, data/, dashboard/
.dashagent-dev/        the dev log, the app's log and scratch files (git-ignored; never edit)
```

## Start here

1. If `node_modules/` is missing, run `npm install` (it installs the `dashagent` CLI this project uses).
2. Read `suite/suite.yaml` and `suite/AGENTS.md`: what the suite keeps, what it can do, and how its runs work.
3. Before you change `suite.yaml`, read the keys you touch in `npx dashagent docs reference`. Before you change the
   dashboard, read `npx dashagent docs authoring` (the SDK, the kit, the page pattern and the style rules): a
   dashboard is the field's own product, not a generic admin page.
4. Run `npx dashagent validate --json` once, so you start from green.

## The loop

Every command is non-interactive, takes `--json` (one JSON object on stdout) and ends with a stable exit code: 0 ok,
1 problems found, 2 wrong usage, 3 environment, 4 waiting for a person.

1. **Edit** `suite/`: `suite.yaml`, the scripts, the dashboard.
2. **Check:** `npx dashagent validate --json`. Each problem has `file`, `line`, `message` and `fix`: apply the fix,
   then run it again until `counts.errors` is 0. `--no-dashboard` skips the slower dashboard checks while you work on
   `suite.yaml`.
3. **Run it:** `npx dashagent dev --json` serves the dashboard on a local page with live reload, on the suite's sample
   data. It prints one line with the URL, then keeps running: start it in the background.
4. **Read the log:** `npx dashagent log --errors --json` (everything: `npx dashagent log --json`). Every SDK call,
   request, action, gate, error and console line of the page is there. Fix what it shows.
5. **Look:** `npx dashagent screenshot --json` writes a PNG of a page (`--page <id>`, `--data worst` for long and odd
   values). Open the file and look at it.
6. **Fix** and go back to 1. One action without a page: `npx dashagent run <action> --json`.

When the person tries it in the app (`npx dashagent open`), read what they see with `npx dashagent log --app --json`.

## Rules

- **Dashboard imports:** only `react`, `@dashagent/dashboard` and relative files under `suite/dashboard/`. No npm
  packages and no Node APIs: the app's build refuses them.
- **Never edit the generated section** of `suite/AGENTS.md` (between `<!-- dashagent:generated -->` and
  `<!-- /dashagent:generated -->`): the app rewrites it from `suite.yaml`.
- **Keys never go in code or files.** Declare each one under `keys:` in `suite.yaml`; scripts read it from the
  environment, and the dashboard names it in `netFetch`'s `keyHeaders`, with its host under `domains:`. In `dev`
  keys are placeholders unless the person writes `.dashagent-dev/keys.env` themselves. Don't read or write that file.
- **Gates:** anything that spends money, publishes, sends or deletes gets a gate (`gate: { kind: money | publish |
  send | delete, label }`), and its keys are listed on that action alone. A quick action can't be gated.
- **Never approve a gate yourself.** A gated action waits for a person's click on the dev page or in the app. No
  command approves it; don't try to get around that.
- **Never run `npx dashagent publish --yes`.** It opens a pull request on the author's GitHub account: the author runs
  it. You may run `publish` without `--yes` to see what it would do.
- **Data is synthetic.** Sample rows in `suite/data/` are made up; never put real people's data in the project.
- **Don't edit** `node_modules/`, `.dashagent-dev/` or the skill's `references/` (copies of the CLI's docs).

## The safety model

The app enforces what `suite.yaml` declares; the person confirms it when they import the suite:

- **Gates** stop an action (or a subagent) until the person approves it, every time.
- **Keys** live in the person's keychain. A key reaches only what it's declared for, and a reserved key (on a gated
  action) only that action, after its gate.
- **Domains:** the dashboard's `netFetch` sends a key only to the hosts under `domains:`.
- **Changes that touch safety wait for a click:** in the app's developer mode, a save that adds a gate, a key, a
  domain or an MCP server, or changes an action's script, waits in the app's review. Dashboard, data, SOP and workflow
  edits apply at once.

## Done

The suite is done when:

- `npx dashagent validate --json` reports no errors, and every warning is understood;
- `dev` shows every page without errors in `npx dashagent log --errors --json`, on `demo`, `empty` and `worst` data;
- a screenshot of each page looks right;
- each action runs (`npx dashagent run <action>` for an ungated one), and each gated one waits for a click;
- `README.md` says what the suite does.

## Docs

- `npx dashagent docs`: everything in one file. One topic: `npx dashagent docs reference` (suite.yaml), `authoring`
  (the dashboard SDK and kit), `guide` (your first suite), `cli` (the commands), `dev-log` (the log's entries),
  `examples` (worked examples).
- The skill in `.claude/skills/dashagent-suite/` has the same docs in its `references/`.
