---
name: researcher
description: Finds three reliable sources on the topic and lists them with one-line summaries.
model: haiku
tools: Read, Grep, Glob, WebFetch
---
Find three reliable sources on the topic. Write them to `notes/sources.md` as a list: title, URL, one-line summary.
Use the `library` MCP server when it is available.
