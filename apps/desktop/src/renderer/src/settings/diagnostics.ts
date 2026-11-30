import type { AgentInfo, AppAbout, OrchestratorStatus } from '@dashagent/types';
import { agentNames } from '@/suites/describe';

const systems: Record<string, string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };

/** A version as reported, or "unknown": anything that isn't plainly a version (a path, a message) stays out. */
const version = (value: string | null | undefined) => (value && /^[\w.+-]{1,64}$/.test(value) ? value : 'unknown');

/**
 * Settings → About → Copy diagnostics: the versions, the system and which agents are installed, for a bug report. It's
 * built from these named fields only, so it never holds a key, a path, a suite's name or anything else the user made.
 */
export function diagnosticsText(about: AppAbout, status: OrchestratorStatus | null, agents: AgentInfo[] | null): string {
  const orchestrator = !status
    ? 'unknown'
    : status.info
      ? `${status.state}, version ${version(status.info.version)} on Node ${version(status.info.nodeVersion)}`
      : status.state;
  return [
    `Dashagent ${version(about.version)}`,
    `${systems[about.platform] ?? version(about.platform)} ${version(about.osVersion)} (${version(about.arch)})`,
    `Electron ${version(about.electron)}, Chrome ${version(about.chrome)}, Node ${version(about.node)}`,
    `Orchestrator: ${orchestrator}`,
    'Agents:',
    ...(agents
      ? agents.map((agent) => `- ${agentNames[agent.id]}: ${agent.installed ? version(agent.version) : 'not installed'}`)
      : ["- unknown (the orchestrator isn't running)"]),
  ].join('\n');
}
