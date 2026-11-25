import type { InputField, PipelineMcpServer, ReviewScript, SourceKind, Tier } from '@dashagent/types';
import type { Draft } from './draft';

/**
 * What a reader learned from a source: one normalized shape for every kind. Paths are relative to the source root
 * (the folder the reader read), with forward slashes. Everything here comes from code, never from the import agent.
 */

export type Harness = 'claude' | 'codex' | 'opencode' | 'antigravity' | 'goose' | 'archon' | 'dashagent';

export interface SourceAgent {
  name: string;
  description: string | null;
  /** From the file's model or effort; null when it doesn't say. */
  tier: Tier | null;
  /** Claude tool names, when the file lists them. */
  tools: string[] | null;
  maxTurns: number | null;
  /** The model as written, for the review's notes. */
  model: string | null;
  /** The instructions. */
  body: string;
  file: string;
  harness: Harness;
}

export interface SourceSkill {
  name: string;
  description: string | null;
  /** The skill's folder; empty for a source that is the skill. */
  folder: string;
  file: string;
}

export interface SourceCommand {
  name: string;
  description: string | null;
  file: string;
  argumentHint: string | null;
}

export interface SourceMcp {
  server: PipelineMcpServer;
  file: string;
  /** `${NAME}` references in its env and headers. */
  refs: string[];
  /** The transport as the source spelled it. */
  transport: string;
}

/** A hook in Claude's format, with `${CLAUDE_PLUGIN_ROOT}` for the plugin's folder. */
export interface SourceHook {
  event: string;
  matcher: string | null;
  command: string;
  timeout: number | null;
  file: string;
}

export interface SourceScript {
  path: string;
  kind: ReviewScript['kind'];
  runs: string;
  when: string | null;
  /** In words: "plugin hook", "skill script"… */
  detail: string;
}

export interface SourceKey {
  name: string;
  title: string;
  description: string | null;
  required: boolean;
  /** Files that reference it. */
  foundIn: string[];
}

export interface SourceDomain {
  host: string;
  why: string | null;
  foundIn: string[];
}

/** A file or folder the pipeline keeps: `from` in the source, `to` in the pipeline folder. */
export interface KeptPath {
  from: string;
  to: string;
}

export interface SourceSummary {
  kind: SourceKind;
  detectedBy: string;
  name: string;
  /** A display name, when the source has one. */
  title: string | null;
  description: string | null;
  version: string | null;
  author: string | null;
  license: string | null;
  agents: SourceAgent[];
  skills: SourceSkill[];
  commands: SourceCommand[];
  /** AGENTS.md or CLAUDE.md text (not a bare `@AGENTS.md`). */
  rules: { file: string; text: string } | null;
  mcpServers: SourceMcp[];
  hooks: SourceHook[];
  /** Everything that runs code, found by the scan whatever the kind. */
  scripts: SourceScript[];
  keys: SourceKey[];
  domains: SourceDomain[];
  setup: InputField[];
  inputs: InputField[];
  requirements: { tools: string[]; notes: string | null };
  keep: KeptPath[];
  /** A draft the code can derive on its own; the import agent improves it. */
  baseline: Draft;
  /** Unsupported parts and anything else the review should say. */
  notes: string[];
  /** Every file in the source, for checks and the import prompt. */
  files: string[];
}
