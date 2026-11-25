# Tracking

A running log of progress and decisions. Newest entries at the bottom of the log.

## Now

- **Milestone:** M1 is done (2026-11-25). M2 (agents, onboarding and the shared environment) is next.
- **Open for you:**
  - **Installer metadata:** `ArtKey AI` is named as author and copyright holder, and the private repo URL is the deb homepage. Change either if you want something else.
  - **App icon:** none yet, so the installers use Electron's default. It needs the final name.
  - **Signing (M7):** start the Windows certificate (or Azure Trusted Signing) and the Apple Developer account. They take weeks.
  - **`DESIGN.md` departures:** I accepted these from the UI work without asking you:
    - the top-bar title is 14px body strong;
    - no sidebar collapse until it has more than one section;
    - starting and stopping use the idle grey;
    - no shortcut on the disabled Import button;
    - the wordmark sits in the sidebar's top row, next to the macOS traffic lights.
  - **Licence:** `lightningcss` (MPL-2.0) is Tailwind 4's CSS compiler. It's a build tool only and never ships in the app. It's the only package outside the allowed list.
  - **M0 leftovers:** should the M0 test leftovers on this machine be cleaned up? The list is in `docs/milestones/M0.md`.

## Decisions

From the M2 interview (2026-11-25):
- **Done-check machine:** run on this PC against a fresh, empty app-data folder. The "clean Windows machine" part is logged as open (M7 repeats it).
- **No new keys for M2.** Live tests use what's already here: Claude Code and Antigravity on your plans, Codex on your ChatGPT free quota, and your own OpenCode with the providers you already connected.
- **The user's own OpenCode comes first.** If OpenCode is already installed, the app runs that install with its existing sign-ins, like Claude Code and Codex. The pinned, downloaded private copy is only for users who don't have OpenCode. This changes condition 1 in `stack-decisions.md` section 1 ("never attaches to an OpenCode the user installed separately").
- **Key-based paths are checked with a fake key.** "OpenRouter through the private OpenCode" and "Codex on an API key" are built and verified up to the provider's "invalid key" reply. A real-key run stays open.
- **Live-test budget:** about 30 prompts per agent for the whole milestone, on each agent's cheapest model.
- **OpenCode's shell can read the provider key:** accepted for now and logged as a risk. Use `serve --stdio`, pass only the one key needed, and try the per-session environment scrub.
- **MCP servers:** search the official MCP Registry, add a server, and test it (start it once and list its tools).
- **Shared tools:** detect ffmpeg, Chrome, Python and Node, and offer a one-click install that runs winget, brew or apt in a visible terminal after your click.

From the M1 interview (2026-11-25):
- **Licences:** ISC, 0BSD and BlueOak are allowed everywhere, direct dependencies included. MPL, LGPL, OFL fonts and any copyleft are still reported one by one.
- **Repo:** create the private `ArtKeyAi/dashagent` in M1, and push `main` as M1 tasks land.
- **CI:** short, and only on `main` (pushes and by hand), never on every small change.
- **Signing and auto-update:** both wait for M7. M1 installers are unsigned. You start the Windows certificate (or Azure Trusted Signing) and the Apple Developer account, because they take weeks.

Made during M1 (2026-11-25; why in `docs/milestones/M1.md`). These bind later milestones:
- **Orchestrator:** an Electron utility process on Electron's own Node 24. Its code stays plain Node.
- **Quitting the app stops the orchestrator.** Closing the last window quits on Windows and Linux. Running in the background for schedules comes in M6.
- **Typed API:** zod contracts in `packages/types`, checked at every edge. The UI reaches the orchestrator only through the app API.
- **Bundling:** everything is bundled, and every package is a devDependency, so the installed app has no `node_modules`.
- **Installers:** Windows NSIS x64 per-user, macOS dmg arm64 only (ad-hoc signed until M7), Linux AppImage and deb x64.
- **Fonts:** the system font stack, so no bundled fonts and no OFL question.

From the first M1 interview (2026-11-24):
- **Name:** "Dashagent" for now. Package scope `@dashagent`, app ID `app.dashagent.desktop`. Rename before release.
- **Repo:** private, in the `ArtKeyAi` GitHub org. Not created yet.
- **Design:** near-monochrome. Black, white and greys only; colour is reserved for status (running, failed, waiting).

From the M0 interview (2026-11-24):
- **Docs stay out of git.** All of `docs/` is local and gitignored. Git holds code, `AGENTS.md`, the skills and this file.
- **Gemini CLI is dropped** (you say it's deprecated). Antigravity CLI (`agy`) takes its place everywhere the plan says Gemini.
- **Live tests allowed** on Claude Code, Codex, OpenCode and Antigravity, using a little of your plans or keys.

After M0 (2026-11-25):
- **ISC:** `which` and `semver` may be used. The exception covers these two packages only; other ISC packages still need asking.
- **OpenCode:** downloading the official binary on first use is fine, even though it appears to bundle the proprietary Claude Agent SDK.
- **Claude Code and Codex sign-in:** fine, as long as the app runs on the user's own device and drives the official CLI installed there.
  - Never offered as a hosted service.
  - Never our own copy of the CLI.
  - The orchestrator's later Linux-server mode must keep to this too: the CLI is installed and signed in by the user on that machine.

## Log

### 2026-11-24
- **Started M1, then switched to M0** at your request.
- **Toolchain check** (from npm and Electron's release list):
  - Electron 45.4.1 ships Node 24.22.3, so the orchestrator can run on Electron's own Node 24.
  - Latest versions: electron-vite 6.0.0, electron-builder 26.18.0, Vite 8.3.8, React 19.3.1, TypeScript 7.0.2, Vitest 5.1.1, Turborepo 2.11.13, pnpm 12.23.0.
  - This machine: Node 22.16.0 and pnpm 10.34.6. CI will use Node 24.
- **Agent CLIs on this machine:**
  - Claude Code 2.1.331
  - Codex 0.160.0
  - OpenCode 2.3.2
  - Antigravity CLI (`agy`) 1.5.15
  - Cline 2.11.0
  - Gemini CLI is not installed.
- **M0 plan written** (`docs/milestones/M0.md`): seven research tasks in two waves.
- **Added `.gitignore`:** `docs/`, `.claude/settings.local.json`, build output and env files.
- **M0 wave 1 started:** six subagents in parallel, one per task:
  - AionUi and Paseo code read;
  - Claude Code protocol;
  - Codex;
  - OpenCode;
  - Antigravity;
  - Cowork plugin format.
- **Wave 2 (translator)** waits for the four agent reports.
- **Task 6 (Cowork) done**, from docs only (`docs/milestones/m0/cowork.md`):
  - A Cowork plugin uses the Claude Code plugin format. Cowork just loads fewer of its parts: no LSP, no output styles, no top-level `bin/`.
  - Codex plugins differ only in the manifest location, the MCP file name and the marketplace path, so one importer with a thin second reader covers both.
  - No plugin field declares paid actions, so the import agent must infer them.
- **Task 2 (Claude Code) done** (`docs/milestones/m0/claude-code.md`, spike `m0/spikes/claude.mjs`):
  - **Every check works on 2.1.331:** stream-json with `--permission-prompt-tool stdio` handles startup, allow, deny, AskUserQuestion, interrupt, resume, mid-session mode change and usage data. It used 16 haiku prompts, about $0.04.
  - **Rerun by the main agent:** allow, deny, ask, interrupt, resume and mode all pass again. The raw transcripts contain real `can_use_tool`, `interrupt` and `set_permission_mode` control messages.
  - **ACP is no escape:** `@agentclientprotocol/claude-agent-acp` 0.111.0 still depends on the proprietary `@anthropic-ai/claude-agent-sdk`, and the CLI has no ACP mode.
  - **Isolation needs two flags:** `--setting-sources ""` plus `--strict-mcp-config`. The first flag alone brings back about 70 claude.ai connectors.
  - **Usage without a prompt:** a `get_usage` control request returns 5-hour and 7-day utilization.
  - **Two risks for you to weigh:**
    - Anthropic's Agent SDK overview says third-party developers may not offer claude.ai login or rate limits without approval. Whether running the user's own signed-in `claude` counts is open. This is the question already on your list to ask Anthropic.
    - Anthropic's docs say bare mode will become the default for `-p`, and bare mode ignores the subscription login.
  - **Renamed the notes file** from `claude.md` to `claude-code.md`. Windows ignores case, so Claude Code was loading it as a `CLAUDE.md`.
- **Task 3 (Codex) done** (`docs/milestones/m0/codex.md`, spike copied to `m0/spikes/codex.mjs`):
  - **All six checks pass** over `codex app-server` on 0.160.0, with 11 cheap prompts:
    - a streamed turn;
    - command and file-change approvals, accepted and declined;
    - both sandboxes;
    - interrupt;
    - resume in a new process;
    - usage limits;
    - sign-in state (ChatGPT, free plan).
  - **Use app-server, not `@openai/codex-sdk`.** The SDK wraps `codex exec`, can't answer approvals, and bundles its own Codex binary.
  - **The mode mapping in `build-plan.md` 2.2 needs changing:**
    - **Manual:** start the thread with the folder marked untrusted, because the `untrusted` approval setting is retired.
    - **Accept edits:** Codex has no native match, so our adapter accepts in-folder file changes itself.
    - **Auto:** the per-domain network allowlist is still experimental.
  - **Isolation gap:** the user's global `~/.codex/AGENTS.md` and saved command allow rules can't be shut out. Moving `CODEX_HOME` signs the user out.
  - **Policy:** OpenAI's docs say app-server auth "has never been permitted for commercial or hosted services". Local open-source apps may continue but should move to Sign in with ChatGPT.
  - **Leftover on your machine:** one test thread in `~/.codex/sessions`. It was left in place, because deleting it would mean editing your Codex folder.
- **Task 5 (Antigravity) done** (`docs/milestones/m0/antigravity.md`, scripts in `m0/raw/agy/`):
  - **Protocol:** `agy acp` speaks standard ACP v1 over stdio. On 1.5.15, a hand-written Node client ran a streamed turn, model and mode changes, cancel, resume, load, list and close.
  - **Permissions are the problem:**
    - Only shell commands asked, with allow-once and reject-once.
    - File creates and edits in the workspace never asked, even in `default` mode with an `ask` rule.
    - `toolPermission: "strict"` asks, but for reads too.
    - So build-plan 2.2's "Manual = default" mapping doesn't give a Manual mode.
    - M2 must retest with the client's file-system capability turned on.
  - **Resume:** a resumed session comes back on the default model and mode, so the adapter must set both again. `session/list` returns all of the user's conversations, whatever folder they ran in.
  - **Usage and sign-in:** `agy -p "/usage" --output-format json` returns 5-hour and weekly quota without a model turn. There is no separate sign-in status command.
  - **Isolation:** `agy acp --gemini-dir <dir>` shuts out global settings, rules, skills, MCP and hooks, and keeps the keyring sign-in.
  - **Gemini CLI:** Google AI Pro, Ultra and free users moved to Antigravity CLI on 2026-06-18. Enterprise and paid API-key users keep Gemini CLI.
  - **Incidents:**
    - 16 prompts against a budget of 15, and 8 ran on expensive models. Git Bash rewrote `-p "/usage"` into a path, so five checks became real turns on Gemini 4 Neon XHigh. Lesson: call agents from Node or PowerShell, not Git Bash.
    - The subagent killed its own `agy --bg-updater` by PID. A partial download, `%LOCALAPPDATA%\agy\bin\.new` (8.4 MB), is left; `agy.exe` is untouched.
    - About 12 test conversations now sit in your agy history.
- **Task 1 (code read) done** (`docs/milestones/m0/code-read.md`):
  - **Pick:** a mix of small lifts. Neither project's agent layer lifts whole.
  - **AionUi:**
    - Its current version moved detection, ACP, permissions and MCP into AionCore, a Rust binary.
    - The liftable TypeScript is in tag v1.9.25 (`bbada2a`, frozen): the ACP process client (~900 lines, but its Windows shutdown needs replacing), and the permission resolver, auth negotiator and MCP config (~400 lines).
  - **Paseo (`cf1a5a9`):** agent detection and launch config (~700 lines, using `which` and `tree-kill`), plus per-session MCP setup that never writes the user's global config.
  - **The ACP SDK changed:** 2.0.0 (2026-10-19) removed `ClientSideConnection`, which both projects use. Lifted code needs porting to SDK 2.x, or an older SDK pinned.
  - **Claude path:** both pull in the proprietary SDK. Paseo imports it in 11 files; AionUi runs it through `claude-agent-acp`. Everything else lifts without it.
  - **Never lift:** AionUi's MCP writers, which change the user's global agent config, or Paseo's usage plugins, which read credential files.
  - **Licences:** both are Apache-2.0 with no NOTICE file. Two dependencies, `which` and `semver`, are ISC, which is permissive but not on the AGENTS.md list. **Your call.**
  - **Reference for our adapter:** AionCore's Rust Claude adapter uses the same stream-json plus stdio approach, checked live on Claude Code 2.1.191.
- **Task 4 (OpenCode) done** (`docs/milestones/m0/opencode.md`), on OpenCode 2.3.2:
  - **Private copy: holds** on Windows, with a sealed launch that shut out every leak seen.
    - It needs `OPENCODE_TEST_HOME` (a test-only hook) and `OPENCODE_DISABLE_PROJECT_CONFIG`. The project `AGENTS.md` and skills then go back in through config.
    - On macOS and Linux, system config can't be shut out (read in the source).
  - **Approvals: holds.** Once, always and reject all work, on a zero-cost model with 6 prompts.
    - "Always" is saved in OpenCode's database and beats later `ask` rules.
    - Plain reject ends the turn; reject with a message continues.
  - **Pinned version: holds.** Release assets carry sha256 digests, `serve` never runs the updater, and the client package is MIT.
  - **Keys from the environment: not run.** No provider key variable exists.
  - **Z.ai:** keyed on `ZHIPU_API_KEY`, including the Coding Plan.
  - **Two issues for you to decide:**
    - **The OpenCode binary appears to bundle `@anthropic-ai/claude-agent-sdk` 0.3.301,** for its optional `claude-agent` provider. Evidence: 6 string matches plus the SDK's version constant. Our plan already downloads the official binary on first use rather than shipping it. Options: keep that (we never redistribute), or build OpenCode from source without the SDK.
    - **The agent's shell inherits the server's environment:** provider keys always, and the server password unless `serve --stdio` is used.
  - **Left on your setup:** two tiny shell output files and a project timestamp. The test session and saved rule were deleted.
- **Wave 1 complete. Wave 2 (translator) started.**
- **Docs updated from wave 1:**
  - `docs/milestones/M0.md`: findings 1–6, a CLI facts table and lessons.
  - `docs/stack-decisions.md`: the OpenCode M0 result; the Claude Code, Codex, Antigravity and usage-limit rows; the agent-management row; section 9 status.
  - `docs/build-plan.md`: the mode mapping for Codex and Antigravity, and Gemini CLI dropped.
- **Task 7 (translator) first pass** (`docs/milestones/m0/translator.md`), 6 prompts:
  - **Controls: all four agents run a hand-written native subagent,** with these needs:
    - **Claude:** `--setting-sources project`, because `""` hides `.claude/agents`.
    - **Codex:** a persisted, trusted thread.
    - **Antigravity:** an explicit `tools` list.
  - **rulesync 43.13.0:** writes project files only, for all four agents. Every target except Claude drops `model`, `tools` and `maxTurns`.
  - **APM 0.38.1:** writes no Antigravity subagent, so it can't pass on all four. Its runs are skipped.
  - **Stopped at the "no global writes" gate:**
    - **Codex:** starting a trusted thread added a trust entry for the scratch folder to your `~/.codex/config.toml` (lines 240–241, verified). Our Codex adapter must account for this.
    - **APM:** `apm install` created an empty `%LOCALAPPDATA%\apm\Cache` folder.
  - **Resumed with rulesync only.** Each agent runs one converted subagent. Codex reuses the already-trusted folder, so no new entry is written. Nothing is cleaned up without your OK.
- **Task 7 done.** All four rulesync runs work, with 10 prompts in total and no further global writes.
  - **Pick: rulesync**, plus our own per-agent mapping of tools, model tiers and limits. On Codex and OpenCode, a "read-only" subagent wrote files, so subagent `tools` aren't a safety boundary.
  - **Correction:** the Codex trust entry came from the first ephemeral thread in a new folder, not from a trusted one. M2 must find out when Codex writes it.
- **M0 done.**
  - **Findings:** every item is answered in `docs/milestones/M0.md`, with the M2 open questions and the leftovers list.
  - **Other docs updated:** `stack-decisions.md` (every M0 row is now Final or marked open) and `build-plan.md` (the mode mapping, Gemini CLI dropped).
  - **First local commit made,** without `docs/`. Nothing pushed, and no GitHub repo created.
- **Final review pass:**
  - **Claude subagents:** `--setting-sources ""` hides `.claude/agents`, but `--agents <json>` still loads under it. Checked by the main agent: the agent is listed in `initialize`, no prompt run. That's the M2 path, since `--setting-sources project` brings back `~/CLAUDE.md` and `~/.claude/rules`.
  - **Codex:** Manual mode (folder untrusted) vs subagents (they needed a trusted parent) is now an M2 open question. The build-plan cell says "proposed".
  - **Codex usage limits:** the free plan reports one 30-day window, not 5-hour and weekly. The usage row is fixed.
  - **Stale text removed:** the ACP fallback for Claude (there is no SDK-free fallback) and the remaining Gemini mentions.
  - **Antigravity:** the partial updater download is gone, and `agy --version` still works.
  - **Public bhived lessons:** five subagents wrote six lessons to bhived's public brain, following your global rules. The main agent read all six: no project name, paths or plan details. The ids and two overstatements are listed in `docs/milestones/M0.md`.

### 2026-11-25
- **M1 started.**
  - **Interview:** licences, repo, CI and signing (see Decisions).
  - **Plan written** (`docs/milestones/M1.md`): seven tasks in three waves. The packaging slice is proven on Windows before the UI, CI and tests fan out.
  - **Toolchain re-check:** Electron 45.5.0 is now the latest stable. The rest is unchanged since 2026-11-24.
- **Task 1 done:** `DESIGN.md` written with the `impeccable` skill.
  - **Your answers:** comfortable density (14px text, 36px rows) and an integrated title bar.
  - **The signature move:** colour appears only for status.
- **Task 2 done: the packaging slice works on Windows.**
  - **Layout:**
    - `packages/types` holds the typed API (zod contracts, envelopes, RPC client and dispatcher);
    - `apps/orchestrator` is bundled by Vite into one `index.mjs`;
    - `apps/desktop` holds Electron main, preload and renderer.
  - **Orchestrator:** it runs as an Electron utility process on Electron's Node 24.22.3.
  - **Installed check:** the NSIS installer (122 MB, unsigned) installs per-user to `%LOCALAPPDATA%\Programs\dashagent`.
    - The window shows the orchestrator running, with its PID and Node version.
    - A clean quit leaves no app processes.
    - Force-killing only the main process ends the orchestrator within 5 seconds.
  - **Toolchain findings:**
    - TypeScript 7.0.2 (the Go compiler) type-checks everything.
    - Electron 45 has no postinstall any more, so the root `postinstall` runs `install-electron`.
    - pnpm 12 blocked electron-winstaller's build script. It's only used for Squirrel builds, so it stays off.
    - pnpm 12 also added three packages younger than a day to `minimumReleaseAgeExclude`.
- **Repo created:** private `ArtKeyAi/dashagent`, with `main` pushed (your yes in the M1 interview).
- **Wave 2 started:** three subagents in parallel, each on separate files: the UI shell (task 3), CI (task 4) and tests (task 5).
- **Task 5 done:** 17 core tests (dispatcher, RPC client, orchestrator service, and one integration test that forks the built orchestrator over Node IPC). All pass; the integration test passed 20 runs out of 20.
- **Task 4 done:** `.github/workflows/build.yml`.
  - **Triggers:** pushes to `main` and manual runs only. It skips commits that touch only Markdown, `.agents/**` or `.claude/**`, and a new push cancels the run in progress.
  - **Jobs:** one job per system. Type-check and tests run on Linux only. The job builds the installer and uploads only the installer files, kept 14 days. macOS also logs a `codesign` check.
  - **Install:** CI uses `--ignore-scripts`, which skips the Electron dev binary; electron-builder fetches its own Electron.
  - **Deb homepage:** the deb target needs a homepage, so `extraMetadata.homepage` is set to the repo URL.
- **Task 3 done: the first screen**, following `DESIGN.md`.
  - **Layout:** integrated top bar, sidebar, the pipelines empty state, and the orchestrator status indicator.
  - **Status indicator:** a dot and label. Details (PID, Node, version, uptime, last error) and Restart are in a popover.
  - **Checks:**
    - checked in light and dark;
    - the `break-ui` pass fixed three issues;
    - Impeccable's detector found nothing;
    - no new dependencies.
  - **Small departures from `DESIGN.md`,** now written into it:
    - the top-bar title is body strong (14px), not title size;
    - no sidebar collapse until it has more than one section;
    - starting and stopping use the idle grey.
  - **Renderer:** now minified, which cut it from 1 MB to 423 KB.
- **M1 done.** Every item of the Windows done-check passes on the final build (`9356eaf`):
  - frozen install, type-check and 17 tests pass;
  - the NSIS installer installs per-user and opens the app, with the orchestrator running;
  - a clean quit leaves no process;
  - force-killing the main process ends the orchestrator within 5 seconds;
  - CI run 45546408613 is green, with the Windows, macOS (arm64 dmg) and Linux (AppImage and deb) installers. macOS and Linux are untested by hand.
  - **Results and lessons:** `docs/milestones/M1.md`.
  - **Left installed:** the final build stays on this machine (`%LOCALAPPDATA%\Programs\dashagent`).
- **Final review pass:**
  - **Restart:** checked live in dev; the PID changed and the states went in order.
  - **Licence scan:** one package outside the allowed list, `lightningcss` (MPL-2.0, build-only).
  - **Decisions:** the M1 picks are in `stack-decisions.md`, and the decisions that bind later milestones are in Decisions above.
  - **bhived:** two public lessons were written and read; both are generic. Ids are in `docs/milestones/M1.md`.
- **M2 started.**
  - **Interview:** test machine, keys, budget, OpenCode's key exposure, MCP and tools scope (see Decisions). Your answers changed the plan: the app uses your own OpenCode when it's installed, and no new keys are needed.
  - **Plan written** (`docs/milestones/M2.md`): 14 tasks in four waves. Spikes on all four agents run before the adapters, because they can change the interface.
  - **Claude Code is now 2.1.332** (it auto-updated), so the Claude spike reruns the M0 contract checks first.
- **Task 5 done (foundation):**
  - `packages/agents` holds the adapter interface and shared process helpers: an allow-listed environment, no shell, tree kills and JSON lines.
  - `packages/types` holds the whole M2 API (agents, test sessions, keys, company, MCP servers, tools) and an event envelope, so streaming and permission requests reach the UI as events.
  - Main forwards every orchestrator method and event to the UI, checked against the same schema on both sides.
  - **Keychain proven in the installed build:** `@napi-rs/keyring` runs in the orchestrator, with its native file copied next to the bundle. A fake key went into Windows Credential Manager and back out on delete, and the settings file held only its name.
- **Task 11 started early:** the agent registry and test sessions are written against the interface, ready for the adapters.
- **Wave 1 running:** the four agent spikes, the environment services (task 10) and the UI (tasks 12 and 13, one subagent for both pages so they stay consistent).

