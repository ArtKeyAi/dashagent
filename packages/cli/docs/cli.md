<!-- Generated from packages/cli/src/commands by `pnpm --filter @dashagent/cli run docs`. Edit the command table, not this file. -->

# The dashagent CLI

`dashagent <command> [arguments] [flags]` builds AI Suites with your own coding agent. Every command is non-interactive: nothing ever waits for input.

## What every command shares

Flags every command takes:

- `--json`: Print one JSON object on stdout instead of text.
- `--help` (`-h`): Show how to use the command.

How every command answers:

- **JSON:** with `--json`, a command prints one JSON object on stdout and nothing else: `{ "ok": true, "command": "<name>", … }`, with the fields listed under each command. `ok` is true only when the exit code is 0. `dev` prints one line once it's ready, then keeps running.
- **Errors:** a failure that isn't a finding (wrong usage, a missing piece of the environment) prints `{ "ok": false, "command", "error": { "code", "message", "fix" } }` with `--json`, or the message and the fix on stderr.
- **Help as data:** `dashagent --help --json` lists the commands; `dashagent <command> --help --json` gives one command's usage, flags, JSON fields and exit codes.

Exit codes, the same for every command (they never change):

- `0` ok: done, nothing wrong.
- `1` problems: it ran and found problems to fix (validate, pack).
- `2` usage: a wrong command, flag or argument.
- `3` environment: something outside the suite is missing: no suite found, no browser, a Node too old, a port in use.
- `4` waiting: stopped for a person: a gate waits for a click, or publish needs `--yes` from its author.

## Problems

`validate` and `pack` report what they find as problems, each one written so an agent can act on it without guessing:

- `severity`: `error` (the app refuses it) or `warning` (it works, but needs a look).
- `check`: what found it: `manifest`, `files`, `actions`, `safety`, `secrets`, `types`, `build`, `styles`, `package`.
- `file`: relative to the suite folder, with forward slashes; `.` for the folder itself.
- `line`, `column`: where in the file, or null.
- `message`: what's wrong, in plain words.
- `fix`: what to change, as a sentence.

In text, one problem is one line:

```
suite.yaml:12:3  error  manifest  Unknown key "nmae".  Fix: Remove it, or fix its spelling: the keys are in "dashagent docs reference".
```

## Commands

[`new`](#new) · [`validate`](#validate) · [`dev`](#dev) · [`log`](#log) · [`screenshot`](#screenshot) · [`run`](#run) · [`open`](#open) · [`pack`](#pack) · [`publish`](#publish) · [`docs`](#docs) · [`skill`](#skill)

### `new`

```
dashagent new <folder> [--name <name>] [--example <name>] [--no-install] [--no-skill]
```

Start a suite project: the developer files at the top, the AI Suite in suite/.

Writes AGENTS.md and CLAUDE.md for the coding agent, the "dashagent-suite" skill in .claude/skills and .agents/skills, package.json, tsconfig.json, .vscode settings for suite.yaml completion, and a starting suite in suite/ (one collection, one quick action, one gated action, one workflow, a dashboard). Then runs npm install, unless --no-install. Refuses a folder that already has files.

Flags:

- `--name <name>`: The suite's name, as people read it. Default: from the folder's name.
- `--example <name>`: Start from a worked example instead: seo, sales, blog or sample.
- `--no-install`: Don't run npm install.
- `--no-skill`: Don't write the skill into .claude/skills and .agents/skills.
- `--cli <spec>`: The devDependency spec for this CLI, such as file:../dashagent-0.1.0.tgz. Default: this CLI's version.

JSON fields, besides `ok` and `command`:

- `folder`: The project folder, absolute.
- `suite`: The suite folder inside it.
- `files`: Every file written, relative to the project.
- `installed`: Whether npm install ran and succeeded.
- `instructions`: The project's AGENTS.md, absolute: a coding agent reads it before anything else (the loop, the rules, the safety model, done).
- `next`: The commands to run next.

Exit codes:

- `0`: Written.
- `2`: No folder given, or an unknown example.
- `3`: The folder has files, or npm install failed.

### `validate`

```
dashagent validate [folder] [--no-dashboard]
```

Check the suite the way the app will: suite.yaml, files, actions, gates and keys, secrets, the dashboard and the package.

Runs every check the app would refuse or warn about, plus the dashboard's type check and build with the app's own compiler and declarations. Each problem has the file and line, what's wrong in plain words, and the fix. Green means the app imports and builds it. Writes only under .dashagent-dev/.

Flags:

- `--no-dashboard`: Skip the dashboard's type check and build (faster while editing suite.yaml).

JSON fields, besides `ok` and `command`:

- `suite`: { name, version, folder } of the suite checked; name and version are null when suite.yaml doesn't load.
- `problems`: Every finding: { severity: "error"|"warning", check, file, line, column, message, fix }. check is one of manifest, files, actions, safety, secrets, types, build, styles, package.
- `counts`: { errors, warnings }.

Exit codes:

- `0`: No errors (warnings may remain).
- `1`: At least one error.
- `3`: No suite found, or the type checker is missing.

### `dev`

```
dashagent dev [folder] [--port <port>] [--data demo|empty|worst] [--open]
```

Serve the dashboard on a local page with live reload, on sample data, and log everything it does.

Compiles dashboard/ with the app's compiler and serves it at http://127.0.0.1:<port>/ with the app's frame runtime. A save rebuilds and reloads. Works on a scratch copy in .dashagent-dev/work, so clicks never change the suite folder. Records, files, bundles and script actions are real; workflows, tasks and chat are simulated runs (no agent runs). A gated action waits for a person's click in the page; no command approves it. Keys are placeholders unless set in .dashagent-dev/keys.env. Every call, request, gate, action, error and console line goes to .dashagent-dev/dev-log.jsonl. Keeps running until stopped; with --json it prints one line once ready.

Flags:

- `--port <port>`: The port. Default: a free one from 5170.
- `--data <choice>`: demo (the suite's own data, the default), empty (no rows) or worst (long, huge and odd values from the field types).
- `--open`: Open the page in the default browser.

JSON fields, besides `ok` and `command`:

- `url`: The page to open.
- `log`: The dev log file, absolute.
- `pid`: The server's process id, to stop it.

Exit codes:

- `0`: Stopped.
- `3`: No suite found, or the port is taken.

### `log`

```
dashagent log [folder] [--app] [--type <type>]... [--since <time>] [--tail <n>] [--errors]
```

Read the dev log (dashagent dev's, or the app's developer mode's), filtered.

Each entry is one JSON object (dashagent docs dev-log). Prints the newest last.

Flags:

- `--app`: Read the app's developer-mode log (app-log.jsonl) instead of dev's.
- `--type <type>`, repeatable: Only this type: build, reload, call, net, gate, action, run, error, console or pull. Repeat for more.
- `--since <time>`: Only entries after this ISO time, or this long ago (30s, 5m).
- `--tail <n>`: Only the last n entries. Default 50.
- `--errors`: Only what went wrong: errors, failed calls and actions, failed builds and refused requests.

JSON fields, besides `ok` and `command`:

- `file`: The log read, absolute.
- `entries`: The entries, oldest first.

Exit codes:

- `0`: Read (maybe nothing).
- `3`: No log yet: run dashagent dev, or turn on developer mode in the app.

### `screenshot`

```
dashagent screenshot [folder] [--page <id>] [--data demo|empty|worst] [--width <px>] [--height <px>] [--theme light|dark] [--out <file>]
```

Save a PNG of a dashboard page, as the dev page shows it.

Uses the running dev server, or starts a short-lived one. Drives Edge or Chrome (already on the machine) headless, waits for the dashboard to be ready, opens the page and writes the PNG. Open the file to look at it.

Flags:

- `--page <id>`: The page's id in App.tsx's pages list (or its title). Default: the first.
- `--data <choice>`: demo, empty or worst.
- `--width <px>`: Default 1280.
- `--height <px>`: Default 800.
- `--theme <theme>`: light (default) or dark.
- `--out <file>`: Default: .dashagent-dev/screenshots/<page>-<data>.png (<page>-<data>-dark.png for the dark theme).

JSON fields, besides `ok` and `command`:

- `file`: The PNG, absolute.
- `page`: The page shown.
- `errors`: Errors the dashboard logged while loading.

Exit codes:

- `0`: Saved.
- `1`: Saved, but the dashboard logged errors.
- `2`: A bad flag, or no page with that id.
- `3`: No Edge or Chrome found, or the dashboard never got ready.

### `run`

```
dashagent run <action> [folder] [--input <id>=<value>]... [--record <collection>/<id>] [--data demo|empty|worst]
```

Run one of the suite's actions on the dev data, without a page.

Runs a script action the way the app does (its args, inputs, keys and the DASHAGENT_RECORDS_* files) in the scratch copy, and prints its result and record changes. Keys are placeholders unless set in .dashagent-dev/keys.env. A gated action isn't run: start it from the dev page, where a person approves it. MCP actions run only in the app.

Flags:

- `--input <id>=<value>`, repeatable: An input value; repeat for more.
- `--record <collection>/<id>`: The row the action runs on ({{record.*}} in its args).
- `--data <choice>`: demo, empty or worst, as in dev.

JSON fields, besides `ok` and `command`:

- `action`: The action's name.
- `result`: { ok, summary, output, error, exitCode, ms }.
- `records`: The record changes it made: { collection, op, id }.

Exit codes:

- `0`: The action succeeded.
- `1`: The action failed (see result.error).
- `2`: No such action, a bad input, or an MCP action (those run in the app).
- `3`: No suite found, or it doesn't load.
- `4`: The action is gated: run it from the dev page, where a person approves it.

### `open`

```
dashagent open [folder]
```

Open the suite in Dashagent with developer mode: each save is pulled in and the dashboard reloads.

Sends a dashagent://dev link to the installed app, which asks the person to confirm. The first time, the app imports the folder through its review. Then developer mode pulls each save in; a change to gates, keys, domains or MCP servers waits in the app's review for a click. The app writes what the person sees to .dashagent-dev/app-log.jsonl (read it with "dashagent log --app").

JSON fields, besides `ok` and `command`:

- `link`: The link sent.
- `log`: The app's log file, absolute.

Exit codes:

- `0`: Sent to the app.
- `3`: Dashagent isn't installed, or no suite found.

### `pack`

```
dashagent pack [folder] [--out <file-or-folder>]
```

Validate, then write the suite as one .dsuite file, the way the app exports it (no data, no context).

Uses the app's own packer: every file's hash, literal secrets refused, no data files and no .dashagent/context. Errors from validate stop it.

Flags:

- `--out <path>`: The file, or a folder for <name>-<version>.dsuite. Default: the project folder.

JSON fields, besides `ok` and `command`:

- `file`: The .dsuite written, absolute.
- `bytes`: Its size.
- `files`: How many files it holds.
- `problems`: What stopped it, as in validate.

Exit codes:

- `0`: Written.
- `1`: Validate found errors, or the suite is too big; nothing written.

### `publish`

```
dashagent publish [folder] --tagline <text> --category <name> [--description <text>] [--changelog <text>] [--screenshot <path>]... [--repo <owner/name>] [--yes]
```

Send the suite for review: a pull request to ArtKeyAi/awesome-suites that adds suites/<slug>.yaml.

The suite must be in a GitHub repo with its version tagged (v<version>) and pushed. Validates and packs it, then prepares the submission: the repo, the suite's path in it, the tag and commit, the version and the listing. Without --yes it changes nothing and prints what it would do. With --yes and the GitHub CLI signed in, it forks the submissions repo and opens the pull request on the author's account; without gh it prints the file and the link to open it by hand. A maintainer reviews it and publishes it to the marketplace. Coding agents: never pass --yes; the author does.

Flags:

- `--tagline <text>`: One line for the listing.
- `--category <name>`: The marketplace category, such as marketing or sales.
- `--description <text>`: The listing's longer text (Markdown). Default: suite.yaml's description.
- `--changelog <text>`: What's new in this version.
- `--screenshot <path>`, repeatable: A PNG, JPEG or WebP in the repo, 2 MB at most; repeat for more.
- `--repo <owner/name>`: Where to send it. Default: ArtKeyAi/awesome-suites.
- `--yes`: Open the pull request. Without it nothing changes.

JSON fields, besides `ok` and `command`:

- `submission`: The suites/<slug>.yaml content.
- `slug`: The suite's marketplace slug.
- `pullRequest`: The pull request's URL once opened, else null.
- `steps`: What it did, or would do, in order.
- `problems`: What isn't ready, as in validate (the repo, the tag and the listing included).

Exit codes:

- `0`: The pull request is open.
- `1`: Validate found errors, or the repo, tag or listing isn't ready.
- `4`: Prepared only: the author runs it again with --yes, or opens the printed link.

### `docs`

```
dashagent docs [topic] [--path]
```

Print the developer docs: everything in one file, or one topic.

Topics: reference (suite.yaml), authoring (the dashboard SDK and kit), guide (your first suite), cli (these commands), dev-log (the log format), agents (how a coding agent works with the kit), examples (the worked examples). Without a topic: llms-full.txt, all of them in one file.

Flags:

- `--path`: Print the file's path instead of its text.

JSON fields, besides `ok` and `command`:

- `topic`: The topic, or "all".
- `path`: The file, absolute.
- `text`: Its text (left out with --path).

Exit codes:

- `0`: Printed.
- `2`: No such topic.
- `3`: This copy of the CLI doesn't have that file.

### `skill`

```
dashagent skill add [folder]
```

Add or update the "dashagent-suite" skill in a project, for Claude Code, Codex, OpenCode and Antigravity.

Writes .claude/skills/dashagent-suite/ and .agents/skills/dashagent-suite/ in the project: SKILL.md and its references (copies of this CLI's docs). Replaces an older copy. Writes no agent config and no MCP server.

JSON fields, besides `ok` and `command`:

- `written`: The files written, relative to the project.

Exit codes:

- `0`: Written.
- `2`: Not "skill add".
