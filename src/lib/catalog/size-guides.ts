/**
 * Guías de tallas (puro). Las tablas las carga la tienda desde el panel, y
 * siempre son las oficiales de cada marca: aquí solo está cómo se mide y cómo
 * se elige la talla.
 */
import type { EquipmentProduct } from "./types";
import { getCategory, type MeasureKind } from "./equipment-categories";

export type GuideAudience = "adulto" | "mujer" | "infantil";

export interface SizeRow {
  size: string;
  /** Medidas en centímetros. */
  min: number;
  max: number;
  extra?: string | null;
}

export interface SizeGuide {
  id: string;
  name: string;
  brand: string;
  measure: MeasureKind;
  audience: GuideAudience;
  sizes: SizeRow[];
  /** De dónde sale la tabla (web o catálogo de la marca). */
  source: string | null;
  notes: string | null;
}

export interface Measure {
  /** «Mi contorno», «Mi pie»… */
  field: string;
  /** Cabecera de la columna de medidas. */
  column: string;
  /** «57–58 cm de cabeza» */
  of: string;
  title: string;
  steps: string[];
  /** Qué hacer si la medida cae entre dos tallas. */
  between: string;
  prefer: "small" | "large";
  /** Medidas razonables: fuera de aquí es un error al escribir. */
  range: [number, number];
}

export const MEASURES: Record<MeasureKind, Measure> = {
  cabeza: {
    field: "Mi contorno",
    column: "Contorno",
    of: "de cabeza",
    title: "Casco: contorno de la cabeza",
    steps: [
      "Rodea la cabeza con un metro, 2 cm por encima de las cejas.",
      "Repite tres veces y quédate con la medida mayor.",
      "El casco debe apretar en los pómulos sin doler: con el uso cede.",
    ],
    between: "Si estás entre dos, en cascos coge la pequeña.",
    prefer: "small",
    range: [44, 68],
  },
  mano: {
    field: "Mi palma",
    column: "Palma",
    of: "de palma",
    title: "Guantes: contorno de la palma",
    steps: [
      "Rodea la palma con un metro por los nudillos, sin contar el pulgar.",
      "Mide la mano con la que escribes: suele ser algo más grande.",
      "Cierra un poco el puño. El metro queda pegado, sin apretar.",
    ],
    between: "Si estás entre dos, en guantes coge la grande: justos cansan la mano.",
    prefer: "large",
    range: [12, 32],
  },
  pie: {
    field: "Mi pie",
    column: "Largo",
    of: "de pie",
    title: "Botas: largo del pie",
    steps: [
      "Apoya el talón en la pared, con el calcetín que llevas en moto.",
      "Marca en el suelo la punta del dedo más largo y mide hasta la pared.",
      "Mide los dos pies y quédate con el más largo.",
    ],
    between: "Si estás entre dos, en botas coge la grande.",
    prefer: "large",
    range: [15, 33],
  },
  cintura: {
    field: "Mi cintura",
    column: "Cintura",
    of: "de cintura",
    title: "Pantalones: contorno de la cintura",
    steps: [
      "Rodea la cintura con un metro donde te abrochas el pantalón.",
      "Deja pasar un dedo entre el metro y el cuerpo.",
      "Si llevas rodilleras por dentro, dínoslo: puede cambiar la talla.",
    ],
    between: "Si estás entre dos, en pantalones coge la grande.",
    prefer: "large",
    range: [45, 150],
  },
  pecho: {
    field: "Mi pecho",
    column: "Pecho",
    of: "de pecho",
    title: "Chaquetas y camisetas: contorno del pecho",
    steps: [
      "Rodea el pecho por la parte más ancha, por debajo de los brazos.",
      "El metro va recto por la espalda y sin apretar.",
      "Respira normal y apunta la medida.",
    ],
    between: "Si estás entre dos y llevas ropa debajo, coge la grande.",
    prefer: "large",
    range: [55, 160],
  },
};

export function measureOf(category: string): MeasureKind | null {
  return getCategory(category)?.measure ?? null;
}

/** «57–58 cm» */
export function rangeText(row: SizeRow): string {
  const f = (n: number) => n.toLocaleString("es-ES", { maximumFractionDigits: 1 });
  return row.min === row.max ? `${f(row.min)} cm` : `${f(row.min)}–${f(row.max)} cm`;
}

export type SizeMatch =
  | { kind: "size"; size: string }
  | { kind: "between"; small: string; large: string; size: string }
  | { kind: "too_small" | "too_large" };

/** Talla que corresponde a una medida. Las filas pueden venir desordenadas. */
export function matchSize(guide: Pick<SizeGuide, "sizes" | "measure">, cm: number): SizeMatch | null {
  const rows = [...guide.sizes].sort((a, b) => a.min - b.min);
  if (!rows.length || !Number.isFinite(cm)) return null;
  if (cm < rows[0].min - 0.5) return { kind: "too_small" };
  if (cm > rows[rows.length - 1].max + 0.5) return { kind: "too_large" };
  const prefer = MEASURES[guide.measure].prefer;
  const inside = rows.filter((r) => cm >= r.min && cm <= r.max);
  if (inside.length === 1) return { kind: "size", size: inside[0].size };
  // En el límite de dos tallas, o en el hueco que deja la tabla entre una y otra
  const [small, large] = inside.length > 1
    ? [inside[0], inside[inside.length - 1]]
    : [[...rows].reverse().find((r) => r.max < cm) ?? rows[0], rows.find((r) => r.min > cm) ?? rows[rows.length - 1]];
  if (small.size === large.size) return { kind: "size", size: small.size };
  return { kind: "between", small: small.size, large: large.size, size: prefer === "small" ? small.size : large.size };
}

/** Lo que escribe el cliente: «57,5», «57.5 cm»… null si no parece una medida. */
export function parseMeasure(text: string, measure: MeasureKind): number | null {
  const m = text.replace(",", ".").match(/\d+(\.\d+)?/);
  if (!m) return null;
  let cm = Number(m[0]);
  const [min, max] = MEASURES[measure].range;
  if (cm > max && cm / 10 >= min && cm / 10 <= max) cm /= 10; // escrito en milímetros
  return cm >= min && cm <= max ? cm : null;
}

/** Guía de un producto: la asignada a mano o la de su marca y su tipo de medida. */
export function findGuide(guides: SizeGuide[], p: Pick<EquipmentProduct, "sizeGuideId" | "brand" | "category" | "gender">): SizeGuide | null {
  if (p.sizeGuideId) {
    const own = guides.find((g) => g.id === p.sizeGuideId);
    if (own) return own;
  }
  const measure = measureOf(p.category);
  if (!measure) return null;
  const same = guides.filter((g) => g.measure === measure && g.brand.toLowerCase() === p.brand.toLowerCase());
  const wanted: GuideAudience = p.gender === "infantil" ? "infantil" : p.gender === "mujer" ? "mujer" : "adulto";
  // Una tabla de adulto no vale para un niño; para mujer sirve si la marca no tiene otra.
  return same.find((g) => g.audience === wanted) ?? (wanted === "mujer" ? same.find((g) => g.audience === "adulto") ?? null : null);
}
