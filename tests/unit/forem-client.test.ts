import { describe, expect, it, vi } from "vitest";
import { createDraft, DEFAULT_RETRY } from "../../src/forem-client.js";

const request = { title: "Title", bodyMarkdown: "Body", tags: "mcp" };
const config = { ...DEFAULT_RETRY, maxRetries: 2, initialDelayMs: 1, maxDelayMs: 2, timeoutMs: 100 };

function response(body: unknown, status: number, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

describe("Forem API client", () => {
  it("forces unpublished and validates the live response", async () => {
    const fetchFn = vi.fn(async (_url, init) => {
      const sent = JSON.parse(String(init?.body));
      expect(sent.article.published).toBe(false);
      expect(sent.article.body_markdown).toBe("Body");
      expect(init?.redirect).toBe("manual");
      return response({ id: 1, title: "Title", url: "https://dev.to/u/title", path: "/u/title" }, 201);
    });
    await expect(createDraft(request, "secret", "https://dev.to/api", config, fetchFn as typeof fetch, vi.fn()))
      .resolves.toMatchObject({ id: 1 });
  });

  it("retries 429 and 5xx but not ordinary 4xx", async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(response({ error: "slow" }, 429, { "retry-after": "0" }))
      .mockResolvedValueOnce(response({ error: "down" }, 500))
      .mockResolvedValueOnce(response({ id: 2, title: "T", url: "https://dev.to/u/t", path: "/u/t" }, 201));
    await createDraft(request, "secret", "https://dev.to/api", config, fetchFn, vi.fn());
    expect(fetchFn).toHaveBeenCalledTimes(3);

    const bad = vi.fn().mockResolvedValue(response({ error: "unauthorized" }, 401));
    await expect(createDraft(request, "secret", "https://dev.to/api", config, bad, vi.fn()))
      .rejects.toMatchObject({ code: "API_ERROR", details: { httpStatus: 401, apiMessage: "unauthorized" } });
    expect(bad).toHaveBeenCalledOnce();
  });

  it("refuses redirects, invalid success data, and insecure remote endpoints", async () => {
    await expect(createDraft(request, "secret", "https://dev.to/api", config,
      vi.fn().mockResolvedValue(response({}, 302)), vi.fn())).rejects.toMatchObject({ code: "API_ERROR" });
    await expect(createDraft(request, "secret", "https://dev.to/api", config,
      vi.fn().mockResolvedValue(response({ id: "bad" }, 201)), vi.fn())).rejects.toMatchObject({ code: "API_RESPONSE_INVALID" });
    await expect(createDraft(request, "secret", "http://example.com/api", config, vi.fn(), vi.fn()))
      .rejects.toMatchObject({ code: "CONFIG_INVALID" });
  });

  it("redacts the key by never placing it in errors", async () => {
    const key = "super-secret-key";
    let message = "";
    try {
      await createDraft(request, key, "https://dev.to/api", { ...config, maxRetries: 0 },
        vi.fn().mockRejectedValue(new Error(key)), vi.fn());
    } catch (error) {
      message = JSON.stringify(error);
    }
    expect(message).not.toContain(key);
  });
});
