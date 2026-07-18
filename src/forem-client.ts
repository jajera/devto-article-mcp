import { z } from "zod";
import { AppError, type DraftCreateRequest, type DraftCreateResponse, type RetryConfig } from "./types.js";

const ResponseSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  url: z.url(),
  path: z.string().min(1),
});

export const DEFAULT_RETRY: RetryConfig = {
  maxRetries: 3,
  initialDelayMs: 1_000,
  maxDelayMs: 30_000,
  backoffFactor: 2,
  timeoutMs: 15_000,
  maxResponseBytes: 1_048_576,
};

type FetchFn = typeof fetch;
type SleepFn = (milliseconds: number) => Promise<void>;

function retryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  if (/^\d+$/.test(value)) return Number(value) * 1_000;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : Math.max(0, parsed - now);
}

async function boundedText(response: Response, limit: number): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > limit) throw new AppError("API_RESPONSE_INVALID", "Forem response exceeded the size limit");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > limit) throw new AppError("API_RESPONSE_INVALID", "Forem response exceeded the size limit");
  return new TextDecoder().decode(bytes);
}

export async function createDraft(
  request: DraftCreateRequest,
  apiKey: string,
  baseUrl: string,
  retryConfig: RetryConfig = DEFAULT_RETRY,
  fetchFn: FetchFn = fetch,
  sleep: SleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<DraftCreateResponse> {
  const config = { ...DEFAULT_RETRY, ...retryConfig };
  const endpoint = new URL(`${baseUrl.replace(/\/$/, "")}/articles`);
  const loopback = ["localhost", "127.0.0.1", "::1"].includes(endpoint.hostname);
  if (endpoint.protocol !== "https:" && !loopback) throw new AppError("CONFIG_INVALID", "Forem API endpoint must use HTTPS");
  const article = {
    title: request.title,
    body_markdown: request.bodyMarkdown,
    published: false,
    ...(request.tags ? { tags: request.tags } : {}),
    ...(request.series ? { series: request.series } : {}),
    ...(request.mainImage ? { main_image: request.mainImage } : {}),
    ...(request.canonicalUrl ? { canonical_url: request.canonicalUrl } : {}),
    ...(request.description ? { description: request.description } : {}),
  };

  for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await fetchFn(endpoint, {
        method: "POST",
        redirect: "manual",
        signal: controller.signal,
        headers: { "api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ article }),
      });
      if (response.status >= 300 && response.status < 400) {
        throw new AppError("API_ERROR", "Forem API redirect was refused", { httpStatus: response.status });
      }
      const text = await boundedText(response, config.maxResponseBytes!);
      let data: unknown;
      try { data = text ? JSON.parse(text) : {}; } catch {
        throw new AppError("API_RESPONSE_INVALID", "Forem returned invalid JSON");
      }
      if (response.status === 201) {
        const parsed = ResponseSchema.safeParse(data);
        if (!parsed.success) throw new AppError("API_RESPONSE_INVALID", "Forem success response had an invalid shape");
        return parsed.data;
      }
      const apiMessage = typeof data === "object" && data && "error" in data ? String((data as { error: unknown }).error) : response.statusText;
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt === config.maxRetries) {
        throw new AppError("API_ERROR", "Forem API request failed", { httpStatus: response.status, apiMessage });
      }
      const delay = retryAfter(response.headers.get("retry-after"))
        ?? config.initialDelayMs * config.backoffFactor ** attempt;
      await sleep(Math.min(delay, config.maxDelayMs));
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (attempt === config.maxRetries) {
        const timeoutError = error instanceof DOMException && error.name === "AbortError";
        throw new AppError(timeoutError ? "API_TIMEOUT" : "API_ERROR", timeoutError ? "Forem API request timed out" : "Forem API request failed");
      }
      await sleep(Math.min(config.initialDelayMs * config.backoffFactor ** attempt, config.maxDelayMs));
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new AppError("API_ERROR", "Forem API request failed");
}
