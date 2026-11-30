import type { EditableFile, SuiteProblem } from '@dashagent/types';
import { ChevronRight, File, FileCode2, FilePlus, Folder, FolderOpen, Lock, PenLine, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Badge,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  EmptyState,
  Field,
  formatAgo,
  formatBytes,
  Input,
  LoadingButton,
  Notice,
  Skeleton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { useHotkey } from '@/lib/use-hotkey';
import { Code } from './code';
import { useDirty, useEditor } from './context';
import { cleanPath, fileTree, languageOf, type TreeNode } from './ops';
import { destructive, ListHeader, plainProblem, ProblemsNotice, refusalText, SaveBar } from './parts';

type Dialogs = { kind: 'new' | 'rename' | 'delete'; instant: boolean } | null;

/**
 * Files: every file in the folder as a tree, read-only ones marked with why, and a raw editor (CodeMirror, its mode
 * by file type). Ctrl+S saves through `file.write`; a save the suite wouldn't load with is refused, and its
 * problems show on their lines. New, rename and delete each save as one change.
 */
export function FilesSection() {
  const { suite, focus, confirmLeave } = useEditor();
  const [files, setFiles] = useState<EditableFile[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string | null>(focus.target ?? null);
  const [draftPath, setDraftPath] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialogs>(null);

  useEffect(() => {
    let live = true;
    setLoadError(null);
    call('suites.files', { suiteId: suite.id }).then(
      (next) => live && setFiles(next),
      (cause: unknown) => live && setLoadError(errorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, [suite, attempt]);

  // Land on the asked-for file, else suite.yaml, else the first one; a file that went away hands over the same way.
  useEffect(() => {
    if (!files) return;
    if (draftPath && files.some((f) => f.path === draftPath)) setDraftPath(null);
    if (selected && (files.some((f) => f.path === selected) || selected === draftPath)) return;
    setSelected(files.find((f) => f.path === 'suite.yaml')?.path ?? files[0]?.path ?? null);
  }, [files, selected, draftPath]);

  // Asked for a file from elsewhere in the editor (a problem's file and line, "Open suite.yaml").
  useEffect(() => {
    if (focus.target) setSelected(focus.target);
  }, [focus]);

  const pick = (path: string) => path !== selected && confirmLeave(() => setSelected(path));
  const open = (kind: 'new' | 'rename' | 'delete', instant: boolean) => (kind === 'new' ? confirmLeave(() => setDialog({ kind, instant })) : setDialog({ kind, instant }));
  useHotkey('n', () => open('new', true), { enabled: dialog === null && files !== null });

  const file = files?.find((f) => f.path === selected) ?? null;
  const list = files ? (
    <>
      <ListHeader label="Files" count={files.length} action="New file" onAdd={() => open('new', false)} />
      <FileTree files={files} selected={selected} draftPath={draftPath} onPick={pick} />
    </>
  ) : loadError ? (
    <div className="px-2 pt-2">
      <Notice tone="failed" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
        Couldn’t list the files: {loadError}
      </Notice>
    </div>
  ) : (
    <div aria-busy aria-label="Loading the files" className="flex flex-col gap-2 px-2 pt-3">
      {[0, 1, 2, 3, 4].map((i) => (
        <Skeleton key={i} className={cn('h-4', i % 2 ? 'w-32' : 'w-40')} />
      ))}
    </div>
  );

  return (
    <div className="grid h-full min-h-0 grid-cols-[260px_minmax(0,1fr)]">
      <nav aria-label="Files" className="min-h-0 overflow-y-auto border-r border-border px-2 py-3">
        {list}
      </nav>
      <div className="relative flex min-h-0 min-w-0 flex-col">
        {selected && (file || selected === draftPath) ? (
          <FileEditor key={selected} path={selected} file={file} isNew={selected === draftPath} onRename={(instant) => open('rename', instant)} onDelete={(instant) => open('delete', instant)} onDiscardNew={() => setDraftPath(null)} />
        ) : files && files.length === 0 ? (
          <EmptyState icon={File} title="No files here" className="h-full items-center" action={<Button variant="primary" onClick={() => open('new', false)}>New file</Button>}>
            This folder has nothing the editor can show yet.
          </EmptyState>
        ) : null}
      </div>
      <NewFile
        state={dialog?.kind === 'new' ? dialog : null}
        taken={files?.map((f) => f.path) ?? []}
        onClose={() => setDialog(null)}
        onCreate={(path) => {
          setDraftPath(path);
          setSelected(path);
          setDialog(null);
        }}
      />
      {file && (
        <>
          <RenameFile state={dialog?.kind === 'rename' ? dialog : null} path={file.path} taken={files?.map((f) => f.path) ?? []} onClose={() => setDialog(null)} onRenamed={(to) => { setSelected(to); setDialog(null); }} />
          <DeleteFile state={dialog?.kind === 'delete' ? dialog : null} path={file.path} onClose={() => setDialog(null)} onDeleted={() => { setSelected(null); setDialog(null); }} />
        </>
      )}
    </div>
  );
}

// ---- The tree ----

function FileTree({ files, selected, draftPath, onPick }: { files: EditableFile[]; selected: string | null; draftPath: string | null; onPick: (path: string) => void }) {
  const tree = useMemo(() => fileTree(draftPath && !files.some((f) => f.path === draftPath) ? [...files, { path: draftPath, size: 0, modifiedAt: Date.now(), readOnly: null }] : files), [files, draftPath]);
  // Small folders start open; past 40 files, only the way to the picked file is open.
  const [closed, setClosed] = useState<Set<string>>(() => {
    if (files.length <= 40) return new Set(['.claude', '.codex', 'data']);
    const all = new Set<string>();
    const walk = (nodes: TreeNode[]) => nodes.forEach((n) => n.kind === 'folder' && (all.add(n.path), walk(n.children)));
    walk(tree);
    for (const path of all) if (selected?.startsWith(`${path}/`)) all.delete(path);
    return all;
  });
  const toggle = (path: string) =>
    setClosed((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const render = (nodes: TreeNode[], depth: number): ReactNode =>
    nodes.map((node) => {
      const indent = { paddingLeft: 8 + depth * 14 };
      if (node.kind === 'folder') {
        const isOpen = !closed.has(node.path);
        return (
          <li key={node.path}>
            <button type="button" aria-expanded={isOpen} onClick={() => toggle(node.path)} style={indent} className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-sm pr-2 text-left text-body text-fg-secondary transition-colors duration-120 ease-out hover:bg-bg-muted hover:text-fg">
              <ChevronRight className={cn('size-3.5 shrink-0 text-fg-tertiary transition-transform duration-180 ease-out motion-reduce:transition-none', isOpen && 'rotate-90')} strokeWidth={1.75} aria-hidden />
              {isOpen ? <FolderOpen className="size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden /> : <Folder className="size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />}
              <span className="min-w-0 truncate" title={node.path}>
                {node.name}
              </span>
            </button>
            {isOpen && <ul>{render(node.children, depth + 1)}</ul>}
          </li>
        );
      }
      const current = node.path === selected;
      return (
        <li key={node.path}>
          <button
            type="button"
            aria-current={current || undefined}
            onClick={() => onPick(node.path)}
            style={{ paddingLeft: 8 + depth * 14 + 20 }}
            className={cn('flex h-7 w-full min-w-0 items-center gap-1.5 rounded-sm pr-2 text-left text-body transition-colors duration-120 ease-out', current ? 'bg-bg-emphasis font-medium text-fg' : 'text-fg hover:bg-bg-muted', node.file.readOnly && !current && 'text-fg-secondary')}
          >
            <FileIcon path={node.path} />
            <span className="min-w-0 flex-1 truncate" title={node.path}>
              {node.name}
            </span>
            {node.path === draftPath && <span className="shrink-0 text-caption font-normal text-fg-tertiary">New</span>}
            {node.file.readOnly && <Lock className="size-3 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-label={`Read only: ${node.file.readOnly}`} />}
          </button>
        </li>
      );
    });

  return <ul className="flex flex-col">{render(tree, 0)}</ul>;
}

function FileIcon({ path }: { path: string }) {
  const Icon = languageOf(path) && languageOf(path) !== 'markdown' ? FileCode2 : File;
  return <Icon className="size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />;
}

// ---- One file ----

function FileEditor({
  path,
  file,
  isNew,
  onRename,
  onDelete,
  onDiscardNew,
}: {
  path: string;
  file: EditableFile | null;
  isNew: boolean;
  onRename: (instant: boolean) => void;
  onDelete: (instant: boolean) => void;
  onDiscardNew: () => void;
}) {
  const { suite, save, saving, go } = useEditor();
  const [loaded, setLoaded] = useState<{ text: string; readOnly: string | null; size: number } | null>(isNew ? { text: '', readOnly: null, size: 0 } : null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [text, setText] = useState(loaded?.text ?? '');
  const [base, setBase] = useState(loaded);
  const [problems, setProblems] = useState<SuiteProblem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isNew) return;
    let live = true;
    setLoadError(null);
    call('suites.readFile', { suiteId: suite.id, path }).then(
      (next) => live && setLoaded({ text: next.text, readOnly: next.readOnly, size: next.size }),
      (cause: unknown) => live && setLoadError(errorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, [suite, path, isNew, attempt]);

  if (loaded !== base) {
    setBase(loaded);
    if (loaded) setText(loaded.text);
  }

  const readOnly = loaded?.readOnly ?? file?.readOnly ?? null;
  const unreadable = readOnly === 'A binary file.' || (readOnly?.startsWith('Over 1 MB') ?? false);
  const dirty = loaded !== null && !readOnly && (isNew || text !== loaded.text);
  useDirty('file', dirty);
  const mine = useMemo(
    () => problems?.filter((p) => p.file === path).map((p) => ({ ...p, message: plainProblem(p.message) })) ?? [],
    [problems, path],
  );

  const submit = async () => {
    setProblems(null);
    setError(null);
    const result = await save([{ op: 'file.write', path, text }]);
    if (result.status === 'refused') setProblems(result.problems);
    if (result.status === 'failed') setError(result.error);
  };

  const cut = path.lastIndexOf('/') + 1;
  const generated = readOnly?.startsWith('The app generates') ?? false;
  return (
    <>
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-border pr-3 pl-4">
        <p className="min-w-0 flex-1 truncate font-mono text-mono" title={path}>
          <span className="text-fg-tertiary">{path.slice(0, cut)}</span>
          <span className="text-fg">{path.slice(cut)}</span>
        </p>
        {readOnly && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Badge className="gap-1">
                <Lock className="size-3" strokeWidth={1.75} aria-hidden />
                Read only
              </Badge>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="end" className="max-w-72">
              {readOnly}
            </TooltipContent>
          </Tooltip>
        )}
        {!isNew && file && (
          <span className="shrink-0 text-caption text-fg-tertiary tabular-nums" title={new Date(file.modifiedAt).toLocaleString()}>
            {formatBytes(file.size)} · {formatAgo(file.modifiedAt)}
          </span>
        )}
        {isNew ? (
          <Badge>Not saved yet</Badge>
        ) : (
          <div className="flex shrink-0 items-center">
            <IconAction label={generated ? 'The app makes this file: it can’t be renamed here' : 'Rename'} disabled={generated || path === 'suite.yaml'} onClick={onRename}>
              <PenLine strokeWidth={1.75} aria-hidden />
            </IconAction>
            <IconAction label={generated ? 'The app makes this file: it can’t be deleted here' : 'Delete'} disabled={generated || path === 'suite.yaml'} onClick={onDelete}>
              <Trash2 strokeWidth={1.75} aria-hidden />
            </IconAction>
          </div>
        )}
      </header>

      {(problems || error) && <ProblemsNotice problems={problems} error={error} className="mx-4 mt-3" onOpen={(problem) => (problem.file === path ? undefined : go({ section: 'files', target: problem.file }))} />}
      {readOnly && !unreadable && (
        <Notice icon={Lock} className="mx-4 mt-3">
          {readOnly}
        </Notice>
      )}

      <div className="min-h-0 flex-1 pb-16">
        {loadError ? (
          <div className="px-4 pt-4">
            <Notice tone="failed" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
              Couldn’t open {path}: {loadError}
            </Notice>
          </div>
        ) : !loaded ? (
          <div aria-busy aria-label={`Loading ${path}`} className="flex flex-col gap-2 px-4 pt-4">
            <Skeleton className="h-3.5 w-1/2" />
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3.5 w-1/3" />
          </div>
        ) : unreadable ? (
          <EmptyState icon={File} title={readOnly === 'A binary file.' ? 'A binary file' : 'Too big to open here'} className="h-full items-center" action={<Button onClick={() => void call('files.open', { path: suite.folder }).catch(() => {})}>Open folder</Button>}>
            {readOnly === 'A binary file.' ? 'It isn’t text, so the editor can’t show it. Change it with its own app.' : `It’s ${formatBytes(loaded.size)}; the editor opens files up to 1 MB. Edit it in your own editor.`}
          </EmptyState>
        ) : (
          <Code docKey={path} value={text} onChange={setText} language={languageOf(path)} readOnly={readOnly !== null} problems={mine} label={path} />
        )}
      </div>
      <SaveBar
        dirty={dirty}
        saving={saving}
        label={isNew ? `${path.slice(cut)} isn’t saved yet` : 'Unsaved changes'}
        onSave={() => void submit()}
        onDiscard={() => {
          setProblems(null);
          setError(null);
          if (isNew) onDiscardNew();
          else setText(loaded?.text ?? '');
        }}
      />
    </>
  );
}

function IconAction({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: (instant: boolean) => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={disabled ? 0 : undefined} className="inline-flex">
          <Button variant="ghost" size="sm" aria-label={label} disabled={disabled} className="w-7 px-0" onClick={(event) => onClick(event.detail === 0)}>
            {children}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

// ---- New, rename, delete ----

function pathProblem(path: string, taken: string[]): string | null {
  if (!path) return 'Name the file, with its folder: scripts/check.mjs.';
  if (path.split('/').some((part) => part === '..' || part === '.' || part === '')) return 'Use a path inside the suite folder.';
  if (/[<>:"|?*]/.test(path)) return 'Windows doesn’t allow < > : " | ? * in file names.';
  if (taken.includes(path)) return 'There’s already a file with this path.';
  return null;
}

function NewFile({ state, taken, onClose, onCreate }: { state: Dialogs; taken: string[]; onClose: () => void; onCreate: (path: string) => void }) {
  const [path, setPath] = useState('');
  const [tried, setTried] = useState(false);
  const clean = cleanPath(path);
  const problem = pathProblem(clean, taken);
  return (
    <Dialog
      open={state !== null}
      onOpenChange={(open) => {
        if (open) return;
        setPath('');
        setTried(false);
        onClose();
      }}
    >
      <DialogContent instant={state?.instant} className="p-6">
        <DialogTitle className="flex items-center gap-2">
          <FilePlus className="size-4 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
          New file
        </DialogTitle>
        <DialogDescription className="mt-1">It opens empty. Saving creates it, as one change you can undo.</DialogDescription>
        <form
          className="mt-5 flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            setTried(true);
            if (problem) return;
            onCreate(clean);
            setPath('');
            setTried(false);
          }}
        >
          <Field id="new-file-path" label="Path" hint="Inside the suite folder, with forward slashes." error={tried ? problem : null}>
            <Input id="new-file-path" autoFocus className="font-mono" value={path} invalid={tried && problem !== null} onChange={(event) => setPath(event.target.value)} placeholder="scripts/check-links.mjs" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameFile({ state, path, taken, onClose, onRenamed }: { state: Dialogs; path: string; taken: string[]; onClose: () => void; onRenamed: (to: string) => void }) {
  const { save, saving } = useEditor();
  const [to, setTo] = useState(path);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = cleanPath(to);
  const problem = clean === path ? 'Type the new path.' : pathProblem(clean, taken);
  useEffect(() => {
    if (state) {
      setTo(path);
      setTried(false);
      setError(null);
    }
  }, [state, path]);
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent instant={state?.instant} className="p-6">
        <DialogTitle>Rename {path.slice(path.lastIndexOf('/') + 1)}</DialogTitle>
        <DialogDescription className="mt-1">A new folder in the path is made for it. Instructions and scripts that name the old path aren’t changed.</DialogDescription>
        <form
          className="mt-5 flex flex-col gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            setTried(true);
            setError(null);
            if (problem) return;
            const result = await save([{ op: 'file.rename', from: path, to: clean }]);
            if (result.status === 'applied') onRenamed(clean);
            if (result.status === 'refused') setError(refusalText(result.problems));
            if (result.status === 'failed') setError(result.error);
          }}
        >
          <Field id="rename-path" label="New path" error={tried ? problem : null}>
            <Input id="rename-path" autoFocus className="font-mono" value={to} invalid={tried && problem !== null} onChange={(event) => setTo(event.target.value)} />
          </Field>
          {error && <Notice tone="failed">{error}</Notice>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <LoadingButton type="submit" variant="primary" loading={saving}>
              Rename
            </LoadingButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteFile({ state, path, onClose, onDeleted }: { state: Dialogs; path: string; onClose: () => void; onDeleted: () => void }) {
  const { save, saving } = useEditor();
  const [error, setError] = useState<string | null>(null);
  return (
    <AlertDialog
      open={state !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
        else setError(null);
      }}
    >
      <AlertDialogContent instant={state?.instant}>
        <AlertDialogTitle>Delete {path.slice(path.lastIndexOf('/') + 1)}?</AlertDialogTitle>
        <AlertDialogDescription>
          <span className="font-mono">{path}</span> is removed from the folder. You can undo this from Changes.
        </AlertDialogDescription>
        {error && (
          <Notice tone="failed" className="mt-3">
            Not deleted: {error}
          </Notice>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button>Keep it</Button>
          </AlertDialogCancel>
          <LoadingButton
            loading={saving}
            className={destructive}
            onClick={async () => {
              setError(null);
              const result = await save([{ op: 'file.delete', path }]);
              if (result.status === 'applied') onDeleted();
              if (result.status === 'refused') setError(refusalText(result.problems));
              if (result.status === 'failed') setError(result.error);
            }}
          >
            Delete file
          </LoadingButton>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
