const ARTICLE_TAGS = new Set(["h2", "h3", "p", "ul", "li", "strong", "em"]);

/** HTML de un artículo escrito por IA: solo texto con formato, sin atributos, enlaces ni scripts. */
export const articleHtml = (html: string): string =>
  html.replace(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>|</gi, (_, slash = "", tag = "") => (!tag ? "&lt;" : ARTICLE_TAGS.has(tag.toLowerCase()) ? `<${slash}${tag.toLowerCase()}>` : ""));

/** Escapa caracteres HTML especiales para evitar XSS en plantillas de email. */
export function esc(str: unknown): string {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g,  "&amp;")
    .replace(/</g,  "&lt;")
    .replace(/>/g,  "&gt;")
    .replace(/"/g,  "&quot;")
    .replace(/'/g,  "&#x27;");
}
