/** Lectura de las guías de tallas (solo servidor). */
import { mockAllowed, optionalRpc } from "../db";
import type { SizeGuide } from "./size-guides";

const TTL_MS = 5 * 60_000;
let cached: { at: number; guides: SizeGuide[] } | null = null;

type Row = Omit<SizeGuide, "sizes"> & { sizes: { size: string; min: number | string; max: number | string; extra?: string | null }[] | null };

export function mapGuide(g: Row): SizeGuide {
  return {
    id: g.id, name: g.name, brand: g.brand, measure: g.measure, audience: g.audience,
    sizes: (g.sizes ?? []).map((s) => ({ size: String(s.size), min: Number(s.min), max: Number(s.max), extra: s.extra || null }))
      .filter((s) => s.size && Number.isFinite(s.min) && Number.isFinite(s.max)),
    source: g.source ?? null, notes: g.notes ?? null,
  };
}

export async function getSizeGuides(): Promise<SizeGuide[]> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.guides;
  let guides = ((await optionalRpc<Row[]>("list_size_guides", { p_only_active: true })) ?? []).map(mapGuide);
  if (!guides.length && mockAllowed()) guides = (await import("./equipment.mock")).MOCK_SIZE_GUIDES;
  cached = { at: Date.now(), guides };
  return guides;
}

/** Tras guardar una guía en el panel. */
export function clearSizeGuidesCache(): void {
  cached = null;
}
