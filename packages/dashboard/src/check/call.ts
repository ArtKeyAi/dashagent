// Node side only: `@dashagent/pipeline` reads files, so this entry needs Node's types (the frame never imports it).
/// <reference types="node" />
import { checkInputs } from '@dashagent/pipeline';
import { dashboardSdk, type DashboardSdk, type InputField, type InputValues } from '@dashagent/types';
import type { z } from 'zod';
import { globProblem, pathProblem } from './paths';

/**
 * `checkCall`: one dashboard SDK call checked against its pipeline (M5 "The message path"). Pure: the orchestrator
 * passes the facts it read, then resolves paths on disk and runs the call. Params are parsed with the SDK's zod
 * schemas (unknown extra fields are dropped, as zod does), then checked against the pipeline.
 */

/** What a call is checked against. Read by the orchestrator for each call. */
export interface CallFacts {
  /** The run inputs (`inputs:`). */
  inputs: InputField[];
  /** The parameter fields (`parameters:`). */
  parameters: InputField[];
  /** The key names the pipeline declares (`keys:`). */
  keys: readonly string[];
  /** The hosts the pipeline declares (`domains:`), such as `api.example.com`, `*.example.com` or `localhost:8080`. */
  domains: readonly string[];
  /** Scripts `runs.script` may run: files under `scripts/` and `bin/`, relative, with forward slashes. */
  scripts: readonly string[];
  /** This pipeline's run ids. */
  runIds: readonly string[];
}

export type SdkMethodName = keyof DashboardSdk & string;
export type CheckedCall =
  | { [M in SdkMethodName]: { ok: true; method: M; params: z.output<DashboardSdk[M]['params']> } }[SdkMethodName]
  | { ok: false; reason: string };

const refuse = (reason: string): CheckedCall => ({ ok: false, reason });

export function checkCall(facts: CallFacts, call: { method: string; params: unknown }): CheckedCall {
  if (!Object.hasOwn(dashboardSdk, call.method)) return refuse(`There is no dashboard call "${call.method.slice(0, 100)}".`);
  const method = call.method as SdkMethodName;
  const parsed = dashboardSdk[method].params.safeParse(call.params ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue && issue.path.length > 0 ? `${issue.path.map(String).join('.')}: ` : '';
    return refuse(`${method}: ${where}${issue?.message ?? 'invalid params'}`);
  }
  const params = parsed.data as Record<string, unknown>;
  const problem = pipelineProblem(facts, method, params);
  return problem ? refuse(`${method}: ${problem}`) : ({ ok: true, method, params } as CheckedCall);
}

/** The checks against the pipeline. May replace params with checked values (inputs with defaults filled in). */
function pipelineProblem(facts: CallFacts, method: SdkMethodName, params: Record<string, unknown>): string | null {
  const runId = params['runId'];
  if (typeof runId === 'string' && !facts.runIds.includes(runId)) return "that run isn't one of this pipeline's runs.";

  switch (method) {
    case 'runs.start': {
      const checked = checkInputs(facts.inputs, params['inputs'] as InputValues);
      if (!checked.ok) return checked.problems.map((problem) => problem.message).join(' ');
      params['inputs'] = checked.values;
      return null;
    }
    case 'runs.script': {
      const path = params['path'] as string;
      return pathProblem(path, 'read') ?? (facts.scripts.includes(path) ? null : `${JSON.stringify(path)} isn't a script under scripts/ or bin/.`);
    }
    case 'files.read':
    case 'files.open':
    case 'files.reveal':
      return pathProblem(params['path'] as string, 'read');
    case 'files.write':
    case 'files.delete':
      return pathProblem(params['path'] as string, 'write');
    case 'files.list': {
      const glob = params['glob'];
      return typeof glob === 'string' ? globProblem(glob) : null;
    }
    case 'parameters.save':
      return parameterProblem(facts.parameters, params);
    case 'net.fetch':
      return fetchProblem(facts, params);
    default:
      return null;
  }
}

function parameterProblem(fields: InputField[], params: Record<string, unknown>): string | null {
  const given = params['values'] as InputValues;
  const unknown = Object.keys(given).filter((id) => !fields.some((field) => field.id === id));
  if (unknown.length > 0) return `this pipeline has no parameter ${unknown.map((id) => JSON.stringify(id.slice(0, 64))).join(', ')}.`;
  const values: InputValues = {};
  const problems: string[] = [];
  for (const field of fields) {
    if (!Object.hasOwn(given, field.id)) continue;
    // Each value is checked for its type; a required field may be left out, and keeps its saved value.
    const checked = checkInputs([{ ...field, required: false, default: null }], { [field.id]: given[field.id]! });
    if (checked.ok) Object.assign(values, checked.values);
    else problems.push(...checked.problems.map((problem) => problem.message));
  }
  if (problems.length > 0) return problems.join(' ');
  params['values'] = values;
  return null;
}

function fetchProblem({ keys, domains }: CallFacts, params: Record<string, unknown>): string | null {
  const url = new URL(params['url'] as string);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'only http and https URLs can be fetched.';
  const keyHeaders = (params['keyHeaders'] as Array<{ key: string }> | undefined) ?? [];
  const undeclared = keyHeaders.filter((header) => !keys.includes(header.key)).map((header) => header.key);
  if (undeclared.length > 0) return `${[...new Set(undeclared)].join(', ')} ${undeclared.length === 1 ? "isn't a key" : "aren't keys"} this pipeline declares.`;
  // A key goes only to a host the pipeline declares; a request without keys may go anywhere.
  if (keyHeaders.length > 0 && !domains.some((domain) => hostMatches(domain, url))) {
    return `keys are sent only to the pipeline's own domains, and ${url.host} isn't one. Declare it under domains: in pipeline.yaml.`;
  }
  return null;
}

/** `api.example.com` matches that host, `*.example.com` any host under example.com; a declared port must match too. */
export function hostMatches(domain: string, url: URL): boolean {
  const [name = '', port] = domain.toLowerCase().split(':');
  const host = url.hostname.toLowerCase();
  const urlPort = url.port || (url.protocol === 'https:' ? '443' : '80');
  if (port !== undefined && port !== urlPort) return false;
  return name.startsWith('*.') ? host.endsWith(name.slice(1)) && host.length > name.length - 1 : host === name;
}
