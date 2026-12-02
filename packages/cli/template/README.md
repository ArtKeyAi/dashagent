# __SUITE_NAME__

An AI Suite for Halfdesk, the desktop app that runs suites on your own agents. It keeps a small sales pipeline, qualifies new leads, scores
them and drafts follow-ups that wait for your approval. Replace this paragraph with what your suite does.

The suite is in `suite/`. Everything at the top (this file, `AGENTS.md`, `package.json`) is for building it.

## Three commands

```sh
npm install                  # once: installs the halfdesk CLI
npx halfdesk validate       # checks the suite the way the app will
npx halfdesk dev            # the dashboard on a local page, live, on sample data
```

Then `npx halfdesk open` opens it in the Halfdesk app with developer mode, and `npx halfdesk pack` writes a
`.dsuite` file you can share. `npx halfdesk docs` prints all the docs.

Building it with a coding agent (Claude Code, Codex, OpenCode, Antigravity)? Ask it for what you want: `AGENTS.md`
and the `halfdesk-suite` skill teach it the rest.
