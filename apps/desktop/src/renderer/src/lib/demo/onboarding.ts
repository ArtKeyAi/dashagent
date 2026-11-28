import {
  RpcError,
  ToolId,
  type AppApi,
  type ImportReview,
  type McpServer,
  type MethodName,
  type Params,
  type PipelineSetup,
  type RequirementFix,
  type RequirementItem,
  type Result,
} from '@dashagent/types';
import type { DemoContext, Handler } from './backend';
import { toolsFixture } from './fixtures';

/**
 * Development only: Connect (import gaps task 5) in memory. Wraps the handlers registered before it, so it registers
 * last: `Object.assign(handlers, onboardingDemo(context, { ...handlers }))` in `backend.ts`.
 *
 * - Accepting an import whose review lists MCP needs (the blog review in `lib/demo/imports.ts`) gives that pipeline a
 *   plan: its needs, files switched off at accept, its helpers' dependencies, and the tools it declares.
 * - `pipelines.requirements` reads the plan, the pipeline's setup and keys (the imports demo), the shared servers and the
 *   keychain, and lists each item with its fixes in the order Connect offers them.
 * - Demo: DataForSEO is already in Dashagent, TinyFish is too but needs a sign-in (done 2.5 s after Sign in), Exa is in
 *   the project's `.mcp.json`, bhived is optional; FFmpeg is missing, `helpers/` has no dependencies installed, and a
 *   skill switched off at accept is missing.
 * - Worst case: every fix fails with a long error, a sign-in never comes back, and no need matches the Registry.
 * - A run (`runs.start`, `runs.task`) of a planned pipeline with something required missing is refused with
 *   `requirements_missing`, as the orchestrator does.
 */

type Method =
  | 'pipelines.requirements'
  | 'pipelines.setup'
  | 'pipelines.setSetup'
  | 'pipelines.installDeps'
  | 'imports.accept'
  | 'imports.includeFromSource'
  | 'env.importFromDashagent'
  | 'env.importFromSource'
  | 'mcp.list'
  | 'mcp.add'
  | 'mcp.remove'
  | 'mcp.test'
  | 'mcp.signIn'
  | 'mcp.signInCancel'
  | 'mcp.signOut'
  | 'tools.install'
  | 'runs.start'
  | 'runs.task';
type Handlers = { [M in Method]: (params: Params<AppApi, M>) => Promise<Result<AppApi, M>> };

const day = 24 * 60 * 60_000;

interface Need {
  name: string;
  title: string;
  why: string | null;
  required: boolean;
  /** Met by the pipeline's own server (unless it was left out at accept). */
  bundled: boolean;
  /** The project above the folder has an entry for it. */
  inSource: boolean;
  /** The project's entry carries a key in its URL, so it can't be added for the user. */
  byHand: boolean;
}

interface Plan {
  name: string;
  /** The project the pipeline came from, as the source offer names it. */
  source: string;
  needs: Need[];
  links: Record<string, string | null>;
  /** Key names the project's `.env` has. */
  sourceKeys: Set<string>;
  tools: string[];
  files: Array<{ path: string; present: boolean }>;
  deps: Array<{ folder: string; installed: boolean }>;
  skip: string[];
  /** Worst case: every fix fails. */
  failing: boolean;
}

const failure =
  'Couldn’t finish: the orchestrator answered EACCES: permission denied, open \'C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\AppData\\Roaming\\Dashagent\\pipelines\\wrst0009\\setup.json\'. Another program (often an antivirus scan or a synced folder) has the file open. Close it, then try again.';

export function onboardingDemo(context: DemoContext, base: Record<string, Handler>): Record<string, Handler> {
  const { sleep, fixture, emit } = context;
  const worst = fixture === 'worst';
  const now = Date.now();
  const callBase = <M extends MethodName<AppApi>>(method: M, params: Params<AppApi, M>) =>
    (base[method] as unknown as (params: Params<AppApi, M>) => Promise<Result<AppApi, M>>)(params);

  const plans = new Map<string, Plan>();
  /** Servers this demo adds to the Environment page's list, and the sign-in state of every OAuth server. */
  let extra: McpServer[] = fixture === 'empty' ? [] : seededServers(worst, now);
  const signedIn = new Set<string>();
  const signingIn = new Set<string>();
  const tools = new Map(toolsFixture(fixture === 'empty' ? 'demo' : fixture).map((tool) => [tool.id as string, tool.found]));

  async function serverList(): Promise<McpServer[]> {
    const listed = [...(await callBase('mcp.list', {})), ...extra];
    return listed.map((server) => ({
      ...server,
      ...(server.auth === 'oauth' ? { signedIn: signedIn.has(server.id) } : {}),
      usedBy: [...plans.entries()].flatMap(([pipelineId, plan]) => {
        const needs = Object.entries(plan.links).filter(([, id]) => id === server.id).map(([name]) => name);
        return needs.length > 0 ? [{ pipelineId, name: plan.name, needs }] : [];
      }),
    }));
  }
  const changed = async () => emit({ name: 'mcp.changed', payload: await serverList() });

  async function keyNames(): Promise<Set<string>> {
    const keys = (await context.request('keys.list', {})) as Array<{ name: string }>;
    return new Set(keys.map((key) => key.name));
  }

  const skipFix: RequirementFix = { action: 'skip', label: 'Run without it', target: null };

  async function requirementsOf(pipelineId: string): Promise<RequirementItem[]> {
    const plan = plans.get(pipelineId);
    const [setup, detail, stored, servers] = await Promise.all([
      callBase('pipelines.setup', { pipelineId }),
      callBase('pipelines.get', { pipelineId }),
      keyNames(),
      serverList(),
    ]);
    const items: RequirementItem[] = [];
    const add = (item: Omit<RequirementItem, 'state'> & { met: boolean }) => {
      const { met, ...rest } = item;
      const skipped = !met && (plan?.skip.includes(item.id) ?? false);
      items.push({ ...rest, state: met ? 'met' : skipped ? 'skipped' : item.required ? 'missing' : 'warning', detail: skipped ? null : item.detail });
    };

    for (const need of plan?.needs ?? []) {
      const id = `mcp:${need.name}`;
      const row = { id, kind: 'mcp' as const, name: need.name, title: need.title, why: need.why, required: need.required };
      if (need.bundled) {
        add({ ...row, met: true, detail: 'Its own server', fixes: [] });
        continue;
      }
      const linked = servers.find((server) => server.id === plan!.links[need.name]);
      if (linked) {
        const needsSignIn = linked.auth === 'oauth' && !linked.signedIn;
        add({
          ...row,
          met: !needsSignIn,
          detail: needsSignIn ? `Linked to ${linked.title ?? linked.name}, not signed in` : `Uses ${linked.title ?? linked.name} from Dashagent`,
          fixes: needsSignIn ? [{ action: 'signIn', label: 'Sign in', target: linked.id }, skipFix] : [],
        });
        continue;
      }
      const same = servers.find((server) => server.name === need.name);
      const fixes: RequirementFix[] = [];
      if (same) fixes.push({ action: 'useShared', label: `Use ${same.title ?? same.name} from Dashagent`, target: same.id });
      if (need.inSource && !need.byHand) fixes.push({ action: 'importSource', label: `Import from ${plan!.source}`, target: null });
      fixes.push({ action: 'registry', label: 'Find in MCP Registry', target: null });
      if (need.required) fixes.push(skipFix);
      add({
        ...row,
        met: false,
        detail: need.byHand ? 'Add by hand: the project’s entry carries a key in its URL' : same ? 'Not linked' : need.inSource ? 'In the project, not in Dashagent' : 'Not connected',
        fixes,
      });
    }

    for (const key of setup.keys) {
      const fixes: RequirementFix[] = [];
      if (!key.stored && stored.has(key.name)) fixes.push({ action: 'useShared', label: `Use ${key.name} from Dashagent`, target: key.name });
      if (!key.stored && plan?.sourceKeys.has(key.name)) fixes.push({ action: 'importSource', label: `Import from ${plan.source}`, target: null });
      fixes.push({ action: 'pasteKey', label: 'Paste key', target: key.name });
      if (key.required) fixes.push(skipFix);
      add({
        id: `key:${key.name}`,
        kind: 'key',
        name: key.name,
        title: key.title,
        why: key.description,
        required: key.required,
        met: key.stored,
        detail: key.stored ? `Uses ${key.boundTo} from your keychain` : key.boundTo ? `${key.boundTo} isn’t in your keychain any more` : 'Not in your keychain yet',
        fixes,
      });
    }

    for (const field of setup.fields.filter((each) => each.required)) {
      const value = setup.values[field.id];
      const filled = value !== undefined && value !== '';
      add({
        id: `setup:${field.id}`,
        kind: 'setup',
        name: field.id,
        title: field.title,
        why: field.description,
        required: true,
        met: filled,
        detail: filled ? (typeof value === 'boolean' ? (value ? 'On' : 'Off') : String(value)) : 'Not filled in',
        fixes: [{ action: 'fill', label: 'Fill in', target: field.id }],
      });
    }

    for (const tool of plan?.tools ?? detail.declares.requirements.tools) {
      const known = ToolId.safeParse(tool).success;
      const found = known ? (tools.get(tool) ?? true) : !worst;
      add({
        id: `tool:${tool}`,
        kind: 'tool',
        name: tool,
        title: toolTitle(tool),
        why: tool === 'ffmpeg' ? 'Makes the WebP versions of the header images' : null,
        required: true,
        met: found,
        detail: found ? 'Installed' : 'Not installed',
        fixes: [...(known ? [{ action: 'install' as const, label: 'Install', target: tool }] : []), skipFix],
      });
    }

    for (const file of plan?.files ?? []) {
      add({
        id: `file:${file.path}`,
        kind: 'file',
        name: file.path,
        title: file.path,
        why: 'Switched off when it was added; a step reads it',
        required: true,
        met: file.present,
        detail: file.present ? 'In the folder' : 'Not in the folder',
        fixes: [{ action: 'include', label: 'Include from source', target: file.path }, skipFix],
      });
    }

    for (const deps of plan?.deps ?? []) {
      add({
        id: `deps:${deps.folder}`,
        kind: 'deps',
        name: deps.folder,
        title: `Dependencies in ${deps.folder}`,
        why: 'The helpers import packages that aren’t installed',
        required: true,
        met: deps.installed,
        detail: deps.installed ? 'Installed' : 'Not installed (npm install --ignore-scripts)',
        fixes: [{ action: 'install', label: 'Install dependencies', target: deps.folder }, skipFix],
      });
    }
    return items;
  }

  async function setupOf(pipelineId: string): Promise<PipelineSetup> {
    const setup = await callBase('pipelines.setup', { pipelineId });
    const plan = plans.get(pipelineId);
    if (!plan) return setup;
    return {
      ...setup,
      mcp: plan.needs.map((need) => ({ name: need.name, title: need.title, why: need.why, required: need.required, linkedTo: plan.links[need.name] ?? null, bundled: need.bundled })),
      skip: [...plan.skip],
    };
  }

  const fail = async () => {
    await sleep(500);
    throw new Error(failure);
  };

  function planOf(review: ImportReview, include: string[] | undefined, leaveOut: string[]): Plan {
    const off = new Set((review.outside ?? []).filter((file) => include && !include.includes(file.to)).map((file) => file.to));
    return {
      name: review.name,
      source: 'studio',
      needs: (review.mcpNeeds ?? []).map((item) => ({
        name: item.name,
        title: item.title ?? item.name,
        why: item.why,
        required: item.required,
        bundled: item.metBy === 'bundled' && !leaveOut.includes(item.name),
        inSource: item.sourceEntry !== null,
        byHand: item.metBy === 'none' && item.sourceEntry !== null,
      })),
      // The worst case starts linked to its OAuth servers, so each row asks for a sign-in that never comes back.
      links: worst
        ? Object.fromEntries((review.mcpNeeds ?? []).filter((item) => item.metBy === 'shared' && item.sharedServerId).map((item) => [item.name, item.sharedServerId]))
        : {},
      sourceKeys: new Set(['EXA_API_KEY']),
      tools: review.requirements.tools,
      files: [
        ...(review.requirements.files ?? []).filter((path) => [...off].some((to) => path.startsWith(to))).map((path) => ({ path, present: false })),
        ...(worst ? Array.from({ length: 4 }, (_, i) => ({ path: `templates/${'a-template-with-a-long-name-'.repeat(i + 1)}${i}.md`, present: false })) : []),
      ],
      deps: [{ folder: 'helpers/', installed: false }],
      skip: [],
      failing: worst,
    };
  }

  const handlers: Handlers = {
    'pipelines.requirements': async ({ pipelineId }) => {
      await sleep(worst ? 700 : 250);
      return requirementsOf(pipelineId);
    },
    'pipelines.setup': async ({ pipelineId }) => setupOf(pipelineId),
    'pipelines.setSetup': async (params) => {
      const plan = plans.get(params.pipelineId);
      if (plan?.failing) return fail();
      if (params.values !== undefined || params.keys !== undefined) {
        await callBase('pipelines.setSetup', { pipelineId: params.pipelineId, values: params.values, keys: params.keys });
      } else {
        await sleep(300);
      }
      if (plan && params.mcp) Object.assign(plan.links, params.mcp);
      if (plan && params.skip) plan.skip = [...params.skip];
      if (params.mcp) void changed();
      return setupOf(params.pipelineId);
    },
    'pipelines.installDeps': async ({ pipelineId, folder }) => {
      await sleep(300);
      const plan = plans.get(pipelineId);
      if (plan?.failing) {
        return { started: false, command: 'npm install --ignore-scripts', error: "Couldn't open a terminal window: wt.exe was not found (The system cannot find the file specified, os error 2)." };
      }
      // The terminal "finishes" a moment later; Connect reads it again when the window comes back into focus.
      setTimeout(() => {
        const deps = plan?.deps.find((each) => each.folder === folder);
        if (deps) deps.installed = true;
      }, 1500);
      return { started: true, command: `npm install --ignore-scripts (in ${folder})`, error: null };
    },
    'imports.accept': async (params) => {
      const info = await callBase('imports.get', { importId: params.importId });
      const detail = await callBase('imports.accept', params);
      if (info.review?.mcpNeeds) plans.set(detail.id, planOf(info.review, params.include, params.leaveOut ?? []));
      return detail;
    },
    'imports.includeFromSource': async ({ pipelineId, paths }) => {
      const plan = plans.get(pipelineId);
      if (plan?.failing) return fail();
      await sleep(600);
      for (const file of plan?.files ?? []) if (paths.includes(file.path)) file.present = true;
      return { included: paths, missing: [] };
    },
    'env.importFromDashagent': async ({ pipelineId }) => {
      const plan = plans.get(pipelineId);
      if (plan?.failing) return fail();
      await sleep(700);
      const servers = await serverList();
      for (const need of plan?.needs ?? []) {
        const same = servers.find((server) => server.name === need.name);
        if (same && !need.bundled && !plan!.links[need.name]) plan!.links[need.name] = same.id;
      }
      const setup = await callBase('pipelines.setup', { pipelineId });
      const stored = await keyNames();
      const keys = Object.fromEntries(setup.keys.filter((key) => !key.stored && stored.has(key.name)).map((key) => [key.name, key.name]));
      if (Object.keys(keys).length > 0) await callBase('pipelines.setSetup', { pipelineId, keys });
      void changed();
      return setupOf(pipelineId);
    },
    'env.importFromSource': async ({ pipelineId, items }) => {
      const plan = plans.get(pipelineId);
      if (plan?.failing) return fail();
      await sleep(900);
      const imported: string[] = [];
      const missing: string[] = [];
      for (const id of items) {
        const [kind, name] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
        const need = plan?.needs.find((each) => each.name === name);
        if (kind === 'mcp' && need?.inSource && !need.byHand) {
          // The project's entry joins Dashagent with its key slot filled from the project's .env.
          await context.request('keys.set', { name: 'EXA_API_KEY', value: 'demo-value', label: `Imported from ${plan!.source}` });
          const server: McpServer = {
            id: `srv_src_${name}`,
            name,
            title: need.title,
            registryName: null,
            transport: { type: 'http', url: 'https://mcp.exa.ai/mcp', headers: { 'x-api-key': { key: 'EXA_API_KEY' } } },
            addedAt: Date.now(),
          };
          extra = [...extra.filter((each) => each.id !== server.id), server];
          plan!.links[name] = server.id;
          imported.push(name, 'EXA_API_KEY');
        } else if (kind === 'key' && plan?.sourceKeys.has(name)) {
          await context.request('keys.set', { name, value: 'demo-value', label: `Imported from ${plan.source}` });
          await callBase('pipelines.setSetup', { pipelineId, keys: { [name]: name } });
          imported.push(name);
        } else {
          missing.push(name);
        }
      }
      void changed();
      return { imported, missing, setup: await setupOf(pipelineId) };
    },
    'mcp.list': async () => {
      await sleep(300);
      return serverList();
    },
    'mcp.add': async (params) => {
      const server = await callBase('mcp.add', params);
      void changed();
      return server;
    },
    'mcp.remove': async ({ id }) => {
      if (extra.some((server) => server.id === id)) {
        await sleep(300);
        extra = extra.filter((server) => server.id !== id);
      } else {
        await callBase('mcp.remove', { id });
      }
      signedIn.delete(id);
      for (const plan of plans.values()) for (const [need, linked] of Object.entries(plan.links)) if (linked === id) plan.links[need] = null;
      void changed();
      return {};
    },
    'mcp.test': async ({ id }) => {
      const server = (await serverList()).find((each) => each.id === id);
      if (server?.auth === 'oauth' && !server.signedIn) {
        await sleep(900);
        return { ok: false, tools: [], error: `${server.title ?? server.name} answered 401: it needs you to sign in.`, durationMs: 840, needsSignIn: true };
      }
      if (server && extra.some((each) => each.id === id)) {
        await sleep(900);
        return { ok: true, tools: [{ name: 'search', description: 'Searches the web.' }, { name: 'fetch_content', description: 'Fetches a page as text.' }], error: null, durationMs: 870 };
      }
      return callBase('mcp.test', { id });
    },
    'mcp.signIn': async ({ id }) => {
      await sleep(300);
      const server = (await serverList()).find((each) => each.id === id);
      if (!server || server.auth !== 'oauth') throw new Error('That server doesn’t use a sign-in.');
      const url = server.transport.type === 'http' ? `${new URL(server.transport.url).origin}/oauth/authorize?client_id=dashagent-demo&code_challenge=…` : '';
      emit({ name: 'mcp.openUrl', payload: { url } });
      signingIn.add(id);
      // The worst case's browser never comes back: the row waits until it's cancelled.
      if (!worst) {
        setTimeout(() => {
          if (!signingIn.delete(id)) return;
          signedIn.add(id);
          void changed();
        }, 2500);
      }
      return { url };
    },
    'mcp.signInCancel': async ({ id }) => {
      await sleep(200);
      signingIn.delete(id);
      return {};
    },
    'mcp.signOut': async ({ id }) => {
      await sleep(300);
      signedIn.delete(id);
      void changed();
      return {};
    },
    'tools.install': async (params) => {
      const launch = await callBase('tools.install', params);
      if (launch.started) setTimeout(() => tools.set(params.id, true), 1500);
      return launch;
    },
    'runs.start': async (params) => {
      await refuseIfMissing(params.pipelineId);
      return callBase('runs.start', params);
    },
    'runs.task': async (params) => {
      await refuseIfMissing(params.pipelineId);
      return callBase('runs.task', params);
    },
  };

  async function refuseIfMissing(pipelineId: string) {
    if (!plans.has(pipelineId)) return;
    const missing = (await requirementsOf(pipelineId)).filter((item) => item.required && item.state === 'missing');
    if (missing.length === 0) return;
    throw new RpcError(
      'requirements_missing',
      `${plans.get(pipelineId)!.name} can’t start until these are connected: ${missing.map((item) => item.title).join(', ')}.`,
    );
  }

  return handlers as unknown as Record<string, Handler>;
}

function toolTitle(tool: string): string {
  return ({ ffmpeg: 'FFmpeg', chrome: 'Google Chrome', python: 'Python', node: 'Node.js' } as Record<string, string>)[tool] ?? tool;
}

/** DataForSEO (keys already linked) and TinyFish (OAuth, not signed in) are on the Environment page from the start. */
function seededServers(worst: boolean, now: number): McpServer[] {
  const servers: McpServer[] = [
    {
      id: 'srv_dataforseo',
      name: 'dataforseo',
      title: 'DataForSEO',
      registryName: null,
      transport: {
        type: 'stdio',
        command: 'npx',
        args: ['-y', 'dataforseo-mcp-server'],
        env: { DATAFORSEO_USERNAME: { key: 'DATAFORSEO_LOGIN' }, DATAFORSEO_PASSWORD: { key: 'DATAFORSEO_PASSWORD' } },
      },
      addedAt: now - 8 * day,
    },
    {
      id: 'srv_tinyfish',
      name: 'tinyfish',
      title: 'TinyFish',
      registryName: null,
      transport: { type: 'http', url: 'https://agent.tinyfish.ai/mcp', headers: {} },
      addedAt: now - 2 * day,
      auth: 'oauth',
    },
  ];
  if (!worst) return servers;
  return [
    ...servers,
    ...Array.from({ length: 8 }, (_, i): McpServer => ({
      id: `srv_worst_${i * 4}`,
      name: i === 0 ? 'northwind-enterprise-analytics-warehouse-read-replica-eu-central' : `server-${String(i * 4).padStart(2, '0')}`,
      title: i === 0 ? 'Northwind Industries Holdings enterprise analytics warehouse read replica, Frankfurt region, rotated quarterly by the pl' : null,
      registryName: null,
      transport: { type: 'http', url: `https://mcp-${i}.northwind-industries-holdings.example.com/mcp`, headers: {} },
      addedAt: now - i * day,
      auth: 'oauth',
    })),
  ];
}
