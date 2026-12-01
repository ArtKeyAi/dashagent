# Your first AI Suite

An AI Suite is a folder Dashagent imports and runs: a `suite.yaml` (what it keeps and what it can do), an `AGENTS.md`
(the SOP its orchestrator agent follows), scripts for its actions, and a React dashboard that is the suite's own app.
This guide goes from nothing to a suite running in the app, with the `dashagent` CLI. Every step works the same when a
coding agent (Claude Code, Codex, OpenCode, Antigravity) does it for you: tell it what you want, and the project's
`AGENTS.md` teaches it the rest.

## What you need

- **Node.js 22.12 or newer.**
- **Dashagent**, for the last steps (trying the suite in the app). Everything before works without it.
- **Edge or Chrome**, for `dashagent screenshot` (Edge comes with Windows).

## 1. Make the project

```sh
npx dashagent new leads-desk
cd leads-desk
```

`new` writes the project and runs `npm install`, which puts the CLI in the project:

```
leads-desk/
  AGENTS.md, CLAUDE.md     instructions for a coding agent
  README.md                for people
  package.json             the dashagent CLI
  tsconfig.json, .vscode/  types and suite.yaml completion in your editor
  .claude/, .agents/       the dashagent-suite skill, for every coding agent
  suite/                   the AI Suite: what's validated, packed and imported
    suite.yaml             a leads collection, two actions, one workflow
    AGENTS.md              the suite's SOP (for its orchestrator, not for you or your coding agent)
    scripts/               the actions' scripts
    data/leads/            sample leads (made up)
    dashboard/             App.tsx and pages/Home.tsx
```

Everything above `suite/` is for building the suite; only `suite/` goes into the app. `--example seo` (or `sales`,
`blog`, `sample`) starts from a worked example instead.

## 2. Look at it

```sh
npx dashagent dev
```

Open the address it prints. The dashboard is the starter's sales pipeline, on the sample leads, in the app's own frame
runtime, compiled exactly as the app compiles it. In the bar above it:

- **Data** switches between `demo` (the suite's own sample data), `empty` (no rows) and `worst` (long names, huge
  numbers, right-to-left text): every page must hold up in all three.
- **Score leads** runs a quick script action and shows its result.
- **Send follow-up** (on a qualified lead) is gated: it waits in an approval sheet until you click Approve.
- **Qualify new leads** starts a workflow. In `dev` no agent runs: the run is simulated, so you can see how the page
  shows it.

`dev` works on a copy in `.dashagent-dev/work/`, so nothing you click changes `suite/`. Everything the page does is
logged to `.dashagent-dev/dev-log.jsonl`.

## 3. Change it

Add where a lead came from. In `suite/suite.yaml`, under `collections.leads.fields`:

```yaml
      source: { type: choice, title: Source, options: [referral, website, event] }
```

Then show it in `suite/dashboard/pages/Home.tsx`, in the table's `fields`:

```tsx
fields={['company', 'contact', 'stage', 'source', 'value', 'score']}
```

The page reloads as you save. Now check it the way the app will:

```sh
npx dashagent validate
```

A mistake comes back with its file, line and fix. For example, `type: choise` gives:

```
suite.yaml:23  error  manifest  collections.leads.fields.source.type: Invalid option: expected one of "text"|"longText"|…
  Fix: Set collections.leads.fields.source.type to one of: text, longText, number, toggle, choice.
```

`npx dashagent docs reference` describes every key `suite.yaml` takes.

## 4. Give an action a key

The starter's follow-up only writes to `outbox/`. To send for real, the script needs your mail service's key, and a
key never goes in a file. Declare it, and give it to the gated action alone:

```yaml
keys:
  MAIL_TOKEN: { title: Mail token, description: Your mail service's API token. }

actions:
  send-follow-up:
    # …as before…
    keys: [MAIL_TOKEN]
```

The script reads `process.env.MAIL_TOKEN`. In the app, the person who imports the suite types the token into their
keychain, and only `send-follow-up` gets it, after its gate is approved. In `dev`, every key is a placeholder
(`dev-placeholder-MAIL_TOKEN`), so nothing reaches a real service by accident. To test against a real one, write
`MAIL_TOKEN=…` into `.dashagent-dev/keys.env` yourself (it's git-ignored; a coding agent in the project can read it).

The dashboard reaches an API through `netFetch`, naming the key in `keyHeaders`; the key's value never enters the
dashboard, and it's sent only to hosts listed under `domains:`.

## 5. Check it all

```sh
npx dashagent validate                     # suite.yaml, files, scripts, gates, keys, secrets, the dashboard, the package
npx dashagent log --errors                 # what failed on the dev page
npx dashagent screenshot --data worst      # a PNG of the home page, with the hardest data
npx dashagent run score-leads              # one ungated action, without the page
```

It's ready when `validate` has no errors, the log has none on `demo`, `empty` and `worst`, and the screenshots look
right.

## 6. Open it in the app

```sh
npx dashagent open
```

Dashagent asks you to confirm, then imports `suite/` through its review, where you see its keys, domains, gates and
scripts before anything runs. Then developer mode is on:

- each save in `suite/` is pulled in, and the dashboard reloads;
- a save that adds a gate, a key, a domain or an MCP server, or changes an action's script, waits in the review for
  your click;
- the Developer panel shows the dashboard's calls, requests, gates and errors, and the app writes the same entries to
  `.dashagent-dev/app-log.jsonl` (`npx dashagent log --app`), so your coding agent sees what you see.

## 7. Share it

```sh
npx dashagent pack
```

writes `leads-desk-0.1.0.dsuite`, the app's own export format: every file with its hash, no data and no keys. Anyone
can import it in Dashagent (Import → a file).

To list it on the marketplace, put the project on GitHub, tag the version (`git tag v0.1.0 && git push --tags`) and
run:

```sh
npx dashagent publish --tagline "A small sales pipeline" --category sales
```

It checks everything and shows the submission it would send. Run it again with `--yes` to open a pull request to the
submissions repo; a maintainer reviews the suite and publishes it.

## With a coding agent

Open the project in your agent and say what you want: "Add a page for won deals with a chart of value by month", "Add
an action that imports leads from a CSV". The agent reads `AGENTS.md` and the `dashagent-suite` skill, then works in a
loop: edit, `validate --json`, `dev`, `log --errors --json`, `screenshot`, fix. Every command answers in JSON with a
fix the agent can apply.

Two things it never does on its own: approve a gate (a gated action waits for your click, in `dev` and in the app),
and publish (`publish --yes` acts on your GitHub account, so you run it).

## Next

- `npx dashagent docs authoring`: the dashboard SDK, the kit and how a dashboard should look.
- `npx dashagent docs reference`: every `suite.yaml` key.
- `npx dashagent docs examples`: the worked examples, and what each shows.
- `npx dashagent docs cli`: every command, its flags, JSON and exit codes.
