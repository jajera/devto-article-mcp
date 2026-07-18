import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    reporters: ["default", ["junit", { outputFile: "test-results/junit.xml" }]],
    testTimeout: 10_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "lcov"],
      include: [
        "src/config.ts",
        "src/file-reader.ts",
        "src/fixer.ts",
        "src/frontmatter-parser.ts",
        "src/markdown-parser.ts",
        "src/path-resolver.ts",
        "src/pipeline.ts",
        "src/rule-engine.ts",
        "src/rules/**/*.ts"
      ],
      exclude: ["src/rules/liquid.ts"],
      thresholds: {
        lines: 90,
        functions: 90,
        statements: 90,
        branches: 85,
        "src/path-resolver.ts": { branches: 100 }
      },
    },
  },
});
