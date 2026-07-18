import { normalizeTags } from "./rules/tags.js";
import { AppError, type DraftCreateRequest, type ParsedArticle } from "./types.js";

export function buildDraftRequest(article: ParsedArticle): DraftCreateRequest {
  const fm = article.frontmatter;
  if (typeof fm.title !== "string" || !fm.title.trim()) {
    throw new AppError("VALIDATION_BLOCKED", "A valid title is required before creating a draft");
  }
  const tags = normalizeTags(fm.tags);
  return {
    title: fm.title,
    bodyMarkdown: article.body,
    ...(tags?.length ? { tags: tags.join(", ") } : {}),
    ...(typeof fm.series === "string" ? { series: fm.series } : {}),
    ...(typeof fm.cover_image === "string" ? { mainImage: fm.cover_image } : {}),
    ...(typeof fm.canonical_url === "string" ? { canonicalUrl: fm.canonical_url } : {}),
    ...(typeof fm.description === "string" ? { description: fm.description } : {}),
  };
}
