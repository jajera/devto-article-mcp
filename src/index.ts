#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { loadConfig } from "./config.js";
import { createLogger } from "./logger.js";
import {
  DRAFT_RESULT_SHAPE,
  DraftEnvelopeSchema,
  FIX_RESULT_SHAPE,
  FixEnvelopeSchema,
  VALIDATION_RESULT_SHAPE,
  ValidationEnvelopeSchema,
} from "./schemas.js";
import { handleCreateDevtoDraft } from "./tools/create-devto-draft.js";
import { handleFixArticle } from "./tools/fix-article.js";
import { handleValidateArticle } from "./tools/validate-article.js";
import { handleValidateArticles } from "./tools/validate-articles.js";
import { handleValidateChangedArticles } from "./tools/validate-changed-articles.js";
import type { ServerConfig } from "./types.js";

export const TOOL_ANNOTATIONS = {
  validate_article: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  validate_articles: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  validate_changed_articles: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  fix_article: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  create_devto_draft: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
} as const;

function result(output: unknown, schema: z.ZodType) {
  const parsed = schema.parse(output) as Record<string, unknown>;
  return {
    content: [{ type: "text" as const, text: JSON.stringify(parsed) }],
    structuredContent: parsed,
    isError: parsed.ok === false,
  };
}

export function createServer(config: ServerConfig): McpServer {
  const server = new McpServer({ name: "devto-article-mcp", version: "1.0.0" });

  server.registerTool("validate_article", {
    title: "Validate Dev.to Article",
    description: "Validate a single local Dev.to article",
    inputSchema: { file: z.string().min(1) },
    outputSchema: VALIDATION_RESULT_SHAPE,
    annotations: TOOL_ANNOTATIONS.validate_article,
  }, async ({ file }) => result(await handleValidateArticle(file, config), ValidationEnvelopeSchema));

  server.registerTool("validate_articles", {
    title: "Validate Dev.to Articles",
    description: "Recursively validate local Dev.to articles",
    inputSchema: { directory: z.string().min(1).optional() },
    outputSchema: VALIDATION_RESULT_SHAPE,
    annotations: TOOL_ANNOTATIONS.validate_articles,
  }, async ({ directory }) => result(await handleValidateArticles(directory, config), ValidationEnvelopeSchema));

  server.registerTool("validate_changed_articles", {
    title: "Validate Changed Dev.to Articles",
    description: "Validate staged, unstaged, untracked, or base-relative articles",
    inputSchema: { base: z.string().min(1).optional() },
    outputSchema: VALIDATION_RESULT_SHAPE,
    annotations: TOOL_ANNOTATIONS.validate_changed_articles,
  }, async ({ base }) => result(await handleValidateChangedArticles(base, config), ValidationEnvelopeSchema));

  server.registerTool("fix_article", {
    title: "Fix Dev.to Article",
    description: "Preview or apply confirmed local frontmatter fixes",
    inputSchema: {
      file: z.string().min(1),
      mode: z.enum(["preview", "apply"]).default("preview"),
      contentHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      previewHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      decisions: z.record(z.string(), z.object({ accept: z.boolean(), replacement: z.string().optional() })).optional(),
    },
    outputSchema: FIX_RESULT_SHAPE,
    annotations: TOOL_ANNOTATIONS.fix_article,
  }, async (args) => result(await handleFixArticle(args, config), FixEnvelopeSchema));

  server.registerTool("create_devto_draft", {
    title: "Create Dev.to Draft",
    description: "Create an unpublished Dev.to draft from a validated local article",
    inputSchema: { file: z.string().min(1) },
    outputSchema: DRAFT_RESULT_SHAPE,
    annotations: TOOL_ANNOTATIONS.create_devto_draft,
  }, async ({ file }) => result(await handleCreateDevtoDraft(file, config), DraftEnvelopeSchema));

  return server;
}

export async function main(): Promise<void> {
  const config = loadConfig();
  const log = createLogger(config);
  const server = createServer(config);
  log("info", "server", "Starting devto-article-mcp over stdio");
  await server.connect(new StdioServerTransport());
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    process.stderr.write(`${JSON.stringify({ level: "error", component: "server", msg: error instanceof Error ? error.message : "Startup failed" })}\n`);
    process.exitCode = 1;
  });
}
