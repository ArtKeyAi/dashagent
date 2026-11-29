import { win32 } from 'node:path';
import { isInside } from '../acp/paths';
import { editsInside } from './modes';

/**
 * Accept edits on Codex: on Windows, Codex reads and writes files with PowerShell commands, so each one would ask.
 * This proves that a command only reads or writes files inside the session folder, so the adapter can allow it.
 *
 * Allow-list only. Codex shows the argv it runs as one POSIX-quoted string, `"…\powershell.exe" -Command '<script>'`.
 * The script must be statements of the cmdlets below, with literal arguments only (no variables, subexpressions,
 * script blocks or escapes), and every path must resolve inside the folder. Anything it can't prove asks.
 * The check is lexical: a junction inside the folder that points outside isn't seen (as with in-folder edits).
 */

class Refused extends Error {}

function refuse(reason: string): never {
  throw new Refused(reason);
}

export interface CommandPlace {
  /** The session folder: every path must stay inside it. */
  folder: string;
  /** The directory the command runs in, from Codex's request. Relative paths resolve against it. */
  cwd: string;
  platform: NodeJS.Platform;
}

/** Why a command must ask, or null when it provably only reads or writes files inside the folder. */
export function fileCommandRefusal(command: string, place: CommandPlace): string | null {
  try {
    if (place.platform !== 'win32') refuse('Only PowerShell commands on Windows are checked.');
    if (!win32.isAbsolute(place.cwd) || !isInside(place.cwd, place.folder, 'win32')) refuse('The command runs outside the folder.');
    checkScript(scriptOf(command, place.folder), place);
    return null;
  } catch (error) {
    if (error instanceof Refused) return error.message;
    throw error;
  }
}

/** Splits Codex's POSIX-quoted command line back into argv. Anything a quoter wouldn't write is refused. */
export function shellWords(command: string): string[] {
  const words: string[] = [];
  let word: string | null = null;
  let i = 0;
  while (i < command.length) {
    const c = command[i]!;
    if (c === ' ' || c === '\t' || c === '\n') {
      if (word !== null) words.push(word);
      word = null;
      i += 1;
      continue;
    }
    word ??= '';
    if (c === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) refuse('The command line has an unclosed quote.');
      word += command.slice(i + 1, end);
      i = end + 1;
    } else if (c === '"') {
      i += 1;
      while (command[i] !== '"') {
        if (i >= command.length || (command[i] === '\\' && command[i + 1] === '\n')) refuse('The command line has an unclosed quote.');
        if (command[i] === '\\' && '\\"$`'.includes(command[i + 1] ?? 'x')) i += 1;
        word += command[i];
        i += 1;
      }
      i += 1;
    } else if (/[\w\-.,/:=+@%]/.test(c)) {
      word += c;
      i += 1;
    } else {
      refuse(`The command line has an unquoted "${c}".`);
    }
  }
  if (word !== null) words.push(word);
  return words;
}

/** Windows PowerShell 5.1, the shell Codex runs on Windows. The rules below were checked against it only. */
const POWERSHELL = /^[A-Za-z]:\\Windows\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i;
const SHELL_FLAGS = new Set(['-noprofile', '-nologo', '-noninteractive']);

function scriptOf(command: string, folder: string): string {
  const [shell = '', ...args] = shellWords(command);
  if (!POWERSHELL.test(shell) || isInside(shell, folder, 'win32')) refuse('The command doesn\'t run Windows PowerShell.');
  const script = args.pop();
  if (script === undefined || args.pop()?.toLowerCase() !== '-command' || !args.every((arg) => SHELL_FLAGS.has(arg.toLowerCase()))) {
    refuse('PowerShell runs with options other than -Command.');
  }
  return script;
}

type Token =
  | { type: 'word'; text: string; quoted: boolean }
  | { type: 'param'; name: string }
  | { type: 'pipe' }
  | { type: 'end' }
  | { type: 'redirect'; toFile: boolean };

/** Characters a bare (unquoted) word may hold. Everything else outside quotes means something to PowerShell. */
const BARE = /[A-Za-z0-9_.\\/:-]/;
/** Control characters, and what PowerShell also reads as quotes (U+2018–201E) or line breaks. */
const UNSAFE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\x85\u2018-\u201e\u2028\u2029]/;

function tokenize(script: string): Token[] {
  if (UNSAFE.test(script)) refuse('The script has a character PowerShell reads as a quote, a line break or a control.');
  const tokens: Token[] = [];
  let i = 0;
  // Every token ends where PowerShell's would: at a space, `;`, `|`, a line break or the end. No `a'b'`, `x>y` or `"a""b"`.
  const endToken = (start: number) => {
    if (i < script.length && !/[ \t\r\n;|]/.test(script[i]!)) refuse(`"${script.slice(start, i + 1)}" isn't a plain argument.`);
  };
  while (i < script.length) {
    const start = i;
    const c = script[i]!;
    const rest = script.slice(i);
    if (c === ' ' || c === '\t') {
      i += 1;
    } else if (c === '\r' || c === '\n' || c === ';') {
      tokens.push({ type: 'end' });
      i += 1;
    } else if (c === '|') {
      tokens.push({ type: 'pipe' });
      i += 1;
    } else if (/^[2-6*]>&1/.test(rest)) {
      tokens.push({ type: 'redirect', toFile: false });
      i += 4;
      endToken(start);
    } else if (/^[1-6*]?>/.test(rest)) {
      // The file name may follow straight away (`>a.txt`).
      const operator = /^[1-6*]?>>?/.exec(rest)![0];
      tokens.push({ type: 'redirect', toFile: true });
      i += operator.length;
    } else if (c === "'") {
      let text = '';
      i += 1;
      for (;;) {
        if (i >= script.length) refuse('The script has an unclosed string.');
        if (script[i] === "'" && script[i + 1] === "'") {
          text += "'";
          i += 2;
        } else if (script[i] === "'") {
          i += 1;
          break;
        } else {
          text += script[i];
          i += 1;
        }
      }
      tokens.push({ type: 'word', text, quoted: true });
      endToken(start);
    } else if (c === '"') {
      const end = script.indexOf('"', i + 1);
      if (end < 0) refuse('The script has an unclosed string.');
      const text = script.slice(i + 1, end);
      if (/[$`]/.test(text)) refuse('A double-quoted string with $ or ` can run code.');
      tokens.push({ type: 'word', text, quoted: true });
      i = end + 1;
      endToken(start);
    } else if (rest.startsWith("@'")) {
      // A single-quoted here-string: literal lines, closed by `'@` at the start of a line.
      const header = /^@'\r?\n/.exec(rest)?.[0];
      if (!header) refuse('The here-string doesn\'t start on its own line.');
      const close = /[\r\n]'@/.exec(rest.slice(header.length - 1));
      if (!close) refuse('The script has an unclosed here-string.');
      const body = rest.slice(header.length, header.length - 1 + close.index);
      tokens.push({ type: 'word', text: body, quoted: true });
      i += header.length - 1 + close.index + close[0].length;
      endToken(start);
    } else {
      while (i < script.length && BARE.test(script[i]!)) i += 1;
      if (i === start) refuse(`"${c}" means something to PowerShell that the app doesn't allow.`);
      const text = script.slice(start, i);
      endToken(start);
      if (!text.startsWith('-')) tokens.push({ type: 'word', text, quoted: false });
      else if (/^-[A-Za-z][A-Za-z0-9]*$/.test(text)) tokens.push({ type: 'param', name: text.slice(1).toLowerCase() });
      else refuse(`"${text}" isn't a plain parameter.`);
    }
  }
  return tokens;
}

type Kind = 'path' | 'text' | 'number' | 'filter' | 'itemType' | 'switch';

interface Param {
  /** Parameters that fill the same slot (`-Path`, `-LiteralPath`) count as one for positional binding. */
  slot: string;
  kind: Kind;
}

interface Spec {
  params: Record<string, Param>;
  /** Positional parameters, in order. */
  positional: Param[];
  /** Every positional argument is text (Write-Output). */
  rest?: Param;
  /** Slots the command must name. A write never takes its file from piped input, which can bind it by property. */
  needs: string[];
  /** Write paths must be strictly inside the folder; reads may name the folder itself. */
  writes?: boolean;
  /** May take piped input. */
  sink?: boolean;
}

const param = (slot: string, kind: Kind): Param => ({ slot, kind });
const named = (kind: Kind, ...names: string[]): Record<string, Param> => Object.fromEntries(names.map((name) => [name, param(name, kind)]));

const PATH = param('path', 'path');
const PATHS = { path: PATH, literalpath: PATH };
const DESTINATION = param('destination', 'path');
const VALUE = param('value', 'text');
const ENCODING = param('encoding', 'text');
const PATTERN = param('pattern', 'text');
const FILTER = param('filter', 'filter');
const ITEM_TYPE = param('itemtype', 'itemType');
/** Common parameters any command may take. */
const COMMON = named('text', 'erroraction');

const CONTENT: Spec = {
  params: { ...PATHS, value: VALUE, encoding: ENCODING, ...named('switch', 'nonewline', 'force', 'passthru') },
  positional: [PATH, VALUE],
  needs: ['path'],
  writes: true,
  sink: true,
};

/** Parameters and positions as Windows PowerShell 5.1 declares them (`Get-Command <name> -Syntax`). */
const COMMANDS: Record<string, Spec> = {
  'get-content': {
    params: { ...PATHS, encoding: ENCODING, ...named('number', 'totalcount', 'first', 'head', 'tail', 'last', 'readcount'), ...named('switch', 'raw', 'force') },
    positional: [PATH],
    needs: ['path'],
  },
  'select-string': {
    params: {
      ...PATHS,
      pattern: PATTERN,
      encoding: ENCODING,
      ...named('number', 'context'),
      ...named('switch', 'simplematch', 'casesensitive', 'quiet', 'list', 'notmatch', 'allmatches'),
    },
    positional: [PATTERN, PATH],
    needs: ['pattern', 'path'],
  },
  'get-childitem': {
    params: { ...PATHS, filter: FILTER, ...named('number', 'depth'), ...named('switch', 'recurse', 'force', 'name', 'file', 'directory') },
    positional: [PATH, FILTER],
    needs: [],
  },
  'get-item': { params: { ...PATHS, ...named('switch', 'force') }, positional: [PATH], needs: ['path'] },
  'test-path': { params: { ...PATHS, ...named('text', 'pathtype') }, positional: [PATH], needs: ['path'] },
  'resolve-path': { params: { ...PATHS, ...named('switch', 'relative') }, positional: [PATH], needs: ['path'] },
  'set-content': CONTENT,
  'add-content': CONTENT,
  'out-file': {
    params: { filepath: PATH, literalpath: PATH, encoding: ENCODING, ...named('number', 'width'), ...named('switch', 'append', 'force', 'noclobber', 'nonewline') },
    positional: [PATH, ENCODING],
    needs: ['path'],
    writes: true,
    sink: true,
  },
  'new-item': {
    params: { path: PATH, itemtype: ITEM_TYPE, type: ITEM_TYPE, value: VALUE, ...named('switch', 'force') },
    positional: [PATH],
    needs: ['path', 'itemtype'],
    writes: true,
  },
  mkdir: { params: { path: PATH, ...named('switch', 'force') }, positional: [PATH], needs: ['path'], writes: true },
  'copy-item': {
    params: { ...PATHS, destination: DESTINATION, ...named('switch', 'force', 'recurse', 'passthru') },
    positional: [PATH, DESTINATION],
    needs: ['path', 'destination'],
    writes: true,
  },
  'move-item': {
    params: { ...PATHS, destination: DESTINATION, ...named('switch', 'force', 'passthru') },
    positional: [PATH, DESTINATION],
    needs: ['path', 'destination'],
    writes: true,
  },
  // Output only: allowed as the source of a redirection or a piped write, or to discard output.
  'write-output': { params: named('switch', 'noenumerate'), positional: [], rest: param('input', 'text'), needs: [] },
  'out-null': { params: {}, positional: [], needs: [], sink: true },
};

/** Common aliases, the same in PowerShell 7 on Windows. Not `sc` or `ac`, which are other programs there. */
const ALIASES: Record<string, string> = {
  gc: 'get-content',
  cat: 'get-content',
  type: 'get-content',
  gci: 'get-childitem',
  ls: 'get-childitem',
  dir: 'get-childitem',
  gi: 'get-item',
  ni: 'new-item',
  md: 'mkdir',
  cp: 'copy-item',
  copy: 'copy-item',
  mv: 'move-item',
  move: 'move-item',
  echo: 'write-output',
};

const OUTPUT_ONLY = new Set(['write-output', 'out-null']);

function split(tokens: Token[], type: 'end' | 'pipe'): Token[][] {
  const parts: Token[][] = [[]];
  for (const token of tokens) {
    if (token.type === type) parts.push([]);
    else parts.at(-1)!.push(token);
  }
  return parts;
}

function checkScript(script: string, place: CommandPlace): void {
  const statements = split(tokenize(script), 'end').filter((statement) => statement.length);
  if (!statements.length) refuse('The script is empty.');
  for (const statement of statements) checkPiped(split(statement, 'pipe'), place);
}

function checkPiped(elements: Token[][], place: CommandPlace): void {
  let touchesFiles = false;
  elements.forEach((element, index) => {
    // PowerShell reads a redirection at the start of a step as a command name.
    if (element[0]?.type === 'redirect') refuse('A step starts with a redirection.');
    const args: Token[] = [];
    for (let i = 0; i < element.length; i += 1) {
      const token = element[i]!;
      if (token.type !== 'redirect') {
        args.push(token);
      } else if (token.toFile) {
        const target = element[i + 1];
        if (target?.type !== 'word') refuse('A redirection has no file name.');
        checkPath(target, place, true);
        touchesFiles = true;
        i += 1;
      }
    }
    const [head, ...rest] = args;
    if (head?.type !== 'word') refuse('A chain of piped commands has an empty or unnamed step.');
    if (head.quoted) {
      // A string literal can only be the piped input: `'text' | Set-Content a.txt`, `'text' > a.txt`.
      if (index > 0 || rest.length) refuse('A string can only start a chain of piped commands.');
      return;
    }
    const name = ALIASES[head.text.toLowerCase()] ?? head.text.toLowerCase();
    const spec = COMMANDS[name];
    if (!spec) refuse(`${head.text} isn't one of the file commands the app allows.`);
    if (index > 0 && !spec.sink) refuse(`Only a write can take piped input, not ${head.text}.`);
    bind(spec, rest, place);
    if (!OUTPUT_ONLY.has(name)) touchesFiles = true;
  });
  if (!touchesFiles) refuse('The command doesn\'t read or write a file.');
}

function bind(spec: Spec, args: Token[], place: CommandPlace): void {
  const bound = new Set<string>();
  const use = (param: Param, value: Token | undefined) => {
    if (bound.has(param.slot)) refuse('A parameter is given twice.');
    if (param !== spec.rest) bound.add(param.slot);
    if (param.kind !== 'switch') checkValue(param, value, place, !!spec.writes);
  };
  const positional: Token[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg.type !== 'param') {
      positional.push(arg);
      continue;
    }
    const param = spec.params[arg.name] ?? COMMON[arg.name];
    if (!param) refuse(`-${arg.name} isn't a parameter the app allows here.`);
    if (param.kind === 'switch') {
      use(param, undefined);
    } else {
      use(param, args[i + 1]);
      i += 1;
    }
  }
  // As PowerShell binds them: named first, then each positional argument to the next unbound position.
  for (const value of positional) {
    const param = spec.rest ?? spec.positional.find((candidate) => !bound.has(candidate.slot));
    if (!param) refuse('The command has more arguments than it takes.');
    use(param, value);
  }
  for (const slot of spec.needs) if (!bound.has(slot)) refuse(`The command doesn't name its ${slot}.`);
}

function checkValue(param: Param, value: Token | undefined, place: CommandPlace, writes: boolean): void {
  if (value?.type !== 'word') refuse(`-${param.slot} needs a literal value.`);
  const { text } = value;
  if (param.kind === 'path') checkPath(value, place, writes);
  if (param.kind === 'number' && (value.quoted || !/^\d+$/.test(text))) refuse(`-${param.slot} needs a plain number.`);
  if (param.kind === 'filter' && /[\\/:]|\.\./.test(text)) refuse('A filter can\'t name another folder.');
  if (param.kind === 'itemType' && !/^(file|directory)$/i.test(text)) refuse('New-Item can only make a file or a folder.');
}

const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A literal path that resolves inside the folder, with nothing Windows or PowerShell reads in a special way. */
function checkPath({ text, quoted }: { text: string; quoted: boolean }, place: CommandPlace, writes: boolean): void {
  if (!/^[\x20-\x7e]+$/.test(text) || /[*?[\]~$`"<>|]/.test(text)) refuse(`"${text}" isn't a plain path.`);
  // Unquoted, PowerShell may read it as a number (`0x10`, `1kb`) and use another name.
  if (!quoted && /^\.?\d/.test(text)) refuse(`Quote "${text}": PowerShell may read it as a number.`);
  if (/^[\\/]{2}/.test(text)) refuse(`"${text}" is a network or device path.`);
  // A colon only after a drive letter: no `C:file`, `file.txt:stream`, `env:` or `HKLM:`.
  if (text.replace(/^[A-Za-z]:(?=[\\/])/, '').includes(':')) refuse(`"${text}" isn't a plain file path.`);
  for (const part of text.split(/[\\/]/)) {
    if (part === '..') refuse(`"${text}" goes up a folder.`);
    // Windows drops trailing dots and spaces, so `.. ` and `notes.` aren't what they look like.
    if (part !== '.' && /[. ]$/.test(part)) refuse(`"${text}" has a name ending in a dot or space.`);
    if (DEVICE.test(part.split('.')[0]!.trim())) refuse(`"${text}" names a Windows device.`);
  }
  const resolved = win32.resolve(place.cwd, text);
  const inside = writes ? editsInside([resolved], place.folder, 'win32') : isInside(resolved, place.folder, 'win32');
  if (!inside) refuse(`"${text}" is outside the folder.`);
}
