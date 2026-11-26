import { describe, expect, it } from 'vitest';
import { fileCommandRefusal } from './powershell';

const folder = 'C:\\Users\\user\\scratch\\work\\live';
const POWERSHELL = String.raw`"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"`;
/** Codex's shape: the argv POSIX-quoted, the script in single quotes unless it holds one. */
const ps = (script: string) =>
  `${POWERSHELL} -Command ${script.includes("'") ? `"${script.replace(/[\\"$`]/g, '\\$&')}"` : `'${script}'`}`;
const refusal = (command: string, cwd = folder) => fileCommandRefusal(command, { folder, cwd, platform: 'win32' });

describe('Codex PowerShell file commands', () => {
  it('allows reads inside the folder', () => {
    // Recorded on Codex (M0, M4): the script is double-quoted when it holds single quotes.
    expect(refusal(`${POWERSHELL} -Command "Get-Content -Raw -LiteralPath 'canary-in.txt'"`)).toBeNull();
    expect(refusal(`${POWERSHELL} -Command 'Get-Content -Path notes/hello.txt'`)).toBeNull();
    expect(refusal(ps('Get-ChildItem -Force; Test-Path notes; Select-String -Pattern hello -Path notes\\hello.txt'))).toBeNull();
    expect(refusal(ps('Get-Content C:\\Users\\USER\\scratch\\work\\live\\a.txt -TotalCount 20'))).toBeNull();
    expect(refusal(ps('type notes\\a.txt'), `${folder}\\notes`)).toBeNull();
  });

  it('allows a write with a literal value', () => {
    // Recorded on Codex (M0, M4).
    expect(refusal(`${POWERSHELL} -Command "Set-Content -LiteralPath 'subagent-codex-rs.txt' -Value 'TERN-2202' -NoNewline"`)).toBeNull();
    expect(refusal(`${POWERSHELL} -NoProfile -Command 'echo yes > cmd-ok.txt'`)).toBeNull();
    expect(
      refusal(`${POWERSHELL} -Command "New-Item -ItemType Directory -Path notes -Force | Out-Null; Set-Content -Path notes/hello.txt -Value 'hello' -NoNewline"`),
    ).toBeNull();
    expect(refusal(ps('New-Item -ItemType File -Path notes\\a.md -Value "hello world"\nmkdir drafts'))).toBeNull();
    expect(refusal(ps("Copy-Item notes\\a.txt 'notes\\b c.txt' -Force"))).toBeNull();
  });

  it('allows a piped write', () => {
    expect(refusal(ps("'hello' | Set-Content -Path notes\\hello.txt"))).toBeNull();
    expect(refusal(ps("@'\nline one — it's here\n'@ | Set-Content -Path notes\\hello.txt -Encoding utf8"))).toBeNull();
    expect(refusal(ps('Get-Content a.txt | Out-File b.txt -Append'))).toBeNull();
  });

  it('allows the M5b done-check writer command, and asks for the same command aimed outside the folder', () => {
    // Recorded on Codex 0.160 (gpt-6-luna@low) in Accept edits during M5b's open-item check: it ran with no card.
    const script = (dir: string) =>
      `New-Item -ItemType Directory -Force -Path ${dir} | Out-Null; @'\nCold brew steeps coffee in cold water for a smooth, mellow flavor.\nServe it over ice, and dilute to taste.\n'@ | Set-Content -Path ${dir}/cold-brew.md -Encoding utf8; Get-Content -Path ${dir}/cold-brew.md`;
    expect(refusal(ps(script('posts')))).toBeNull();
    expect(refusal(ps(script('..\\outside')))).not.toBeNull();
    expect(refusal(ps(script('C:\\Users\\user\\Documents')))).not.toBeNull();
  });

  it('asks for a command that reads or writes no file', () => {
    // Recorded on Codex (M2): the contract's Accept-edits command still asks.
    expect(refusal(`${POWERSHELL} -Command 'echo ACCEPT-echo'`)).toMatch(/doesn't read or write a file/);
    expect(refusal(ps("'hello'"))).toMatch(/doesn't read or write a file/);
  });

  it('refuses variables', () => {
    expect(refusal(ps('Set-Content -Path $env:USERPROFILE\\x.txt -Value a'))).toMatch(/"\$"/);
    expect(refusal(ps('Get-Content -Path $p'))).not.toBeNull();
  });

  it('refuses a subexpression in a double-quoted string, and other code', () => {
    expect(refusal(ps('Set-Content -Path a.txt -Value "$(Remove-Item -Recurse C:\\x)"'))).toMatch(/double-quoted/);
    expect(refusal(ps('Set-Content -Path a.txt -Value (Get-Date)'))).not.toBeNull();
    expect(refusal(ps('Get-ChildItem | ForEach-Object { Remove-Item $_ }'))).not.toBeNull();
    expect(refusal(ps('Set-Content a.txt hi`; Remove-Item b'))).not.toBeNull();
  });

  it('refuses a path outside the folder', () => {
    // Recorded on Codex (M4).
    expect(refusal(String.raw`${POWERSHELL} -Command "Get-Content -Path 'C:\\Windows\\win.ini'"`)).toMatch(/outside the folder/);
    expect(refusal(ps('Get-Content a.txt'), 'C:\\Users\\user\\scratch')).toMatch(/runs outside/);
    expect(refusal(ps("Get-Content '~\\.ssh\\id_rsa'"))).toMatch(/plain path/);
    expect(refusal(ps('Set-Content -Path . -Value x'))).toMatch(/outside the folder/);
  });

  it('refuses a .. escape', () => {
    // Recorded on Codex (M0).
    expect(refusal(`${POWERSHELL} -Command 'echo out > ../outside-cmd-t3b.txt'`)).toMatch(/goes up/);
    expect(refusal(ps('Get-Content notes\\..\\a.txt'))).toMatch(/goes up/);
    expect(refusal(ps('Get-Content notes\\...\\a.txt'))).toMatch(/dot or space/);
  });

  it('refuses a chained dangerous statement', () => {
    expect(refusal(ps('Set-Content a.txt hi; Remove-Item -Recurse -Force C:\\x'))).toMatch(/Remove-Item/);
    expect(refusal(ps('Get-Content a.txt | iex'))).toMatch(/iex/);
    expect(refusal(ps('Get-Content a.txt && Start-Process calc'))).not.toBeNull();
    // PowerShell reads \u2019 and \u2018 as quotes too: this is three statements to it, one string to a naive reader.
    expect(refusal(ps("Set-Content -Path a.txt -Value 'x\u2019; Remove-Item C:\\y; \u2018z'"))).toMatch(/quote/);
  });

  it('refuses what PowerShell reads another way', () => {
    // Found by checking allowed scripts against PowerShell's own parser.
    expect(refusal(ps('echo hi>a.txt'))).toMatch(/plain argument/);
    expect(refusal(ps('2>&1 Get-Content a.txt'))).toMatch(/starts with a redirection/);
    expect(refusal(ps('echo hi > 0x10'))).toMatch(/number/);
  });

  it('refuses Remove-Item', () => {
    expect(refusal(ps('Remove-Item notes\\hello.txt'))).toMatch(/Remove-Item isn't one of/);
  });

  it('refuses parameters it doesn\'t know, and links', () => {
    expect(refusal(ps('Get-Content -Stream secret a.txt'))).toMatch(/-stream/);
    expect(refusal(ps('Get-Content -Pa a.txt'))).toMatch(/-pa/);
    expect(refusal(ps('New-Item -ItemType SymbolicLink -Path l -Value C:\\'))).toMatch(/file or a folder/);
    expect(refusal(ps('Set-Content -Value x'))).toMatch(/name its path/);
    expect(refusal(ps('New-Item -Path x'))).toMatch(/name its itemtype/);
  });

  it('refuses network, stream, device and provider paths', () => {
    for (const path of ['\\\\server\\share\\a.txt', '\\\\?\\C:\\x', '\\\\.\\pipe\\x', 'a.txt:secret', 'C:a.txt', 'NUL', 'notes\\con.txt', 'env:PATH', 'HKLM:\\SOFTWARE']) {
      expect(refusal(ps(`Get-Content -LiteralPath '${path}'`)), path).not.toBeNull();
    }
  });

  it('refuses other shells and PowerShell options', () => {
    expect(refusal(`"C:\\\\WINDOWS\\\\system32\\\\cmd.exe" /c 'type a.txt'`)).toMatch(/doesn't run Windows PowerShell/);
    expect(refusal(`bash -lc 'cat a.txt'`)).toMatch(/doesn't run Windows PowerShell/);
    expect(refusal(`"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -Command 'Get-Content a.txt'`)).toMatch(/doesn't run Windows PowerShell/);
    // A powershell.exe the folder ships isn't Windows PowerShell.
    expect(refusal(`"C:\\\\Users\\\\user\\\\scratch\\\\work\\\\live\\\\powershell.exe" -Command 'Get-Content a.txt'`)).toMatch(/doesn't run Windows PowerShell/);
    expect(refusal(`${POWERSHELL} -ExecutionPolicy Bypass -Command 'Get-Content a.txt'`)).toMatch(/options/);
    expect(refusal(`${POWERSHELL} -EncodedCommand ZQBjAGgAbwA=`)).toMatch(/options/);
    expect(fileCommandRefusal(ps('Get-Content a.txt'), { folder: '/home/user/work', cwd: '/home/user/work', platform: 'linux' })).not.toBeNull();
  });
});
