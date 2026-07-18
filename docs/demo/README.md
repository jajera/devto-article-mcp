# Dev.to Article MCP — Demo

Silent product walkthrough for the Kiro challenge: architecture and modules first,
then local validate/fix, then a real unpublished Dev.to draft.

| File | Purpose |
| --- | --- |
| [video-slideshow.md](video-slideshow.md) | Beat table, smoke checklist, rebuild commands |
| [live-demo-steps.md](live-demo-steps.md) | Operator steps to reproduce the live Kiro → Forem flow |
| [captures/](captures/) | Approved stills, generated cards, and rebuild script |
| [captures/devto-article-mcp-demo.mp4](captures/devto-article-mcp-demo.mp4) | Compiled 91-second silent demo |

## Rebuild

```bash
# from repo root, after stills are approved into docs/demo/captures/
cd docs/demo/captures
python3 build-demo.py
```

## Demo video

Published: <https://youtu.be/Mm0uAhi0jcs>

Local build: [`captures/devto-article-mcp-demo.mp4`](captures/devto-article-mcp-demo.mp4)
