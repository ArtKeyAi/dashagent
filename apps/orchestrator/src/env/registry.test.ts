import { describe, expect, it } from 'vitest';
import page from './fixtures/registry.json';
import { parseRegistryPage } from './registry';

// The fixture is a trimmed live answer from registry.modelcontextprotocol.io (public data only).
describe('parseRegistryPage', () => {
  it('maps the latest version of each server to runnable options with their variables', () => {
    const { entries, nextCursor } = parseRegistryPage({ ...page, servers: [...page.servers, { server: { name: 'broken' } }] });
    const entry = (name: string) => entries.find((candidate) => candidate.name === name);

    // The older GitHub version, the NuGet-only server and the broken row are left out.
    expect(entries.map((candidate) => candidate.name)).toEqual([
      'io.github.github/github-mcp-server',
      'com.githubcard/mcp',
      'ai.smithery/smithery-ai-github',
      'io.github.100monkeys-ai/carbon-forge',
      'io.github.076923/vecscope',
      'io.github.a-lafon/postgres-dba-mcp',
    ]);
    expect(nextCursor).toBe(page.metadata.nextCursor);

    // Docker: named arguments become two tokens, and `-e NAME={token}` becomes an environment variable.
    expect(entry('io.github.github/github-mcp-server')).toEqual({
      name: 'io.github.github/github-mcp-server',
      title: 'GitHub',
      description: 'Connect AI assistants to GitHub - manage repos, issues, PRs, and workflows through natural language.',
      version: '2.3.0',
      websiteUrl: null,
      repositoryUrl: 'https://github.com/github/github-mcp-server',
      options: [
        {
          kind: 'docker',
          label: 'Docker · ghcr.io/github/github-mcp-server:2.3.0',
          transport: {
            type: 'stdio',
            command: 'docker',
            args: [
              'run', '-i', '--rm',
              '-p', '127.0.0.1:8085:8085',
              '-e', 'GITHUB_OAUTH_CALLBACK_PORT=8085',
              '-e', 'GITHUB_PERSONAL_ACCESS_TOKEN',
              'ghcr.io/github/github-mcp-server:2.3.0',
            ],
            env: { GITHUB_PERSONAL_ACCESS_TOKEN: { value: '{token}' } },
          },
          variables: [
            {
              name: 'token',
              description: 'Optional GitHub Personal Access Token. Omit to log in with OAuth on first use.',
              required: false,
              secret: true,
              default: null,
            },
          ],
        },
        {
          kind: 'remote',
          label: 'Remote · https://api.githubcopilot.com/mcp/',
          transport: { type: 'http', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: { value: '{Authorization}' } } },
          variables: [
            {
              name: 'Authorization',
              description: 'Authorization header with authentication token (PAT or App token)',
              required: false,
              secret: true,
              default: null,
            },
          ],
        },
      ],
    });

    // npm with a package argument and an environment variable.
    expect(entry('com.githubcard/mcp')?.options[0]).toMatchObject({
      kind: 'npm',
      transport: { command: 'npx', args: ['-y', '@ghcardhq/ghcard@0.2.1', 'mcp'], env: { GHCARD_API_KEY: { value: '{GHCARD_API_KEY}' } } },
      variables: [{ name: 'GHCARD_API_KEY', required: false, secret: true }],
    });

    // A header template with no variables map: the placeholder takes the header's flags.
    expect(entry('ai.smithery/smithery-ai-github')?.options[0]).toMatchObject({
      transport: { headers: { Authorization: { value: 'Bearer {smithery_api_key}' } } },
      variables: [{ name: 'smithery_api_key', required: true, secret: true }],
    });

    // A URL template with its own variables.
    expect(entry('io.github.100monkeys-ai/carbon-forge')?.options[1]).toMatchObject({
      transport: { url: 'https://{instance}.carbonforge.dev/api/mcp' },
      variables: [
        { name: 'instance', required: true, secret: false },
        { name: 'Authorization', required: true, secret: true },
      ],
    });

    // PyPI through uvx; an optional named argument that needs input is left out.
    expect(entry('io.github.076923/vecscope')?.options).toMatchObject([
      { kind: 'pypi', transport: { command: 'uvx', args: ['vecscope@0.13.0', 'mcp'], env: {} }, variables: [] },
    ]);

    // Docker passes environment variables by name, so values stay out of the command line.
    expect(entry('io.github.a-lafon/postgres-dba-mcp')?.options[0]).toMatchObject({
      transport: {
        args: ['run', '-i', '--rm', '-e', 'DATABASE_URI', 'ghcr.io/a-lafon/postgres-dba-mcp:0.4.2'],
        env: { DATABASE_URI: { value: '{DATABASE_URI}' } },
      },
      variables: [{ name: 'DATABASE_URI', required: true, secret: true }],
    });
  });
});
