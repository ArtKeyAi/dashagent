---
name: word-count
description: Counts words in a Markdown file and flags sections over a length limit. Use when asked how long a draft is or whether it fits a limit.
license: Apache-2.0
compatibility: Needs Python 3.10 or later.
metadata:
  version: "1.0"
allowed-tools: Read Bash(python:*)
---

# Word count

1. Run `python scripts/count.py <file>` to get the word count of each section.
2. Compare each count with the limits in `references/limits.md`.
3. Fill in `assets/report.md` and show it. Don't edit the draft.
