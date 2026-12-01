# dashagent

Build AI Suites for [Dashagent](https://github.com/ArtKeyAi/dashagent) in your own editor, with your own coding agent
(Claude Code, Codex, OpenCode, Antigravity). An AI Suite is a folder Dashagent imports and runs: a `suite.yaml`, an
SOP for its orchestrator agent, scripts for its actions, and a React dashboard that is the suite's own app.

```sh
npx dashagent new my-suite      # a project: instructions for your coding agent, and the suite in suite/
cd my-suite
npx dashagent validate          # checks it the way the app will, with the file, line and fix of each problem
npx dashagent dev               # the dashboard on a local page, live, on sample data, with a log your agent reads
npx dashagent open              # into the Dashagent app, with developer mode
```

Made for coding agents first: every command is non-interactive, takes `--json`, and ends with a stable exit code
(`0` ok, `1` problems found, `2` wrong usage, `3` environment, `4` waiting for a person). The project `new` writes
teaches the agent the loop, the rules and what done means, and a skill for every agent comes with it.

| Command | What it does |
|---|---|
| `new` | Start a project, or one from a worked example (`--example seo`) |
| `validate` | `suite.yaml`, files, scripts, gates, keys, secrets, the dashboard's types and build, the package |
| `dev` | The dashboard with live reload on `demo`, `empty` or `worst` data; gates wait for your click; keys are placeholders |
| `log` | The dev log (or the app's, `--app`), filtered: `--errors`, `--type`, `--since`, `--tail` |
| `screenshot` | A PNG of a page, through the Edge or Chrome you have |
| `run` | One action on the dev data, without a page |
| `open` | The suite in the app, with developer mode |
| `pack` | A `.dsuite` file, the app's own export format |
| `publish` | A pull request that submits the suite to the marketplace for review |
| `docs` | All the docs in one file, or one topic |
| `skill add` | The `dashagent-suite` skill for every coding agent |

`npx dashagent docs` prints everything in one file; `npx dashagent docs guide` is "your first suite". Requires
Node.js 22.12 or newer. Apache-2.0.
