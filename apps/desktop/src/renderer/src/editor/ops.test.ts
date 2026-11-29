import { describe, expect, it } from 'vitest';
import { fileTree, moved, splitFrontMatter, workflowChanges, workflowId, type WorkflowFields } from './ops';

describe('moved', () => {
  it('moves one item for Alt+arrow', () => {
    expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moved(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
  });
});

describe('workflowChanges', () => {
  it('sends only the changed fields, and never a task field for the default workflow (the SOP)', () => {
    const before: WorkflowFields = { title: 'Blog', description: '', inputs: [], instructions: '', agents: null, maxTurns: 20, tier: null };
    const after: WorkflowFields = { ...before, title: 'Blog posts', instructions: 'Write one post.', maxTurns: 5 };
    expect(workflowChanges('default', before, after)).toEqual({ title: 'Blog posts' });
    expect(workflowChanges('pitch', before, after)).toEqual({ title: 'Blog posts', instructions: 'Write one post.', maxTurns: 5 });
    expect(workflowChanges('pitch', before, before)).toBeNull();
  });
});

describe('splitFrontMatter', () => {
  it('keeps the front matter byte for byte and splits off the body', () => {
    const text = '---\r\ntone: Friendly\r\nlength: 300\r\n---\r\n# Your preferences\n\nWarm.\n';
    const { head, body } = splitFrontMatter(text);
    expect(head).toBe('---\r\ntone: Friendly\r\nlength: 300\r\n---\r\n');
    expect(body).toBe('# Your preferences\n\nWarm.\n');
    expect(splitFrontMatter('# No front matter\n')).toEqual({ head: '', body: '# No front matter\n' });
  });
});

describe('workflowId and fileTree', () => {
  it('makes a workflow id from a title, avoiding taken ones', () => {
    expect(workflowId('Pitch a backlink!', ['pitch-a-backlink'])).toBe('pitch-a-backlink-2');
    expect(workflowId('2024 Übersicht')).toBe('ubersicht');
  });

  it('lists folders before files', () => {
    const file = (path: string) => ({ path, size: 1, modifiedAt: 0, readOnly: null });
    const tree = fileTree([file('suite.yaml'), file('agents/writer.md'), file('agents/sub/x.md'), file('AGENTS.md')]);
    expect(tree.map((n) => n.name)).toEqual(['agents', 'AGENTS.md', 'suite.yaml']);
    const agents = tree[0]!;
    expect(agents.kind === 'folder' && agents.children.map((n) => n.name)).toEqual(['sub', 'writer.md']);
  });
});
