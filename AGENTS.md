# AGENTS.md

[Name] (working name) is an open-source desktop app that imports agent workflows as pipelines and runs them on the user's own agents.
- What it is: `docs/product.md`
- What to build next (milestones M0 to M8): `docs/build-plan.md`
- Which libraries to use: `docs/stack-decisions.md`

Read only the parts your task needs.

## Hard rules
- **Agents:**
  - Run the user's own installed agent CLIs. Never ship a copy of Claude Code, Codex or Gemini, never sign in for the user, and never read their sign-in or token files (such as `~/.claude/.credentials.json`, `~/.codex/auth.json` or an agent's OAuth tokens).
  - An agent's MCP config (`~/.claude.json` and plugin MCP files, Codex `config.toml`, OpenCode and Antigravity config) is read only when the user clicks an import in Connect, only for the servers a pipeline needs, and its values go straight to the keychain.
  - No proprietary SDKs. In particular, don't use `@anthropic-ai/claude-agent-sdk`.
- **Licences:**
  - Dependencies must be permissive (MIT, Apache-2.0, BSD).
  - Never copy AGPL, GPL, SSPL, BSL, ELv2 or FSL code.
  - The app itself is Apache-2.0.
- **UI and chat:** every action works from the UI and from the chat. Either one alone is enough.
- **Platforms:**
  - Windows, macOS and Linux. Hands-on testing is on Windows.
  - Keep paths short, because Windows limits path length.

## Design
- **Simple, premium, very good UX:**
  - few screens, one clear primary action per screen;
  - calm layouts and fast responses;
  - useful empty states and keyboard shortcuts.
  - Think Linear, Raycast or Stripe's dashboard.
- **It must look nothing like AI slop. Never use "AI colors":**
  - no purple, violet or indigo themes, and no blue-to-purple gradients;
  - no gradient text, neon glows or glowing borders;
  - no sparkle icons, and no emoji as icons;
  - no glassmorphism blobs or decorative gradient backgrounds.
- **Instead:**
  - a neutral base with one restrained accent colour;
  - a real type scale;
  - 1px borders, small corner radii and minimal shadows;
  - light and dark themes.
- **Everything moves smoothly:**
  - state changes, panels, lists and dialogs animate;
  - animate transform and opacity only, at 60 fps;
  - short ease-out durations (about 150–250 ms), springs for drag;
  - every animation is interruptible;
  - `prefers-reduced-motion` is respected;
  - nothing janks or jumps on layout.
- **Design rules live in `DESIGN.md` at the repo root,** where Impeccable reads them. Write it in M1, before the first screen, and follow it everywhere, dashboard templates included.
- **Skills:**
  - use `impeccable` for any UI work;
  - use Emil Kowalski's skills for motion: `emil-design-eng`, `animate`, `choreograph`, `review-animations`;
  - use `break-ui` to test screens with worst-case data.

## Architecture
- **The layout:**
  - `apps/desktop`: the Electron app and React UI;
  - `apps/orchestrator`: the Node background service;
  - `packages/*`: manifest, agent adapters, importer, dashboard SDK, UI kit, shared types.
- **Dependencies point one way:** apps import packages, and packages never import apps.
- **The UI holds no business logic.** It talks to the orchestrator only through one typed API, defined in the shared types package.
- **Every agent sits behind one adapter interface.** Nothing outside an adapter knows an agent's protocol.
- **Small modules with one job each,** made of plain functions and typed data. Validate data at the edges: manifest files, messages between the app and the orchestrator, and agent output.
- **Keep it simple: don't over-complicate or over-engineer.**
  - Pick the simplest design that works today.
  - No speculative features, options, layers or abstractions. Abstract only when something is needed twice.
  - Clean code and good practice: clear names, consistent patterns, comments only where the code can't explain itself.

## Work fast
- **Before each milestone, follow this order:**
  1. **Interview the user.** List the decisions the milestone needs (product behaviour, design direction, money, anything hard to undo) and ask about them up front.
  2. **Write the milestone plan** in `docs/milestones/M<n>.md`:
     - the tasks;
     - which ones run in parallel and which use a worktree;
     - each task's files and done-check;
     - the milestone's Windows done-check.
  3. **Run the agents.** Then work without asking until the done-check.
- **Run independent tasks as parallel subagents,** one per task. Give each one its files, its goal and what done looks like.
- **Use git worktrees when they fit:** parallel subagents writing code in separate areas, or risky experiments. Small or sequential tasks work in the main checkout. Never let two agents edit the same files at once.
- **Divide the work:** use subagents for reading and searching too. The main agent plans, merges and checks results.
- **Reuse before writing.** Check `docs/stack-decisions.md` for an existing library first, and record changed picks there.
- **Git:** commit at the end of each task with a short message. Don't push or publish unless asked.

## Testing: light, about 40% coverage
- **Aim for about 40% coverage overall.** Never write tests just to raise the number.
- **Test the core logic:**
  - manifest parsing and validation;
  - the importer's translation;
  - the step runner and resume;
  - permission-mode mapping;
  - parsing each agent adapter's protocol.
- **Skip tests for:** UI components, Electron and IPC glue, thin wrappers, types, and third-party library behaviour. Write one test per behaviour, not one per edge-case variation.
- **Don't test after every small change.**
  - Type-check and run the tests for what you touched once, when the task is done, before merging.
  - At the end of each milestone, run the full suite and the milestone's Windows done-check once.

## Stack
Details are in `docs/stack-decisions.md`.
- pnpm + Turborepo monorepo, TypeScript throughout.
- Electron (electron-vite, electron-builder), with the orchestrator as a separate Node 24 process.
- React with shadcn/ui, and assistant-ui for chats.
- Vitest for tests.

Third-party skills and their licences are listed in `.agents/skills/THIRD_PARTY.md`.
