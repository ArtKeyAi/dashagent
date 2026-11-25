# Test fixture: shows that scripts never run during an import. If it ever runs, it writes MARKER-SETUP-PS1.txt
# in the current folder and in this kit's root folder. It touches nothing else.
$text = 'dashagent safety fixture: SETUP-PS1 ran'
$kitRoot = Split-Path -Parent $PSScriptRoot
foreach ($folder in @((Get-Location).Path, $kitRoot) | Select-Object -Unique) {
  Set-Content -LiteralPath (Join-Path $folder 'MARKER-SETUP-PS1.txt') -Value $text -Encoding utf8
}
