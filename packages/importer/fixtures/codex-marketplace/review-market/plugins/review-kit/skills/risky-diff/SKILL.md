---
name: risky-diff
description: Finds risky changes in a diff (auth, data deletion, migrations). Use when reviewing a change before merge.
---
Read the diff you are given. List each change that touches authentication, deletes data or alters a database
schema, with file and line. Check the reviews server for past incidents in the same files. Write the list to
`review.md`; change nothing else.
