/**
 * Repositorio de equipamiento (solo servidor).
 *
 * Fuente real: tablas equipment_products + equipment_variants en Supabase
 * (supabase/migrations/20260928_equipment.sql y 20261228_catalogo_2027.sql).
 *
 * Si la tabla no existe o está vacía:
 *  - en desarrollo (astro dev) o con EQUIPMENT_USE_MOCK=true → datos DEMO
 *    marcados con isMock (útil en previews; NO activar en Production).
 *  - en producción → lista vacía; la UI muestra estados vacíos.
 */
import type { EquipmentProduct } from "./types";
import { rowToEquipment, type EquipmentRow } from "./equipment-mapper";
import { SPARES_CATEGORY } from "./equipment-categories";
import { productUses, type EquipmentUseSlug } from "./equipment-uses";
import { byRelevance } from "./equipment-filters";
import { brandSlug, listBrands, type Brand } from "./brands";
import { mockAllowed } from "../db";

export type EquipmentSource = "supabase" | "mock" | "empty";

export interface EquipmentResult {
  products: EquipmentProduct[];
  source: EquipmentSource;
}

const CACHE_TTL_MS = 60_000;
let cache: { at: number; result: EquipmentResult; featuredIds: Set<string> } | null = null;

/** Tras un cambio en el panel, para que esta instancia lo vea al momento. */
export function clearEquipmentCache(): void {
  cache = null;
}

async function loadAll(): Promise<{ result: EquipmentResult; featuredIds: Set<string> }> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache;

  let products: EquipmentProduct[] = [];
  let featuredIds = new Set<string>();
  let source: EquipmentSource = "empty";

  try {
    if (import.meta.env.SUPABASE_URL && import.meta.env.SUPABASE_SERVICE_ROLE_KEY) {
      const { default: supabase } = await import("../supabase");
      const { data, error } = await supabase
        .from("equipment_products")
        .select("*, equipment_variants(id, sku, ean, color, size, stock, price)")
        .eq("active", true)
        .order("created_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      const rows = (data ?? []) as EquipmentRow[];
      products = rows.map(rowToEquipment);
      featuredIds = new Set(rows.filter((r) => r.featured).map((r) => r.id));
      if (products.length) source = "supabase";
    }
  } catch (err) {
    console.warn("[equipment] Supabase no disponible:", (err as Error)?.message ?? err);
  }

  if (!products.length && mockAllowed()) {
    const mock = await import("./equipment.mock");
    products = mock.MOCK_EQUIPMENT;
    featuredIds = mock.MOCK_FEATURED_IDS;
    source = "mock";
  }

  const entry = { at: Date.now(), result: { products, source }, featuredIds };
  cache = entry;
  return entry;
}

const isGear = (p: EquipmentProduct) => p.category !== SPARES_CATEGORY;
const onSale = (p: EquipmentProduct) => p.compareAtPrice != null && p.availability !== "out_of_stock";

/** Todo lo publicado, recambios incluidos (buscador, sitemap, feed). */
export async function getAllProducts(): Promise<EquipmentResult> {
  return (await loadAll()).result;
}

async function pick(filter: (p: EquipmentProduct) => boolean): Promise<EquipmentResult> {
  const { result } = await loadAll();
  return { ...result, products: result.products.filter(filter) };
}

/** Equipamiento para el motorista (sin recambios, que tienen su página). */
export const getEquipment = () => pick(isGear);
export const getSpares = () => pick((p) => !isGear(p));
export const getEquipmentByCategory = (category: string) => pick((p) => p.category === category);
export const getEquipmentByUse = (use: EquipmentUseSlug) => pick((p) => isGear(p) && productUses(p).includes(use));
export const getEquipmentByBrand = (slug: string) => pick((p) => isGear(p) && brandSlug(p.brand) === slug);

export async function getBrands(): Promise<Brand[]> {
  return listBrands((await getEquipment()).products);
}

export async function getEquipmentBySlug(category: string, slug: string): Promise<{ product: EquipmentProduct | undefined; source: EquipmentSource }> {
  const { result } = await loadAll();
  return { product: result.products.find((p) => p.category === category && p.slug === slug), source: result.source };
}

export async function getProductsByIds(ids: string[]): Promise<EquipmentProduct[]> {
  const { result } = await loadAll();
  return ids.map((id) => result.products.find((p) => p.id === id)).filter((p) => p !== undefined);
}

/** «Lo que más sale»: el orden que marca la tienda; si no, destacados y ventas. */
export async function getBestSellers(limit = 4): Promise<EquipmentResult> {
  const { result, featuredIds } = await loadAll();
  const products = result.products
    .filter((p) => isGear(p) && p.availability !== "out_of_stock")
    .sort((a, b) => (a.manualRank ?? Infinity) - (b.manualRank ?? Infinity) || Number(featuredIds.has(b.id)) - Number(featuredIds.has(a.id)) || byRelevance(a, b))
    .slice(0, limit);
  return { ...result, products };
}

/**
 * «Completa el equipo»: primero lo que ha elegido la tienda para este
 * producto y, si falta sitio, uno por categoría del mismo uso (con un casco de
 * enduro, unos guantes de enduro y no de invierno).
 */
export async function getComplements(product: EquipmentProduct, limit = 4): Promise<EquipmentProduct[]> {
  const { result } = await loadAll();
  const available = result.products.filter((p) => p.id !== product.id && isGear(p) && p.availability !== "out_of_stock");
  const chosen = product.complementIds.map((id) => available.find((p) => p.id === id)).filter((p) => p !== undefined);
  if (chosen.length >= limit) return chosen.slice(0, limit);

  const uses = productUses(product);
  const seen = new Set([product.category, ...chosen.map((p) => p.category)]);
  const sameKid = (p: EquipmentProduct) => (p.gender === "infantil") === (product.gender === "infantil");
  const rest = available
    .filter((p) => sameKid(p) && productUses(p).some((u) => uses.includes(u)))
    .sort(byRelevance)
    .filter((p) => (seen.has(p.category) ? false : (seen.add(p.category), true)));
  return [...chosen, ...rest].slice(0, limit);
}

export async function getEquipmentOffers(limit = 8): Promise<EquipmentResult> {
  const { result } = await loadAll();
  return { ...result, products: result.products.filter((p) => isGear(p) && onSale(p)).sort(byRelevance).slice(0, limit) };
}
