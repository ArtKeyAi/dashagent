import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Node dependencies a pipeline keeps (import gaps): a `package.json` that lists dependencies needs its `node_modules`
 * before a run, which "Install dependencies" puts there with `npm install --ignore-scripts` in a visible terminal.
 */

/** A kept `package.json` that lists dependencies: its folder relative to the pipeline (`.` for the root). */
export interface PackageState {
  folder: string;
  installed: boolean;
}

const SKIP_DIRS = new Set(['node_modules', '.git']);
const MAX_DEPTH = 6;

function hasDependencies(file: string): boolean {
  try {
    const json = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')) as { dependencies?: unknown };
    return typeof json.dependencies === 'object' && json.dependencies !== null && Object.keys(json.dependencies).length > 0;
  } catch {
    return false;
  }
}

/** Kept `package.json` files with dependencies, outside `node_modules` and the pipeline's `dashboard/`, and whether each is installed. */
export function findPackages(folder: string): PackageState[] {
  const found: PackageState[] = [];
  const walk = (dir: string, rel: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((entry) => entry.isFile() && entry.name === 'package.json') && hasDependencies(join(dir, 'package.json'))) {
      found.push({ folder: rel || '.', installed: entries.some((entry) => entry.isDirectory() && entry.name === 'node_modules') });
    }
    if (depth >= MAX_DEPTH) return;
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name) || (rel === '' && entry.name === 'dashboard')) continue;
      walk(join(dir, entry.name), rel ? `${rel}/${entry.name}` : entry.name, depth + 1);
    }
  };
  walk(folder, '', 0);
  return found;
}

/**
 * The script the visible terminal runs: into the folder, then `npm install --ignore-scripts` (no package's install
 * script runs). PowerShell 5.1 has no `&&`, so it goes on only when the folder change worked.
 */
export function installDepsScript(folder: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return `Set-Location -LiteralPath '${folder.replace(/'/g, "''")}'; if ($?) { npm install --ignore-scripts }`;
  return `cd '${folder.replace(/'/g, `'\\''`)}' && npm install --ignore-scripts`;
}
