/**
 * Documento A4 sencillo sobre pdf-lib: texto que salta de línea y de página
 * solo, tablas y pie con numeración. Usa las fuentes estándar de PDF, así que
 * no hay que incrustar tipografías y los archivos pesan muy poco.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { parseInline, type LegalBlock, type LegalSection } from "../legal/text";
import { SITE } from "../site";

const A4 = { width: 595.28, height: 841.89 };
const MARGIN = 50;
const WIDTH = A4.width - MARGIN * 2;
const INK = rgb(0.055, 0.059, 0.071);
const GREY = rgb(0.37, 0.4, 0.44);
const LINE = rgb(0.89, 0.89, 0.88);
const BRAND = rgb(0.122, 0.247, 0.478);

/** Las fuentes estándar solo conocen el alfabeto latino: lo demás se sustituye. */
const CP1252 = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
export function pdfSafe(text: string): string {
  return text
    .replace(/[\u00A0\u2007\u2009\u202F]/g, " ")
    .replace(/→/g, "›")
    .replace(/[\r\n\t]+/g, " ")
    .normalize("NFC")
    .replace(/[^\x20-\x7E\u00A1-\u00FF]/gu, (c) => (CP1252.includes(c) ? c : "?"));
}

export interface Column {
  title: string;
  width: number;
  align?: "right";
}

export class Pdf {
  private page!: PDFPage;
  y = 0;

  private constructor(readonly doc: PDFDocument, private readonly regular: PDFFont, private readonly bold: PDFFont, private readonly footer: string) {
    this.newPage();
  }

  static async create(title: string, footer: string): Promise<Pdf> {
    const doc = await PDFDocument.create();
    doc.setTitle(pdfSafe(title));
    doc.setAuthor(SITE.name);
    doc.setCreator(SITE.name);
    doc.setLanguage("es-ES");
    return new Pdf(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold), footer);
  }

  newPage(): void {
    this.page = this.doc.addPage([A4.width, A4.height]);
    this.y = A4.height - MARGIN;
  }

  /** Deja sitio para lo que viene; si no cabe, página nueva. */
  room(height: number): void {
    if (this.y - height < MARGIN + 24) this.newPage();
  }

  space(height: number): void {
    this.y -= height;
  }

  /** Cabecera con el nombre de la tienda y sus datos a la derecha. */
  letterhead(lines: string[]): void {
    const size = 24;
    this.page.drawText("MOTO", { x: MARGIN, y: this.y - size, size, font: this.bold, color: INK });
    this.page.drawText("KASS", { x: MARGIN + this.bold.widthOfTextAtSize("MOTO", size), y: this.y - size, size, font: this.bold, color: BRAND });
    lines.forEach((l, i) => this.right(l, this.y - 9 - i * 12, 9, GREY));
    this.y -= Math.max(size + 10, lines.length * 12 + 6);
    this.rule(2, INK);
    this.space(18);
  }

  rule(thickness = 0.8, color = LINE): void {
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: MARGIN + WIDTH, y: this.y }, thickness, color });
  }

  private right(text: string, y: number, size: number, color = INK, bold = false, x = MARGIN + WIDTH): void {
    const font = bold ? this.bold : this.regular;
    const t = pdfSafe(text);
    this.page.drawText(t, { x: x - font.widthOfTextAtSize(t, size), y, size, font, color });
  }

  heading(text: string, size = 18): void {
    this.room(size + 30);
    for (const line of this.wrap(text, size, WIDTH, true)) {
      this.page.drawText(line, { x: MARGIN, y: this.y - size, size, font: this.bold, color: INK });
      this.y -= size * 1.2;
    }
    this.space(size * 0.35);
  }

  private wrap(text: string, size: number, width: number, bold = false): string[] {
    const font = bold ? this.bold : this.regular;
    const lines: string[] = [];
    let line = "";
    for (const word of pdfSafe(text).split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(next, size) > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    return [...lines, line];
  }

  /** Párrafo con **negritas**; los enlaces se escriben con su dirección. */
  paragraph(text: string, o: { size?: number; indent?: number; bullet?: string; grey?: boolean; gap?: number } = {}): void {
    const { size = 9.5, indent = 0, bullet, grey, gap = 6 } = o;
    const leading = size * 1.45;
    const left = MARGIN + indent;
    const max = MARGIN + WIDTH;
    const color = grey ? GREY : INK;
    const words = parseInline(text).flatMap((part) => {
      const url = part.href && !part.href.startsWith("mailto:") ? ` (${part.href.startsWith("/") ? SITE.url.replace("https://", "") + part.href : part.href})` : "";
      // Los espacios marcan dónde se puede cortar la línea
      return (pdfSafe(part.text + url).match(/\S+|\s+/g) ?? []).map((w) => ({ w, font: part.bold ? this.bold : this.regular }));
    });

    this.room(leading);
    let x = left;
    const baseline = () => this.y - size;
    if (bullet) this.page.drawText(bullet, { x: left - 12, y: baseline(), size, font: this.regular, color });
    for (const { w, font } of words) {
      const width = font.widthOfTextAtSize(w, size);
      if (w.trim() === "") {
        if (x > left) x += width;
        continue;
      }
      if (x > left && x + width > max) {
        this.y -= leading;
        this.room(leading);
        x = left;
      }
      this.page.drawText(w, { x, y: baseline(), size, font, color });
      x += width;
    }
    this.y -= leading + gap;
  }

  blocks(blocks: LegalBlock[]): void {
    for (const b of blocks) {
      if ("p" in b) this.paragraph(b.p);
      else if ("ul" in b) b.ul.forEach((t) => this.paragraph(t, { indent: 14, bullet: "•", gap: 3 }));
      else if ("ol" in b) b.ol.forEach((t, i) => this.paragraph(t, { indent: 14, bullet: `${i + 1}.`, gap: 3 }));
      if ("ul" in b || "ol" in b) this.space(4);
    }
  }

  section(s: LegalSection): void {
    this.space(6);
    this.heading(s.title, 12);
    this.blocks(s.blocks);
  }

  /** Tabla con cabecera; la primera columna puede ocupar varias líneas. */
  table(columns: Column[], rows: string[][], size = 9.5): void {
    const leading = size * 1.35;
    const xs = columns.reduce<number[]>((acc, c) => [...acc, acc.at(-1)! + c.width], [MARGIN]);
    const cell = (text: string, i: number, y: number, bold = false, color = INK) => {
      if (columns[i].align === "right") this.right(text, y, size, color, bold, xs[i + 1]);
      else this.page.drawText(pdfSafe(text), { x: xs[i], y, size, font: bold ? this.bold : this.regular, color });
    };
    this.room(leading * 3);
    columns.forEach((c, i) => cell(c.title, i, this.y - size, true, GREY));
    this.y -= leading + 4;
    this.rule(1.2, INK);
    for (const row of rows) {
      const lines = row.map((t, i) => (columns[i].align === "right" ? [t] : this.wrap(t, size, columns[i].width - 8)));
      const height = Math.max(...lines.map((l) => l.length)) * leading + 9;
      this.room(height);
      lines.forEach((l, i) => l.forEach((t, n) => cell(t, i, this.y - size - 5 - n * leading)));
      this.y -= height;
      this.rule();
    }
    this.space(10);
  }

  /** Líneas «concepto … importe» alineadas a la derecha. */
  totals(rows: [string, string, boolean?][], size = 10): void {
    this.room(rows.length * 18);
    for (const [label, value, strong] of rows) {
      const s = strong ? size + 3 : size;
      this.right(value, this.y - s, s, INK, true);
      this.right(label, this.y - s, s, strong ? INK : GREY, strong, MARGIN + WIDTH - 95);
      this.y -= s * 1.75;
    }
  }

  /** Dos bloques de datos en paralelo (vendedor y cliente). */
  columns(blocks: { title: string; lines: string[] }[], size = 9.5): void {
    const width = WIDTH / blocks.length;
    const leading = size * 1.45;
    const wrapped = blocks.map((b) => b.lines.flatMap((l) => this.wrap(l, size, width - 18)));
    this.room((Math.max(...wrapped.map((w) => w.length)) + 1) * leading);
    blocks.forEach((b, i) => {
      const x = MARGIN + i * width;
      this.page.drawText(pdfSafe(b.title), { x, y: this.y - size, size, font: this.bold, color: GREY });
      wrapped[i].forEach((l, n) => this.page.drawText(l, { x, y: this.y - size - (n + 1) * leading, size, font: this.regular, color: INK }));
    });
    this.y -= (Math.max(...wrapped.map((w) => w.length)) + 1) * leading + 14;
  }

  image(image: PDFImage, width: number, x = MARGIN): void {
    const height = (image.height / image.width) * width;
    this.room(height);
    this.page.drawImage(image, { x, y: this.y - height, width, height });
    this.y -= height;
  }

  async bytes(): Promise<Uint8Array> {
    const pages = this.doc.getPages();
    pages.forEach((page, i) => {
      const text = pdfSafe(pages.length > 1 ? `${this.footer} · Página ${i + 1} de ${pages.length}` : this.footer);
      page.drawText(text, { x: MARGIN, y: 30, size: 8, font: this.regular, color: GREY });
    });
    return this.doc.save();
  }
}

export const STORE_LINES = [`${SITE.address.street} · ${SITE.address.postalCode} ${SITE.address.city}`, `${SITE.phoneDisplay} · ${SITE.email}`];
