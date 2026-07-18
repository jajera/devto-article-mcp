# Kiro Birthday Day 5 — Form Submission

Paste-ready fields for the fifth daily challenge of Kiro's birthday celebration.

---

## Project Name

Dev.to Article MCP

## Repository URL

<https://github.com/jajera/devto-article-mcp>

## Short Description

I built Dev.to Article MCP — an offline-first custom MCP server that gives Kiro
deterministic validation for repository-native Dev.to Markdown, previews and applies
guarded fixes, then creates a real unpublished draft through the Forem API.

## How Kiro Was Used

I used Kiro's spec workflow (requirements → design → tasks) to design and implement
the TypeScript MCP server. Kiro invokes five focused tools to validate one article,
validate batches or Git changes, preview and apply dual-hash fixes, and create a
draft-only Dev.to post. The demo shows Kiro detecting an invalid `dev-to` tag,
proposing `devto`, applying and revalidating the fix, then returning a real draft ID
and URL.

## Key Safety Features

- Validation and fixing work offline without a Dev.to API key.
- Workspace containment blocks traversal and symlink escapes.
- Reads are bounded and require valid UTF-8.
- Fixes require reviewed content and preview hashes before an atomic write.
- Draft creation strips frontmatter and always sends `published: false`.
- The remote tool surface cannot publish, update, delete, browse, or search.

## Demo Video URL

<https://youtu.be/Mm0uAhi0jcs>

Local build:
[`docs/demo/captures/devto-article-mcp-demo.mp4`](../demo/captures/devto-article-mcp-demo.mp4)

## Social Post URL

<https://www.linkedin.com/posts/john-ajera_kiro-birthday-week-day-5-build-a-custom-share-7484137167124992000-aqTv/>

## Builder Center Article URL

`<replace-with-builder-center-article-url>`
