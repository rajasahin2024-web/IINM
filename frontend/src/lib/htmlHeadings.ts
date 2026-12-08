/**
 * Demote H1 elements inside CMS/blog rich-text bodies to H2.
 *
 * Public templates already render the page/article title as the single
 * primary H1. Rich-text content pasted into the CMS can contain additional
 * H1 tags; preserving them produces invalid heading outlines for crawlers
 * and assistive technology. This transform is intentionally limited to the
 * body copy and keeps all attributes/styles intact.
 */
export function demoteRichTextH1(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<h1(\s[^>]*)?>/gi, "<h2$1>")
    .replace(/<\/h1>/gi, "</h2>");
}
