import type { BundleSpecInfo, SuiteProblem } from '@dashagent/types';
import { FolderTree, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  EmptyState,
  Field,
  Input,
  Kbd,
  LoadingButton,
  Notice,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
} from '@dashagent/ui';
import { useHotkey } from '@/lib/use-hotkey';
import { Loading } from './actions';
import { useDirty, useEditor } from './context';
import { BUNDLE_NAME, bundleChanges, bundleFields, bundleProblem, cleanOutputs, newBundleFields, partKey, type BundleFields, type PartFields } from './definition-ops';
import { workflowId } from './ops';
import { destructive, Detail, Group, ListHeader, ListRow, ProblemsNotice, SaveBar, TwoPane } from './parts';
import { Sortable } from './sortable';
import { useDefinition } from './use-definition';

/** The list's own entry for the outputs outside any bundle. Bundle names are lowercase, so it can't clash. */
const OUTPUTS = 'Outputs';
const NONE = '__none';

interface Draft {
  name: string;
  fields: BundleFields;
}

const partsCaption = (bundle: BundleSpecInfo) => {
  const required = bundle.parts.filter((part) => !part.optional).length;
  return [bundle.path, bundle.parts.length > 0 ? `${required} ${required === 1 ? 'part' : 'parts'}` : null].filter(Boolean).join(' · ');
};

/**
 * Bundles (M6d): where a suite's files go. Each bundle is one folder per item (`posts/{slug}`), with its primary
 * document, its fields' sidecar, an optional collection row and the parts that make it complete. Outputs are the
 * other files runs write. Together with the collections they're the suite's data.
 */
export function BundlesSection() {
  const { focus, confirmLeave } = useEditor();
  const { definition, error, retry } = useDefinition();
  const bundles = useMemo(() => definition?.bundles ?? [], [definition]);
  const [created, setCreated] = useState<Draft | null>(null);
  const [selected, setSelected] = useState<string | null>(focus.target ?? null);
  const [naming, setNaming] = useState<{ instant: boolean } | null>(null);

  useEffect(() => {
    if (!definition) return;
    if (created && bundles.some((bundle) => bundle.name === created.name)) setCreated(null);
    // With no bundle, nothing is picked: the empty state offers New bundle, and Other outputs stays one click away.
    if (!created && selected !== OUTPUTS && !bundles.some((bundle) => bundle.name === selected)) {
      const next = bundles[0]?.name ?? null;
      if (next !== selected) setSelected(next);
    }
  }, [definition, bundles, created, selected]);

  const pick = (name: string) => {
    if (name === selected) return;
    confirmLeave(() => {
      if (created && created.name !== name) setCreated(null);
      setSelected(name);
    });
  };
  const startNew = (instant: boolean) => confirmLeave(() => setNaming({ instant }));
  useHotkey('n', () => startNew(true), { enabled: naming === null && definition !== null });
  const dialog = (
    <NewBundle
      state={naming}
      taken={bundles.map((bundle) => bundle.name)}
      onClose={() => setNaming(null)}
      onCreate={(draft) => {
        setCreated(draft);
        setSelected(draft.name);
        setNaming(null);
      }}
    />
  );

  if (!definition) return <Loading error={error} retry={retry} />;

  const current = bundles.find((bundle) => bundle.name === selected) ?? null;
  const outputs = definition.outputs;
  const list = (
    <>
      <ListHeader label="Bundles" count={bundles.length} action="New bundle" onAdd={() => startNew(false)} />
      <div className="flex flex-col gap-0.5">
        {bundles.map((bundle) => (
          <ListRow key={bundle.name} selected={bundle.name === selected} onClick={() => pick(bundle.name)} title={bundle.title} caption={partsCaption(bundle)} />
        ))}
        {created && !bundles.some((bundle) => bundle.name === created.name) && (
          <ListRow selected={created.name === selected} onClick={() => pick(created.name)} title={created.fields.title} caption="New · not saved yet" />
        )}
        {bundles.length === 0 && !created && <p className="px-2 py-1.5 text-caption text-fg-tertiary">None yet. N adds one.</p>}
      </div>
      <div className="mt-3 border-t border-border pt-3">
        <ListRow
          selected={selected === OUTPUTS}
          onClick={() => pick(OUTPUTS)}
          title="Other outputs"
          caption={outputs.length === 0 ? 'None declared' : outputs.join(', ')}
          muted={outputs.length === 0}
        />
      </div>
    </>
  );

  return (
    <>
      <TwoPane label="Bundles" list={list}>
        {selected === OUTPUTS ? (
          <OutputsEditor key={outputs.join('\n')} outputs={outputs} />
        ) : created && created.name === selected ? (
          <BundleEditor
            key={`new-${created.name}`}
            original={null}
            initial={created}
            onDiscardNew={() => {
              setCreated(null);
              setSelected(bundles[0]?.name ?? null);
            }}
          />
        ) : current ? (
          <BundleEditor key={current.name} original={current} initial={null} />
        ) : (
          <EmptyState
            icon={FolderTree}
            title="No bundles yet"
            className="h-full items-center"
            action={
              <Button variant="primary" onClick={() => startNew(false)}>
                New bundle
                <Kbd variant="inherit">N</Kbd>
              </Button>
            }
          >
            A bundle is one folder per item, such as a post with its draft, research and images. The dashboard shows it as one item, and a stopped run resumes at its first missing part.
          </EmptyState>
        )}
      </TwoPane>
      {dialog}
    </>
  );
}

function BundleEditor({ original, initial, onDiscardNew }: { original: BundleSpecInfo | null; initial: Draft | null; onDiscardNew?: () => void }) {
  const { suite, save, saving, go } = useEditor();
  const fresh = useMemo<Draft>(() => (original ? { name: original.name, fields: bundleFields(original) } : initial!), [original, initial]);
  const [draft, setDraft] = useState<Draft>(fresh);
  const [base, setBase] = useState(fresh);
  if (base !== fresh) {
    setBase(fresh);
    setDraft(fresh);
  }
  const before = useMemo(() => (original ? bundleFields(original) : null), [original]);
  const [problems, setProblems] = useState<SuiteProblem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const isNew = original === null;
  const fields = draft.fields;
  const changes = useMemo(() => bundleChanges(before, fields), [before, fields]);
  const dirty = isNew || changes !== null;
  useDirty('bundle', dirty);
  const set = (change: Partial<BundleFields>) => setDraft((current) => ({ ...current, fields: { ...current.fields, ...change } }));
  const setPart = (key: string, change: Partial<PartFields>) => set({ parts: fields.parts.map((part) => (part.key === key ? { ...part, ...change } : part)) });
  const blocked = bundleProblem(fields);
  const collections = suite.declares.collections ?? [];
  const id = (part: string) => `bundle-${draft.name}-${part}`;

  const submit = async () => {
    setTried(true);
    setProblems(null);
    setError(null);
    if (blocked || !changes) return;
    const result = await save([{ op: 'bundle.set', name: draft.name, bundle: changes }]);
    if (result.status === 'refused') setProblems(result.problems);
    if (result.status === 'failed') setError(result.error);
  };
  const discard = () => {
    setProblems(null);
    setError(null);
    setTried(false);
    if (isNew) onDiscardNew?.();
    else setDraft(fresh);
  };

  return (
    <>
      <Detail>
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="line-clamp-2 text-title text-fg [overflow-wrap:anywhere]" title={fields.title}>
              {fields.title || 'Untitled bundle'}
            </h2>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-fg-tertiary">
              <span className="font-mono">{draft.name}</span>
              {isNew && <span>Not saved yet</span>}
            </p>
          </div>
          {!isNew && <DeleteBundle bundle={original!} />}
        </header>

        <ProblemsNotice problems={problems} error={error} className="mt-4" onOpen={(problem) => go({ section: 'files', target: problem.file })} />
        {tried && blocked && (
          <Notice tone="failed" className="mt-4">
            {blocked}
          </Notice>
        )}

        <Group title="Details" className="mt-6">
          <div className="flex flex-col gap-4">
            <Field id={id('title')} label="Title">
              <Input id={id('title')} value={fields.title} maxLength={100} invalid={tried && !fields.title.trim()} onChange={(event) => set({ title: event.target.value })} />
            </Field>
            <Field id={id('description')} label="Description" aside="Optional">
              <Textarea id={id('description')} value={fields.description} maxLength={500} className="min-h-16" onChange={(event) => set({ description: event.target.value })} />
            </Field>
          </div>
        </Group>

        <Group title="Where its files go">
          <div className="flex flex-col gap-4">
            <Field id={id('path')} label="Folder pattern" hint="One folder per item. Its {key} segment names the item, such as posts/{slug}.">
              <Input id={id('path')} className="font-mono" value={fields.path} invalid={tried && blocked?.startsWith('The folder pattern') === true} onChange={(event) => set({ path: event.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field id={id('primary')} label="Shown first" aside="Optional" hint="The item’s main document, inside its folder.">
                <Input id={id('primary')} className="font-mono" value={fields.primary} placeholder="post.md" onChange={(event) => set({ primary: event.target.value })} />
              </Field>
              <Field id={id('meta')} label="Fields file" aside="Optional" hint="Merged over the document’s front matter.">
                <Input id={id('meta')} className="font-mono" value={fields.meta} placeholder="meta.json" onChange={(event) => set({ meta: event.target.value })} />
              </Field>
            </div>
            <Field id={id('collection')} label="Collection row" aside="Optional" hint={collections.length === 0 ? 'This suite has no collections.' : 'The row whose key matches the item’s {key}.'} className="max-w-[340px]">
              <Select value={fields.collection ?? NONE} disabled={collections.length === 0 && fields.collection === null} onValueChange={(value) => set({ collection: value === NONE ? null : value })}>
                <SelectTrigger id={id('collection')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>None</SelectItem>
                  {[...new Set([...collections.map((collection) => collection.name), ...(fields.collection ? [fields.collection] : [])])].map((name) => (
                    <SelectItem key={name} value={name}>
                      {collections.find((collection) => collection.name === name)?.title ?? name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        </Group>

        <Group title="Parts" aside={<span className="text-caption text-fg-tertiary">In order: what makes an item complete</span>}>
          {fields.parts.length > 0 && (
            <Sortable items={fields.parts} keyOf={(part) => part.key} nameOf={(part) => part.title || part.file || 'part'} onChange={(parts) => set({ parts })} label="Parts" numberClass="pt-2">
              {(part) => (
                <div className="flex min-w-0 flex-1 flex-col gap-2 py-0.5">
                  <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
                    <Input aria-label="File" className="font-mono" value={part.file} placeholder="images/*" invalid={tried && !part.file.trim()} onChange={(event) => setPart(part.key, { file: event.target.value })} />
                    <Input aria-label="Title" value={part.title} placeholder="Title (optional)" maxLength={100} onChange={(event) => setPart(part.key, { title: event.target.value })} />
                    <Button variant="ghost" size="sm" aria-label={`Remove ${part.title || part.file || 'this part'}`} className="w-7 px-0" onClick={() => set({ parts: fields.parts.filter((each) => each.key !== part.key) })}>
                      <X strokeWidth={1.75} aria-hidden />
                    </Button>
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2">
                    <label className="flex items-center gap-2 text-caption text-fg-secondary">
                      <Switch checked={part.optional} onCheckedChange={(optional) => setPart(part.key, { optional })} />
                      {part.optional ? 'Optional' : 'Required'}
                    </label>
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 text-caption text-fg-secondary">Written by</span>
                      <Select value={part.by ?? NONE} onValueChange={(value) => setPart(part.key, { by: value === NONE ? null : value })}>
                        <SelectTrigger aria-label="Written by" className="h-7 w-44">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>Any subagent</SelectItem>
                          {[...new Set([...suite.agents.map((agent) => agent.name), ...(part.by ? [part.by] : [])])].map((name) => (
                            <SelectItem key={name} value={name}>
                              {name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
              )}
            </Sortable>
          )}
          <Button size="sm" className="mt-3" onClick={() => set({ parts: [...fields.parts, { key: partKey(), file: '', title: '', optional: false, by: null }] })}>
            <Plus strokeWidth={1.75} aria-hidden />
            Add part
          </Button>
          {fields.parts.length === 0 && <p className="mt-2 text-caption text-fg-tertiary">Without parts, an item is its folder; a run can’t tell how far it got.</p>}
        </Group>
      </Detail>
      <SaveBar dirty={dirty} saving={saving} onSave={() => void submit()} onDiscard={discard} label={isNew ? 'New bundle, not saved' : 'Unsaved changes'} />
    </>
  );
}

let outputKeys = 0;

/** Output files outside any bundle (`reports/**`), saved as one list with `outputs.set`. */
function OutputsEditor({ outputs }: { outputs: string[] }) {
  const { save, saving, go } = useEditor();
  const fresh = useMemo(() => outputs.map((value) => ({ key: `out-${++outputKeys}`, value })), [outputs]);
  const [rows, setRows] = useState(fresh);
  const [problems, setProblems] = useState<SuiteProblem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cleaned = cleanOutputs(rows.map((row) => row.value));
  const dirty = JSON.stringify(cleaned) !== JSON.stringify(outputs);
  useDirty('outputs', dirty);

  const submit = async () => {
    setProblems(null);
    setError(null);
    const result = await save([{ op: 'outputs.set', outputs: cleaned }]);
    if (result.status === 'refused') setProblems(result.problems);
    if (result.status === 'failed') setError(result.error);
  };

  return (
    <>
      <Detail>
        <h2 className="text-title text-fg">Other outputs</h2>
        <p className="mt-1 max-w-[560px] text-body text-fg-secondary">
          Files runs write outside any bundle, such as <span className="font-mono text-mono">reports/**</span>. With the bundles and the collections, they’re this suite’s data: what Export’s “Include my data” covers.
        </p>
        <ProblemsNotice problems={problems} error={error} className="mt-4" onOpen={(problem) => go({ section: 'files', target: problem.file })} />
        <Group title="Paths" className="mt-6" aside={<span className="text-caption text-fg-tertiary">* and ** match several files</span>}>
          {rows.length > 0 && (
            <ul className="flex flex-col gap-2">
              {rows.map((row) => (
                <li key={row.key} className="flex items-center gap-2">
                  <Input
                    aria-label="Output path"
                    className="font-mono"
                    value={row.value}
                    placeholder="reports/**"
                    onChange={(event) => setRows(rows.map((each) => (each.key === row.key ? { ...each, value: event.target.value } : each)))}
                  />
                  <Button variant="ghost" size="sm" aria-label={`Remove ${row.value || 'this path'}`} className="w-7 shrink-0 px-0" onClick={() => setRows(rows.filter((each) => each.key !== row.key))}>
                    <X strokeWidth={1.75} aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <Button size="sm" className={rows.length > 0 ? 'mt-3' : ''} onClick={() => setRows([...rows, { key: `out-${++outputKeys}`, value: '' }])}>
            <Plus strokeWidth={1.75} aria-hidden />
            Add output
          </Button>
        </Group>
      </Detail>
      <SaveBar
        dirty={dirty}
        saving={saving}
        onSave={() => void submit()}
        onDiscard={() => {
          setProblems(null);
          setError(null);
          setRows(fresh);
        }}
      />
    </>
  );
}

function DeleteBundle({ bundle }: { bundle: BundleSpecInfo }) {
  const { save } = useEditor();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true);
    setError(null);
    const result = await save([{ op: 'bundle.remove', name: bundle.name }]);
    setBusy(false);
    if (result.status === 'applied' || result.status === 'cancelled') setOpen(false);
    if (result.status === 'refused') setError(result.problems.map((p) => p.message).join(' '));
    if (result.status === 'failed') setError(result.error);
  };
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setError(null);
      }}
    >
      <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setOpen(true)}>
        <Trash2 strokeWidth={1.75} aria-hidden />
        Delete
      </Button>
      <AlertDialogContent>
        <AlertDialogTitle className="[overflow-wrap:anywhere]">Delete “{bundle.title}”?</AlertDialogTitle>
        <AlertDialogDescription>
          It goes from suite.yaml; the folders under <span className="font-mono">{bundle.path.split('/')[0]}/</span> stay. The dashboard then shows them as plain files. You can undo this from Changes.
        </AlertDialogDescription>
        {error && (
          <Notice tone="failed" className="mt-3">
            {error}
          </Notice>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button>Keep it</Button>
          </AlertDialogCancel>
          <LoadingButton loading={busy} className={destructive} onClick={() => void remove()}>
            Delete bundle
          </LoadingButton>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Names a new bundle. It opens as a draft; nothing is written until Save. */
function NewBundle({ state, taken, onClose, onCreate }: { state: { instant: boolean } | null; taken: string[]; onClose: () => void; onCreate: (draft: Draft) => void }) {
  const [title, setTitle] = useState('');
  const [name, setName] = useState('');
  const [edited, setEdited] = useState(false);
  const [tried, setTried] = useState(false);
  const shown = edited ? name : workflowId(title || 'bundle', taken);
  const nameProblem = !BUNDLE_NAME.test(shown) ? 'Lowercase letters, digits and -.' : taken.includes(shown) ? 'Another bundle has this name.' : null;
  const titleProblem = title.trim() ? null : 'Give it a title.';

  const create = () => {
    setTried(true);
    if (nameProblem || titleProblem) return;
    onCreate({ name: shown, fields: newBundleFields(shown, title.trim()) });
    setTitle('');
    setName('');
    setEdited(false);
    setTried(false);
  };

  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent instant={state?.instant} className="p-6">
        <DialogTitle>New bundle</DialogTitle>
        <DialogDescription className="mt-1">It opens as a draft. Set its folder pattern and parts, then save.</DialogDescription>
        <form
          className="mt-5 flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <Field id="new-bundle-title" label="Title" error={tried ? titleProblem : null}>
            <Input id="new-bundle-title" autoFocus value={title} maxLength={100} invalid={tried && titleProblem !== null} onChange={(event) => setTitle(event.target.value)} placeholder="Posts" />
          </Field>
          <Field id="new-bundle-name" label="Name" hint="The dashboard reads it by this name." error={tried ? nameProblem : null}>
            <Input
              id="new-bundle-name"
              className="font-mono"
              value={shown}
              invalid={tried && nameProblem !== null}
              onChange={(event) => {
                setEdited(true);
                setName(event.target.value.trim());
              }}
            />
          </Field>
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create draft
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
