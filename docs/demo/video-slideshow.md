# Dev.to Article MCP — Smoke Runbook & Silent Demo Script

## Theme

Offline-first Dev.to article validator MCP — architecture, modules, local
validate/fix, then a real unpublished draft on Dev.to.

## Overview

Silent product demo in the same style as Weather Pulse NZ: title cards, architecture,
module map, then result stills from the live Kiro → Forem flow.

Compiled locally: [`captures/devto-article-mcp-demo.mp4`](captures/devto-article-mcp-demo.mp4)
_(built: 91 seconds, 1440×1080, silent H.264 — Weather Pulse black/teal card format)_

Published: <https://youtu.be/Mm0uAhi0jcs>

```bash
# from repo root (after stills / generated cards are in docs/demo/captures/)
cd docs/demo/captures
python3 build-demo.py
```

---

## Beat Table (final)

| # | Beat | Caption | Source |
| - | ---- | ------- | ------ |
| 1 | Title | Kiro Birthday · Day 5: Dev.to Article MCP | generated |
| 2 | Problem | Kiro can edit files — not Dev.to publishing policy | generated |
| 3 | Product | offline validate/fix → live unpublished draft | generated |
| 4 | Flow | Local article → MCP tools → Forem API → draft URL | generated |
| 5 | Architecture | stdio MCP server · layered TypeScript process | [arch.png](captures/arch.png) _(export from design mermaid / draw.io)_ |
| 6 | Layers | transport · tools · core · fixer · git · Forem client | generated |
| 7 | Modules | path safety · parsers · rule engine · pipeline · fixer · forem-client | generated |
| 8 | Tool surface | five tools only — no browse/search/publish/CRUD | generated |
| 9 | Safety | path containment · dual-hash fix · `published: false` always | generated |
| 10 | Validate | `tags.alphanumeric` on `dev-to` | [01-validate.png](captures/01-validate.png) |
| 11 | Preview | proposed `dev-to` → `devto` (confirm) | [02-preview.png](captures/02-preview.png) |
| 12 | Apply | confirmed rename; article clean | [03-apply.png](captures/03-apply.png) |
| 13 | Revalidate | article is clean before network | [04-revalidate.png](captures/04-revalidate.png) |
| 14 | Live draft | real Forem draft id + unpublished URL | [05-live-draft.png](captures/05-live-draft.png) |
| 15 | Proof | Dev.to shows Unpublished Post | [06-unpublished-proof.png](captures/06-unpublished-proof.png) _(browser still)_ |
| 16 | Close | Built with Kiro | generated |

**Timing target:** ~70–90s  
(generated cards ~3s; architecture ~7s; live result stills ~6–7s)

### Out of scope for this silent cut

- MCP env-approval / broken `mcp.json` troubleshooting stills
- Typing / waiting / “Working…” frames
- Full IDE chrome when a chat result still already proves the beat

---

## Smoke (product)

1. Restore `articles/demo.md` to include invalid tag `dev-to`.
2. From Kiro, validate → expect `tags.alphanumeric`.
3. Preview fixes → expect proposed after `devto`.
4. Apply with confirmation → expect flow-array tag style preserved.
5. Revalidate → expect no error diagnostics.
6. `create_devto_draft` against production Forem → real draft id/URL.
7. Open the draft URL → banner shows **Unpublished Post**.
8. Confirm no API key, env dump, or private account chrome in stills.

## Capture notes

### Approved stills in this folder

| Capture | Notes |
| ------- | ----- |
| `arch.png` | Video-focused draw.io export without the sidebar |
| `01-validate.png` | Chat still: tags.alphanumeric on `dev-to` |
| `02-preview.png` | Chat still: proposed `dev-to` → `devto` |
| `03-apply.png` | Chat still: confirmed apply |
| `04-revalidate.png` | Chat still: clean revalidation |
| `05-live-draft.png` | Chat still: real draft id + URL |
| `06-unpublished-proof.png` | Playwright capture of unpublished Dev.to draft |
| Generated cards | Produced by `build-demo.py` |

### Not used in silent cut

- `/tmp/devto-article-mcp-demo/01-setup-and-validation/` (env approval / JSON parse errors)
- Older crooked full-window crops replaced by the numbered stills above

## Build status

- 16-beat runlist (split apply / revalidate).
- Approved chat stills used for beats 10–15.
- Video-focused draw.io export used for architecture.
- Silent MP4 compiled locally; published at <https://youtu.be/Mm0uAhi0jcs>.
