import type { PermissionMode, ToolKind } from '@dashagent/types';
import { isInside } from './paths';

/**
 * Which permission requests the adapter answers itself instead of asking the user. ACP agents run on a
 * profile where everything asks (agy's `strict`), so the mode rules live here:
 * - Manual: reads and searches inside the session folder.
 * - Accept edits and Auto: those, plus edits inside the folder.
 * Anything without paths, or with any path outside the folder, always reaches the user.
 */
export function autoAllows(
  mode: PermissionMode,
  request: { kind: ToolKind; paths: string[] },
  cwd: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (request.paths.length === 0 || !request.paths.every((path) => isInside(path, cwd, platform))) return false;
  if (request.kind === 'read' || request.kind === 'search') return true;
  return request.kind === 'edit' && mode !== 'manual';
}
