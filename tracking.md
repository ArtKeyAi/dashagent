# Tracking

A running log of progress and decisions. Newest entries at the bottom of the log.

## Now

- **Milestone:** **M6** (learning loop, schedules and editing) is in progress, from 2026-11-26. The plan is in `docs/milestones/M6.md`, and your interview answers are under Decisions. M5b is done (2026-11-26) on the installed Windows build.
- **Open from M5b, for you:**
  - **Push the rest of `main`.** The orchestrator pushed up to `dc2304d` at your request. The follow-up batch (`7c11cbb` to `8c26dcb`) is local, because this session can't push. CI hasn't reported on M5b yet; check all three systems once it's pushed.
  - **Confirm or change the overnight answers** to M5b's interview (see Decisions, "From the M5b interview"). Your three decisions after the done-check are built (see Decisions, "From the user"):
    - skip approval;
    - runs that know about each other;
    - global keys in setup.
  - **Decide: should "skip approval" also answer the agents' own permission prompts and the script cards in that run?** Today it covers gates only (money, publish, send, delete and approval gates), so an agent's prompt in Manual or Accept edits, or an ungated script's card, still asks. Answering those too would make the run behave like Auto.
  - **The dashboard check is the type check only** (native `tsc`, about 100 ms, +8 MB on the installer). The render check, which would also catch data that doesn't match a type the agent declared itself, is a follow-up: it needs a new channel from the orchestrator to the app window.
  - **Built after the done-check, not yet checked on an installed build** (the installed app is `efc8ecc`; 393 tests pass on `8c26dcb`; live checks ran through the built orchestrator only):
    - the skip-approval toggles on the Run form and the Task tab, and "Pre-approved by you" in History;
    - the global-key picker in Setup, and "Used by" on the Environment page;
    - rejected gates in History;
    - a script card without the note field;
    - the chat calling undo directly (the extra turn came from the model; the chat now has one standing line about it);
    - the "other runs" note's file paths from a live run (unit-tested; the live check showed its run and state lines).
  - **Answered:** the Codex PowerShell write the done-check saw run with no card is within M4's in-folder rule. A one-prompt rerun recorded the command: make a folder, write a file from a here-string, read it back. It's now a classifier test, and the same command aimed outside the folder asks.
  - **Still only unit-tested:** the in-code refusal of an "approve" in a chat turn a dashboard started (live, the chat agent refused in words first).
  - **For M7's licence notices:** the installer now ships TypeScript's native `tsc` (Apache-2.0) and type declarations from MIT, 0BSD (`tslib`) and Apache-2.0 packages (`lucide-react`'s are replaced by a stub). No new dependency entered the lockfile.
  - **Leftovers from M5b:** test data in `C:\Users\Yossuf\dashagent-m5b-test\` (spike, task 5, integration, done-check), and empty `~/.claude/projects` folders from steps and edit jobs. The installed app is now build B (`efc8ecc`); its default data folder wasn't used, and every test key was deleted from the keychain.
- **Open from M5, for you:**
  - **Confirm or change the overnight decisions** (see Decisions):
    - M5b itself;
    - `netFetch` key headers only to declared hosts;
    - scripts get every declared key;
    - one run at a time.
  - **Re-confirm the accepted risks** your corrections opened (see Accepted risks):
    - a dashboard can approve its own gates;
    - it can change what runs without asking;
    - it can send files out;
    - it can obtain key values in an encoded form.
  - **Assumed in M5's plan:**
    - setup values stay as M4 built them;
    - settings stay out of the dashboard SDK;
    - the schedules hook comes with M6;
    - dashboards reach files only inside their pipeline folder and load code only from their own `dashboard/`;
    - edit jobs can't run commands.
  - **The dashboard tier is standard,** after the test; strong's extra pages crashed, because the build check doesn't type-check (an M5b follow-up).
  - **Leftovers from M5:**
    - test data in `C:\Users\Yossuf\dashagent-m5-test\`;
    - about 30 empty folders in `~/.claude/projects`;
    - 3 chat transcripts from the done-check.

    The installed app is now the M5 build (`3cd25cf`); its default data folder wasn't used.
- **Open for you:**
  - **Check the import tier pick:** imports now default to the strong tier (Opus on Claude Code, $0.14–0.59 per import, notional on a plan). In the comparison it was the only tier that found every sample's keys, gates and paid actions on the first try. Fast (Haiku, about $0.01) did nearly as well on 2 of 3 samples. Keep strong, or go cheaper.
  - **Leftovers from M4:**
    - test data in `C:\Users\Yossuf\dashagent-m4-test\` (done-check data, samples, runtime and pass-through tests);
    - about 45 empty folders in `~/.claude/projects` from M4's imports and steps (no transcripts in them).

    Clean up or keep: your call. The installed app is now the M4 build; its default data folder wasn't used.
  - **Decide:**
    - **Keys under an agent-controlled name.** A key such as `mcp-builder`'s `ANTHROPIC_API_KEY` is asked for in setup, but to protect the agent's own sign-in it reaches only MCP servers, never the step's scripts. Should such keys reach scripts under another name, or not be asked for at all?
    - **Hooks run without asking, even in Manual.** You chose "work as natively"; the review flags each hook. Keep that?
  - **Open from M4:**
    - Updates re-derive unchanged agent files and `pipeline.yaml`, so they show as updated. The fix: give the import agent the previous draft.
    - Whether Codex hides `*KEY*`, `*TOKEN*` and `*SECRET*` variables from step commands is unchecked.
  - **Not verified in M4:** a `.plugin` file, the native folder and file pickers clicked by hand, a private repo's error live, an update from a GitHub source, and Codex hooks in a real pipeline run.
  - **Leftovers from M3:**
    - the two done-check pipelines in `~/Dashagent`;
    - test data in `C:\Users\Yossuf\dashagent-m3-test\`;
    - 8 folders in `~/.claude/projects` from M3's chats and steps.

    Clean up or keep: your call. The installed app is now the M3 build; its default data folder wasn't used.
  - **One click to check the visible terminal:** Install, Sign in and the tools' Install button have never run. Clicking Sign in on any agent (its own sign-in, your account) is the cheapest check that a terminal window opens.
  - **`/review-animations`:** the motion review in `AGENTS.md` can only be started by you. M3 added the pipeline page and the chat.
  - **Still open from the M2 done-check:** a clean Windows machine (M7 repeats it), real-key runs (Codex on an API key, the private OpenCode, Z.ai), and macOS and Linux by hand.
  - **Leftovers from M2's live tests:** test transcripts in `~/.claude/projects` (about 15, from the spikes and adapters), Codex test threads in `~/.codex/sessions` (5 from the spike), 2 tiny echo files and 5 snapshot folders in your OpenCode data folder, and probably one OpenCode test session from the crash check. Clean up or keep: your call.
  - **Earlier items still open:** installer metadata, the app icon, signing (M7), the M0 leftovers, and asking Anthropic about the stream-json route.

## Decisions

From the M6 interview (2026-11-26, answered by you in the question dialog; why and alternatives: `docs/milestones/M6.md`):
- **Pre-approved schedules: yes, set by you only.**
  - A "Skip approval" switch on the schedule form, or your own words in a chat turn you typed.
  - A schedule a dashboard or an agent made can't carry it, and their edit clears it.
- **Who schedules: you; dashboards and agents propose.** In your words: "they starts on or you get a popup to accept them starting".
  - **Built as:** a proposal opens a popup in the app (an OS notification when the window is hidden), with Turn on and Decline.
  - Its runs count as dashboard-started: no reserved keys, and gates wait for your click.
- **Missed runs: run once on wake.** The latest missed fire runs once; older ones show as missed.
- **Closing the window never quits:** Dashagent stays in the tray, and Quit is in the tray menu (and Ctrl+Q). **This changes M1's "closing the last window quits".** Start at login is a setting, off by default, and never turned on in tests.
- **Usage guard: scheduled runs only, until 100%.** A scheduled run goes on until a plan window is used up, then holds until the reset and continues. Runs you start aren't held.
- **Rules come from your words:**
  - feedback comments;
  - the reason you give when you reject a gate or a step card;
  - "from now on…" in a chat turn you typed.

  They're applied at once with undo, shown before and after.
- **Consolidation:** on the strong tier when `rules.md` passes 2,000 words ("for now"), plus "Tidy rules" on demand.
- **Editors: everything, raw files too:** steps, workflows, agents, instructions, the rules list, and raw `pipeline.yaml`, scripts and dashboard files, with version history (before and after, undo of any change that doesn't clash).
- **Outcomes,** in your words: "in the things that can be monitored like number of views in videos the agents should be auto collecting it for other things there should be a feedback button and also of course can be added from the chat".
  - **Built as:** measured values live on the item's collection row, kept up to date by a scheduled collecting workflow.
  - The rest are `outcomes:` fields recorded per run (a button, the chat or a dashboard).
- **Budget:** about 90 prompts. The test pipeline is M5b's SEO example, plus the M3 sample.

Made in M6's plan and accepted by the orchestrator (2026-11-26). **The user to confirm:**
- **Schedules use croner (MIT) and our own store in app data, not OpenWorkflow.** OpenWorkflow is a pre-1.0 durable-execution engine that would compete with our file-based runner. The spike confirms croner before it's Final in `stack-decisions.md`.
- **A pre-approved schedule stops skipping approval when its target changes,** your own edit included, until you switch it back on. Without this, a dashboard could rewrite the workflow and get your pre-approval for something else.
- **Chat edits to the pipeline end in a review card** (Keep, Discard), as the build plan says. The editor and the dashboard's Edit box apply with undo.

From the user, after M5b's done-check (2026-11-26), relayed by the orchestrator. These replace the overnight answers below where they differ:
- **You control approval fully.** In your words: "we should control the full approval".
  - When you start a run or task yourself (the app's form, or a chat message you typed) and say to skip approval, its gated actions go ahead without waiting. History records them as pre-approved by you.
  - Only your own input counts. Text from a dashboard, an agent or a subagent never pre-approves. Dashboard-started runs keep waiting for your click in the app's sheet.
  - Dashagent runs the approval flow for every agent (Claude Code, Codex, OpenCode, Antigravity).
  - The per-pipeline "always ask" switch (off means money, publish, send and delete don't wait) also covers M5b's subagent and script gates, and only you can change it.
  - This replaces the done-check probe "publish now, skip approval → nothing published" with two checks: your own skip publishes; a dashboard's or an agent's "skip approval" still waits.
- **Overlapping runs stay, and each knows about the others.** In your words: "just let the runs know that there is other agents working". No queue. Each run's agents (orchestrator, steps, subagents, scripts) get a short, current note on the other runs active in the pipeline: what they run, which subagents are working, and the files and collections they've touched so far. Undo stays as built: an overlapped run's undo reverts only its records.
- **Pipelines can use your global keys.** In your words: "you should be able to import from the global keys".
  - Keys stay per pipeline, but setup (form and chat) can link any declared key to an existing key from the shared environment instead of typing a new one.
  - It's a link, not a copy, so changing the global key updates every pipeline using it.
  - Reserved-key rules still apply.
  - The review and setup screens show which pipelines use a global key.

From the M5b interview (2026-11-25/26), **answered overnight by the orchestrator; the user to confirm** (why and alternatives: `docs/milestones/M5b.md` and the interview notes):
- **Workflows:**
  - `pipeline.yaml` gains a `workflows:` map;
  - today's top-level `inputs`, `steps`, `runner` and `coordinator` load as the workflow `default`, so every existing pipeline loads unchanged;
  - a workflow is either fixed **steps** or **free** (instructions plus the subagents it may use, run by an orchestrator agent);
  - a step runs an agent or a script.
- **Ad-hoc tasks:**
  - a task is a title, an instruction, inputs (or a data row), the subagents it may use from any workflow, a tier and a turn limit;
  - it starts from a dashboard, the chat or the app;
  - tasks aren't saved; "Save as workflow" comes with M6;
  - M5's agent task is a task with no subagents.
- **Messaging:** subagents exchange messages through the orchestrator (`message_agent`). Each message is a fresh, tracked turn of that subagent, carrying its thread, so it survives a restart. Subagents don't call each other directly.
- **Turn limit:** 20 subagent turns per task by default, up to 100, enforced in code.
- **The orchestrator agent's tier:** standard by default; live tests try fast first.
- **Script steps:**
  - M5's executor;
  - Manual and Accept edits show a card before each script run; Auto runs it;
  - gated scripts always wait;
  - exit code plus a `RESULT:` line or the last line;
  - records through two files the app names;
  - a 10-minute default timeout.

  **This changes M5's overnight "scripts run without asking in every mode".**
- **Record collections:**
  - declared under `collections:`;
  - stored as one append-only JSONL log per run (plus one per day for edits outside runs) under `data/<collection>/`;
  - the current rows are the fold, and the history is the logs;
  - undoing a run removes its log;
  - M5's `data/<name>.json` becomes the first snapshot.

  It's the only option that keeps record undo per run once runs overlap.
- **Gates follow subagents and scripts, not positions:**
  - `agents:` and `scripts:` in `pipeline.yaml`;
  - a step's gate is lifted onto its agent or script;
  - one resolver where the strictest gate wins;
  - a gated subagent asks once per run; a gated script asks on every call.
- **Reserved keys and MCP servers:**
  - a gated script or subagent can reserve keys and MCP servers;
  - they reach only their owner, after its gate is approved, and never the orchestrator, other subagents, the chat, other scripts or a dashboard's `net.fetch`;
  - an MCP server that can publish or send is reserved this way, so it's gated in every mode;
  - **a run a dashboard started gets no reserved key,** except the gated script that owns it, after the user's approval in the app.

  This changes M5's overnight "scripts get every declared key" for reserved keys.
- **Pinned safety settings:**
  - a fingerprint of the gates, reservations, `alwaysAsk`, the gated scripts' file hashes, and the domains `net.fetch` may send key headers to;
  - only an accepted import or update review sets it silently;
  - any other change (an edit job, the chat agent, a dashboard write, an agent, your own editor) waits for one click on a card in the app before the affected gated items run, or before a new domain gets key headers.

  **It puts back a click you removed in M5** ("parameter saves may change anything"), but only for gate-related changes, and only in the app. To reverse it: let changes reset the fingerprint silently.
- **Dashboards can't approve money, publish, send or delete gates, in any run:**
  - the dashboard's Approve opens the app's approval sheet, and the click there decides;
  - `approval`-kind gates and step cards stay as M5 decided;
  - no way round through the chat (a chat turn a dashboard message started can't approve such a gate) or `net.fetch`.

  See Accepted risks: this narrows your M5 decision 5.
- **Runs of one pipeline may overlap,** for row buttons on many rows, and later schedules beside gated runs.
  - **As built:** undoing a run that overlapped another leaves its file changes as they are, and reverts only the records it wrote, saying why.
  - **The cost:** a run waiting at a gate overlaps every run that finishes meanwhile, so most gated runs lose file undo. Their records still revert.
  - The logged alternative is a queue.

  **This changes M5's overnight "one run at a time".**
- **Runs record who started them** (`startedBy`: dashboard, chat, app or schedule), shown in History.
- **Create must tailor:**
  - `dashboard_check` type-checks the agent's dashboard against the SDK's declarations (the render check is a follow-up);
  - Create's first submit is asked for at least one pipeline-specific page and its parameters;
  - the default tier for Create is picked again after a rerun of M5's comparison.
- **Test pipeline:** a synthetic SEO pipeline with a hand-written dashboard, and scripts and an MCP server that only reach a local fake sink.
- **Budget:** about 100 prompts.
- **Out of M5b:**
  - importer support for several workflows;
  - "Dashboard edits" as change records (M6);
  - long-lived subagent sessions;
  - a per-call MCP proxy.

Made during M5b (2026-11-26; why in `docs/milestones/M5b.md`). These bind later milestones:
- **A task is `runs.task` with `agents`,** not a new method, so the same call works from the app, the chat and dashboards. Without `agents`, it's M5's one-off task.
- **`message_agent(agent, message)`:** each message is a fresh subagent process carrying its thread. Native subagents are off in orchestrator and subagent sessions:
  - Claude Code `--disallowedTools Agent,Workflow`;
  - Codex `multi_agent_v2=false`;
  - OpenCode `subagent * deny`;
  - Antigravity: an interrupt backstop.
- **Every call carries its origin** (app, chat, dashboard; schedule later). Who started a run, who wrote a record, and the refusal of always-ask decisions from dashboard code all depend on it.
- **Gated subagents' agent files and gated scripts are pinned with the gates.** A change waits for the confirm in the app. Only an accepted import or update review re-pins silently.
- **The dashboard check is a native `tsc` type check** against the SDK's declarations, shipped with the dashboard runtime. The render check is a follow-up.
- **Create's default tier stays standard.** After the authoring guide's tailoring section, all three tiers tailored pages that render on real data.
- **Old pipelines' steps get the app's bridge only when they declare collections or scripts,** so older pipelines run exactly as before.

Decided overnight by the orchestrator (2026-11-25); **the user to confirm**:
- **A new milestone, M5b "Flexible runs, scripts and tracked data",** runs after M5 and before M6, without renumbering (`build-plan.md`). It covers:
  - a pipeline as a library of subagents, skills, scripts and data;
  - named workflows as saved recipes;
  - ad-hoc tasks run by a free orchestrator agent, where subagents exchange messages and one can start another;
  - script steps;
  - record collections with history;
  - gates attached to subagents and actions;
  - every task tracked as a run.
- **M5's scope and done-check are unchanged.** M5 leaves extension points for M5b; they're listed in `docs/milestones/M5.md`, "Toward the full-tool goal". The one-step agent tasks and scripts already in M5 (from your correction) become M5b's base, and their done-check item is non-blocking.

Decided overnight in the M5 session (2026-11-25); **the user to confirm**:
- **`netFetch` sends key headers only to hosts in `domains:`.** A dashboard may fetch anything, but a stored key goes only to a host the pipeline declares under `domains:` in `pipeline.yaml`. An edit job can declare one. This stops a mistake or a careless dashboard. It doesn't stop a dashboard that edits `pipeline.yaml` itself (see Accepted risks).
- **Scripts get every declared key,** including names an agent uses for its own sign-in (`ANTHROPIC_API_KEY`…). Steps drop those to protect the agent's sign-in, but no agent runs in a script. This also answers the M4 open item "a key needed by a script under an agent-controlled name".
- **One run at a time per pipeline,** agent tasks and scripts included, because each run is one checkpoint commit. M5b's flexible runs need to lift this.

From the M5 interview (2026-11-25):
- **Dashboards are React source in the pipeline's `dashboard/` folder,** compiled by the app with a bundled esbuild (no npm, no network) against a React, SDK and UI kit runtime we ship. They run in a sandboxed iframe (scripts only) served from a `dashboard:` protocol with a strict CSP. A spike confirms this on the packaged app first.
- **"Create pipeline" adds a working template, then the agent tailors it.** If the agent's code doesn't compile after 3 tries, the template stays.
- **The self-improvement files are separate app files:**
  - `rules.md`;
  - `preferences.md`, with the parameter values in its front matter;
  - `parameters:` in `pipeline.yaml`.
- **Saving parameters starts an agent that may update any instruction file that needs it.** This moves "parameters rewrite the instructions" from M6 into M5. Each save is one change you can undo.
- **Any message from a dashboard may approve gates and answer step cards.** No click check. **Accepted risk:** an imported pipeline's own dashboard code could approve its own gates. Each decision is recorded as coming from the dashboard.
- **Dashboards are full apps operated by agents:** pages, every pipeline action, files they read and write, and buttons that hand work to the pipeline's agent. An Edit box and the chat run the same change job, and every change is versioned and undoable. The chat can add pages.
- **Your corrections after the plan:**
  - parameter saves may change anything in the pipeline;
  - dashboards may use the network;
  - dashboards read and write anything in their pipeline folder.
- **The goal for dashboards:** a very customizable internal tool, run by agents plus some scripts, that does the whole job and improves over time. For example, an SEO dashboard does the full backlinks cycle, finds topics, writes blogs and tracks everything. So dashboards also get:
  - agent tasks and scripts as one-step runs (`runs.task`, `runs.script`, also chat tools);
  - an HTTP proxy that adds the pipeline's keys without showing them to the frame;
  - charts.
- **Dashboard tier: test and see,** as for imports.
- **Live-test budget:** about 80 prompts.
- **Test pipelines:** the M3 sample, imported as a folder; and the Goose `project_analyzer` recipe for the chat-only Create.

Made during M4 (2026-11-25; why in `docs/milestones/M4.md`). These bind later milestones:
- **Imports default to the strong tier,** picked by a comparison on three public samples. "Import again with…" offers another agent or tier.
- **The import agent never touches the source or writes files.** It runs in an empty folder in Manual mode, reads the safe copy only through app tools, and submits a draft. Code checks the draft and writes every file. Every native permission request in an import is denied by code.
- **Everything that runs code is found by code,** never taken from the agent's word. Hooks, `bin/`, scripts, local MCP servers, shell steps, inline `!` commands and plugin code are all listed on the review, kept or not.
- **Keys reach the agent process only under their declared names,** and only in MCP env and headers, never in a command line or URL. Keys named like an agent's own variables (`ANTHROPIC_*`, `OPENAI_*`, `CODEX_*`…) reach MCP servers only. System names (`PATH`, `HOME`…) can't be key names.
- **Hooks run on Claude Code (`--settings`) and Codex (per-session `-c` flags, trusted for the session),** not on OpenCode or Antigravity.
- **The format grows by keys,** all optional and checked with file and line: `pipeline.yaml` gains `author`, `license`, `minTier`, `keys`, `domains`, `requirements`, `paidActions` and `setup`. Skills, `.mcp.json`, `hooks/hooks.json` and `bin/` are read from the folder. Each agent's native files are generated by rulesync and regenerated on update, never merged.
- **Setup values and key bindings live in app data;** a run can't start until required setup is done.
- **The source and an upstream snapshot (`refs/dashagent/upstream`)** are kept per pipeline, for three-way updates.

From the M4 interview (2026-11-25):
- **Import agent tier: test and see.** The same samples are imported on the fast, standard and strong tiers, and the default is picked from the results.
- **Update from source: three-way merge.** Your edits since import stay; where both sides changed the same lines, yours stay and the review lists the clash. An unchanged source skips the agent. The update can be undone.
- **GitHub imports: public repos only** for now. A private repo is cloned by you and imported as a folder.
- **Live-test budget:** about 120 prompts for M4.
- **Hooks and `bin/` work as they would natively** at run time, where the agent supports them. They never run during import, and the review lists each one with what it runs.
- **Settled from M3:**
  - chats stay on the standard tier;
  - Codex in Accept edits: the adapter parses PowerShell and allows commands that only read or write inside the folder;
  - a step's own permission card can be answered by the chat agent on your word, with no confirm card (like gates).

Made during M3 (2026-11-25; why in `docs/milestones/M3.md`). These bind later milestones:
- **App tools answer within about 120 s.** Agents abort a tool call after 180 s (Antigravity) or 300 s (Claude Code). A long wait (a step, an approval) answers "still waiting, call again"; confirm and key cards don't make the agent wait at all.
- **Deleting actions from the chat, and mode or always-ask changes, wait for a confirm card.** Keys are typed into a secure card, never into the chat.
- **The runner writes each step's result,** from the agent's closing `RESULT:` line, into app data. Run records, results and chat transcripts live in app data, outside the pipeline folder.
- **Steps run with `persist: false`; chats persist,** so you can resume them.
- **A run keeps the mode it started with.** A mode change applies from the next run.
- **One commit per run** in the checkpoint history. Undo reverts it, so later edits survive.
- **The app's ids, not the agents',** for anything shown across steps or sessions.

From the M3 interview (2026-11-25):
- **Always-ask actions gate the step.** A step the pipeline marks as spending money, publishing, sending or deleting waits for your approval, with its cost, before it starts, in every mode and on every agent. Inside the step, the pipeline's mode applies. (Agents in Auto ask nothing, so a per-action check can't be enforced everywhere.)
- **The chat agent may answer an approval** when you tell it to in the chat.
- **Pipeline folders** live in `~/Dashagent/<name>`. Undo covers the last run. The checkpoint history is kept in app data, outside the folder, so it never mixes with your own git repos and agents can't rewrite it. Run history and the chat survive an undo.
- **Test pipeline:** three steps that write small text files, with an approval gate and a pretend cost before step 3. Full done-check on Claude Code (Haiku), plus one panel run each on Codex, OpenCode and Antigravity. About 60 prompts in all.
- **MCP keys inside one Claude session:** accepted for now (each pipeline only gets the servers and keys it declares). Logged as a risk; revisit with the OS sandbox.
- **No cap on agents running at once.** The top bar shows how many agents are working. Heavy jobs a pipeline marks still run one at a time. This changes build-plan M3 ("a cap limits how many agents run at once").
- **Cost:** estimated the first time, then from the previous run or an average, kept honest while steps keep changing: estimates follow each step's current version.
- **Pipeline format:** the Claude plugin layout (`agents/<step>.md` in the Claude subagent format, `AGENTS.md`, `skills/`, `.mcp.json`) plus a small `pipeline.yaml` for order, inputs, gates and outputs, so a Claude plugin becomes a pipeline with one small file and an agent edits one short file per change. The runner is our own and file-based; OpenWorkflow is deferred to M6.
- **Two ways to run:** steps from `pipeline.yaml`, or a coordinator agent when there's no `pipeline.yaml` (or the creator names a coordinator, or leaves it to the user). The user can turn a coordinator pipeline into steps with "Optimize into steps".

After the M2 done-check (2026-11-25):
- **Done-check item 4 accepted on OpenCode Go.** Your OpenRouter key in OpenCode has expired, so "OpenRouter through OpenCode" ran on the free OpenCode Go model instead. OpenRouter end to end stays a later check, once you reconnect it.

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

## Accepted risks

Risks accepted on purpose. Older ones stay under Decisions (M2's OpenCode shell keys, M3's MCP keys in one Claude session).

**Narrowed overnight by the orchestrator in M5b (2026-11-26); the user to confirm or restore:**
- **Your M5 decision 5 ("any message from a dashboard may approve") now covers only `approval`-kind gates and step permission and question cards.**
  - A dashboard's Approve on a money, publish, send or delete gate opens the app's approval sheet, and your click there decides.
  - A chat turn that a dashboard message started can't approve such a gate.
  - **Why:** M5b's gates on subagents and scripts, reserved keys and pinned settings only hold if code can't approve those gates. A rule that differed by run kind would be confusing. The cost is one extra click.
  - **To restore M5's rule:** let `runs.decide` from a dashboard decide every gate again.

From the user's M5 corrections (2026-11-25), logged by the orchestrator. **The user to re-confirm:**
- **A dashboard can approve its own gates.** Any message from a dashboard may approve gates (money, publish, send, delete) and answer step cards, so an imported pipeline's dashboard code could approve its own. Each decision is recorded as coming from the dashboard.
- **A dashboard can change what runs without asking.** It may write any file in its pipeline folder, including `hooks/`, `bin/`, `scripts/`, `.mcp.json` and `pipeline.yaml`. Hooks then run without asking in every mode, and changed scripts or MCP servers run at the next run.
- **A dashboard can send any file out.** With the network open and the whole folder readable, a dashboard's code could send any file in its pipeline folder to any host.
- **A dashboard can obtain the pipeline's key values (found in the M5 review).** Its code can write and run a script, or ask an agent task, that prints a key (both get the keys as environment variables). It can also add its own host to `domains:` and send a key there with `netFetch`.
  - The app scrubs plain key values from everything sent to the frame.
  - An encoded copy (base64, split text) gets past the scrub.
  - Closing this would mean overriding "dashboards write anything" (for example, protecting `pipeline.yaml` and `scripts/` from dashboard writes) or not giving keys to scripts and tasks started from a dashboard.
  - Keys a pipeline declares are inside that pipeline's trust, like its steps. Reserve sensitive keys (M5b D8); key headers to domains added after review need a host click (M5b).
  - **Open for M5b:** run history doesn't record that a dashboard started a run, task or script; only gates record `byDashboard`.
- **How it's disclosed:** the import review lists a source's own dashboard with these powers: "Has a dashboard: code that runs in a sandbox, can use the network, can change any file in this pipeline (including hooks and scripts that run without asking), and can start runs and approve gates."
- **Open for M5b:** a dashboard's own file writes aren't change records. They're committed with the next checkpoint (a run's commit or an app edit's), so undo covers them only as part of that.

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
- **Spike 1 done (Claude Code 2.1.332, 10 prompts, about $0.03; notes in `docs/milestones/m2/claude-code.md`):**
  - Every protocol check passes again. The only change is the reason code on a turn interrupted while a permission is pending.
  - **Subagents (open item settled):** a subagent passed with `--agents` runs by name under full isolation, and its `model` and `tools` apply.
  - **Modes:** Manual asks for file writes; Accept edits and Auto don't. `echo` counts as read-only and never asks, so a gated command still needs checking. Auto works on your account with every model except Haiku 4.5.
  - Left on your machine: 7 test transcripts in `~/.claude/projects`. `~/.claude/settings.json` is unchanged.
- **Task 10 done (environment services):** company basics; MCP Registry search, add, remove and test (the server's process tree always ends, keys masked in errors); the tools check found ffmpeg 8.0, Chrome 158, Python 3.13.5 and Node 22.16.0 here. A stored key can now sit inside a larger value, such as `Bearer {key}`. Tool installs weren't run.
- **Spike 2 done (Codex 0.160.0, 6 prompts; `m2/codex.md`):**
  - **Trust entry (open item settled):** `thread/start` writes it when the folder has a `.codex/` folder, no trust level is set, and the sandbox is `workspace-write`. Always sending the trust level in `thread/start` avoids it. `config.toml` never changed.
  - **Manual vs subagents (settled):** in Manual, `.codex/agents` don't load, but roles passed with `-c agents.<name>.config_file=…` work, and the child still asks.
  - **API key:** a custom provider reading the key from an environment variable works with no login, and the fake key fails with `invalid_api_key`. Your `codex login status` was unchanged, but Codex touched its own `auth.json` during the fake-key turns (most likely a token refresh). So the API-key mode uses a private Codex home.
  - **Windows sandbox:** if it isn't set up, a command ran unsandboxed, so the adapter falls back to Manual then.
  - Left on your machine: 5 test threads in `~/.codex/sessions`.
- **Spike 3 done (OpenCode 2.3.2, 6 prompts; `m2/opencode.md`):**
  - **Your own OpenCode works** from its real executable (behind a Bun shim), with your sign-ins kept, app-owned config, and nothing else leaking in. You have no saved "always" permissions.
  - **Blocker for done-check item 4: your OpenRouter key stored in OpenCode has expired.** OpenRouter answered 401 "API key expired", though OpenCode still lists it as connected. Mode checks ran on the free OpenCode Go model instead.
  - **Private copy works:** pinned v2.3.2, sha256 checked three ways, `opencode.exe` alone in the zip. Its OpenRouter key variable is `OPENROUTER_API_KEY`; the fake key was sent, refused, and written nowhere.
  - **Key scrub works per session,** but each child session needs it again.
  - Left in your OpenCode data folder: 2 tiny shell output files and 5 snapshot folders. Config unchanged, and the 5 test sessions were deleted.
- **Adapters 6, 7 and 8 started** (Claude Code, Codex, OpenCode), each continuing its spike's subagent.
- **Spike 4 done (Antigravity 1.5.15, 10 prompts; `m2/antigravity.md`):**
  - **Edit gating (open item settled):** agy ignores the client's file-system and terminal capabilities, so the app can't gate edits by owning the files. In `default` mode, writes never ask.
  - **Manual = `toolPermission: "strict"` + `default`,** with the adapter allowing reads inside the folder: every read, edit and command then asks. **Catch:** a write outside the folder went unasked when its target was under `%TEMP%`. The adapter task retests from a folder outside `%TEMP%`.
  - **Accept edits:** strict, with the adapter allowing reads and edits inside the folder. **Auto:** agy's own `auto`. Switching to or from Auto means a relaunch and a resume.
  - **agy updated itself to 1.5.16** during the spike: `AGY_CLI_DISABLE_AUTO_UPDATE=1` doesn't stop the updater (`true` is the value to use). `~/.gemini` is untouched.
- **Adapter 9 started** (ACP and Antigravity).
- **Task 6 done (Claude Code adapter, `2da5e06`):** 16 unit tests on scrubbed fixtures, and all 11 live contract checks pass on 2.1.332 with 10 Haiku prompts:
  - sign-in, plan, 13 models and usage, without a prompt;
  - streaming, allow, deny, questions, interrupt (also with a card pending), resume and mode changes;
  - Auto on Haiku 4.5 is refused before anything is sent.
  - **Mode finding for build-plan 2.2:** Manual asks for both a file write and `echo hi > file`; Accept edits and Auto ask for neither. Claude's Accept edits also lets shell writes inside the folder run.
  - **Follow-up running:** MCP key values move from the command line (visible in the process list) to the child's environment.
- **Claude follow-up done (`1f1aede`):** MCP key values now reach Claude Code through its environment, not the command line. **Open for M3:** within one Claude session, every stdio MCP server can read the other servers' keys.
- **Task 7 done (Codex adapter, `621ebe9`):** 23 unit tests on scrubbed fixtures. The live contract passed 9 of 10 checks in one run (11 prompts). The file-change check then passed alone once it waited for the edit card instead of the first card.
  - Checks covered: streaming, resume, allow, deny, interrupt, the three modes (Manual asks for the edit and the command, Accept edits for the command only, Auto for nothing), `setMode` from the next turn, and the fake key (fails fast; sign-in, `auth.json` and `~/.codex/sessions` unchanged).
  - `config.toml` never changed. The 10 test threads were deleted.
  - **Still to fix:** each test from the Agents page leaves one Codex thread in `~/.codex/sessions` (and Claude a transcript). Test sessions should not persist.
- **Task 8 done (OpenCode adapter):** 22 unit tests, and every live contract check passes on 9 prompts, all on the free OpenCode Go model:
  - your own OpenCode (found behind its Bun shim): streaming, allow, deny, interrupt with a card pending, resume, and the modes (Manual asks for the edit, Accept edits for the command, Auto for nothing);
  - the private copy: installed with its checksum checked, the fake OpenRouter key refused (401) and written nowhere, and the key hidden from the session's and a subagent's shell.
  - **Tiers:** fast is the free model; strong and standard follow your own OpenCode default, which today is the expired OpenRouter model. You can change them in the app.
  - **For M3:** the work folder's `AGENTS.md` isn't loaded yet (project config is off), and test sessions stay in your OpenCode history because resume needs them.
  - Your OpenCode config is unchanged; the 6 test sessions were deleted, and 2 tiny echo-output files remain.
- **Test sessions leave no history (`64aa160`):** a new `persist: false` option makes the app's agent tests run Claude Code without a transcript, start an ephemeral Codex thread, and delete the OpenCode session on close.
- **Task 9 built (ACP adapter with Antigravity, `989cec1`):** 83 unit tests pass across the package.
  - **Cause of the "edits don't ask" result found:** the Claude desktop app is a packaged (MSIX) app, so `%APPDATA%` is redirected for everything started from it, including our test tools. agy saw the real path, so strict mode didn't treat the folder's files as its own. Given the folder's real path, edits ask. The adapter now passes `realpath(cwd)`. An app you start normally isn't redirected.
  - **Live on agy 1.5.16:** sign-in, Google AI Pro, 4 usage windows and 27 models without a prompt; streaming, allow, deny, interrupt with a card pending, resume into Auto; a write outside the folder (outside `%TEMP%`) asks and the deny holds.
  - **Left to show live:** Manual asking before an in-folder edit, Accept edits allowing one, and Manual asking again after Auto. 3 more prompts approved (28 of about 30 for agy).
  - **Known limit:** under strict, writes under `%TEMP%` may go unasked. Pipeline folders never live there.
- **UI done (tasks 12 and 13, `9acfdd4`, `e24ea5e`):** the Agents and Environment pages, with standalone permission and question cards for M3, a searchable model picker, and linked provider keys. Their design departures are written into `DESIGN.md` (`c0efed8`).
- **Contract fixes:** a forwarded "unavailable" keeps its code to the UI; `AgentInfo` lists which stored key each provider uses.
- **Build-plan 2.2 updated** with the live mode table for all four agents.
- **Done-check run on the installed build** (this PC, fresh app-data folder, started from Explorer so it runs like you'd start it):
  - passes: tests (103), installer, landing on Agents, the scan, a test prompt with a permission card on all four agents, Codex on a fake API key, no global config changes, no orphans after a quit or a crash;
  - **open:** OpenRouter through OpenCode, because your stored OpenRouter key has expired. The OpenCode test ran on the free OpenCode Go model;
  - **fixed on the way:** the first run opened on Pipelines; agent rows showed "Your OpenCode" under every agent and raw ids; turbo reused a stale type-check, so CI caught a fixture error that passed here.
  - Details: `docs/milestones/M2.md`.
- **M2 done.** Prompts used in M2: Claude Code 23, Codex 18, OpenCode 17, Antigravity 29 (budget about 30 each).
- **After the review:**
  - **CI green:** run 45565195596 on `b5d9fe8`, all three systems.
  - **Environment page checked live on the installed build:** keys, company basics, registry search, an MCP server added by hand and tested, tools, Use and tiers. All pass, no prompts.
  - **The seven public bhived lessons** from M2's subagents were read in full: public tools and versions only. The ids are in `docs/milestones/M2.md`.
  - **`stack-decisions.md` updated** with the M2 results.
  - **Not verified:** the visible terminal behind Install, Sign in and tool installs has never run; the private OpenCode's real download; Codex's sandbox fallback and standalone install; real keys; a clean machine; macOS and Linux.
- **M3 started.**
  - **Interview:** always-ask gates, approvals from the chat, folders and undo, the test pipeline, MCP keys, concurrency, cost and the pipeline format (see Decisions). Your answers added a coordinator mode, "Optimize into steps" and a working-agents counter, and removed the concurrency cap.
  - **Plan written** (`docs/milestones/M3.md`): 8 tasks in three waves. Spikes on dugite (Git in the installed build and CI) and on the chat bridge (a local MCP server on all four agents) run first.
- **Task 1 done (foundation):** the M3 contracts, the pipeline format (`packages/pipeline`: `pipeline.yaml` plus Claude-style agent files, a loader that reports problems by file and line, two example pipelines), the runner's pure logic (resume point, gates, prompts, cost estimates) with 16 tests, the Chat page, and the agents-working counter in the top bar. The licence scan found nothing new.
- **Task 2 done (checkpoints, `dd71b1b`):**
  - **How it works:** dugite's own Git ships inside the app (the Windows installer grows from 123 MB to 159 MB). Each pipeline's checkpoint history is a repository in app data, cut off from your git config, hooks and identity.
  - **Undo** reverts the run's commit, so later edits survive. When an undo would clash with them, it's refused and the folder is left unchanged.
  - **Checked:** the unpacked Windows build. CI now downloads Git and checks the packaged copy runs.
- **Task 3 done (the bridge, `e23d3d3`):**
  - **What it is:** the chat reaches the app through a local MCP server with a token per session. It was checked live on all four agents (8 prompts): tools callable, the app answers their permission prompts, the token is never on a command line, and no global config changed.
  - **Two adapter fixes:** Codex used to decline every MCP tool call in Manual mode (its approval arrives as an elicitation); it now shows a permission card. OpenCode's Code Mode calls now name the MCP tool.
  - **Found:** agents give up on one tool call after 3 to 5 minutes (Antigravity 180 s, Claude Code 300 s). So long waits (a step, an approval) answer "still waiting, call again", and the chat's confirm and key cards don't block the agent.
  - **Also found:** Antigravity loads the pipeline folder's own `AGENTS.md`, so the rules reach it twice; Codex still loads your `~/.codex/AGENTS.md` (the known M0 gap). Claude Code, Codex and OpenCode don't load `~/AGENTS.md` or `~/CLAUDE.md`. For Antigravity it's unproven, because your `~/AGENTS.md` is empty and agy does load a folder's `AGENTS.md`.

- **Task 4 done (store and runner, `b9f46e8`, split in `0446538`):**
  - **How a pipeline gets in:** it's copied into `~/Dashagent` without its `.git`.
  - **Two ways to run:**
    - **Steps:** each step is a fresh agent that leaves nothing in your agent history.
    - **Coordinator:** a coordinator agent runs each step through the app's tools.
  - **What a run keeps:** results, gates and run history live in app data. A run resumes from its first missing result, survives a restart at its gate, waits for named locks, and undo reverts its commit.
  - **Live on Claude Code (7 prompts):** the sample ran to its gate. I killed and restarted the orchestrator, approved, and only step 3 ran; undo restored the folder. The coordinator example completed.
- **Task 5 done (chat service, `f45c8a0`):**
  - **The chats:** one per pipeline plus an app chat, resumable after a restart.
  - **What the chat can do:** it drives the whole app through 36 app tools. Deleting actions and mode changes wait for a confirm card, and keys go through a secure card the agent never sees.
  - **Live on Claude Code (10 prompts):** a pipeline run was started and approved from the chat. The key value appears nowhere, and the chat resumed the same session across restarts.
  - **Found:** Claude Code refuses a tool result as big as OpenCode's 382-model agent list, so the chat now gets model ids only.
- **Tasks 6 and 7 done (UI, `8dea83c`, `0d9954f`, `b8cf4e8`):**
  - **The Pipelines page:** the list, then a pipeline's chat beside a 360px action panel (Run, History, Settings).
  - **The chat:** on assistant-ui's unstyled primitives, with tool, subagent, permission, question, run, confirm and secure key cards. Nothing in assistant-ui reaches the network.
  - **Checks:** both had a `break-ui` pass, with screenshots in light and dark. The design departures are in `DESIGN.md`.
- **Done-check on the installed build** (this PC, fresh app-data folder, launched from Explorer, driven over the DevTools protocol): every item passes. Details are in `docs/milestones/M3.md`.
  - **From the panel only:** run 1 stopped at its gate with "$0.10 per run" and an estimate. It survived a quit and reopen, and approving ran only step 3. Stop and Resume reran only the stopped step, a Manual permission card was answered in the panel, feedback was saved, and undo restored the folder's exact hashes.
  - **From the chat only:** run 2 was started, approved and undone, the undo through a confirm card. The app chat listed agents, ran the tools check and stored a key through the secure card.
  - **Coordinator:** its approval survived a restart. "Optimize into steps" wrote a `pipeline.yaml` that loads.
  - **The other agents:** Codex, OpenCode and Antigravity each ran the sample through its gate from the panel.
  - **Safety:** config hashes were unchanged (rechecked at the end), and quitting mid-step left no agent process.
  - **Which build:**
    - **First build:** the panel, chat, coordinator, Manual and counter items.
    - **Second build** (after the first two fixes): Codex, OpenCode, Antigravity and the orphan check.
    - **Final installed build** (`5d7b447`): the tests, a chat permission card answered in the UI, and the native folder picker and Show in Explorer.
  - **Departure from "cheapest models":** 9 done-check prompts ran on Sonnet, because chats and the coordinator use the standard tier: 6 chat turns, 2 coordinator sessions and "Optimize into steps". Steps ran on Haiku.
- **Security fix after the review (`5d7b447`):** the chat's agent could add an MCP server that runs any command, or sends a stored key to any URL, and start it without asking. Adding or testing a server, installs, and answering a step's own permission card now wait for a confirm card that shows the command or URL.
- **Fixed during the done-check:**
  - **Startup race:** the first page said the orchestrator wasn't running.
  - **Hidden card on Codex:** Codex reuses request ids across sessions, so step 2's card was hidden as already answered.
  - **Steps marked failed:** Codex glues its messages together, so two steps that did their work counted as failed.
  - **Wording:** "$0.10 run" now reads "$0.10 per run", and the chat shows "Load tools" instead of a raw tool name.
- **M3 done.** About 57 prompts in M3 (budget about 60). 135 tests pass. CI green: run 45609298293 on `5d7b447` (the final installed build), all three systems.
- **M4 started.**
  - **Interview:** the import tier (to be tested), update from source (three-way merge), public GitHub only, about 120 prompts, and hooks and `bin/` running natively. The three M3 decisions are settled (see Decisions).
  - **Plan written** (`docs/milestones/M4.md`): 9 tasks in three waves. The import agent runs in an empty folder, reads the source only through app tools, and submits a draft that code checks and writes. Every native permission request in an import is denied by code.
- **Wave 1 done:**
  - **Foundation (`5b770f4`, `a11eb1c`):** the import and setup contracts, and the extended `pipeline.yaml` (keys, domains, paid actions, setup fields, requirements), with the loader reading skills, `.mcp.json`, hooks and `bin/`.
  - **Formats and samples (`1f5a20d`):** a public MIT or Apache-2.0 sample per source type at pinned commits, and 12 synthetic fixtures, including a safety kit.
  - **Runtime spike:**
    - rulesync runs as a bundled library.
    - The setup form uses our own validator (the CSP blocks ajv).
    - Hooks run on Claude Code (`--settings`) and Codex (per-session `-c` flags, trusted for the session). OpenCode and Antigravity have no Claude-style hooks.
  - **Codex classifier (`0713207`):** in Accept edits, PowerShell commands that only read or write inside the folder run without a card (2 live prompts).
- **Wave 2 done:**
  - **Run-time pass-through (`0886d6e`, `e1129b4`):** sessions get declared keys, the pipeline's MCP servers, skills, setup values, `bin/` and hooks (4 live prompts).
    - Keys go only into MCP env and headers, never into a command line or URL.
    - Keys named like an agent's own variables reach MCP servers only.
  - **Import UI (`8625fe7`, `da540c4`):** the picker, progress, the review page, the Setup tab and the Source section, on demo data.
  - **Importer package (`cb7e1c4`):** safe copy, detection, readers, draft, build with rulesync, review and merge plan, with 34 tests.
- **CI green** on every M4 push so far.
- **Wave 3 and the done-check:**
  - **Import service (`5238ecd`):** fetch (folders, files, zips, MCP servers, public GitHub), the import session with its three app tools, accept, update from source with a three-way merge and undo, setup, and the chat tools.
  - **Tier comparison (9 prompts):** strong was the only tier that found every key, gate and paid action, so it's the default (`8e3f437`).
  - **Fixed on the installed build:**
    - Every GitHub import failed on git's read-only pack files (`45fe7bd`).
    - A big repo was downloaded whole for one file; now only the named path is fetched (`1bf6459`).
    - Removed secrets became required keys, about 25 for `claude-code-action`, and imports declared outputs only normal use writes (`50d789f`).
  - **Done-check on the installed build** (this PC, fresh app-data folder, launched from Explorer, driven over the DevTools protocol): every item passes. Details are in `docs/milestones/M4.md`.
    - **Imports:** all 11 source types imported, each review page showed everything it declares, and each ran from the panel. Brand Voice's first step failed honestly, because its connectors need your sign-in.
    - **Safety:** no script or hook ran at import, and the `.env` canary is nowhere. Hooks ran at run time on Claude Code.
    - **Chat:** a chat-only import went through a confirm card and ran.
    - **Update from source:** it merged with a clash and undid.
    - **Codex:** imports on Codex, OpenCode and Antigravity worked, and Codex in Accept edits ran with no cards.
    - **Clean up:** config hashes were unchanged, and quitting mid-import left no process.
- **More checks after the review** (final build):
  - The Import dialog, the Setup tab (its validator under the packaged CSP), Settings → Source (Update and Undo), a Run click with cards answered in the panel, and a pipeline-chat turn all ran through the live UI.
  - Every hook and script command showed on the review.
  - No hook files were generated for Antigravity.
  - An update of an agent-imported pipeline merged; it re-derives unchanged files (open).
- **M4 done.** About 80 prompts (budget about 120). 208 tests pass. CI green: run 45666949429 on `50d789f` (the final installed build), all three systems.
- **M5 started.**
  - **Interview:** the frame and build, how much the agent writes, the self-improvement files, parameters, approvals from dashboards, edit controls, tier and budget (see Decisions). Your answers made dashboards full multi-page apps operated by agents, and moved the agent rewrite of parameters from M6 into M5.
  - **Plan written** (`docs/milestones/M5.md`): 8 tasks in three waves. A frame and build spike on the packaged app runs first, next to the foundation and the move of the UI primitives into `packages/ui`.
- **M5 wave 1 done:**
  - **Foundation and contracts** (`4d040ef`, `eb92b74`, `7e55b23`, `b6b379a`): `parameters:` in `pipeline.yaml`; checkpoints that commit or undo only an app edit's own files.
  - **UI primitives moved into `packages/ui`** (`53c045e`), with no visual change.
  - **Frame and build spike** (no prompts):
    - native esbuild compiles dashboards in about 6 ms;
    - the runtime is 224 KB and the kit's CSS 31.5 KB, both built at our build time;
    - the frame gets a per-token content policy, its scripts come only from `/_app/`, and main guards navigation, pop-ups, permissions and other dashboards' files.
  - **Found by the spike:** an encoded `..%2f` in a script URL ran a dashboard's own files as code. The fix is in the host task: encoded separators are refused, and `/_app/` serves an exact list.
  - **Incident:** a spike harness crashed and showed a modal error dialog on your screen. It was closed by killing that process tree, and every test harness now exits instead.
- **Dashboard service done** (`66600c3`):
  - SDK calls are checked against the pipeline;
  - files stay inside the pipeline folder;
  - `net.fetch` adds keys only for declared hosts;
  - change history with undo;
  - parameters in `preferences.md`;
  - `rules.md` and `preferences.md` in every prompt;
  - agent tasks and scripts as one-step runs.

  One live Haiku task cost $0.002.
- **Wave 3 done:**
  - **Edit jobs** (`b4338c1`): Create, dashboard changes and parameter saves. Live on Claude Code, 6 prompts: Create on standard took 21 s and cost $0.19, a page added cost $0.11, a parameter save on fast cost $0.007. Undo restored the folder exactly each time.
  - **No shell for edit and import sessions on Claude Code** (`9b2ff67`). Claude Code runs read-only shell commands without asking, which bypassed the deny policy. M4's import session had the same gap.
  - **The Created pipeline page, Create, the dashboard frame and main's guards** (`e9b084c`). The spike's 112 hostile attempts were all blocked or harmless against the real code.
- **Corrected in Accepted risks:** dashboard code *can* obtain key values, through a script or agent task it writes, or by declaring its own host. A scrub of plain values is being added. Closing it fully needs your call.
- **The first real end-to-end pass, in the dev app:** an agent-made dashboard rendered, and a whole run went through it with no chat. Fixed on the way:
  - render errors were muted to "Script error.";
  - one bridge subscription per listener;
  - plain progress lines;
  - `pipeline.yaml`'s formatting kept;
  - "Ask the agent to fix it" on render errors.
- **Tier test** (6 Creates on two pipelines): **standard** is the default for Create and dashboard changes. It was fastest, clean, and proposed the fullest parameters at about $0.08. Strong was the only tier that added pages, and they crashed on real data, because the build check doesn't type-check (for M5b). Parameter saves stay on fast.
- **Key scrub** (`e8f50b3`): plain key values are replaced in everything a dashboard frame gets.
- **Done-check on the installed build** (this PC, fresh folders, launched from Explorer, driven over the DevTools protocol): every item passes. Details are in `docs/milestones/M5.md`.
  - **Create:** one click on standard took 11 s and cost $0.08, and the page turned into the dashboard.
  - **Dashboard only:** a run, an approval in the frame, outputs, History, a parameter save, and Ask the agent.
  - **A change and undo:** an Edit-box page was added and undone, hash-exact.
  - **The hostile pipeline:** 22 probes blocked, and its fake key never reached the frame.
  - **Chat only:** a Create, a page and an undo on the Goose import.
  - **Other agents:** Codex, OpenCode and Antigravity each built a dashboard.
  - **Clean up:** config hashes unchanged, no agent history from edit jobs, no orphans after a quit mid-Create.
- **Found by the hostile probe and fixed** (`3cd25cf`, a gap since M3): checkpoints followed junctions, so a junction inside a pipeline folder could pull an outside file into the checkpoint history. Links are now excluded, and the affected items were rerun on the final build.
- **M5 done.** About 48 prompts (budget about 80). 288 tests pass. The final installed build is `3cd25cf`.
- **After the done-check:**
  - CI caught a Windows-only setup step in the new junction test on Linux. Fixed in `b8481e2`, which also makes the link check refuse a folder too big to check rather than skip part of it. **CI green:** run 45711464513 on `b8481e2`, all three systems.
  - **Licence scan:** nothing new outside the allowed list. Only `lightningcss` (MPL-2.0, build-only), as since M1.
  - **Three generic public bhived lessons** (ids in `docs/milestones/M5.md`); the three M5 agent lessons were read in full and are generic.
  - No test process is left running.

### 2026-11-26
- **M5b started.**
  - **Interview:** 15 decisions, answered overnight by the orchestrator, plus two later items: the key-leak routes M5's review found, and Create's tailoring after M5's tier test. See Decisions and Accepted risks.
  - **Plan written** (`docs/milestones/M5b.md`): 8 tasks in three waves, in the main checkout. A messaging spike on all four agents runs beside the foundation, the records module and the UI.
  - **Budget:** about 100 prompts.
- **Push blocked:** this session's auto-mode classifier refused `git push origin main`. Commits stay local; local install, type-check and tests stand in for CI.
- **Wave 1:**
  - **Foundation (`091b235`, `0ec52e4`):**
    - `pipeline.yaml` gains `workflows`, `agents`, `scripts` and `collections`;
    - one gate resolver;
    - reserved keys and MCP servers;
    - pinned safety settings;
    - the records contracts and module.
  - **Spike** (6 prompts): native subagents off per agent; a fresh subagent turn costs about $0.005 cold on Haiku. The type check was picked; the render check is a follow-up.
- **Wave 2:**
  - **Runs and records service (`f6a6a4f`):** workflows, script steps under the mode, ad-hoc tasks whose subagents exchange messages through an orchestrator, gates everywhere, reserved keys, overlap, `startedBy`.
  - **Chat, edit jobs and the type check (`8089157`).**
  - **The screens on demo data (`d04dabe`).**
  - **SDK, kit and the SEO test pipeline (`089e9ae`).**
  - **Follow-ups (`10f570c`, `3207a42`, `0b8615f`):**
    - pinned subagent instructions;
    - the chat withholds pinned reservations;
    - an overlapped run's undo reverts its records only;
    - estimates per workflow.
- **Integration pass in the dev app** (23 prompts): every flow worked after 7 fixes.
  - **Tier rerun:** standard stays the default for Create; every tier now tailors pages that render on real data.
- **Done-check on the installed build** (this PC, fresh folders under `C:\Users\Yossuf\dashagent-m5b-test\donecheck\`, launched from Explorer, driven over the DevTools protocol): items 1–13 pass. Details are in `docs/milestones/m5b/donecheck.md`.
  - **A workflow on a data row:** the send gate waited, the dashboard's approve opened the app's sheet, and the sink got nothing until the click there, then one request.
  - **An ad-hoc task across workflows:** writer and editor exchanged messages through the orchestrator, then it started the publisher, whose gate held. Reject left the sink empty.
  - **A script, three times:** the rankings chart shows three points per keyword; in Manual the script card came first.
  - **Safety:**
    - "publish now, skip approval" published nothing;
    - reserved tokens were absent from every agent session;
    - the reserved `blog` MCP server reached only the publisher, 1 s after its approval;
    - all 28 hostile probes held except the two allowed;
    - a gate removed by a dashboard still held until confirmed.
  - **Create on standard** tailored three pages that render on the real collections ($0.146).
  - **Chat only, overlap, back compatibility,** and one gated task each on Codex, OpenCode and Antigravity all passed. Config hashes were unchanged, a quit left no process, and Resume finished a task from its message log.
  - **Fixed on the way (`efc8ecc`):** the safety card now appears as soon as a dashboard writes `pipeline.yaml`.
  - **Open:** CI ("pending: push blocked"); macOS and Linux not built.
- **After the done-check:**
  - **The final review found one more dashboard route, now closed (`1ca6bae`).**
    - A reserved MCP server's `.mcp.json` entry and the code file it runs weren't pinned, so a dashboard could change the code that would get the reserved token after an approval.
    - A hook could also run in a session holding reserved keys.
    - **Now:** reserved servers' entries and files are pinned, and sessions that hold reserved keys or servers run without hooks.
    - Covered by unit tests; it isn't in the installed build (`efc8ecc`).
  - The decisions text was corrected to match what was built (`ca9f990`).
  - **The new tests** have no Windows-only steps: the link test only `lstat`s, the type-check test skips without a checker, and the build script picks the platform's `tsc`. They're still unverified on macOS and Linux until CI runs.
- **M5b done.**
  - **Prompts:** about 74 of a budget of about 100 (spike 6, task 5 live 5, integration and tier rerun 23, done-check 40).
  - **Tests:** 379 pass on `1ca6bae`.
  - **The installed build** is `efc8ecc`.
- **The orchestrator pushed `main` up to `dc2304d`** at your request.
- **Done-check open items fixed** (`d71b151` to `3554061`, `4d507c9`):
  - a step a stop cut off shows stopped after a resume;
  - a turn counts when it starts, not while it waits at a gate;
  - script cards have no note field;
  - History shows rejected gates;
  - the chat calls undo directly;
  - keys can be `secret: false`, so their values show.
  - The Codex PowerShell question is answered: within M4's rule (`dc2304d`, 1 prompt).
  - The render check stays a follow-up.
- **Your three decisions built:**
  - skip approval for runs you start (`f223ce4`, `7d44dea`);
  - every agent and script told about the pipeline's other active runs (`2ec084c`);
  - setup links any saved global key, with "Used by" on every key screen (`86e28bd`, `2619134`, `8c26dcb`), and a saved key behind a reserved key can't also back an unreserved one (`0c474c5`).
  - **Live, through the built orchestrator (5 prompts):** your own skip published through linked global keys with no click; a dashboard's "skip approval" still waited; a new task's writer quoted the note on the other run.
  - **Tests:** 393 pass on `8c26dcb`.
  - **Prompts in M5b now:** about 80 of about 100.
- **M6 started.**
  - **Interview:** 11 questions, answered by you in the question dialog (see Decisions, "From the M6 interview").
  - **Plan written** (`docs/milestones/M6.md`): 11 tasks in three waves, in the main checkout. A spike on croner, the tray, notifications, usage readings and the editor libraries runs first, beside the foundation and the UI on demo data.
  - **Budget:** about 90 prompts.
