import { spawn } from 'node:child_process';
import type { TerminalLaunch } from '@dashagent/types';
import { findOnPath } from '@dashagent/agents';

/**
 * Opens a visible terminal window that runs one script: an agent's own sign-in, an official
 * installer, or a package-manager install the user clicked. The user sees everything it does.
 * Windows runs the script in PowerShell, macOS in Terminal, and Linux in the first terminal found.
 */
export type LaunchTerminal = (script: string, title: string) => Promise<TerminalLaunch>;

function detachedSpawn(file: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: false, shell: false });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

function appleScriptString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

const LINUX_TERMINALS: Array<{ name: string; args: (script: string) => string[] }> = [
  { name: 'x-terminal-emulator', args: (script) => ['-e', 'sh', '-c', script] },
  { name: 'gnome-terminal', args: (script) => ['--', 'sh', '-c', script] },
  { name: 'konsole', args: (script) => ['-e', 'sh', '-c', script] },
  { name: 'xfce4-terminal', args: (script) => ['-x', 'sh', '-c', script] },
  { name: 'xterm', args: (script) => ['-e', 'sh', '-c', script] },
];

export const launchTerminal: LaunchTerminal = async (script, title) => {
  console.log(`[orchestrator] Opening a terminal: ${title}`);
  try {
    if (process.platform === 'win32') {
      // A detached child gets its own console window on Windows.
      await detachedSpawn('powershell.exe', ['-NoExit', '-NoProfile', '-Command', `$Host.UI.RawUI.WindowTitle = '${title.replace(/'/g, "''")}'; ${script}`]);
      return { started: true, command: script, error: null };
    }
    if (process.platform === 'darwin') {
      await detachedSpawn('osascript', [
        '-e', `tell application "Terminal" to do script ${appleScriptString(script)}`,
        '-e', 'tell application "Terminal" to activate',
      ]);
      return { started: true, command: script, error: null };
    }
    const keepOpen = `${script}; echo; echo 'Press Enter to close.'; read _`;
    for (const terminal of LINUX_TERMINALS) {
      if (findOnPath(terminal.name).length === 0) continue;
      await detachedSpawn(terminal.name, terminal.args(keepOpen));
      return { started: true, command: script, error: null };
    }
    return { started: false, command: script, error: 'No terminal app was found. Run the command yourself.' };
  } catch (error) {
    return { started: false, command: script, error: (error as Error).message };
  }
};
