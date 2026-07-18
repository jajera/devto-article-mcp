# Operator runbook

## Install and configure

Run `npm ci && npm run build`. Configure the MCP host to execute `node dist/src/index.js` with `WORKSPACE_ROOT` set to the repository. Validation needs no credential. Supply `DEVTO_API_KEY` through the host environment only when creating a live draft.

## Offline workflow

1. Invoke `validate_article` for a focused file or `validate_changed_articles` before pushing.
2. Treat validation `status: fail` as content feedback, not a protocol crash.
3. Invoke `fix_article` in `preview` mode.
4. Preserve `contentHash` and `previewHash`; review every change.
5. For ambiguous changes, explicitly accept the proposed replacement. Invalid tags get
   an alphanumeric proposal when possible (for example `dev-to` → `devto`); provide a
   custom replacement only when you want to override it or no proposal is available.
6. Invoke apply with both hashes, then revalidate.

`STALE_PREVIEW` means the file changed. Never reuse hashes; request another preview.

## Live draft

For the full Kiro-driven live demo (with the API key sourced from an environment variable), follow [demo/live-demo-steps.md](./demo/live-demo-steps.md).

Ensure the article has no error diagnostics and the API endpoint remains `https://dev.to/api`. Invoke `create_devto_draft` from Kiro. It creates a new unpublished draft every time and is not idempotent. Open the returned URL, verify the draft is private, and delete test drafts manually from Dev.to when no longer needed.

For a one-off pre-demo check, run:

```bash
DEVTO_API_KEY=... npm run smoke:live-draft -- articles/demo.md
```

This creates a real draft and must never run in CI.

## Troubleshooting

- `API_KEY_MISSING`: configure the key in the MCP host and restart the server.
- `VALIDATION_BLOCKED`: fix all error-severity diagnostics first.
- `PATH_ESCAPE`: use a path within the configured workspace.
- `GIT_UNAVAILABLE`: run inside a Git worktree and verify Git is installed.
- `API_ERROR`: inspect the returned status/message; 4xx responses are not retried except 429.
- `API_TIMEOUT`: retry later after the bounded retry sequence.

Logs are JSON on stderr. Never paste environment dumps, authorization headers, or private account screens into issues or demo material.
