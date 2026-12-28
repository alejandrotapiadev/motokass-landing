/**
 * Motor de filtros y ordenación de equipamiento (puro, sin DOM).
 * Las facetas se calculan a partir de los productos + la config de categoría,
 * así que funcionan igual para cualquier categoría, uso o marca nueva.
 */
import type { EquipmentProduct } from "./types";
import { SIZE_GROUPS, sizeGroupOf, type FilterOption, type SizeGroup } from "./equipment-categories";

export type AudienceKey = "adulto" | "mujer" | "infantil";

export const AUDIENCES: { value: AudienceKey; label: string }[] = [
  { value: "adulto", label: "Adulto" },
  { value: "mujer", label: "Mujer" },
  { value: "infantil", label: "Infantil" },
];

export interface EquipmentFilterState {
  brands: string[];
  types: string[];
  /** Tallas por grupo. Entre grupos se suman: «M» y «43» = ropa de la M y botas del 43. */
  sizes: Record<SizeGroup, string[]>;
  colors: string[];
  audience: AudienceKey[];
  /** Categoría dentro de una página de uso o de marca. */
  category: string | null;
  priceMin: number | null;
  priceMax: number | null;
  minRating: number | null;
  /** Por defecto solo sale lo que se puede comprar hoy. */
  includeSoldOut: boolean;
  /** Solo lo que está en la tienda: se recoge el siguiente día laborable. */
  pickupOnly: boolean;
  onSaleOnly: boolean;
  homologatedOnly: boolean;
}

export const EMPTY_FILTERS: EquipmentFilterState = {
  brands: [],
  types: [],
  sizes: { ropa: [], pantalon: [], bota: [] },
  colors: [],
  audience: [],
  category: null,
  priceMin: null,
  priceMax: null,
  minRating: null,
  includeSoldOut: false,
  pickupOnly: false,
  onSaleOnly: false,
  homologatedOnly: false,
};

export type SortKey = "relevance" | "price-asc" | "price-desc" | "rating" | "discount" | "newest";

export const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "relevance", label: "Recomendados" },
  { value: "price-asc", label: "Precio: menor a mayor" },
  { value: "price-desc", label: "Precio: mayor a menor" },
  { value: "newest", label: "Novedades" },
  { value: "rating", label: "Mejor valorados" },
  { value: "discount", label: "Mayor descuento" },
];

/** «Más vendidos» solo si la tienda ha marcado cuáles son o hay ventas en la web. */
export function relevanceLabel(products: EquipmentProduct[]): string {
  return products.some((p) => p.manualRank != null || p.unitsSold > 0) ? "Más vendidos" : "Recomendados";
}

export function sizeInStock(p: EquipmentProduct, size: string): boolean {
  if (!p.variants.length) return p.sizes.includes(size) && p.stock > 0;
  return p.variants.some((v) => v.size === size && v.stock > 0);
}

/** Tallas elegidas que valen para este producto. */
export function selectedSizesFor(p: EquipmentProduct, sizes: EquipmentFilterState["sizes"]): string[] {
  return p.sizes.filter((s) => sizes[sizeGroupOf(p.category, s)].includes(s));
}

const inAudience = (p: EquipmentProduct, a: AudienceKey) =>
  a === "infantil" ? p.gender === "infantil" : a === "mujer" ? p.gender === "mujer" : p.gender !== "infantil";

export function applyFilters(products: EquipmentProduct[], f: EquipmentFilterState): EquipmentProduct[] {
  const bySize = Object.values(f.sizes).some((s) => s.length > 0);
  return products.filter((p) => {
    if (!f.includeSoldOut && p.availability === "out_of_stock") return false;
    if (f.category && p.category !== f.category) return false;
    if (f.brands.length && !f.brands.includes(p.brand)) return false;
    if (f.types.length && (!p.type || !f.types.includes(p.type))) return false;
    if (f.colors.length && !p.colors.some((c) => f.colors.includes(c.name))) return false;
    if (f.audience.length && !f.audience.some((a) => inAudience(p, a))) return false;
    // Filtrar por talla = talla con stock real: no sirve un producto que solo la tiene agotada.
    if (bySize && !selectedSizesFor(p, f.sizes).some((s) => sizeInStock(p, s))) return false;
    if (f.priceMin != null && (p.price ?? 0) < f.priceMin) return false;
    if (f.priceMax != null && (p.price ?? 0) > f.priceMax) return false;
    if (f.minRating != null && (p.rating ?? 0) < f.minRating) return false;
    if (f.pickupOnly && (p.availability === "out_of_stock" || p.supplierLeadDays != null)) return false;
    if (f.onSaleOnly && p.compareAtPrice == null) return false;
    if (f.homologatedOnly && !p.homologation) return false;
    return true;
  });
}

const discount = (p: EquipmentProduct) =>
  p.compareAtPrice && p.price != null ? 1 - p.price / p.compareAtPrice : 0;

/** Orden de escaparate: con stock, los que marca la tienda, los más vendidos y las novedades. */
export function byRelevance(a: EquipmentProduct, b: EquipmentProduct): number {
  return (
    Number(a.availability === "out_of_stock") - Number(b.availability === "out_of_stock") ||
    (a.manualRank ?? Infinity) - (b.manualRank ?? Infinity) || // Infinity - Infinity = NaN → sigue
    b.unitsSold - a.unitsSold ||
    Number(b.badges.includes("bestseller")) - Number(a.badges.includes("bestseller")) ||
    Number(b.badges.includes("new")) - Number(a.badges.includes("new"))
  );
}

export function sortProducts(products: EquipmentProduct[], key: SortKey): EquipmentProduct[] {
  const list = [...products];
  switch (key) {
    case "price-asc":
      return list.sort((a, b) => (a.price ?? 0) - (b.price ?? 0));
    case "price-desc":
      return list.sort((a, b) => (b.price ?? 0) - (a.price ?? 0));
    case "rating":
      return list.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.reviewCount - a.reviewCount);
    case "discount":
      return list.sort((a, b) => discount(b) - discount(a));
    case "newest":
      return list.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    default:
      return list.sort(byRelevance);
  }
}

export interface Facets {
  categories: FilterOption[];
  brands: (FilterOption & { count: number })[];
  types: FilterOption[];
  sizeGroups: { key: SizeGroup; label: string; sizes: string[] }[];
  colors: (FilterOption & { hex?: string | null })[];
  audiences: FilterOption[];
  priceRange: [number, number] | null;
  hasRatings: boolean;
  hasSale: boolean;
  hasHomologation: boolean;
  hasSoldOut: boolean;
}

/**
 * Facetas disponibles. Las tallas salen en su orden lógico (XS…3XL, 38…47) y
 * solo si hay alguna en stock; los tipos, en el orden de la categoría.
 */
export function computeFacets(
  products: EquipmentProduct[],
  opts: { types?: FilterOption[]; categories?: FilterOption[] } = {},
): Facets {
  const typeSet = new Set(products.map((p) => p.type).filter(Boolean) as string[]);
  const types = (opts.types ?? []).filter((t) => typeSet.has(t.value));
  // tipos presentes en datos pero no configurados en la categoría
  typeSet.forEach((t) => {
    if (!types.some((x) => x.value === t)) types.push({ value: t, label: t.charAt(0).toUpperCase() + t.slice(1) });
  });

  const inStock: Record<SizeGroup, Set<string>> = { ropa: new Set(), pantalon: new Set(), bota: new Set() };
  for (const p of products) for (const s of p.sizes) if (sizeInStock(p, s)) inStock[sizeGroupOf(p.category, s)].add(s);
  const sizeGroups = SIZE_GROUPS.map(({ key, label, scale }) => ({
    key,
    label,
    sizes: [...scale.filter((s) => inStock[key].has(s)), ...[...inStock[key]].filter((s) => !scale.includes(s)).sort()],
  })).filter((g) => g.sizes.length > 0);

  const colorMap = new Map<string, string | null | undefined>();
  products.forEach((p) => p.colors.forEach((c) => colorMap.has(c.name) || colorMap.set(c.name, c.hex)));

  const brandCount = new Map<string, number>();
  products.forEach((p) => brandCount.set(p.brand, (brandCount.get(p.brand) ?? 0) + 1));

  const prices = products.map((p) => p.price).filter((v): v is number => v != null);
  const catSet = new Set(products.map((p) => p.category));
  const audiences = AUDIENCES.filter((a) => products.some((p) => inAudience(p, a.value)));

  return {
    categories: (opts.categories ?? []).filter((c) => catSet.has(c.value)),
    brands: [...brandCount].sort(([a], [b]) => a.localeCompare(b, "es")).map(([b, count]) => ({ value: b, label: b, count })),
    types,
    sizeGroups,
    colors: [...colorMap].map(([name, hex]) => ({ value: name, label: name, hex })),
    audiences: audiences.length > 1 ? audiences : [],
    priceRange: prices.length ? [Math.floor(Math.min(...prices)), Math.ceil(Math.max(...prices))] : null,
    hasRatings: products.some((p) => p.rating != null),
    hasSale: products.some((p) => p.compareAtPrice != null),
    hasHomologation: products.some((p) => p.homologation != null),
    hasSoldOut: products.some((p) => p.availability === "out_of_stock"),
  };
}

/** Filtros que ha puesto el cliente («En stock», que viene puesto, no cuenta). */
export function countActiveFilters(f: EquipmentFilterState): number {
  return (
    f.brands.length +
    f.types.length +
    f.sizes.ropa.length + f.sizes.pantalon.length + f.sizes.bota.length +
    f.colors.length +
    f.audience.length +
    (f.priceMin != null || f.priceMax != null ? 1 : 0) +
    (f.minRating != null ? 1 : 0) +
    (f.pickupOnly ? 1 : 0) +
    (f.onSaleOnly ? 1 : 0) +
    (f.homologatedOnly ? 1 : 0)
  );
}

/* ── Sincronización con la URL (?tipo=integral&talla=M&bota=43&orden=price-asc) ── */

const LIST_PARAMS = [
  ["brands", "marca"],
  ["types", "tipo"],
  ["colors", "color"],
] as const;

const splitList = (v: string | null) => (v ? v.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 40) : []);

export function filtersFromParams(params: URLSearchParams): { filters: EquipmentFilterState; sort: SortKey; page: number } {
  const n = (k: string) => {
    const v = params.get(k);
    return v && Number.isFinite(Number(v)) ? Number(v) : null;
  };
  const sizes = Object.fromEntries(SIZE_GROUPS.map((g) => [g.key, splitList(params.get(g.param))])) as Record<SizeGroup, string[]>;
  const f: EquipmentFilterState = {
    ...EMPTY_FILTERS,
    brands: splitList(params.get("marca")),
    types: splitList(params.get("tipo")),
    colors: splitList(params.get("color")),
    sizes,
    audience: splitList(params.get("para")).filter((a): a is AudienceKey => AUDIENCES.some((x) => x.value === a)),
    category: params.get("categoria") || null,
    priceMin: n("min"),
    priceMax: n("max"),
    minRating: n("valoracion"),
    includeSoldOut: params.get("agotados") === "1",
    pickupOnly: params.get("recoger") === "1",
    onSaleOnly: params.get("oferta") === "1",
    homologatedOnly: params.get("homologado") === "1",
  };
  const sort = (SORT_OPTIONS.find((o) => o.value === params.get("orden"))?.value ?? "relevance") as SortKey;
  const page = Math.max(1, Math.floor(n("pagina") ?? 1));
  return { filters: f, sort, page };
}

export function filtersToParams(f: EquipmentFilterState, sort: SortKey, page = 1): URLSearchParams {
  const p = new URLSearchParams();
  if (f.category) p.set("categoria", f.category);
  for (const [key, param] of LIST_PARAMS) if (f[key].length) p.set(param, f[key].join(","));
  for (const g of SIZE_GROUPS) if (f.sizes[g.key].length) p.set(g.param, f.sizes[g.key].join(","));
  if (f.audience.length) p.set("para", f.audience.join(","));
  if (f.priceMin != null) p.set("min", String(f.priceMin));
  if (f.priceMax != null) p.set("max", String(f.priceMax));
  if (f.minRating != null) p.set("valoracion", String(f.minRating));
  if (f.includeSoldOut) p.set("agotados", "1");
  if (f.pickupOnly) p.set("recoger", "1");
  if (f.onSaleOnly) p.set("oferta", "1");
  if (f.homologatedOnly) p.set("homologado", "1");
  if (sort !== "relevance") p.set("orden", sort);
  if (page > 1) p.set("pagina", String(page));
  return p;
}

/* ── Paginación (en cliente: el listado completo ya está cargado y filtrado) ── */

export const PAGE_SIZE = 12;

export function paginate<T>(items: T[], page: number, pageSize = PAGE_SIZE): { items: T[]; page: number; totalPages: number } {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(Math.max(1, page), totalPages);
  return { items: items.slice((current - 1) * pageSize, current * pageSize), page: current, totalPages };
}
