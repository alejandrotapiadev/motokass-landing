/** Textos legales como datos: los usan la página web y los PDF que van por email. */

export type LegalBlock =
  | { p: string }
  | { ul: string[] }
  | { ol: string[] }
  /** Lo que falta por confirmar. Solo se enseña mientras el documento es un borrador. */
  | { pending: string };

export interface LegalSection {
  id?: string;
  title: string;
  blocks: LegalBlock[];
}

export interface LegalDocument {
  title: string;
  /** Versión que acepta el cliente (fecha). */
  version: string;
  draft: boolean;
  sections: LegalSection[];
}

export interface InlinePart {
  text: string;
  bold?: boolean;
  href?: string;
}

/** «Texto con **negrita** y [enlaces](/ruta)» → trozos. */
export function parseInline(text: string): InlinePart[] {
  const out: InlinePart[] = [];
  let last = 0;
  for (const m of text.matchAll(/\*\*(.+?)\*\*|\[(.+?)\]\((.+?)\)/g)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push(m[1] ? { text: m[1], bold: true } : { text: m[2], href: m[3] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** El mismo texto sin formato, para buscadores y para el asistente. */
export const plainText = (text: string): string => parseInline(text).map((p) => p.text).join("");
