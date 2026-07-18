# Live demo steps (Kiro + real Dev.to)

This runs the end-to-end challenge demo: validate → fix → revalidate → create a real
unpublished Dev.to draft. The API key is **never** written into a tracked file or the
MCP config directly; it is read from an environment variable.

## 1. Build the server

```bash
npm ci
npm run build
```

## 2. Put the API key in a local `.env` file (recommended)

Get a key from Dev.to: Settings → Extensions → "DEV Community API Keys".

Create a local env file (gitignored — never commit it):

```bash
cp .env.example .env
```

Edit `.env` and set only the real key (no quotes needed unless the value has spaces):

```bash
DEVTO_API_KEY=paste-your-key-here
```

You can leave other values at defaults. Confirm the file is ignored:

```bash
git check-ignore -v .env
```

## 3. Register the MCP server in Kiro

Create or edit `.kiro/settings/mcp.json`. Point Node at the local `.env` with
`--env-file` so the key is loaded by the server process itself. Do **not** put the
real key in `mcp.json`.

```json
{
  "mcpServers": {
    "devto-article-mcp": {
      "command": "node",
      "args": [
        "--env-file=/home/johna/workspace/jajera/devto-article-mcp/.env",
        "/home/johna/workspace/jajera/devto-article-mcp/dist/src/index.js"
      ],
      "env": {
        "WORKSPACE_ROOT": "/home/johna/workspace/jajera/devto-article-mcp",
        "ARTICLES_ROOT": "articles"
      }
    }
  }
}
```

The file must be valid JSON only — no trailing characters after the final `}`.

Reconnect/restart the MCP server so it reloads with the new `.env`.
Kiro should list the five tools:
`validate_article`, `validate_articles`, `validate_changed_articles`, `fix_article`,
`create_devto_draft`.

## 4. Drive the demo from Kiro (stepwise prompts)

1. "Using the `devto-article-mcp` tools, validate `articles/demo.md` and show the diagnostics."
   - Expect `tags.alphanumeric` on the invalid tag `dev-to`.
2. "Preview fixes for `articles/demo.md`."
   - Note the returned `contentHash` and `previewHash`.
3. "Apply the fix, replacing `dev-to` with `devto`, using that contentHash and previewHash."
   - The local file is updated atomically.
4. "Validate `articles/demo.md` again."
   - Expect no error-severity diagnostics.
5. "Create an unpublished Dev.to draft from `articles/demo.md` and show the returned id and URL."
   - `create_devto_draft` calls the live Forem API and returns the real draft id/URL.

## 5. Verify

- Open the returned URL and confirm the article is a **draft** (unpublished).
- Confirm the recording never shows the key, environment dumps, or authorization headers.

## 6. Reset after recording

The fix rewrites `articles/demo.md`. To restore the intentionally invalid tag before
re-recording:

```bash
git checkout -- articles/demo.md
```

Optionally delete the test draft from your Dev.to dashboard when finished.

## Optional: scripted pre-check (draft only)

This shortcut skips the fix step and only creates a draft, so run it against an article
that already passes validation. It also reads the key from the environment:

```bash
npm run smoke:live-draft -- articles/your-valid-article.md
```

It creates a real draft and must never run in CI.

## Troubleshooting

- `API_KEY_MISSING`: create/edit `.env` with `DEVTO_API_KEY=...`, then restart the MCP
  server so `--env-file` reloads it.
- `VALIDATION_BLOCKED`: fix all error-severity diagnostics before creating a draft.
- `PATH_ESCAPE`: use a workspace-relative path such as `articles/demo.md`.
