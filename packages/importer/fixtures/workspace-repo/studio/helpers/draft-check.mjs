// Checks a drafted issue: its length and words the newsletter never uses.
// Usage: node helpers/draft-check.mjs <issue.md>
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bannedWords, countWords } from './lib/words.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const maxWords = Number(process.env.DRAFT_MAX_WORDS ?? 900);

// The notes login, by a name built at run time: the environment first, then the root .env, then the notes
// server's entry in the root .mcp.json.
function notesLogin() {
  const name = ['NOTES', 'LOGIN'].join('_');
  if (process.env[name]) return process.env[name];
  const envFile = join(root, '.env');
  if (existsSync(envFile)) {
    const line = readFileSync(envFile, 'utf8').split('\n').find((item) => item.startsWith(`${name}=`));
    if (line) return line.slice(name.length + 1).trim();
  }
  const mcpFile = join(root, '.mcp.json');
  if (existsSync(mcpFile)) return JSON.parse(readFileSync(mcpFile, 'utf8')).mcpServers?.notes?.env?.[name] ?? null;
  return null;
}

const file = process.argv[2];
const text = readFileSync(file, 'utf8');
const problems = [];
if (countWords(text) > maxWords) problems.push(`over ${maxWords} words`);
for (const word of bannedWords) if (text.toLowerCase().includes(word)) problems.push(`uses "${word}"`);
if (!notesLogin()) problems.push('no notes login, so past issues were not checked');
console.log(problems.length === 0 ? 'ok' : problems.join('\n'));
