/**
 * Ficha de producto del panel: lo que se escribe, lo que falta para publicar y
 * lo que se manda a la base de datos. Funciones puras: las usan igual el
 * editor (navegador) y la ruta que guarda (servidor).
 */
import { parseMoney, moneyInput } from "../admin/format";
import { toSlug } from "../slug";
import { EQUIPMENT_CATEGORIES } from "./equipment-categories";
import { isUseSlug, type EquipmentUseSlug } from "./equipment-uses";
import { compareSizes } from "./sizes";
import type { ProductColor } from "./types";

export interface VariantForm {
  /** null si la talla es nueva. */
  id: string | null;
  color: string;
  size: string;
  ean: string;
  sku: string;
  /** Unidades que hay en la tienda, contando las vendidas que no han salido. */
  inStore: string;
  /** Vendidas que todavía están en la tienda. */
  reserved: number;
  /** A la venta cuando se abrió la ficha: el stock se guarda como diferencia. */
  before: number;
  /** Avisar cuando queden estas o menos. */
  low: string;
  /** Precio propio; vacío = el del producto. */
  price: string;
}

export interface ProductForm {
  id: string | null;
  slug: string;
  active: boolean;
  /** Ya ha estado a la venta: su dirección no cambia aunque cambie el nombre. */
  wasPublished: boolean;
  category: string;
  type: string;
  uses: EquipmentUseSlug[];
  gender: string;
  season: string;
  name: string;
  brand: string;
  model: string;
  sku: string;
  price: string;
  compareAt: string;
  /** La tienda asegura que fue el precio más bajo de los últimos 30 días. */
  priorConfirmed: boolean;
  /** Precio más bajo de los últimos 30 días en la web, si lo hay. */
  referencePrice: number | null;
  description: string;
  /** Una por línea; con dos puntos va a la tabla («Peso: 1.350 g»). */
  features: string;
  materials: string;
  technology: string;
  images: string[];
  colors: ProductColor[];
  variants: VariantForm[];
  /** Unidades y código cuando no hay tallas. */
  single: Pick<VariantForm, "ean" | "inStore" | "reserved" | "before" | "low">;
  homologation: string;
  manufacturerName: string;
  manufacturerAddress: string;
  manufacturerContact: string;
  outsideEu: boolean;
  euResponsible: string;
  warnings: string;
  manualUrl: string;
  conformityUrl: string;
  weightKg: string;
  length: string;
  width: string;
  height: string;
  sizeGuideId: string;
  complementIds: string[];
  compatibleModels: string[];
  compatibleFrom: string;
  compatibleTo: string;
  manualRank: string;
  supplierLeadDays: string;
  featured: boolean;
  badges: string[];
  tags: string[];
  cost: string;
  supplier: string;
  supplierRef: string;
  shelf: string;
  notes: string;
}

export const MIN_PHOTOS = 4;
const MIN_DESCRIPTION = 80;
/** Equipos de protección: se venden con su homologación a la vista. */
const PROTECTIVE = ["cascos", "guantes", "chaquetas", "pantalones", "botas", "protecciones"];

/** Lo que siempre se vende por tallas; en protecciones y accesorios puede no haberlas. */
const SIZED = ["cascos", "guantes", "chaquetas", "camisetas", "pantalones", "botas"];

export const needsSizes = (category: string): boolean => SIZED.includes(category);
export const isProtective = (category: string): boolean => PROTECTIVE.includes(category);

export const newVariant = (size: string, color = "", low = "1"): VariantForm => ({ id: null, color, size, ean: "", sku: "", inStore: "0", reserved: 0, before: 0, low, price: "" });

export function emptyForm(over: Partial<ProductForm> = {}): ProductForm {
  return {
    id: null, slug: "", active: false, wasPublished: false, category: "", type: "", uses: [], gender: "", season: "", name: "", brand: "", model: "", sku: "",
    price: "", compareAt: "", priorConfirmed: false, referencePrice: null, description: "", features: "", materials: "", technology: "", images: [], colors: [], variants: [],
    single: { ean: "", inStore: "0", reserved: 0, before: 0, low: "1" },
    homologation: "", manufacturerName: "", manufacturerAddress: "", manufacturerContact: "", outsideEu: false, euResponsible: "", warnings: "", manualUrl: "", conformityUrl: "",
    weightKg: "", length: "", width: "", height: "", sizeGuideId: "", complementIds: [], compatibleModels: [], compatibleFrom: "", compatibleTo: "", manualRank: "", supplierLeadDays: "",
    featured: false, badges: [], tags: [], cost: "", supplier: "", supplierRef: "", shelf: "", notes: "", ...over,
  };
}

/** Por el orden de los colores y, dentro de cada uno, de talla menor a mayor. */
export function sortVariants(variants: VariantForm[], colors: Pick<ProductColor, "name">[]): VariantForm[] {
  const place = (v: VariantForm) => colors.findIndex((c) => c.name === v.color);
  return [...variants].sort((a, b) => place(a) - place(b) || compareSizes(a.size, b.size));
}

/* ─────────────── De la base de datos a la ficha ─────────────── */

type Json = Record<string, any>;
const str = (v: unknown) => (v == null ? "" : String(v));
const decimal = (v: unknown) => (v == null ? "" : Number(v).toLocaleString("es-ES", { maximumFractionDigits: 3, useGrouping: false }));
const unitsOf = (r: Json) => {
  const reserved = Number(r.reserved ?? 0), stock = Number(r.stock ?? 0);
  return { ean: str(r.ean), inStore: String(stock + reserved), reserved, before: stock, low: String(r.low_stock_threshold ?? 1) };
};

/** Fila de admin_get_product → ficha. */
export function toForm(p: Json): ProductForm {
  const x = (p.private ?? {}) as Json;
  const variants: VariantForm[] = ((p.variants ?? []) as Json[]).map((v) => ({ id: v.id, color: str(v.color), size: str(v.size), sku: v.sku, price: v.price == null ? "" : moneyInput(Number(v.price)), ...unitsOf(v) }));
  const listed = (p.colors ?? []) as ProductColor[];
  const colors = [...listed, ...[...new Set(variants.map((v) => v.color))].filter((c) => c && !listed.some((l) => l.name === c)).map((name) => ({ name }))];
  return {
    id: p.id, slug: p.slug, active: Boolean(p.active), wasPublished: Boolean(p.was_published), category: p.category, type: str(p.type),
    uses: ((p.uses ?? []) as string[]).filter(isUseSlug), gender: str(p.gender), season: str(p.season), name: p.name, brand: p.brand, model: str(p.model), sku: str(p.sku),
    price: Number(p.price) > 0 ? moneyInput(Number(p.price)) : "", compareAt: p.compare_at_price == null ? "" : moneyInput(Number(p.compare_at_price)), priorConfirmed: p.compare_at_price != null,
    referencePrice: p.reference_price == null ? null : Number(p.reference_price),
    description: str(p.description), features: (p.features ?? []).join("\n"), materials: (p.materials ?? []).join(", "), technology: (p.technology ?? []).join(", "),
    images: p.images ?? [], colors, variants: sortVariants(variants, colors),
    single: unitsOf(p),
    homologation: str(p.homologation), manufacturerName: str(p.manufacturer_name), manufacturerAddress: str(p.manufacturer_address), manufacturerContact: str(p.manufacturer_contact),
    outsideEu: Boolean(p.eu_responsible), euResponsible: str(p.eu_responsible), warnings: str(p.safety_warnings), manualUrl: str(p.manual_url), conformityUrl: str(p.conformity_url),
    weightKg: p.weight_grams == null ? "" : decimal(p.weight_grams / 1000), length: decimal(p.package_length_cm), width: decimal(p.package_width_cm), height: decimal(p.package_height_cm),
    sizeGuideId: str(p.size_guide_id), complementIds: p.complement_ids ?? [], compatibleModels: p.compatible_models ?? [], compatibleFrom: str(p.compatible_from), compatibleTo: str(p.compatible_to), manualRank: str(p.manual_rank), supplierLeadDays: str(p.supplier_lead_days),
    featured: Boolean(p.featured), badges: p.badges ?? [], tags: p.tags ?? [],
    cost: x.cost == null ? "" : moneyInput(Number(x.cost)), supplier: str(x.supplier), supplierRef: str(x.supplier_ref), shelf: str(x.shelf), notes: str(x.notes),
  };
}

/** Copia para dar de alta un producto parecido (otro color, otra versión). */
export const copyOf = (f: ProductForm): ProductForm => ({
  ...f, id: null, slug: "", active: false, wasPublished: false, images: [], sku: "", compareAt: "", priorConfirmed: false, referencePrice: null, manualRank: "", featured: false,
  variants: f.variants.map((v) => newVariant(v.size, v.color, v.low)), single: { ean: "", inStore: "0", reserved: 0, before: 0, low: f.single.low },
});

/* ─────────────── Comprobaciones ─────────────── */

/** Número escrito a mano («1,35»); null si está vacío o no vale. */
export function parseNumber(text: string): number | null {
  const s = text.trim().replace(",", ".");
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}
const integer = (text: string): number | null => (/^\d{1,5}$/.test(text.trim()) ? Number(text.trim()) : null);

export type FieldErrors = Record<string, string>;

/** Lo que impide guardar, aunque sea en borrador. */
export function validate(f: ProductForm): FieldErrors {
  const e: FieldErrors = {};
  const check = (key: string, bad: boolean, message: string) => { if (bad) e[key] ??= message; };
  check("name", f.name.trim().length < 2, "Escribe el nombre.");
  check("brand", !f.brand.trim(), "Escribe la marca.");
  check("category", !EQUIPMENT_CATEGORIES.some((c) => c.slug === f.category), "Elige una categoría.");
  const price = parseMoney(f.price), before = parseMoney(f.compareAt);
  check("price", Boolean(f.price.trim()) && price == null, "Escríbelo así: 249,90");
  if (f.compareAt.trim()) {
    check("compareAt", before == null, "Escríbelo así: 299,90");
    check("compareAt", before != null && price != null && before <= price, "Tiene que ser mayor que el precio de ahora.");
    check("compareAt", before != null && f.referencePrice != null && before > f.referencePrice, `Por ley, como máximo el precio más bajo de los últimos 30 días: ${moneyInput(f.referencePrice)} €.`);
    check("priorConfirmed", f.referencePrice == null && !f.priorConfirmed, "Confírmalo para poder enseñar el precio anterior.");
  }
  for (const key of ["weightKg", "length", "width", "height"] as const) check(key, Boolean(f[key].trim()) && !parseNumber(f[key]), "Solo números, por ejemplo 1,4.");
  check("manualRank", Boolean(f.manualRank.trim()) && !integer(f.manualRank), "Un número: 1 sale el primero.");
  const year = (t: string) => (/^20\d\d$/.test(t.trim()) ? Number(t.trim()) : null);
  for (const key of ["compatibleFrom", "compatibleTo"] as const) check(key, Boolean(f[key].trim()) && !year(f[key]), "Cuatro cifras, por ejemplo 2021.");
  check("compatibleTo", (year(f.compatibleTo) ?? 9999) < (year(f.compatibleFrom) ?? 0), "Tiene que ser igual o posterior al primero.");
  const days = integer(f.supplierLeadDays);
  check("supplierLeadDays", Boolean(f.supplierLeadDays.trim()) && (!days || days > 90), "Entre 1 y 90 días.");
  check("cost", Boolean(f.cost.trim()) && parseMoney(f.cost) == null, "Escríbelo así: 120,50");
  for (const key of ["manualUrl", "conformityUrl"] as const) check(key, Boolean(f[key].trim()) && !/^https:\/\/\S+$/.test(f[key].trim()), "Tiene que empezar por https://");

  const names = f.colors.map((c) => c.name.trim().toLowerCase());
  names.forEach((name, i) => {
    check(`colors.${i}`, !name && names.length > 1, "Escribe el nombre del color.");
    check(`colors.${i}`, Boolean(name) && names.indexOf(name) < i, "Este color está repetido.");
  });
  const codes = new Set<string>(), sizes = new Set<string>();
  f.variants.forEach((v, i) => {
    const name = `${v.color.trim().toLowerCase()}|${v.size.trim().toUpperCase()}`;
    check(`variants.${i}.size`, !v.size.trim() && !v.color.trim(), "Falta la talla.");
    check(`variants.${i}.size`, sizes.has(name), "Esta talla está repetida.");
    sizes.add(name);
    const code = v.ean.trim();
    check(`variants.${i}.ean`, Boolean(code) && codes.has(code), "Este código ya está en otra talla.");
    if (code) codes.add(code);
    check(`variants.${i}.inStore`, integer(v.inStore) == null, "Pon un número.");
    check(`variants.${i}.inStore`, (integer(v.inStore) ?? 0) < v.reserved, `Hay ${v.reserved} vendidas que aún no han salido.`);
    check(`variants.${i}.low`, integer(v.low) == null, "Pon un número.");
    check(`variants.${i}.price`, Boolean(v.price.trim()) && !parseMoney(v.price), "Escríbelo así: 249,90");
  });
  if (!f.variants.length) {
    check("single.inStore", integer(f.single.inStore) == null, "Pon un número.");
    check("single.inStore", (integer(f.single.inStore) ?? 0) < f.single.reserved, `Hay ${f.single.reserved} vendidas que aún no han salido.`);
    check("single.low", integer(f.single.low) == null, "Pon un número.");
  }
  return e;
}

export interface PublishCheck {
  id: string;
  ok: boolean;
  label: string;
  /** Tarjeta del editor donde se arregla. */
  section: string;
}

/** «Falta para publicar». */
export function checklist(f: ProductForm): PublishCheck[] {
  const filled = (...v: string[]) => v.every((x) => x.trim());
  const photos = f.images.length;
  return [
    { id: "photos", ok: photos >= MIN_PHOTOS, label: photos >= MIN_PHOTOS ? `${photos} fotos` : `${MIN_PHOTOS} fotos (${photos ? `hay ${photos}` : "no hay ninguna"})`, section: "fotos" },
    { id: "basic", ok: filled(f.name, f.brand, f.category), label: "Nombre, marca y categoría", section: "basico" },
    { id: "price", ok: (parseMoney(f.price) ?? 0) > 0, label: "Precio con IVA", section: "basico" },
    { id: "text", ok: f.description.trim().length >= MIN_DESCRIPTION, label: "Descripción: para qué es y para qué no", section: "basico" },
    { id: "sizes", ok: !needsSizes(f.category) || f.variants.some((v) => v.size.trim()), label: needsSizes(f.category) ? "Tallas" : "Unidades", section: "tallas" },
    ...(isProtective(f.category) ? [{ id: "homologation", ok: filled(f.homologation), label: "Homologación", section: "seguridad" }] : []),
    { id: "maker", ok: filled(f.manufacturerName, f.manufacturerAddress, f.manufacturerContact), label: "Fabricante, con dirección y contacto", section: "seguridad" },
    ...(f.outsideEu ? [{ id: "eu", ok: filled(f.euResponsible), label: "Responsable en la UE", section: "seguridad" }] : []),
    { id: "box", ok: [f.weightKg, f.length, f.width, f.height].every((x) => (parseNumber(x) ?? 0) > 0), label: "Peso y medidas de la caja", section: "envio" },
  ];
}

/** Lo que falta, en una frase; vacío si está todo. */
export const missingText = (f: ProductForm): string => checklist(f).filter((c) => !c.ok).map((c) => c.label.charAt(0).toLowerCase() + c.label.slice(1)).join("; ");

/* ─────────────── De la ficha a la base de datos ─────────────── */

const list = (text: string, separator: RegExp) => [...new Set(text.split(separator).map((x) => x.trim()).filter(Boolean))];

/** Dirección de la ficha: marca y nombre. */
export const slugFor = (f: Pick<ProductForm, "brand" | "name">): string => {
  const brand = toSlug(f.brand), name = toSlug(f.name);
  return (name.startsWith(brand) ? name : `${brand}-${name}`).slice(0, 80).replace(/-$/, "");
};

const skuFor = (base: string, v: Pick<VariantForm, "color" | "size">): string => [base, toSlug(v.color), toSlug(v.size)].filter(Boolean).join("-").toUpperCase().slice(0, 100);

/** Color al que pertenece una foto; "" si vale para todos. */
export function photoColor(f: Pick<ProductForm, "colors">, url: string): string {
  const owners = f.colors.filter((c) => c.images?.includes(url));
  return f.colors.length > 1 && owners.length === 1 ? owners[0].name : "";
}

/**
 * Reparte las fotos entre los colores: cada uno enseña las suyas y después las
 * comunes. Si ninguna tiene color, todos enseñan las del producto.
 */
export function spreadPhotos(colors: ProductColor[], images: string[], colorOf: (url: string) => string): ProductColor[] {
  const some = images.some(colorOf);
  return colors.map((c) => ({ ...c, images: some ? [...images.filter((u) => colorOf(u) === c.name), ...images.filter((u) => !colorOf(u))] : [] }));
}

/** Colores que tienen alguna talla (o todos, si no hay tallas), con su muestra y sus fotos. */
function colorsOf(f: ProductForm): ProductColor[] {
  const colors = f.colors.filter((c) => c.name.trim() && (!f.variants.length || f.variants.some((v) => v.color === c.name)));
  return spreadPhotos(colors, f.images, (u) => photoColor(f, u)).map((c) => ({ ...c, name: c.name.trim() }));
}

/**
 * Argumento de admin_save_product. Escribe todas las columnas: lo que no vaya
 * aquí se borra. Las tallas nuevas reciben una referencia a partir de skuBase.
 */
export function toPayload(f: ProductForm, slug: string, active: boolean, skuBase = slug): Json {
  const count = (v: Pick<VariantForm, "inStore" | "reserved" | "before" | "low">) => ({ stock: (integer(v.inStore) ?? 0) - v.reserved, stock_before: v.before, low_stock_threshold: integer(v.low) ?? 1 });
  const weight = parseNumber(f.weightKg);
  return {
    id: f.id, slug, active, brand: f.brand.trim(), name: f.name.trim(), category: f.category, type: f.type, uses: f.uses, gender: f.gender, season: f.season, model: f.model, sku: f.sku,
    price: parseMoney(f.price) ?? 0, compare_at_price: parseMoney(f.compareAt), prior_confirmed: f.priorConfirmed,
    description: f.description, features: list(f.features, /\r?\n/), materials: list(f.materials, /,/), technology: list(f.technology, /,/),
    images: f.images, colors: colorsOf(f), sizes: list(f.variants.map((v) => v.size.trim().toUpperCase()).join("\n"), /\n/).sort(compareSizes),
    homologation: f.homologation, manufacturer_name: f.manufacturerName, manufacturer_address: f.manufacturerAddress, manufacturer_contact: f.manufacturerContact,
    eu_responsible: f.outsideEu ? f.euResponsible : "", safety_warnings: f.warnings, manual_url: f.manualUrl, conformity_url: f.conformityUrl,
    weight_grams: weight && Math.round(weight * 1000), package_length_cm: parseNumber(f.length), package_width_cm: parseNumber(f.width), package_height_cm: parseNumber(f.height),
    size_guide_id: f.sizeGuideId, complement_ids: f.complementIds, compatible_models: f.compatibleModels, compatible_from: integer(f.compatibleFrom), compatible_to: integer(f.compatibleTo), manual_rank: integer(f.manualRank), supplier_lead_days: integer(f.supplierLeadDays),
    featured: f.featured, badges: f.badges, tags: f.tags, ean: f.variants.length ? "" : f.single.ean, ...count(f.variants.length ? { inStore: "0", reserved: 0, before: 0, low: f.single.low } : f.single),
    variants: f.variants.map((v) => ({ id: v.id, sku: v.sku.trim() || skuFor(skuBase, v), ean: v.ean.replace(/\s/g, ""), color: v.color.trim(), size: v.size.trim().toUpperCase(), price: parseMoney(v.price), ...count(v) })),
    private: { cost: parseMoney(f.cost), supplier: f.supplier, supplier_ref: f.supplierRef, shelf: f.shelf, notes: f.notes },
  };
}

/** Errores de la base de datos en palabras, con el campo al que apuntan. */
export function saveError(code: string, detail: string | null): FieldErrors | null {
  switch (code) {
    case "compare_at_too_low": return { compareAt: "Tiene que ser mayor que el precio de ahora." };
    case "compare_at_too_high": return { compareAt: `Por ley, como máximo el precio más bajo de los últimos 30 días: ${moneyInput(Number(detail))} €.` };
    case "prior_price_unconfirmed": return { priorConfirmed: "Confírmalo para poder enseñar el precio anterior." };
    case "invalid_price": return { price: "Escríbelo así: 249,90" };
    case "variant_in_use": return { variants: `No se puede quitar la talla ${detail}: hay un pedido que todavía no ha salido.` };
    case "stock_negative": return { variants: `Mientras editabas se ha vendido ${detail ? `la talla ${detail}` : "una unidad"}. Vuelve a abrir la ficha y repasa las unidades.` };
    case "sku_taken": return { variants: "Hay dos productos con la misma referencia. Cambia el nombre o el color para distinguirlos." };
    case "not_found": return { name: "Este producto ya no existe." };
    default: return null;
  }
}
