/** Guía de tallas escrita como texto, una talla por línea: «M 57-58». */
import { MEASURES, type GuideAudience, type SizeGuide, type SizeRow } from "../catalog/size-guides";
import type { MeasureKind } from "../catalog/equipment-categories";

export const AUDIENCES: Record<GuideAudience, string> = { adulto: "Adulto", mujer: "Mujer", infantil: "Infantil" };

const cm = (n: number) => n.toLocaleString("es-ES", { maximumFractionDigits: 1, useGrouping: false });

export const sizesToText = (sizes: SizeRow[]): string => sizes.map((s) => `${s.size} ${s.min === s.max ? cm(s.min) : `${cm(s.min)}-${cm(s.max)}`}${s.extra ? ` (${s.extra})` : ""}`).join("\n");

/** Lee las líneas o explica cuál está mal. Lo que va entre paréntesis es una nota («EU 42»). */
export function parseSizes(text: string, measure: MeasureKind): { sizes: SizeRow[] } | { error: string } {
  const [low, high] = MEASURES[measure].range;
  const sizes: SizeRow[] = [];
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const m = line.match(/^(\S+)\s+(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|a)\s*(\d+(?:[.,]\d+)?))?\s*(?:cm)?\s*(?:\((.{1,40})\))?$/i);
    if (!m) return { error: `No entiendo «${line}». Escríbelo así: M 57-58` };
    const min = Number(m[2].replace(",", ".")), max = Number((m[3] ?? m[2]).replace(",", "."));
    if (min > max) return { error: `En «${line}» la primera medida es mayor que la segunda.` };
    if (min < low || max > high) return { error: `En «${line}» la medida no cuadra: tiene que estar entre ${low} y ${high} cm.` };
    if (sizes.some((s) => s.size.toUpperCase() === m[1].toUpperCase())) return { error: `La talla ${m[1]} está repetida.` };
    sizes.push({ size: m[1].toUpperCase(), min, max, extra: m[4]?.trim() || null });
  }
  return sizes.length ? { sizes } : { error: "Escribe al menos una talla." };
}

const text = (form: FormData, name: string, max: number) => (form.get(name)?.toString() ?? "").trim().slice(0, max);

export function readGuide(form: FormData): { guide: Omit<SizeGuide, "id"> & { id: string | null } } | { error: string } {
  const measure = text(form, "measure", 20) as MeasureKind, audience = text(form, "audience", 20) as GuideAudience;
  const name = text(form, "name", 80), brand = text(form, "brand", 60);
  if (!(measure in MEASURES) || !(audience in AUDIENCES)) return { error: "Elige qué se mide y para quién es." };
  if (name.length < 2 || !brand) return { error: "Escribe la marca y un nombre para la guía." };
  const parsed = parseSizes(text(form, "sizes", 4000), measure);
  if ("error" in parsed) return parsed;
  const source = text(form, "source", 300);
  if (!source) return { error: "Di de dónde sale la tabla: la web o el catálogo de la marca." };
  return { guide: { id: text(form, "id", 40) || null, name, brand, measure, audience, sizes: parsed.sizes, source, notes: text(form, "notes", 500) || null } };
}
