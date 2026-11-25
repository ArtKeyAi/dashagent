"""Prints the word count of each Markdown section of the file given. Reads that file; writes nothing."""
import sys

counts: dict[str, int] = {}
section = "(top)"
with open(sys.argv[1], encoding="utf-8") as handle:
    for line in handle:
        if line.startswith("#"):
            section = line.strip("# \n") or section
            continue
        counts[section] = counts.get(section, 0) + len(line.split())
for name, count in counts.items():
    print(f"{count:6d}  {name}")
