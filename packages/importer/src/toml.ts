/**
 * A small TOML reader for the files the importer reads (`.codex/config.toml`, `.codex/agents/*.toml`). It covers
 * tables, arrays of tables, dotted and quoted keys, the four string forms, numbers, booleans, arrays and inline tables.
 * Dates are kept as text. It throws on anything it can't read; callers treat that as "could not read".
 */

type Value = string | number | boolean | Value[] | Table;
interface Table {
  [key: string]: Value;
}

export function parseToml(text: string): Table {
  const root: Table = {};
  let current = root;
  let i = 0;
  const src = text.replace(/^\ufeff/, '').replaceAll('\r\n', '\n');

  const fail = (message: string): never => {
    const line = src.slice(0, i).split('\n').length;
    throw new Error(`TOML line ${line}: ${message}`);
  };
  const skipSpace = () => {
    while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i++;
  };
  const skipBlank = () => {
    for (;;) {
      skipSpace();
      if (src[i] === '#') while (i < src.length && src[i] !== '\n') i++;
      if (src[i] === '\n') {
        i++;
        continue;
      }
      return;
    }
  };
  const endOfLine = () => {
    skipSpace();
    if (src[i] === '#') while (i < src.length && src[i] !== '\n') i++;
    if (i < src.length && src[i] !== '\n') fail('expected the end of the line');
  };

  function key(): string[] {
    const parts: string[] = [];
    for (;;) {
      skipSpace();
      if (src[i] === '"' || src[i] === "'") parts.push(string());
      else {
        const start = i;
        while (i < src.length && /[A-Za-z0-9_-]/.test(src[i]!)) i++;
        if (start === i) fail('expected a key');
        parts.push(src.slice(start, i));
      }
      skipSpace();
      if (src[i] !== '.') return parts;
      i++;
    }
  }

  function string(): string {
    const quote = src[i]!;
    const triple = src.startsWith(quote.repeat(3), i);
    if (triple) {
      i += 3;
      if (src[i] === '\n') i++;
      const end = src.indexOf(quote.repeat(3), i);
      if (end < 0) fail('unclosed string');
      let raw = src.slice(i, end);
      i = end + 3;
      while (src[i] === quote) {
        raw += quote;
        i++;
      }
      return quote === '"' ? unescape(raw.replace(/\\\n\s*/g, '')) : raw;
    }
    i++;
    let raw = '';
    while (i < src.length && src[i] !== quote) {
      if (src[i] === '\n') fail('unclosed string');
      if (quote === '"' && src[i] === '\\') {
        raw += src[i]! + (src[i + 1] ?? '');
        i += 2;
        continue;
      }
      raw += src[i++];
    }
    if (src[i] !== quote) fail('unclosed string');
    i++;
    return quote === '"' ? unescape(raw) : raw;
  }

  function unescape(raw: string): string {
    return raw.replace(/\\(u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|.)/g, (_, code: string) => {
      if (code.length > 1) return String.fromCodePoint(parseInt(code.slice(1), 16));
      return ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\' } as Record<string, string>)[code] ?? code;
    });
  }

  function value(): Value {
    skipSpace();
    const char = src[i];
    if (char === '"' || char === "'") return string();
    if (char === '[') {
      i++;
      const items: Value[] = [];
      for (;;) {
        skipBlank();
        if (src[i] === ']') {
          i++;
          return items;
        }
        items.push(value());
        skipBlank();
        if (src[i] === ',') i++;
        else if (src[i] !== ']') fail('expected , or ] in an array');
      }
    }
    if (char === '{') {
      i++;
      const table: Table = {};
      skipSpace();
      if (src[i] === '}') {
        i++;
        return table;
      }
      for (;;) {
        const path = key();
        if (src[i] !== '=') fail('expected =');
        i++;
        assign(table, path, value());
        skipSpace();
        if (src[i] === ',') {
          i++;
          continue;
        }
        if (src[i] === '}') {
          i++;
          return table;
        }
        fail('expected , or } in an inline table');
      }
    }
    const start = i;
    while (i < src.length && !/[,\]}\n#]/.test(src[i]!)) i++;
    const word = src.slice(start, i).trim();
    if (word === 'true') return true;
    if (word === 'false') return false;
    const number = Number(word.replaceAll('_', ''));
    if (word !== '' && !Number.isNaN(number) && /^[+-]?[0-9.eE_+-xob]+$|^[+-]?(inf|nan)$/.test(word)) return number;
    if (/^\d{4}-\d{2}-\d{2}/.test(word) || /^\d{2}:\d{2}/.test(word)) return word;
    return fail(`can't read the value "${word}"`);
  }

  function assign(table: Table, path: string[], item: Value) {
    let target = table;
    for (const part of path.slice(0, -1)) {
      const next = target[part];
      if (next === undefined) target = target[part] = {};
      else if (typeof next === 'object' && !Array.isArray(next)) target = next;
      else fail(`"${part}" is not a table`);
    }
    target[path[path.length - 1]!] = item;
  }

  function table(path: string[], array: boolean): Table {
    let target = root;
    path.forEach((part, index) => {
      const last = index === path.length - 1;
      let next = target[part];
      if (last && array) {
        if (next === undefined) next = target[part] = [];
        if (!Array.isArray(next)) fail(`"${part}" is not an array of tables`);
        const fresh: Table = {};
        (next as Value[]).push(fresh);
        target = fresh;
        return;
      }
      if (next === undefined) next = target[part] = {};
      if (Array.isArray(next)) next = next[next.length - 1]!;
      if (typeof next !== 'object' || Array.isArray(next)) fail(`"${part}" is not a table`);
      target = next as Table;
    });
    return target;
  }

  for (;;) {
    skipBlank();
    if (i >= src.length) return root;
    if (src[i] === '[') {
      const array = src[i + 1] === '[';
      i += array ? 2 : 1;
      const path = key();
      if (src[i] !== ']' || (array && src[i + 1] !== ']')) fail('expected ]');
      i += array ? 2 : 1;
      current = table(path, array);
      endOfLine();
      continue;
    }
    const path = key();
    if (src[i] !== '=') fail('expected =');
    i++;
    assign(current, path, value());
    endOfLine();
  }
}
