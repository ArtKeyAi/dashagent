import { describe, expect, it } from 'vitest';
import { windowsTerminalArgs } from './terminal';

describe('windowsTerminalArgs', () => {
  it('opens PowerShell through cmd start with the title and script encoded', () => {
    const script = "Set-Location -LiteralPath 'C:\\Users\\O''Neil\\helpers'; if ($?) { npm install --ignore-scripts }";
    const args = windowsTerminalArgs(script, "Install dependencies in O'Neil");
    expect(args.slice(0, 8)).toEqual(['/d', '/c', 'start', '""', 'powershell.exe', '-NoExit', '-NoProfile', '-EncodedCommand']);
    expect(args).toHaveLength(9);
    expect(Buffer.from(args[8]!, 'base64').toString('utf16le')).toBe(`$Host.UI.RawUI.WindowTitle = 'Install dependencies in O''Neil'; ${script}`);
  });
});
