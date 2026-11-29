---
name: polish
description: Edits the draft into post.md and meta.json, then checks it.
---
Read 03-draft.md and 02-brief.json. Fix grammar, remove every em and en dash, split long paragraphs. Write
<post>/post.md (no line starting with '# ') and <post>/meta.json with title, meta_title (at most 60 characters),
meta_description (120 to 160 characters), slug, words and notes (an empty list). Then run the check-post action; on a
failure fix it and check again.
