import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const file = process.argv[2];
if (!file) throw new Error("Usage: npm run smoke:live-draft -- articles/file.md");
if (!process.env.DEVTO_API_KEY) throw new Error("DEVTO_API_KEY is required; this command creates a real unpublished draft");

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [resolve("dist/src/index.js")],
  env: { ...process.env, DEVTO_API_BASE_URL: process.env.DEVTO_API_BASE_URL ?? "https://dev.to/api" } as Record<string, string>,
});
const client = new Client({ name: "devto-live-smoke", version: "1.0.0" });

try {
  await client.connect(transport);
  const response = await client.callTool({ name: "create_devto_draft", arguments: { file } });
  const output = response.structuredContent as { ok?: boolean; data?: { id?: number; url?: string; path?: string }; error?: { code?: string; message?: string } };
  if (!output?.ok) throw new Error(`${output?.error?.code ?? "DRAFT_FAILED"}: ${output?.error?.message ?? "Draft creation failed"}`);
  process.stdout.write(`${JSON.stringify({ id: output.data?.id, url: output.data?.url, path: output.data?.path })}\n`);
} finally {
  await client.close();
}
