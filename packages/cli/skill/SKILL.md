---
name: dashagent-suite
description: Build or change a Dashagent AI Suite (suite.yaml, its actions and gates, its SOP and its React dashboard) with the dashagent CLI. Use whenever the task touches a project with suite/suite.yaml, or asks for a new AI Suite, a dashboard page, an action, a workflow or a collection for Dashagent.
---

# Building a Dashagent AI Suite

## When to use it

The project has `suite/suite.yaml` (or `suite.yaml` at the top), or the task asks to make or change a Dashagent AI
Suite: its `suite.yaml`, its scripts, its SOP (`suite/AGENTS.md`) or its dashboard (`suite/dashboard/`). The suite is
`suite/`; the files at the top are for building it.

## The loop

1. Edit `suite/`.
2. `npx dashagent validate --json`: apply each problem's `fix` until `counts.errors` is 0.
3. `npx dashagent dev --json` in the background: the dashboard on a local page with live reload, on sample data.
4. `npx dashagent log --errors --json`: fix what the page and its calls report.
5. `npx dashagent screenshot --json`: open the PNG and look at it (`--data worst` for long and odd values).
6. Back to 1. One action without the page: `npx dashagent run <action> --json`.

Exit codes: 0 ok, 1 problems found, 2 wrong usage, 3 environment, 4 waiting for a person.

## Hard rules

- The dashboard imports only `react`, `@dashagent/dashboard` and its own files under `dashboard/`.
- Never edit the generated section of `suite/AGENTS.md` (between the `dashagent:generated` markers).
- Keys never go in code or files: declare them under `keys:`, read them from the environment, send them from the
  dashboard only through `netFetch`'s `keyHeaders` to hosts under `domains:`.
- Money, publish, send and delete get a gate. Never approve a gate yourself; a person clicks.
- Never run `dashagent publish --yes`: the author does.
- Sample data is synthetic.

## The docs

- `npx dashagent docs <topic>`: `reference` (every `suite.yaml` key), `authoring` (the dashboard SDK and kit),
  `guide` (your first suite), `cli` (every command, its flags, JSON and exit codes), `dev-log` (the log's entries),
  `examples` (worked examples). `npx dashagent docs` prints them all in one file.
- `references/` beside this file holds copies of the main ones, taken when the skill was written.
