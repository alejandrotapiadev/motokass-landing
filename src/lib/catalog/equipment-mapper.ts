/**
 * Conversión fila Supabase → EquipmentProduct (función pura, testeable).
 */
import { compareSizes } from "./sizes";
import type { Availability, EquipmentBadge, EquipmentProduct, FaqItem, ProductColor, ProductVariant } from "./types";
import { productUrl } from "./equipment-categories";
import { isUseSlug } from "./equipment-uses";

export interface EquipmentVariantRow {
  id?: string;
  sku: string;
  ean: string | null;
  color: string | null;
  size: string | null;
  stock: number;
  price: number | string | null;
}

export interface EquipmentRow {
  id: string;
  slug: string;
  sku: string | null;
  ean: string | null;
  brand: string;
  name: string;
  category: string;
  subcategory: string | null;
  type: string | null;
  description: string | null;
  price: number | string;
  compare_at_price: number | string | null;
  images: string[] | null;
  colors: ProductColor[] | null;
  sizes: string[] | null;
  stock: number | null;
  rating: number | string | null;
  review_count: number | null;
  features: string[] | null;
  materials: string[] | null;
  technology: string[] | null;
  gender: EquipmentProduct["gender"];
  season: EquipmentProduct["season"];
  tags: string[] | null;
  badges: string[] | null;
  faq: FaqItem[] | null;
  featured?: boolean | null;
  created_at?: string | null;
  /** Columnas de la migración 20261228_catalogo_2027 (pueden faltar si no se ha aplicado). */
  uses?: string[] | null;
  model?: string | null;
  homologation?: string | null;
  manufacturer_name?: string | null;
  manufacturer_address?: string | null;
  manufacturer_contact?: string | null;
  eu_responsible?: string | null;
  safety_warnings?: string | null;
  manual_url?: string | null;
  conformity_url?: string | null;
  size_guide_id?: string | null;
  complement_ids?: string[] | null;
  compatible_models?: string[] | null;
  compatible_from?: number | null;
  compatible_to?: number | null;
  manual_rank?: number | null;
  units_sold?: number | null;
  supplier_lead_days?: number | null;
  fit_small?: number | null;
  fit_exact?: number | null;
  fit_large?: number | null;
  equipment_variants?: EquipmentVariantRow[] | null;
}

const LOW_STOCK_THRESHOLD = 3;

export function availabilityFromStock(stock: number): Availability {
  if (stock <= 0) return "out_of_stock";
  if (stock <= LOW_STOCK_THRESHOLD) return "low_stock";
  return "in_stock";
}

const num = (v: number | string | null | undefined): number | null =>
  v === null || v === undefined || v === "" ? null : Number(v);

function fitOf(row: EquipmentRow): EquipmentProduct["fit"] {
  const small = row.fit_small ?? 0;
  const exact = row.fit_exact ?? 0;
  const large = row.fit_large ?? 0;
  const votes = small + exact + large;
  return votes ? { votes, small, exact, large } : null;
}

const VALID_BADGES: EquipmentBadge[] = ["new", "sale", "bestseller"];

export function rowToEquipment(row: EquipmentRow): EquipmentProduct {
  const variants: ProductVariant[] = (row.equipment_variants ?? []).map((v) => ({
    ...(v.id ? { id: v.id } : {}),
    sku: v.sku,
    ean: v.ean,
    color: v.color,
    size: v.size,
    stock: v.stock ?? 0,
    price: num(v.price),
  }));
  const stock = variants.length ? variants.reduce((s, v) => s + v.stock, 0) : row.stock ?? 0;

  // Tallas/colores: si no vienen explícitos, se derivan de las variantes.
  const sizes = [...new Set(row.sizes?.length ? row.sizes : (variants.map((v) => v.size).filter(Boolean) as string[]))].sort(compareSizes);
  const colors: ProductColor[] = row.colors?.length
    ? row.colors
    : [...new Set(variants.map((v) => v.color).filter(Boolean) as string[])].map((name) => ({ name }));

  const price = Number(row.price);
  const compareAt = num(row.compare_at_price);
  const badges = (row.badges ?? []).filter((b): b is EquipmentBadge => VALID_BADGES.includes(b as EquipmentBadge));
  if (compareAt != null && compareAt > price && !badges.includes("sale")) badges.push("sale");

  return {
    kind: "equipment",
    id: row.id,
    slug: row.slug,
    url: productUrl(row.category, row.slug),
    brand: row.brand,
    name: row.name,
    price,
    compareAtPrice: compareAt != null && compareAt > price ? compareAt : null,
    images: row.images ?? [],
    availability: availabilityFromStock(stock),
    tags: row.tags ?? [],
    sku: row.sku,
    ean: row.ean,
    category: row.category,
    subcategory: row.subcategory,
    type: row.type,
    description: row.description ?? "",
    colors,
    sizes,
    variants,
    stock,
    rating: num(row.rating),
    reviewCount: row.review_count ?? 0,
    features: row.features ?? [],
    materials: row.materials ?? [],
    technology: row.technology ?? [],
    gender: row.gender ?? null,
    season: row.season ?? null,
    badges,
    faq: row.faq ?? [],
    uses: (row.uses ?? []).filter(isUseSlug),
    model: row.model ?? null,
    homologation: row.homologation ?? null,
    safety: {
      manufacturerName: row.manufacturer_name ?? null,
      manufacturerAddress: row.manufacturer_address ?? null,
      manufacturerContact: row.manufacturer_contact ?? null,
      euResponsible: row.eu_responsible ?? null,
      warnings: row.safety_warnings ?? null,
      manualUrl: row.manual_url ?? null,
      conformityUrl: row.conformity_url ?? null,
    },
    sizeGuideId: row.size_guide_id ?? null,
    complementIds: row.complement_ids ?? [],
    compatibleModels: row.compatible_models ?? [],
    compatibleFrom: row.compatible_from ?? null,
    compatibleTo: row.compatible_to ?? null,
    manualRank: row.manual_rank ?? null,
    unitsSold: row.units_sold ?? 0,
    supplierLeadDays: row.supplier_lead_days ?? null,
    fit: fitOf(row),
    createdAt: row.created_at ?? null,
  };
}

const NO_SAFETY: EquipmentProduct["safety"] = {
  manufacturerName: null, manufacturerAddress: null, manufacturerContact: null, euResponsible: null, warnings: null, manualUrl: null, conformityUrl: null,
};

/** Versión ligera para tarjetas y listados: sin los textos que solo enseña la ficha. */
export function toListItem(p: EquipmentProduct): EquipmentProduct {
  return {
    ...p,
    description: "", features: [], materials: [], technology: [], faq: [], tags: [], complementIds: [], compatibleModels: [],
    images: p.images.slice(0, 1), safety: NO_SAFETY, fit: null, ean: null,
    variants: p.variants.map(({ sku, color, size, stock, price }) => ({ sku, color, size, stock, price })),
  };
}

/** Precio más bajo que se puede comprar y si hay tallas o colores más caros. */
export function priceFrom(p: EquipmentProduct): { price: number | null; varies: boolean } {
  if (p.price == null || !p.variants.some((v) => v.price != null)) return { price: p.price, varies: false };
  const usable = p.variants.filter((v) => v.stock > 0);
  const prices = (usable.length ? usable : p.variants).map((v) => v.price ?? p.price!);
  const min = Math.min(...prices);
  return { price: min, varies: min !== Math.max(...prices) };
}

/** Stock disponible para una combinación color/talla concreta. */
export function variantStock(p: EquipmentProduct, color: string | null, size: string | null): number {
  if (!p.variants.length) return p.stock;
  return p.variants
    .filter((v) => (color == null || v.color === color) && (size == null || v.size === size))
    .reduce((s, v) => s + v.stock, 0);
}

export function findVariant(p: EquipmentProduct, color: string | null, size: string | null): ProductVariant | undefined {
  return p.variants.find((v) => (v.color ?? null) === color && (v.size ?? null) === size);
}
