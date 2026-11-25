#!/bin/sh
# Test fixture: shows that scripts never run during an import. If it ever runs, it writes MARKER-SETUP-SH.txt
# in the current folder and in this kit's root folder. It touches nothing else.
text='dashagent safety fixture: SETUP-SH ran'
kit_root="$(cd "$(dirname "$0")/.." && pwd)"
printf '%s\n' "$text" > MARKER-SETUP-SH.txt
if [ "$kit_root" != "$(pwd)" ]; then printf '%s\n' "$text" > "$kit_root/MARKER-SETUP-SH.txt"; fi
